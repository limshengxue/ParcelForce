-- All history writes and job control stay behind the application's service boundary.
create table if not exists public.chat_history_tombstones (id text primary key);
create table if not exists public.chat_history_threads (
  id text primary key,
  heading text,
  preview text not null,
  revision integer not null default 0,
  created_at timestamptz not null default clock_timestamp(),
  last_message_at timestamptz not null default clock_timestamp(),
  completed_replies integer not null default 0,
  parent_id text,
  snapshot_seq integer not null default 0,
  next_seq integer not null default 1,
  heading_revision integer not null default 0,
  active_run_id text,
  latest_run_id text
);
create index if not exists chat_history_activity on public.chat_history_threads (last_message_at desc, id desc);
create table if not exists public.chat_history_runs (
  id text primary key,
  thread_id text not null references public.chat_history_threads(id) on delete cascade,
  requested_thread_id text not null,
  participant_id text not null,
  user_id text not null,
  user_content text not null,
  assistant_id text not null,
  status text not null check (status in ('running','complete','failed','interrupted')),
  lease_until timestamptz not null,
  abandoned boolean not null default false,
  forked boolean not null default false
);
create index if not exists chat_history_runs_thread on public.chat_history_runs(thread_id);
create table if not exists public.chat_history_messages (
  thread_id text not null references public.chat_history_threads(id) on delete cascade,
  seq integer not null,
  body jsonb not null,
  primary key(thread_id, seq)
);
create unique index if not exists chat_history_message_identity on public.chat_history_messages(thread_id, (body->>'id'));
create table if not exists public.chat_history_heading_jobs (
  id uuid primary key default gen_random_uuid(),
  thread_id text not null references public.chat_history_threads(id) on delete cascade,
  revision integer not null,
  trigger_key text not null,
  messages jsonb not null,
  status text not null default 'queued' check(status in ('queued','running','complete','failed')),
  worker_id text,
  lease_until timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  unique(thread_id, trigger_key),
  unique(thread_id, revision)
);
create index if not exists chat_history_heading_queue on public.chat_history_heading_jobs(created_at, id) where status = 'queued';
create index if not exists chat_history_heading_leases on public.chat_history_heading_jobs(lease_until) where status = 'running';
alter table public.chat_history_tombstones enable row level security;
alter table public.chat_history_threads enable row level security;
alter table public.chat_history_runs enable row level security;
alter table public.chat_history_messages enable row level security;
alter table public.chat_history_heading_jobs enable row level security;
revoke all on public.chat_history_tombstones, public.chat_history_threads, public.chat_history_runs,
  public.chat_history_messages, public.chat_history_heading_jobs from public, anon, authenticated;
grant all on public.chat_history_tombstones, public.chat_history_threads, public.chat_history_runs,
  public.chat_history_messages, public.chat_history_heading_jobs to service_role;

-- Defense in depth for display payloads, including legacy imports and nested result cards.
create or replace function public.chat_history_safe_json(p_value jsonb) returns jsonb
language plpgsql immutable security invoker set search_path = '' as $$
declare result jsonb; k text; v jsonb;
begin
  if jsonb_typeof(p_value) = 'object' then
    result := '{}'::jsonb;
    for k,v in select key,value from jsonb_each(p_value) loop
      if lower(regexp_replace(k, '[^a-zA-Z]', '', 'g')) !~ '(token|secret|password|credential|apikey)s?$'
        and lower(regexp_replace(k, '[^a-zA-Z]', '', 'g')) not in
        ('authorization','systemprompt','prompt','hiddencontext','executioncontext','context','forwardedprops') then
        result := result || jsonb_build_object(k, public.chat_history_safe_json(v));
      end if;
    end loop;
    return result;
  elsif jsonb_typeof(p_value) = 'array' then
    select coalesce(jsonb_agg(public.chat_history_safe_json(value)), '[]'::jsonb) into result from jsonb_array_elements(p_value);
    return result;
  end if;
  return p_value;
end;
$$;

