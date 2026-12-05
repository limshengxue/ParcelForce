-- Supabase's API sessions enforce safeupdate. Explicit filters authorize this confirmed full reset.
create or replace function public.recovery_reset_demo(p_operation_id uuid,p_revision integer,p_seed jsonb)
returns void language plpgsql volatile security invoker set search_path = '' as $$
declare current_revision integer; reset_fingerprint jsonb; prior jsonb; reset_date text;
begin
  set local lock_timeout='5s';
  lock table public.hubs,public.lanes,public.vehicles,public.deliveries,public.route_plans,
    public.incident_log,public.delivery_issues,public.policies,public.recovery_state,
    public.recovery_operations,public.recovery_messages,public.recovery_requests in share row exclusive mode;
  reset_fingerprint := jsonb_build_object('action','reset','operationId',p_operation_id,'revision',p_revision);
  prior := public.recovery_operation(p_operation_id,reset_fingerprint);
  if prior is not null then return; end if;
  select coalesce((public.recovery_context()->'state'->>'revision')::integer,0) into current_revision;
  if p_revision is not null and p_revision <> current_revision then
    raise exception using errcode='40001',message='Shared demo changed. Refresh before resetting.';
  end if;

  delete from public.recovery_outbox where true;
  delete from public.recovery_messages where true;
  delete from public.recovery_requests where true;
  delete from public.recovery_task_history where true;
  -- Keep reset receipts so retrying an old reset cannot erase a newer demo run.
  delete from public.recovery_operations where fingerprint->>'action' is distinct from 'reset';
  delete from public.solution_actions where true;
  delete from public.solution_incidents where true;
  delete from public.delivery_issues where true;
  delete from public.route_plans where true;
  delete from public.solutions where true;
  delete from public.incident_log where true;
  delete from public.agent_runs where true;
  delete from public.incident_types where true;
  delete from public.deliveries where true;
  delete from public.vehicles where true;
  delete from public.lanes where true;
  delete from public.hubs where true;

  insert into public.hubs select * from jsonb_populate_recordset(null::public.hubs,p_seed->'hubs');
  insert into public.lanes select * from jsonb_populate_recordset(null::public.lanes,p_seed->'lanes');
  insert into public.vehicles select * from jsonb_populate_recordset(null::public.vehicles,p_seed->'vehicles');
  insert into public.deliveries select * from jsonb_populate_recordset(null::public.deliveries,p_seed->'deliveries');
  insert into public.incident_types select * from jsonb_populate_recordset(null::public.incident_types,p_seed->'incidentTypes');
  insert into public.route_plans(kind,plan) values('initial',p_seed->'plan');

  reset_date := to_char(clock_timestamp() at time zone 'Asia/Kuala_Lumpur','YYYY-MM-DD');
  update public.recovery_state set data=jsonb_build_object(
    'revision',current_revision+1,'resetRevision',current_revision+1,'initialDate',reset_date,
    'clock',jsonb_build_object('date',reset_date,'minute',600,'timeZone','Asia/Kuala_Lumpur'),
    'schedules','[]'::jsonb,'availability','[]'::jsonb,'tasks','[]'::jsonb,
    'custody',coalesce((select jsonb_agg(jsonb_build_object(
      'deliveryId',d.id,'holderType',case when d.at_hub then 'hub' else 'vehicle' end,
      'holderId',case when d.at_hub then d.hub_id else d.vehicle_id end) order by d.id)
      from public.deliveries d),'[]'::jsonb)) where id;
  insert into public.recovery_operations(id,fingerprint,receipt) values(p_operation_id,reset_fingerprint,'{"reset":true}'::jsonb);
  perform public.recovery_bump('state');
  perform public.recovery_bump('requests');
end;
$$;
revoke all on function public.recovery_reset_demo(uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.recovery_reset_demo(uuid,integer,jsonb) to service_role;
notify pgrst, 'reload schema';