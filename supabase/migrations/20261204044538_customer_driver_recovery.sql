-- Recovery writes are server-only. Public realtime exposes invalidation counters, never transcripts.
create table if not exists public.recovery_state (
  id boolean primary key default true check (id),
  data jsonb not null
);
create table if not exists public.recovery_requests (
  id uuid primary key,
  status text not null,
  participant_role text not null check (participant_role in ('customer','driver')),
  participant_id text not null,
  data jsonb not null,
  sequence bigint generated always as identity unique
);
create index if not exists recovery_requests_active_idx on public.recovery_requests(sequence desc)
  where status in ('interpreting','clarification','manual_review','ready');
create index if not exists recovery_requests_participant_idx on public.recovery_requests(participant_role,participant_id,sequence desc);
create table if not exists public.recovery_request_history (
  request_id uuid not null references public.recovery_requests(id) on delete cascade,
  version integer not null,
  data jsonb not null,
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(request_id,version)
);
create table if not exists public.recovery_messages (
  id uuid primary key,
  participant_role text not null,
  participant_id text not null,
  kind text not null,
  active boolean not null default false,
  data jsonb not null,
  sequence bigint generated always as identity unique
);
create index if not exists recovery_messages_participant_idx on public.recovery_messages(participant_role,participant_id,sequence desc);
create unique index if not exists recovery_messages_active_instruction_idx on public.recovery_messages(participant_id)
  where participant_role = 'driver' and kind = 'instruction' and active;
create table if not exists public.recovery_operations (
  id uuid primary key,
  fingerprint jsonb not null,
  receipt jsonb not null,
  created_at timestamptz not null default clock_timestamp()
);
create table if not exists public.recovery_outbox (
  id uuid primary key,
  operation_id uuid not null references public.recovery_operations(id),
  message jsonb not null,
  status text not null default 'pending' check (status in ('pending','failed','delivered')),
  error text,
  sequence bigint generated always as identity unique,
  unique(operation_id, id)
);
create index if not exists recovery_outbox_pending_idx on public.recovery_outbox(operation_id,sequence) where status <> 'delivered';
create index if not exists recovery_outbox_instruction_idx on public.recovery_outbox((message->'participant'->>'id'),sequence desc)
  where message->>'kind' = 'instruction';
create table if not exists public.recovery_task_history (
  id text primary key,
  data jsonb not null,
  recorded_at timestamptz not null default clock_timestamp()
);
create table if not exists public.recovery_updates (scope text primary key, revision bigint not null default 0);
insert into public.recovery_updates(scope) values ('state'),('requests') on conflict(scope) do nothing;
create index if not exists recovery_messages_request_idx on public.recovery_messages((data->>'requestId'),sequence desc)
  where kind in ('message','clarification');
alter table public.solution_actions drop constraint if exists solution_actions_action_type_check;
alter table public.solution_actions add constraint solution_actions_action_type_check
  check(action_type in ('no_action','resequenced','reassigned_driver','redirected_hub','unassigned','rescheduled'));
alter table public.delivery_issues drop constraint if exists delivery_issues_resolution_check;
alter table public.delivery_issues add constraint delivery_issues_resolution_check
  check(resolution in ('solution','incident_cleared','customer_requested_reschedule'));
create index if not exists recovery_requests_history_idx on public.recovery_requests(sequence desc)
  where status in ('approved','rejected','superseded');
update public.recovery_state set data=jsonb_set(data,'{initialDate}',data->'clock'->'date') where not data ? 'initialDate';
alter table public.route_plans add column if not exists route_tasks jsonb not null default '{}'::jsonb;