create or replace function public.chat_history_safe_message(p_message jsonb, p_seq integer, p_run_id text default null)
returns jsonb language plpgsql immutable security invoker set search_path = '' as $$
declare result jsonb; actions jsonb;
begin
  if p_message->>'role' not in ('user','assistant') or nullif(p_message->>'id','') is null
    or jsonb_typeof(p_message->'content') is distinct from 'string'
    or length(p_message->>'content') > 24000 then
    raise exception using errcode='22023', message='Invalid archived message';
  end if;
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'id', a->>'id', 'kind', a->>'kind', 'label', left(a->>'label',500),
    'status', case when a->>'status' = 'done' then 'done' else 'stale' end,
    'outcome', case when a->>'status' = 'done' and jsonb_typeof(a->'outcome'->'persisted')='boolean' and jsonb_typeof(a->'outcome'->'message')='string' then
      jsonb_strip_nulls(jsonb_build_object('persisted',a->'outcome'->'persisted','message',left(a->'outcome'->>'message',4000),
        'policyId',a->'outcome'->>'policyId','incidentId',a->'outcome'->>'incidentId')) else null end
  ))), '[]'::jsonb) into actions
    from jsonb_array_elements(case when jsonb_typeof(p_message->'actions')='array' then p_message->'actions' else '[]'::jsonb end) a
    where a->>'kind' in ('activate_policy','simulate_incident','open_resolve') and nullif(a->>'id','') is not null;
  result := jsonb_strip_nulls(jsonb_build_object(
    'id', p_message->>'id', 'seq', p_seq, 'runId', p_run_id,
    'role', p_message->>'role', 'content', p_message->>'content',
    'status', case when p_message->>'role' = 'assistant' then
      case when p_message->>'status' in ('complete','failed','interrupted','running') then p_message->>'status' else 'interrupted' end end,
    'progress', case when jsonb_typeof(p_message->'progress') = 'array' then public.chat_history_safe_json(p_message->'progress') end,
    'result', case when jsonb_typeof(p_message->'result') = 'object' then
      public.chat_history_safe_json((p_message->'result') - 'actions') end,
    'actions', actions));
  return result;
end;
$$;

create or replace function public.chat_history_thread(p_thread_id text) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id',t.id,'heading',t.heading,'preview',t.preview,'revision',t.revision,
    'createdAt',t.created_at,'lastMessageAt',t.last_message_at,'completedReplies',t.completed_replies,
    'parentId',t.parent_id,'activeRunId',t.active_run_id,
    'headingStatus',(select j.status from public.chat_history_heading_jobs j where j.thread_id=t.id and j.revision=t.heading_revision))
  from public.chat_history_threads t where t.id=p_thread_id
$$;

create or replace function public.chat_history_expire(p_thread_id text) returns void
language plpgsql volatile security invoker set search_path = '' as $$
declare r public.chat_history_runs%rowtype;
begin
  perform 1 from public.chat_history_threads where id=p_thread_id for update;
  select r0.* into r from public.chat_history_runs r0 join public.chat_history_threads t on t.active_run_id=r0.id
    where t.id=p_thread_id and r0.status='running' and r0.lease_until <= clock_timestamp() for update of r0;
  if found then
    update public.chat_history_messages set body=jsonb_set(body,'{status}','"interrupted"') where thread_id=p_thread_id and body->>'id'=r.assistant_id;
    update public.chat_history_runs set status='interrupted',abandoned=true where id=r.id;
    update public.chat_history_threads set active_run_id=null, revision=revision+1,
      snapshot_seq=(select seq from public.chat_history_messages where thread_id=p_thread_id and body->>'id'=r.assistant_id) where id=p_thread_id;
  end if;
end;
$$;

