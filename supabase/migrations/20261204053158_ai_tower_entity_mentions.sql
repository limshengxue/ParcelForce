-- Match the browser/transport string-length convention, including supplementary Unicode.
create or replace function public.chat_history_utf16_length(p_text text)
returns integer language sql immutable strict security invoker set search_path = '' as $$
  select length(p_text)+case when octet_length(p_text)=length(p_text) then 0 else
    (select count(*)::integer from regexp_split_to_table(p_text,'') chars(c) where ascii(c)>65535) end;
$$;

-- Suggestions return identification fields only. Literal strpos avoids LIKE wildcards.
create or replace function public.mention_search(p_query text default '', p_kind text default 'all', p_after jsonb default null)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare result jsonb; q text := lower(btrim(coalesce(p_query,'')));
begin
  if public.chat_history_utf16_length(q)>200 or q ~ '[[:cntrl:]]' or p_kind not in ('all','incident','delivery','driver','hub') then
    raise exception using errcode='22023',message='Invalid entity search';
  end if;
  with candidates as (
    select 'incident'::text kind, 0 category, i.id::text id, i.label label, null::text assignment,
      left(i.category||' · '||coalesce(i.params->>'source','manual')||' · '||i.id::text,500) detail,
      array[lower(i.id::text),lower(i.label)] terms
      from public.incident_log i where i.status='active' and p_kind in ('all','incident')
    union all
    select 'delivery',1,d.id,d.label,null,left(d.id||' · '||coalesce(d.vehicle_id,'Unassigned')||' · '||d.parcel_units::text||' parcels',500),
      array[lower(d.id),lower(d.label)] from public.deliveries d where p_kind in ('all','delivery')
    union all
    select 'driver',2,v.id,v.driver,v.driver,left(v.id||' · '||v.plate,500),array[lower(v.id),lower(v.driver),lower(v.plate)]
      from public.vehicles v where p_kind in ('all','driver') and public.chat_history_utf16_length(v.driver) between 1 and 200 and btrim(v.driver)<>'' and v.driver !~ '[[:cntrl:]]'
    union all
    select 'hub',3,h.id,h.name,null,left(h.id||' · '||case when h.type='center' then 'Centre' else 'Hub' end,500),
      array[lower(h.id),lower(h.name)] from public.hubs h where p_kind in ('all','hub')
  ), matched as (
    select c.*, (select min(case when t=q then 0 when starts_with(t,q) then 1 else 2 end)
      from unnest(c.terms) t where strpos(t,q)>0) rank
      from candidates c where c.id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$'
  ), ranked as (
    select m.*,row_number() over(partition by rank,category order by lower(label) collate "C",id collate "C") ordinal
      from matched m where rank is not null
  ), page as (
    select * from ranked where p_after is null or (rank,ordinal,category,id collate "C")>
      ((p_after->>'rank')::integer,(p_after->>'ordinal')::bigint,(p_after->>'category')::integer,(p_after->>'id') collate "C")
    order by rank,ordinal,category,id collate "C" limit 21
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'ref',jsonb_strip_nulls(jsonb_build_object('kind',kind,'id',id,
      'label',coalesce(nullif(left(btrim(regexp_replace(label,'[[:cntrl:]]',' ','g')),200),''),id),'assignment',assignment)),
    'detail',regexp_replace(detail,'[[:cntrl:]]',' ','g'),'rank',rank,'ordinal',ordinal,'category',category,'id',id)
    order by rank,ordinal,category,id collate "C"),'[]'::jsonb) into result from page;
  return result;
end;
$$;

-- One read-only request loads fleet and policies together. Extra snapshot metadata
-- is intentionally left intact: it is not an optimistic mutation comparison.
create or replace function public.mention_context_snapshot()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('snapshot',public.demo_tools_snapshot(),
    'policies',coalesce((select jsonb_agg(to_jsonb(p) order by p.id) from public.policies p),'[]'::jsonb));
$$;