-- Preserve the exact raw snapshot contract while making every existing fleet CAS see recovery changes.
create or replace function public.demo_tools_snapshot()
returns jsonb language sql volatile security invoker set search_path = '' as $$
  select jsonb_build_object(
    'hubs',coalesce((select jsonb_agg(to_jsonb(h) order by h.id) from public.hubs h),'[]'::jsonb),
    'lanes',coalesce((select jsonb_agg(to_jsonb(l) order by l.id) from public.lanes l),'[]'::jsonb),
    'vehicles',coalesce((select jsonb_agg(to_jsonb(v) order by v.id) from public.vehicles v),'[]'::jsonb),
    'deliveries',coalesce((select jsonb_agg(to_jsonb(d) order by d.id) from public.deliveries d),'[]'::jsonb),
    'incidents',coalesce((select jsonb_agg(to_jsonb(i) order by i.id) from public.incident_log i where i.status='active'),'[]'::jsonb),
    'issues',coalesce((select jsonb_agg(to_jsonb(di) order by di.id) from public.delivery_issues di join public.incident_log i on i.id=di.incident_id where i.status='active'),'[]'::jsonb),
    'route',(select to_jsonb(r) from public.route_plans r order by r.created_at desc,r.id desc limit 1),
    'recoveryRevision',coalesce((select (data->>'revision')::integer from public.recovery_state where id),0)
  );
$$;

create or replace function public.recovery_bump(p_scope text) returns void
language sql volatile security invoker set search_path = '' as $$
  insert into public.recovery_updates(scope,revision) values(p_scope,1)
  on conflict(scope) do update set revision = public.recovery_updates.revision + 1;
$$;

create or replace function public.recovery_context() returns jsonb
language plpgsql volatile security invoker set search_path = '' as $$
declare s jsonb; f jsonb; p jsonb;
begin
  insert into public.recovery_state(id,data)
  select true,jsonb_build_object('revision',0,'initialDate',to_char(clock_timestamp() at time zone 'Asia/Kuala_Lumpur','YYYY-MM-DD'),'clock',jsonb_build_object(
    'date',to_char(clock_timestamp() at time zone 'Asia/Kuala_Lumpur','YYYY-MM-DD'),
    'minute',600,'timeZone','Asia/Kuala_Lumpur'),'schedules','[]'::jsonb,'availability','[]'::jsonb,
    'tasks','[]'::jsonb,'custody',coalesce((select jsonb_agg(jsonb_build_object(
      'deliveryId',d.id,'holderType',case when d.at_hub then 'hub' else 'vehicle' end,
      'holderId',case when d.at_hub then d.hub_id else d.vehicle_id end) order by d.id)
      from public.deliveries d),'[]'::jsonb))
  on conflict(id) do nothing;
  select data into s from public.recovery_state where id;
  select public.demo_tools_snapshot() into f;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.id),'[]'::jsonb) into p from public.policies x;
  return jsonb_build_object('fleet',f,'policies',p,'state',s);
end;
$$;

create or replace function public.recovery_operation(p_operation_id uuid,p_fingerprint jsonb) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare op public.recovery_operations%rowtype;
begin
  select * into op from public.recovery_operations where id=p_operation_id;
  if not found then return null; end if;
  if op.fingerprint is distinct from p_fingerprint then
    raise exception using errcode='PT409', message='Operation identity was already used for different input';
  end if;
  return op.receipt || '{"alreadyCompleted":true}'::jsonb;
end;
$$;

create or replace function public.recovery_requests_page(p_ids uuid[] default null,p_before text default null) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with settings as (
    select coalesce(p_before like 'history:%',false) or (p_before is null and not exists(
      select 1 from public.recovery_requests where status in ('interpreting','clarification','manual_review','ready'))) as history,
      case when p_before like 'active:%' then substring(p_before from 8)::bigint
        when p_before like 'history:%' then substring(p_before from 9)::bigint else null end as cursor
  ), page as (
    select r.* from public.recovery_requests r cross join settings s
    where (p_ids is not null and r.id=any(p_ids)) or (p_ids is null
      and (s.cursor is null or r.sequence<s.cursor)
      and (s.history and r.status in ('approved','rejected','superseded')
        or not s.history and r.status in ('interpreting','clarification','manual_review','ready')))
    order by r.sequence desc limit 51
  ), visible as (select * from page order by sequence desc limit 50)
  select jsonb_build_object('requests',coalesce((select jsonb_agg(data order by sequence desc) from visible),'[]'::jsonb),
    'nextCursor',case when p_ids is not null then null
      when (select count(*) from page)>50 then
        (case when (select history from settings) then 'history:' else 'active:' end)||(select min(sequence)::text from visible)
      when not (select history from settings) and exists(select 1 from public.recovery_requests where status in ('approved','rejected','superseded'))
        then 'history:9223372036854775807' else null end);