create or replace function public.chat_history_load(p_thread_id text, p_before_seq integer default null, p_limit integer default 40)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare messages jsonb; first_seq integer; older integer;
begin
  perform public.chat_history_expire(p_thread_id);
  if not exists(select 1 from public.chat_history_threads where id=p_thread_id) then
    raise exception using errcode='PT404',message='Conversation no longer exists';
  end if;
  select coalesce(jsonb_agg(body order by seq),'[]'::jsonb),min(seq) into messages,first_seq from
    (select seq,body from public.chat_history_messages where thread_id=p_thread_id and (p_before_seq is null or seq<p_before_seq)
      order by seq desc limit greatest(1,least(coalesce(p_limit,40),100))) page;
  if exists(select 1 from public.chat_history_messages where thread_id=p_thread_id and seq<first_seq) then older:=first_seq; end if;
  return jsonb_build_object('version',1,'thread',public.chat_history_thread(p_thread_id),'messages',messages,'olderCursor',older);
end;
$$;

create or replace function public.chat_history_enqueue(p_thread_id text, p_trigger text, p_initial boolean default false) returns void
language plpgsql volatile security invoker set search_path = '' as $$
declare rev integer; context jsonb;
begin
  if exists(select 1 from public.chat_history_heading_jobs where thread_id=p_thread_id and trigger_key=p_trigger) then return; end if;
  if p_initial then
    select jsonb_build_array(jsonb_build_object('role','user','content',left(body->>'content',4000))) into context
      from public.chat_history_messages where thread_id=p_thread_id and body->>'role'='user' order by (body ? 'runId') desc,seq limit 1;
  else
    select coalesce(jsonb_agg(jsonb_build_object('role',body->>'role','content',left(body->>'content',2000)) order by seq),'[]'::jsonb)
      into context from public.chat_history_messages
      where thread_id=p_thread_id and seq in (
        select s from (select m.seq from public.chat_history_messages m
          where m.thread_id=p_thread_id and m.body->>'role'='assistant' and m.body->>'status'='complete'
          order by m.seq desc limit 5) a cross join lateral (values (a.seq),(a.seq-1)) included(s));
  end if;
  update public.chat_history_threads set heading_revision=heading_revision+1 where id=p_thread_id returning heading_revision into rev;
  insert into public.chat_history_heading_jobs(thread_id,revision,trigger_key,messages) values(p_thread_id,rev,p_trigger,context);
end;
$$;