-- Portable tags are display evidence only. Whitelist fields and strip credentials
-- before structural validation; executable editor payloads are never archived.
create or replace function public.chat_history_safe_parts(p_parts jsonb,p_content text)
returns jsonb language plpgsql immutable security invoker set search_path = '' as $$
declare result jsonb:='[]'::jsonb; part jsonb; ref jsonb; readable text:=''; n integer:=0; clean jsonb;
begin
  if jsonb_typeof(p_parts) is distinct from 'array' or jsonb_array_length(p_parts)>128 then
    raise exception using errcode='22023',message='Invalid archived message parts';
  end if;
  for part in select public.chat_history_safe_json(value) from jsonb_array_elements(p_parts) loop
    if jsonb_typeof(part) is distinct from 'object' then
      raise exception using errcode='22023',message='Invalid archived message part';
    end if;
    if part->>'type'='text' and jsonb_typeof(part->'text')='string' and (part-'type'-'text')='{}'::jsonb then
      if public.chat_history_utf16_length(part->>'text')>4000 then raise exception using errcode='22023',message='Archived message text is too large'; end if;
      clean:=jsonb_build_object('type','text','text',part->>'text');
      readable:=readable||(part->>'text');
    elsif part->>'type'='mention' and (part-'type'-'ref')='{}'::jsonb then
      ref:=part->'ref'; n:=n+1;
      if n>10 or jsonb_typeof(ref) is distinct from 'object'
        or jsonb_typeof(ref->'kind') is distinct from 'string' or ref->>'kind' not in ('incident','delivery','driver','hub')
        or jsonb_typeof(ref->'id') is distinct from 'string' or ref->>'id' !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$'
        or jsonb_typeof(ref->'label') is distinct from 'string' or length(btrim(ref->>'label'))=0
        or public.chat_history_utf16_length(ref->>'label')>200 or ref->>'label' ~ '[[:cntrl:]]'
        or (ref-'kind'-'id'-'label'-'assignment')<>'{}'::jsonb then
        raise exception using errcode='22023',message='Invalid archived entity reference';
      end if;
      if ref->>'kind'='driver' then
        if jsonb_typeof(ref->'assignment') is distinct from 'string' or length(btrim(ref->>'assignment'))=0
          or public.chat_history_utf16_length(ref->>'assignment')>200 or ref->>'assignment' ~ '[[:cntrl:]]' then
          raise exception using errcode='22023',message='Invalid archived driver assignment';
        end if;
      elsif ref ? 'assignment' then
        raise exception using errcode='22023',message='Unexpected archived driver assignment';
      end if;
      clean:=jsonb_build_object('type','mention','ref',ref);
      readable:=readable||'@'||(ref->>'kind')||':'||(ref->>'id')||' ('||(ref->>'label')||')';
    else
      raise exception using errcode='22023',message='Invalid archived message part';
    end if;
    result:=result||jsonb_build_array(clean);
  end loop;
  if readable is distinct from p_content or public.chat_history_utf16_length(readable)>4000 then
    raise exception using errcode='22023',message='Archived text and entity references do not match';
  end if;
  return result;
end;
$$;

create or replace function public.chat_history_safe_message(p_message jsonb, p_seq integer, p_run_id text default null)
returns jsonb language plpgsql immutable security invoker set search_path = '' as $$
declare result jsonb; actions jsonb; parts jsonb;
begin
  if p_message->>'role' not in ('user','assistant') or nullif(p_message->>'id','') is null
    or jsonb_typeof(p_message->'content') is distinct from 'string'
    or public.chat_history_utf16_length(p_message->>'content') > 24000 then
    raise exception using errcode='22023', message='Invalid archived message';
  end if;
  if p_message ? 'parts' then parts:=public.chat_history_safe_parts(p_message->'parts',p_message->>'content'); end if;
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
    'role', p_message->>'role', 'content', p_message->>'content', 'parts', parts,
    'status', case when p_message->>'role' = 'assistant' then
      case when p_message->>'status' in ('complete','failed','interrupted','running') then p_message->>'status' else 'interrupted' end end,
    'progress', case when jsonb_typeof(p_message->'progress') = 'array' then public.chat_history_safe_json(p_message->'progress') end,
    'result', case when jsonb_typeof(p_message->'result') = 'object' then
      public.chat_history_safe_json((p_message->'result') - 'actions') end,
    'actions', actions));
  return result;
end;
$$;

alter table public.chat_history_runs add column if not exists request_hash text
  check(request_hash is null or request_hash ~ '^[0-9a-f]{64}$');