$$;

create or replace function public.recovery_messages_page(p_role text,p_participant text,p_before text default null) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with page as (
    select m.* from public.recovery_messages m where participant_role=p_role and participant_id=p_participant
      and (p_before is null or sequence<p_before::bigint) order by sequence desc limit 51
  ), visible as (select * from page order by sequence desc limit 50)
  select jsonb_build_object('messages',coalesce((select jsonb_agg(data order by sequence) from visible),'[]'::jsonb),
    'nextCursor',case when (select count(*) from page)>50 then (select min(sequence)::text from visible) else null end,
    'currentInstruction',(select data from public.recovery_messages where participant_role=p_role and participant_id=p_participant and kind='instruction' and active limit 1));
$$;

create or replace function public.recovery_save_request(p_request jsonb) returns void
language plpgsql volatile security invoker set search_path = '' as $$
begin
  insert into public.recovery_requests(id,status,participant_role,participant_id,data)
  values ((p_request->>'id')::uuid,p_request->>'status',p_request->'participant'->>'role',p_request->'participant'->>'id',p_request)
  on conflict(id) do update set status=excluded.status,data=excluded.data;
  insert into public.recovery_request_history(request_id,version,data)
  values((p_request->>'id')::uuid,(p_request->>'version')::integer,p_request);
  perform public.recovery_bump('requests');
  perform public.recovery_bump(p_request->'participant'->>'role'||':'||(p_request->'participant'->>'id'));
end;
$$;

create or replace function public.recovery_save_message(p_message jsonb) returns void
language plpgsql volatile security invoker set search_path = '' as $$
begin
  insert into public.recovery_messages(id,participant_role,participant_id,kind,active,data)
  values((p_message->>'id')::uuid,p_message->'participant'->>'role',p_message->'participant'->>'id',
    p_message->>'kind',coalesce((p_message->>'active')::boolean,false),p_message);
  perform public.recovery_bump(p_message->'participant'->>'role'||':'||(p_message->'participant'->>'id'));
end;
$$;

create or replace function public.recovery_commit(p_operation_id uuid,p_fingerprint jsonb,p_expected jsonb,p_payload jsonb) returns jsonb
language plpgsql volatile security invoker set search_path = '' as $$
declare prior jsonb; item jsonb; s jsonb; sol public.solutions%rowtype; receipt jsonb;
  stamp timestamptz := clock_timestamp();