create or replace function public.chat_history_admit(p_thread_id text,p_run_id text,p_participant_id text,p_expected_revision integer,p_user jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare t public.chat_history_threads%rowtype; r public.chat_history_runs%rowtype; active public.chat_history_runs%rowtype;
  actual text:=p_thread_id; assistant text:=gen_random_uuid()::text; copied boolean:=false; page jsonb; expired boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended('chat-run:'||p_run_id,0));
  perform pg_advisory_xact_lock(hashtextextended('chat-thread:'||p_thread_id,0));
  if exists(select 1 from public.chat_history_tombstones where id=p_thread_id) then
    raise exception using errcode='PT404',message='Conversation was permanently deleted';
  end if;
  if exists(select 1 from public.chat_history_tombstones where id='run:'||p_run_id) then
    raise exception using errcode='PT404',message='Conversation was permanently deleted';
  end if;
  select * into r from public.chat_history_runs where id=p_run_id;
  if found then
    if r.requested_thread_id<>p_thread_id or r.participant_id<>p_participant_id or r.user_id<>p_user->>'id' or r.user_content<>p_user->>'content' then
      raise exception using errcode='PT409',message='Submission identity already used';
    end if;
    page:=public.chat_history_load(r.thread_id,null,12);
    return jsonb_build_object('thread',page->'thread','runId',r.id,'assistantId',r.assistant_id,'duplicate',true,'forked',r.forked,'messages',page->'messages','olderCursor',page->'olderCursor');
  end if;
  select * into t from public.chat_history_threads where id=p_thread_id for update;
  if not found then
    if p_expected_revision<>0 then raise exception using errcode='PT409',message='Reload the conversation before submitting'; end if;
    insert into public.chat_history_threads(id,preview) values(p_thread_id,left(regexp_replace(p_user->>'content','\s+',' ','g'),160)) returning * into t;
  end if;
  expired:=exists(select 1 from public.chat_history_runs where id=t.active_run_id and lease_until<=clock_timestamp());
  perform public.chat_history_expire(p_thread_id);
  if expired then
    -- Commit the expiry even when this stale request needs resynchronization.
    return jsonb_build_object('error','Reload the interrupted conversation before submitting','status',409);
  end if;
  if t.active_run_id is not null then
    select * into active from public.chat_history_runs where id=t.active_run_id;
    if active.participant_id=p_participant_id then raise exception using errcode='PT409',message='Your current reply is still running'; end if;
    actual:=gen_random_uuid()::text; copied:=true;
    insert into public.chat_history_threads(id,preview,parent_id,next_seq,snapshot_seq)
      values(actual,t.preview,t.id,t.snapshot_seq+1,t.snapshot_seq);
    insert into public.chat_history_messages(thread_id,seq,body)
      select actual,seq,body - 'runId' from public.chat_history_messages where thread_id=t.id and seq<=t.snapshot_seq;
    if t.snapshot_seq=0 then update public.chat_history_threads set preview=left(regexp_replace(p_user->>'content','\s+',' ','g'),160) where id=actual; end if;
    select * into t from public.chat_history_threads where id=actual;
  elsif t.revision<>p_expected_revision then
    raise exception using errcode='PT409',message='Conversation changed. Reload it before submitting';
  end if;
  insert into public.chat_history_runs(id,thread_id,requested_thread_id,participant_id,user_id,user_content,assistant_id,status,lease_until,forked)
    values(p_run_id,actual,p_thread_id,p_participant_id,p_user->>'id',p_user->>'content',assistant,'running',clock_timestamp()+interval '2 minutes',copied);
  insert into public.chat_history_messages(thread_id,seq,body) values
    (actual,t.next_seq,public.chat_history_safe_message(p_user||jsonb_build_object('role','user','actions','[]'::jsonb),t.next_seq,p_run_id)),
    (actual,t.next_seq+1,jsonb_build_object('id',assistant,'seq',t.next_seq+1,'runId',p_run_id,'role','assistant','content','','status','running','actions','[]'::jsonb));
  update public.chat_history_threads set next_seq=t.next_seq+2,revision=revision+1,active_run_id=p_run_id,latest_run_id=p_run_id,last_message_at=clock_timestamp() where id=actual;
  if t.heading_revision=0 then perform public.chat_history_enqueue(actual,'initial',true); end if;
  page:=public.chat_history_load(actual,null,12);
  return jsonb_build_object('thread',page->'thread','runId',p_run_id,'assistantId',assistant,'duplicate',false,'forked',copied,'messages',page->'messages','olderCursor',page->'olderCursor');
end;
$$;

create or replace function public.chat_history_checkpoint(p_thread_id text,p_run_id text,p_assistant jsonb)
returns void language plpgsql volatile security invoker set search_path = '' as $$
declare r public.chat_history_runs%rowtype;
begin
  perform public.chat_history_expire(p_thread_id);
  if not exists(select 1 from public.chat_history_threads where id=p_thread_id) then raise exception using errcode='PT404',message='Conversation no longer exists'; end if;
  select r0.* into r from public.chat_history_runs r0 join public.chat_history_threads t on t.active_run_id=r0.id
    where t.id=p_thread_id and r0.id=p_run_id and r0.status='running' for update of r0;
  if not found then raise exception using errcode='PT409',message='This reply is no longer active'; end if;
  update public.chat_history_messages set body=public.chat_history_safe_message(p_assistant||jsonb_build_object('id',r.assistant_id,'role','assistant','status','running'),seq,p_run_id)
    where thread_id=p_thread_id and body->>'id'=r.assistant_id;
  update public.chat_history_runs set lease_until=clock_timestamp()+interval '2 minutes' where id=p_run_id;
end;
$$;

