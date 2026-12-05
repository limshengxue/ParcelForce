-- Dynamic TomTom reports reuse incident_log.params; no reference/template rows are required.
create unique index if not exists incident_log_active_tomtom_source_uidx
  on public.incident_log ((params->>'sourceId'))
  where status = 'active' and params->>'source' = 'tomtom';

do $$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.incident_log'::regclass and conname = 'incident_log_tomtom_metadata_check') then
    alter table public.incident_log add constraint incident_log_tomtom_metadata_check check (
      params->>'source' is distinct from 'tomtom' or (
        incident_type_id is null and category in ('traffic', 'flood') and
        jsonb_typeof(params->'sourceId') = 'string' and length(params->>'sourceId') > 0 and
        params->'sourceData'->>'id' = params->>'sourceId' and
        jsonb_typeof(params->'sourceData'->'delaySeconds') = 'number' and
        (params->'sourceData'->>'delaySeconds')::numeric > 0 and
        jsonb_typeof(params->'zone'->'delayMin') = 'number' and
        (params->'zone'->>'delayMin')::numeric > 0
      ) is true
    );
  end if;
end $$;

-- One statement supplies a consistent raw snapshot, also used as the transaction's optimistic guard.
create or replace function public.demo_tools_snapshot()
returns jsonb language sql volatile security invoker set search_path = '' as $$
  select jsonb_build_object(
    'hubs', coalesce((select jsonb_agg(to_jsonb(h) order by h.id) from public.hubs h), '[]'::jsonb),
    'lanes', coalesce((select jsonb_agg(to_jsonb(l) order by l.id) from public.lanes l), '[]'::jsonb),
    'vehicles', coalesce((select jsonb_agg(to_jsonb(v) order by v.id) from public.vehicles v), '[]'::jsonb),
    'deliveries', coalesce((select jsonb_agg(to_jsonb(d) order by d.id) from public.deliveries d), '[]'::jsonb),
    'incidents', coalesce((select jsonb_agg(to_jsonb(i) order by i.id) from public.incident_log i where i.status = 'active'), '[]'::jsonb),
    'issues', coalesce((select jsonb_agg(to_jsonb(di) order by di.id) from public.delivery_issues di join public.incident_log i on i.id = di.incident_id where i.status = 'active'), '[]'::jsonb),
    'route', (select to_jsonb(r) from public.route_plans r order by r.created_at desc, r.id desc limit 1)
  );
$$;

create or replace function public.demo_tools_mutate(
  p_expected jsonb,
  p_inserts jsonb,
  p_updates jsonb,
  p_clear_ids uuid[]
) returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  item jsonb;
  issue jsonb;
  incident_uuid uuid;
  stamp timestamptz := clock_timestamp();
begin
  -- This also serializes against the pre-existing manual and Resolve DML paths.
  -- Locks live for this short transaction only; no external requests occur inside it.
  set local lock_timeout = '5s';
  lock table public.hubs, public.lanes, public.vehicles, public.deliveries,
    public.route_plans, public.incident_log, public.delivery_issues in share row exclusive mode;
  if p_expected is distinct from public.demo_tools_snapshot() then
    raise exception using errcode = '40001', message = 'Fleet snapshot changed';
  end if;
  if jsonb_typeof(p_inserts) is distinct from 'array' or jsonb_typeof(p_updates) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Invalid incident mutation';
  end if;
  if exists (
    select 1 from unnest(coalesce(p_clear_ids, '{}'::uuid[])) selected(id)
    left join public.incident_log i on i.id = selected.id
    where i.id is null or i.status <> 'active' or i.params->>'source' is distinct from 'tomtom'
  ) then
    raise exception using errcode = '40001', message = 'Clear scope changed';
  end if;

  update public.delivery_issues set status = 'resolved', resolution = 'incident_cleared', resolved_at = stamp
    where incident_id = any(coalesce(p_clear_ids, '{}'::uuid[])) and status = 'open';
  update public.incident_log set status = 'cleared', cleared_at = stamp
    where id = any(coalesce(p_clear_ids, '{}'::uuid[])) and status = 'active' and params->>'source' = 'tomtom';

  for item in select value from jsonb_array_elements(p_inserts) loop
    if item->'params'->>'source' is distinct from 'tomtom' then
      raise exception using errcode = '22023', message = 'Invalid incident source';
    end if;
    -- A unique violation rolls the entire operation back, including its issues.
    insert into public.incident_log (incident_type_id, category, label, params, triggered_by)
      values (null, item->>'category', item->>'label', item->'params', 'api') returning id into incident_uuid;
    for issue in select value from jsonb_array_elements(item->'issues') loop
      insert into public.delivery_issues (incident_id, delivery_id, issue_type, severity, cause, vehicle_id, eta_min, late_min, promise_end)
      values (incident_uuid, issue->>'delivery_id', issue->>'issue_type', issue->>'severity', issue->>'cause', issue->>'vehicle_id',
        (issue->>'eta_min')::numeric, (issue->>'late_min')::numeric, (issue->>'promise_end')::integer);
    end loop;
  end loop;

  for item in select value from jsonb_array_elements(p_updates) loop
    incident_uuid := (item->>'id')::uuid;
    if item->'params'->>'source' is distinct from 'tomtom' or not exists (
      select 1 from public.incident_log i where i.id = incident_uuid and i.status = 'active'
      and i.params->>'source' = 'tomtom' and i.params->>'sourceId' = item->'params'->>'sourceId'
    ) then
      raise exception using errcode = '40001', message = 'Refresh scope changed';
    end if;
    update public.incident_log set category = item->>'category', label = item->>'label', params = item->'params' where id = incident_uuid;
    update public.delivery_issues di set status = 'resolved', resolution = 'incident_cleared', resolved_at = stamp
      where di.incident_id = incident_uuid and di.status = 'open' and not exists (
        select 1 from jsonb_array_elements(item->'issues') q where q->>'delivery_id' = di.delivery_id
      );
    for issue in select value from jsonb_array_elements(item->'issues') loop
      insert into public.delivery_issues (incident_id, delivery_id, issue_type, severity, cause, vehicle_id, eta_min, late_min, promise_end)
      values (incident_uuid, issue->>'delivery_id', issue->>'issue_type', issue->>'severity', issue->>'cause', issue->>'vehicle_id',
        (issue->>'eta_min')::numeric, (issue->>'late_min')::numeric, (issue->>'promise_end')::integer)
      on conflict (incident_id, delivery_id) do update set
        issue_type = excluded.issue_type, severity = excluded.severity, cause = excluded.cause, vehicle_id = excluded.vehicle_id,
        eta_min = excluded.eta_min, late_min = excluded.late_min, promise_end = excluded.promise_end,
        status = 'open', resolution = null, resolved_at = null;
      -- solution_id is deliberately retained on re-opened issues, preserving the audit relationship.
    end loop;
  end loop;
  return public.demo_tools_snapshot();
end;
$$;

revoke all on function public.demo_tools_snapshot() from public, anon, authenticated;
revoke all on function public.demo_tools_mutate(jsonb, jsonb, jsonb, uuid[]) from public, anon, authenticated;
grant execute on function public.demo_tools_snapshot() to service_role;
grant execute on function public.demo_tools_mutate(jsonb, jsonb, jsonb, uuid[]) to service_role;
notify pgrst, 'reload schema';