begin
  set local lock_timeout='5s';
  lock table public.hubs,public.lanes,public.vehicles,public.deliveries,public.route_plans,
    public.incident_log,public.delivery_issues,public.policies,public.recovery_state,
    public.recovery_operations,public.recovery_messages,public.recovery_requests in share row exclusive mode;
  prior := public.recovery_operation(p_operation_id,p_fingerprint);
  if prior is not null then return prior; end if;
  if public.recovery_context() is distinct from p_expected then
    raise exception using errcode='40001',message='Shared fleet, policies, requests, clock or custody changed. Review a fresh proposal.';
  end if;
  if p_payload ? 'solution' then
    s := p_payload->'solution';
    insert into public.solutions(id,preset,weights,target_delivery_ids,options,recommended_option,agent_explanation,solver,
      user_choice,decided_at,j_baseline,j_chosen,sap_write_back,policies_applied,status)
    values(p_operation_id,s->>'preset',s->'weights',array(select jsonb_array_elements_text(s->'target_delivery_ids')),
      s->'options',s->>'recommended_option',s->>'agent_explanation',s->>'solver',s->>'user_choice',stamp,
      (s->>'j_baseline')::numeric,(s->>'j_chosen')::numeric,array(select jsonb_array_elements_text(s->'sap_write_back')),
      s->'policies_applied',s->>'status') returning * into sol;
    insert into public.solution_incidents(solution_id,incident_id)
      select sol.id,value::uuid from jsonb_array_elements_text(p_payload->'incidentIds');
    for item in select value from jsonb_array_elements(p_payload->'actions') loop
      insert into public.solution_actions(solution_id,delivery_id,action_type,from_vehicle_id,to_vehicle_id,from_hub_id,to_hub_id,
        stop_sequence,status_before,status_after,eta_before,eta_after,sap_log)
      values(sol.id,item->>'delivery_id',item->>'action_type',item->>'from_vehicle_id',item->>'to_vehicle_id',
        item->>'from_hub_id',item->>'to_hub_id',(item->>'stop_sequence')::integer,item->>'status_before',
        item->>'status_after',(item->>'eta_before')::numeric,(item->>'eta_after')::numeric,item->>'sap_log');
      update public.delivery_issues set solution_id=sol.id,
        status=case when item->>'status_after' in ('ok','scheduled') then 'resolved' else status end,
        resolution=case when item->>'status_after'='scheduled' then 'customer_requested_reschedule' when item->>'status_after'='ok' then 'solution' else resolution end,
        resolved_at=case when item->>'status_after' in ('ok','scheduled') then stamp else resolved_at end
        where delivery_id=item->>'delivery_id' and status='open'
          and incident_id in (select value::uuid from jsonb_array_elements_text(p_payload->'incidentIds'));
    end loop;
    for item in select value from jsonb_array_elements(p_payload->'deliveries') loop
      update public.deliveries set vehicle_id=item->>'vehicle_id',hub_id=item->>'hub_id',
        orig_vehicle_id=item->>'orig_vehicle_id',orig_hub_id=item->>'orig_hub_id',at_hub=(item->>'at_hub')::boolean,
        transfer_km=(item->>'transfer_km')::numeric,ready_min=(item->>'ready_min')::integer,updated_at=stamp
        where id=item->>'id';
    end loop;
    for item in select value from jsonb_array_elements(p_payload->'hubs') loop
      update public.hubs set load=(item->>'load')::numeric where id=item->>'id';
    end loop;
    insert into public.route_plans(solution_id,kind,plan,route_tasks) values(sol.id,'after_solution',p_payload->'plan',coalesce(p_payload->'routeTasks','{}'::jsonb));
    update public.incident_log i set status='resolved'
      where i.status='active' and i.id in(select value::uuid from jsonb_array_elements_text(p_payload->'incidentIds'))
        and not exists(select 1 from public.delivery_issues d where d.incident_id=i.id and d.status='open');
  end if;
  if p_payload ? 'vehiclePosition' then
    item:=p_payload->'vehiclePosition';
    update public.vehicles set lat=(item->>'lat')::double precision,lng=(item->>'lng')::double precision where id=item->>'id';
  end if;
  if p_payload ? 'custodyDeliveries' then
    for item in select value from jsonb_array_elements(p_payload->'custodyDeliveries') loop
      update public.deliveries set at_hub=(item->>'at_hub')::boolean,updated_at=stamp where id=item->>'id';
    end loop;
  end if;
  for item in select value from jsonb_array_elements(coalesce(p_payload->'requests','[]'::jsonb)) loop
    perform public.recovery_save_request(item);
  end loop;
  for item in select value from jsonb_array_elements(coalesce(p_payload->'messages','[]'::jsonb)) loop
    perform public.recovery_save_message(item);
  end loop;
  if p_payload ? 'ack' then
    update public.recovery_messages set data=jsonb_set(data,'{acknowledgedAt}',to_jsonb(stamp))
      where id=(p_payload->>'ack')::uuid and active and kind='instruction';
    if not found then raise exception using errcode='PT409',message='Instruction is no longer current'; end if;
  end if;
  for item in select value from jsonb_array_elements(coalesce(p_payload->'tasks','[]'::jsonb)) loop
    insert into public.recovery_task_history(id,data) values(item->>'id',item)
      on conflict(id) do update set data=excluded.data,recorded_at=stamp;
  end loop;
  if p_payload ? 'state' then
    update public.recovery_state set data=p_payload->'state' where id;
  else
    update public.recovery_state set data=jsonb_set(data,'{revision}',to_jsonb((data->>'revision')::integer+1)) where id;
  end if;
  receipt := coalesce(p_payload->'receipt','{}'::jsonb) || case when sol.id is null then '{}'::jsonb else jsonb_build_object('solutionId',sol.id) end;
  insert into public.recovery_operations(id,fingerprint,receipt) values(p_operation_id,p_fingerprint,receipt);
  for item in select value from jsonb_array_elements(coalesce(p_payload->'outbox','[]'::jsonb)) loop
    insert into public.recovery_outbox(id,operation_id,message) values((item->>'id')::uuid,p_operation_id,item);
    if item->>'kind'='instruction' then
      update public.recovery_messages set active=false,data=jsonb_set(data,'{active}','false'::jsonb)
        where participant_role='driver' and participant_id=item->'participant'->>'id' and kind='instruction' and active;
    end if;
  end loop;
  perform public.recovery_bump('state');
  return receipt || '{"alreadyCompleted":false}'::jsonb;