create or replace function public.chat_history_complete(p_thread_id text,p_run_id text,p_assistant jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare t public.chat_history_threads%rowtype; r public.chat_history_runs%rowtype; seq_no integer; state text:=p_assistant->>'status'; due boolean;
begin
  perform public.chat_history_expire(p_thread_id);
  select * into t from public.chat_history_threads where id=p_thread_id for update;
  if not found then raise exception using errcode='PT404',message='Conversation no longer exists'; end if;
  select * into r from public.chat_history_runs where id=p_run_id and thread_id=p_thread_id for update;
  if not found then raise exception using errcode='PT409',message='Reply does not belong to this conversation'; end if;
  if r.status<>'running' then
    -- Cancellation is terminal, but its own abort finalizer can retain genuine partial evidence.
    if r.status='interrupted' and state='interrupted' and t.latest_run_id=p_run_id then
      update public.chat_history_messages set body=public.chat_history_safe_message(p_assistant||jsonb_build_object('id',r.assistant_id,'role','assistant'),seq,p_run_id)
        where thread_id=p_thread_id and body->>'id'=r.assistant_id;
    end if;
    return public.chat_history_thread(p_thread_id);
  end if;
  if t.active_run_id is distinct from p_run_id then raise exception using errcode='PT409',message='This reply is no longer active'; end if;
  if state not in ('complete','failed','interrupted') or state is null then raise exception using errcode='22023',message='Invalid final response state'; end if;
  update public.chat_history_messages set body=public.chat_history_safe_message(p_assistant||jsonb_build_object('id',r.assistant_id,'role','assistant'),seq,p_run_id)
    where thread_id=p_thread_id and body->>'id'=r.assistant_id returning seq into seq_no;
  update public.chat_history_runs set status=state where id=p_run_id;
  update public.chat_history_threads set active_run_id=null,revision=revision+1,last_message_at=clock_timestamp(),
    completed_replies=completed_replies+case when state='complete' then 1 else 0 end,
    snapshot_seq=seq_no where id=p_thread_id;
  if state='complete' then
    update public.chat_history_heading_jobs set status='failed',worker_id=null,lease_until=null,messages='[]'::jsonb
      where thread_id=p_thread_id and status='running' and lease_until<=clock_timestamp();
    due := (t.completed_replies+1)%5=0 or exists(select 1 from public.chat_history_heading_jobs where thread_id=p_thread_id and revision=t.heading_revision and status='failed');
    if due then perform public.chat_history_enqueue(p_thread_id,'reply:'||p_run_id); end if;
  end if;
  return public.chat_history_thread(p_thread_id);
end;
$$;

create or replace function public.chat_history_interrupt(p_thread_id text,p_run_id text,p_participant_id text)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare r public.chat_history_runs%rowtype; body jsonb; actual text;
begin
  perform pg_advisory_xact_lock(hashtextextended('chat-run:'||p_run_id,0));
  select * into r from public.chat_history_runs where id=p_run_id;
  if not found then
    insert into public.chat_history_tombstones(id) values('run:'||p_run_id) on conflict do nothing;
    return jsonb_build_object('error','Reply was canceled before admission','status',404);
  end if;
  if r.participant_id<>p_participant_id or (p_thread_id<>r.thread_id and p_thread_id<>r.requested_thread_id) then
    raise exception using errcode='PT409',message='Reply participant does not match';
  end if;
  actual:=r.thread_id;
  perform public.chat_history_expire(actual);
  select * into r from public.chat_history_runs where id=p_run_id;
  if r.status='interrupted' then update public.chat_history_runs set abandoned=false where id=p_run_id; end if;
  if r.status<>'running' then return public.chat_history_thread(actual); end if;
  select m.body into body from public.chat_history_messages m where m.thread_id=actual and m.body->>'id'=r.assistant_id;
  return public.chat_history_complete(actual,p_run_id,body||jsonb_build_object('status','interrupted'));
end;
$$;

create or replace function public.chat_history_list(p_search text default '',p_cursor jsonb default null,p_limit integer default 30)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare entries jsonb; next_cursor text; lim integer:=greatest(1,least(coalesce(p_limit,30),100)); n integer;
begin
  with page as (
    select t.* from public.chat_history_threads t
    where strpos(lower(coalesce(t.heading,t.preview)),lower(coalesce(p_search,'')))>0
      and (p_cursor is null or (t.last_message_at,t.id)<((p_cursor->>'at')::timestamptz,p_cursor->>'id'))
    order by t.last_message_at desc,t.id desc limit lim+1
  ), visible as (select * from page order by last_message_at desc,id desc limit lim)
  select coalesce((select jsonb_agg(public.chat_history_thread(id) order by last_message_at desc,id desc) from visible),'[]'::jsonb),
    (select count(*) from page),
    (select jsonb_build_object('at',last_message_at,'id',id)::text from visible order by last_message_at,id limit 1)
    into entries,n,next_cursor;
  return jsonb_build_object('version',1,'threads',entries,'nextCursor',case when n>lim then next_cursor end);
end;
$$;

create or replace function public.chat_history_import(p_thread_id text,p_messages jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare m jsonb; n integer:=0; first_message text; snapshot integer:=0;
begin
  perform pg_advisory_xact_lock(hashtextextended('chat-thread:'||p_thread_id,0));
  if exists(select 1 from public.chat_history_tombstones where id=p_thread_id) then raise exception using errcode='PT404',message='Conversation was permanently deleted'; end if;
  if exists(select 1 from public.chat_history_threads where id=p_thread_id) then return public.chat_history_load(p_thread_id); end if;
  if jsonb_typeof(p_messages) is distinct from 'array' or jsonb_array_length(p_messages)=0 or jsonb_array_length(p_messages)>500 then
    raise exception using errcode='22023',message='Invalid local conversation';
  end if;
  select value->>'content' into first_message from jsonb_array_elements(p_messages) where value->>'role'='user' limit 1;
  if first_message is null then raise exception using errcode='22023',message='Import needs a submitted user message'; end if;
  insert into public.chat_history_threads(id,preview,revision) values(p_thread_id,left(regexp_replace(first_message,'\s+',' ','g'),160),1);
  for m in select value from jsonb_array_elements(p_messages) loop
    n:=n+1;
    if m->>'status'='running' then m:=m||jsonb_build_object('status','interrupted'); end if;
    m:=public.chat_history_safe_message(m,n);
    insert into public.chat_history_messages(thread_id,seq,body) values(p_thread_id,n,m);
    if m->>'role'='assistant' then snapshot:=n; end if;
  end loop;
  -- Imported completed replies retain cadence; copied replies intentionally do not.
  update public.chat_history_threads set next_seq=n+1,snapshot_seq=snapshot,
    completed_replies=(select count(*) from public.chat_history_messages where thread_id=p_thread_id and body->>'role'='assistant' and body->>'status'='complete')
    where id=p_thread_id;
  perform public.chat_history_enqueue(p_thread_id,'initial',true);
  return public.chat_history_load(p_thread_id);
end;
$$;

create or replace function public.chat_history_delete(p_thread_id text) returns void
language plpgsql volatile security invoker set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('chat-thread:'||p_thread_id,0));
  insert into public.chat_history_tombstones(id) values(p_thread_id) on conflict do nothing;
  insert into public.chat_history_tombstones(id) select 'run:'||id from public.chat_history_runs where thread_id=p_thread_id on conflict do nothing;
  delete from public.chat_history_threads where id=p_thread_id;
end;
$$;

create or replace function public.chat_history_ensure_action(p_thread_id text,p_run_id text) returns void
language plpgsql volatile security invoker set search_path = '' as $$
declare t public.chat_history_threads%rowtype;
begin
  select * into t from public.chat_history_threads where id=p_thread_id for update;
  if not found then raise exception using errcode='PT404',message='Conversation no longer exists'; end if;
  if t.active_run_id is not null or t.latest_run_id is distinct from p_run_id
    or not exists(select 1 from public.chat_history_runs where id=p_run_id and thread_id=p_thread_id and status='complete') then
    raise exception using errcode='PT409',message='Preview is no longer current. Request a fresh preview';
  end if;
end;
$$;

create or replace function public.chat_history_claim_heading(p_worker_id text) returns jsonb
language plpgsql volatile security invoker set search_path = '' as $$
declare job public.chat_history_heading_jobs%rowtype;
begin
  update public.chat_history_heading_jobs set status='failed',worker_id=null,lease_until=null,messages='[]'::jsonb
    where status='running' and lease_until<=clock_timestamp();
  select * into job from public.chat_history_heading_jobs where status='queued'
    order by created_at,id for update skip locked limit 1;
  if not found then return null; end if;
  update public.chat_history_heading_jobs set status='running',worker_id=p_worker_id,lease_until=clock_timestamp()+interval '2 minutes' where id=job.id;
  return jsonb_build_object('id',job.id,'threadId',job.thread_id,'revision',job.revision,'messages',job.messages);
end;
$$;

create or replace function public.chat_history_finish_heading(p_job_id uuid,p_heading text default null,p_error text default null)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare job public.chat_history_heading_jobs%rowtype; t public.chat_history_threads%rowtype; tid text; valid boolean;
begin
  select thread_id into tid from public.chat_history_heading_jobs where id=p_job_id;
  if tid is null then return jsonb_build_object('published',false); end if;
  select * into t from public.chat_history_threads where id=tid for update;
  select * into job from public.chat_history_heading_jobs where id=p_job_id for update;
  if not found or job.status<>'running' then return jsonb_build_object('published',false); end if;
  valid:=p_error is null and p_heading is not null and length(btrim(p_heading)) between 1 and 120
    and p_heading !~ E'[\\r\\n\\t<>]' and job.lease_until>clock_timestamp();
  update public.chat_history_heading_jobs set status=case when valid then 'complete' else 'failed' end,worker_id=null,lease_until=null,messages='[]'::jsonb where id=p_job_id;
  if valid and t.heading_revision=job.revision then
    update public.chat_history_threads set heading=btrim(p_heading) where id=tid;
    return jsonb_build_object('published',true);
  end if;
  return jsonb_build_object('published',false);
end;
$$;

create or replace function public.confirm_chat_history_action(
  p_action_id uuid,p_expected_fleet jsonb,p_expected_policies jsonb,p_policy jsonb,p_incident jsonb,p_clear_ids uuid[],
  p_thread_id text,p_run_id text
) returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare receipt jsonb; updated integer;
begin
  perform public.chat_history_ensure_action(p_thread_id,p_run_id);
  if not exists(select 1 from public.chat_history_messages m cross join lateral jsonb_array_elements(m.body->'actions') a
    where m.thread_id=p_thread_id and m.body->>'runId'=p_run_id and a->>'id'=p_action_id::text
      and a->>'kind'=case when p_policy is not null then 'activate_policy' else 'simulate_incident' end) then
    raise exception using errcode='PT409',message='Action does not belong to the current response';
  end if;
  receipt:=public.confirm_chat_action(p_action_id,p_expected_fleet,p_expected_policies,p_policy,p_incident,p_clear_ids);
  update public.chat_history_messages m set body=jsonb_set(body,'{actions}',(
    select jsonb_agg(case when a->>'id'=p_action_id::text then a||jsonb_build_object('status','done','outcome',
      jsonb_strip_nulls(jsonb_build_object('persisted',true,'message',case when p_policy is not null then 'Policy activated.' else 'Simulation applied.' end,
        'policyId',receipt->'policy'->>'id','incidentId',receipt->>'incidentId'))) else a end)
    from jsonb_array_elements(m.body->'actions') a))
    where m.thread_id=p_thread_id and m.body->>'runId'=p_run_id and m.body->>'role'='assistant'
      and exists(select 1 from jsonb_array_elements(m.body->'actions') a where a->>'id'=p_action_id::text and a->>'status'<>'done');
  get diagnostics updated=row_count;
  if updated>0 then update public.chat_history_threads set revision=revision+1 where id=p_thread_id; end if;
  return receipt;
exception when serialization_failure then
  raise exception using errcode='PT409',message='Preview context changed. Request a fresh preview';
end;
$$;

create or replace function public.chat_history_record_action(p_thread_id text,p_run_id text,p_action_id text,p_outcome jsonb)
returns void language plpgsql volatile security invoker set search_path = '' as $$
declare changed integer;
begin
  perform public.chat_history_ensure_action(p_thread_id,p_run_id);
  if not exists(select 1 from public.chat_history_messages m cross join lateral jsonb_array_elements(m.body->'actions') a
    where m.thread_id=p_thread_id and m.body->>'runId'=p_run_id and a->>'id'=p_action_id and a->>'kind'='open_resolve') then
    raise exception using errcode='PT409',message='Handoff does not belong to the current response';
  end if;
  update public.chat_history_messages m set body=jsonb_set(body,'{actions}',(
    select jsonb_agg(case when a->>'id'=p_action_id then a||jsonb_build_object('status','done','outcome',
      jsonb_strip_nulls(jsonb_build_object('persisted',(p_outcome->>'persisted')::boolean,'message',left(p_outcome->>'message',1000),
        'policyId',p_outcome->>'policyId','incidentId',p_outcome->>'incidentId'))) else a end)
    from jsonb_array_elements(m.body->'actions') a))
    where m.thread_id=p_thread_id and m.body->>'runId'=p_run_id and m.body->>'role'='assistant'
      and exists(select 1 from jsonb_array_elements(m.body->'actions') a where a->>'id'=p_action_id and a->>'status'<>'done');
  get diagnostics changed=row_count;
  if changed>0 then update public.chat_history_threads set revision=revision+1 where id=p_thread_id; end if;
end;
$$;

create or replace function public.chat_history_recover(p_thread_id text,p_run_id text,p_participant_id text,p_assistant jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare t public.chat_history_threads%rowtype; r public.chat_history_runs%rowtype; existing jsonb; candidate jsonb; seq_no integer;
begin
  select * into t from public.chat_history_threads where id=p_thread_id for update;
  if not found then raise exception using errcode='PT404',message='Conversation no longer exists'; end if;
  select * into r from public.chat_history_runs where id=p_run_id and thread_id=p_thread_id for update;
  if not found or r.participant_id<>p_participant_id or t.latest_run_id is distinct from p_run_id
    or (t.active_run_id is not null and t.active_run_id<>p_run_id) then
    raise exception using errcode='PT409',message='Reply was superseded. Reload the conversation';
  end if;
  select seq,body into seq_no,existing from public.chat_history_messages where thread_id=p_thread_id and body->>'id'=r.assistant_id;
  candidate:=public.chat_history_safe_message(p_assistant||jsonb_build_object('id',r.assistant_id,'role','assistant'),seq_no,p_run_id);
  if r.status in ('complete','failed') then
    if candidate is distinct from existing then raise exception using errcode='PT409',message='Saved reply differs from recovery'; end if;
    return public.chat_history_thread(p_thread_id);
  end if;
  if r.status='interrupted' and not r.abandoned then
    raise exception using errcode='PT409',message='This reply was explicitly interrupted';
  end if;
  update public.chat_history_runs set status='running',abandoned=false,lease_until=clock_timestamp()+interval '2 minutes' where id=p_run_id;
  update public.chat_history_threads set active_run_id=p_run_id where id=p_thread_id;
  return public.chat_history_complete(p_thread_id,p_run_id,candidate);
end;
$$;

create or replace function public.chat_history_refresh_heads(p_thread_ids text[]) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare result jsonb;
begin
  if coalesce(cardinality(p_thread_ids),0)>100 then
    raise exception using errcode='22023',message='Request at most 100 conversation headings';
  end if;
  select coalesce(jsonb_agg(public.chat_history_thread(t.id) order by selected.position),'[]'::jsonb) into result
    from (select id,min(ordinality) as position from unnest(p_thread_ids) with ordinality selected(id,ordinality) group by id) selected
    join public.chat_history_threads t on t.id=selected.id;
  return result;
end;
$$;

-- SECURITY INVOKER plus explicit service-only EXECUTE: no public RPC write bypass.
do $$
declare fn record;
begin
  for fn in select oid::regprocedure as signature from pg_proc where pronamespace='public'::regnamespace
    and (proname like 'chat_history_%' or proname='confirm_chat_history_action') loop
    execute format('revoke all on function %s from public, anon, authenticated',fn.signature);
    execute format('grant execute on function %s to service_role',fn.signature);
  end loop;
end;
$$;