-- A read-only admission replay never admits or schedules work. The same lock order
-- as admission/delete closes races with canceled, deleted and concurrently admitted runs.
create or replace function public.chat_history_replay(p_thread_id text,p_run_id text,p_participant_id text,p_user_id text,p_request_hash text,p_content text)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare r public.chat_history_runs%rowtype; page jsonb;
begin
  if p_request_hash is not null and p_request_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode='22023',message='Invalid submission hash';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('chat-run:'||p_run_id,0));
  perform pg_advisory_xact_lock(hashtextextended('chat-thread:'||p_thread_id,0));
  if exists(select 1 from public.chat_history_tombstones where id in (p_thread_id,'run:'||p_run_id)) then
    raise exception using errcode='PT404',message='Conversation was permanently deleted';
  end if;
  select * into r from public.chat_history_runs where id=p_run_id;
  if not found then return null; end if;
  if r.requested_thread_id is distinct from p_thread_id or r.participant_id is distinct from p_participant_id
    or r.user_id is distinct from p_user_id
    or (r.request_hash is not null and r.request_hash is distinct from p_request_hash)
    or (r.request_hash is null and r.user_content is distinct from p_content) then
    raise exception using errcode='PT409',message='Submission identity already used';
  end if;
  if exists(select 1 from public.chat_history_tombstones where id=r.thread_id) then
    raise exception using errcode='PT404',message='Conversation was permanently deleted';
  end if;
  page:=public.chat_history_load(r.thread_id,null,12);
  return jsonb_build_object('thread',page->'thread','runId',r.id,'assistantId',r.assistant_id,'duplicate',true,'forked',r.forked,'messages',page->'messages','olderCursor',page->'olderCursor');
end;
$$;

create or replace function public.chat_history_admit(p_thread_id text,p_run_id text,p_participant_id text,p_expected_revision integer,p_user jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare t public.chat_history_threads%rowtype; r public.chat_history_runs%rowtype; active public.chat_history_runs%rowtype;
  actual text:=p_thread_id; assistant text:=gen_random_uuid()::text; copied boolean:=false; page jsonb; expired boolean;
  request_hash text:=p_user->>'requestHash';
begin
  if p_user ? 'requestHash' and (jsonb_typeof(p_user->'requestHash') is distinct from 'string' or request_hash !~ '^[0-9a-f]{64}$') then
    raise exception using errcode='22023',message='Invalid submission hash';
  end if;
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
    if r.requested_thread_id is distinct from p_thread_id or r.participant_id is distinct from p_participant_id or r.user_id is distinct from p_user->>'id'
      or (r.request_hash is not null and r.request_hash is distinct from request_hash)
      or (r.request_hash is null and r.user_content is distinct from p_user->>'content') then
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
  insert into public.chat_history_runs(id,thread_id,requested_thread_id,participant_id,user_id,user_content,request_hash,assistant_id,status,lease_until,forked)
    values(p_run_id,actual,p_thread_id,p_participant_id,p_user->>'id',p_user->>'content',request_hash,assistant,'running',clock_timestamp()+interval '2 minutes',copied);
  insert into public.chat_history_messages(thread_id,seq,body) values
    (actual,t.next_seq,public.chat_history_safe_message(p_user||jsonb_build_object('role','user','actions','[]'::jsonb),t.next_seq,p_run_id)),
    (actual,t.next_seq+1,jsonb_build_object('id',assistant,'seq',t.next_seq+1,'runId',p_run_id,'role','assistant','content','','status','running','actions','[]'::jsonb));
  update public.chat_history_threads set next_seq=t.next_seq+2,revision=revision+1,active_run_id=p_run_id,latest_run_id=p_run_id,last_message_at=clock_timestamp() where id=actual;
  if t.heading_revision=0 then perform public.chat_history_enqueue(actual,'initial',true); end if;
  page:=public.chat_history_load(actual,null,12);
  return jsonb_build_object('thread',page->'thread','runId',p_run_id,'assistantId',assistant,'duplicate',false,'forked',copied,'messages',page->'messages','olderCursor',page->'olderCursor');
end;
$$;

revoke all on function public.mention_search(text,text,jsonb),public.mention_context_snapshot(),public.chat_history_utf16_length(text),
  public.chat_history_safe_parts(jsonb,text),public.chat_history_safe_message(jsonb,integer,text),
  public.chat_history_replay(text,text,text,text,text,text),public.chat_history_admit(text,text,text,integer,jsonb)
  from public,anon,authenticated;
grant execute on function public.mention_search(text,text,jsonb),public.mention_context_snapshot(),public.chat_history_utf16_length(text),
  public.chat_history_safe_parts(jsonb,text),public.chat_history_safe_message(jsonb,integer,text),
  public.chat_history_replay(text,text,text,text,text,text),public.chat_history_admit(text,text,text,integer,jsonb)
  to service_role;