end;
$$;

-- Model work happens after the original inbound transaction; unrelated activity must not lose it.
create or replace function public.recovery_interpret(p_request jsonb,p_version integer,p_messages jsonb) returns void
language plpgsql volatile security invoker set search_path = '' as $$
declare current_request jsonb; item jsonb;
begin
  lock table public.hubs,public.lanes,public.vehicles,public.deliveries,public.route_plans,
    public.incident_log,public.delivery_issues,public.policies,public.recovery_state,public.recovery_requests
    in share row exclusive mode;
  select data into current_request from public.recovery_requests where id=(p_request->>'id')::uuid for update;
  if not found or current_request->>'status' <> 'interpreting' or (current_request->>'version')::integer <> p_version then return; end if;
  perform public.recovery_save_request(p_request);
  update public.recovery_messages set data=jsonb_set(data,'{language}',p_request->'language')
    where id=(select id from public.recovery_messages where data->>'requestId'=p_request->>'id'
      and kind='message' order by sequence desc limit 1);
  for item in select value from jsonb_array_elements(p_messages) loop perform public.recovery_save_message(item); end loop;
  update public.recovery_state set data=jsonb_set(data,'{revision}',to_jsonb((data->>'revision')::integer+1)) where id;
  perform public.recovery_bump('state');
end;
$$;

drop function if exists public.recovery_outbox_page(uuid);
create or replace function public.recovery_outbox_page(p_operation_id uuid,p_after bigint default null) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by sequence),'[]'::jsonb) from
    (select id,operation_id,message,status,sequence from public.recovery_outbox
      where operation_id=p_operation_id and status<>'delivered' and (p_after is null or sequence>p_after) order by sequence limit 50) x;
$$;
create or replace function public.recovery_notification_status() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('pending',count(*) filter(where status='pending'),'failed',count(*) filter(where status='failed'))
    from public.recovery_outbox where status<>'delivered';
$$;
create or replace function public.recovery_deliver(p_id uuid) returns void
language plpgsql volatile security invoker set search_path = '' as $$
declare work public.recovery_outbox%rowtype; m jsonb; current_version boolean;
begin
  lock table public.recovery_messages in share row exclusive mode;
  select * into work from public.recovery_outbox where id=p_id for update;
  if not found then raise exception using errcode='PT404',message='Outbound work not found'; end if;
  if work.status='delivered' then return; end if;
  m:=work.message;
  begin
    if m->>'kind'='instruction' then
      current_version := not exists(select 1 from public.recovery_outbox o where o.message->>'kind'='instruction'
        and o.message->'participant'->>'id'=m->'participant'->>'id' and o.sequence>work.sequence);
      if current_version then
        update public.recovery_messages set active=false,data=jsonb_set(data,'{active}','false'::jsonb)
          where participant_role='driver' and participant_id=m->'participant'->>'id' and kind='instruction' and active;
      end if;
      m:=jsonb_set(m,'{active}',to_jsonb(current_version));
    end if;
    perform public.recovery_save_message(m);
    update public.recovery_outbox set status='delivered',error=null where id=p_id;
  exception when others then
    update public.recovery_outbox set status='failed',error=left(sqlerrm,500) where id=p_id;
  end;
  perform public.recovery_bump('state');
end;
$$;

create or replace function public.recovery_open_clarification(p_role text,p_participant text) returns uuid
language sql stable security invoker set search_path = '' as $$
  select id from public.recovery_requests where participant_role=p_role and participant_id=p_participant
    and status='clarification' order by sequence desc limit 1;
$$;
create or replace function public.recovery_clarification_context(p_request_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(x.data->>'text' order by x.sequence),'[]'::jsonb) from
    (select data,sequence from public.recovery_messages where data->>'requestId'=p_request_id::text
      and kind in ('message','clarification') order by sequence desc limit 16) x;
$$;
create or replace function public.recovery_languages(p_participants jsonb) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_object_agg(x->>'role'||':'||(x->>'id'),coalesce(
    (select data->>'language' from public.recovery_requests where participant_role=x->>'role'
      and participant_id=x->>'id' order by sequence desc limit 1),'en')),'{}'::jsonb)
    from jsonb_array_elements(p_participants) x;
$$;
create or replace function public.recovery_retry_authorized(p_operation_id uuid) returns void
language plpgsql stable security invoker set search_path = '' as $$
begin
  if not exists(select 1 from public.recovery_operations where id=p_operation_id and receipt ? 'solutionId') then
    raise exception using errcode='PT404',message='Approved communication operation not found';
  end if;
end;
$$;

create or replace function public.recovery_active_instructions(p_vehicle_ids text[]) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(data order by participant_id),'[]'::jsonb) from public.recovery_messages
    where participant_role='driver' and participant_id=any(p_vehicle_ids) and kind='instruction' and active;
$$;

do $$
declare t text; f record;
begin
  foreach t in array array['recovery_state','recovery_requests','recovery_request_history','recovery_messages',
    'recovery_operations','recovery_outbox','recovery_task_history','recovery_updates'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on table public.%I from anon,authenticated',t);
    execute format('grant all on table public.%I to service_role',t);
  end loop;
  for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname like 'recovery_%' loop
    execute format('revoke all on function %s from public,anon,authenticated',f.signature);
    execute format('grant execute on function %s to service_role',f.signature);
  end loop;
end $$;
revoke all on sequence public.recovery_requests_sequence_seq,public.recovery_messages_sequence_seq,
  public.recovery_outbox_sequence_seq from public,anon,authenticated;
grant usage,select on sequence public.recovery_requests_sequence_seq,public.recovery_messages_sequence_seq,
  public.recovery_outbox_sequence_seq to service_role;
grant select on public.recovery_updates to anon,authenticated;
drop policy if exists "POC recovery invalidation metadata" on public.recovery_updates;
create policy "POC recovery invalidation metadata" on public.recovery_updates for select to anon,authenticated using(true);
do $$ begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime')
    and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='recovery_updates') then
    alter publication supabase_realtime add table public.recovery_updates;
  end if;
end $$;