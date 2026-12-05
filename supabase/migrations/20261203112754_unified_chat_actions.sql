-- Confirm only an explicit, server-validated chat action. No conversation storage.
create or replace function public.confirm_chat_action(
  p_action_id uuid,
  p_expected_fleet jsonb,
  p_expected_policies jsonb,
  p_policy jsonb,
  p_incident jsonb,
  p_clear_ids uuid[]
) returns jsonb
language plpgsql volatile security invoker set search_path = '' as $$
declare
  saved_policy public.policies%rowtype;
  saved_incident public.incident_log%rowtype;
  current_policies jsonb;
  issue jsonb;
  stamp timestamptz := clock_timestamp();
begin
  if (p_policy is null) = (p_incident is null) then
    raise exception using errcode = '22023', message = 'Confirm exactly one action';
  end if;
  set local lock_timeout = '5s';
  lock table public.hubs, public.lanes, public.vehicles, public.deliveries,
    public.route_plans, public.incident_log, public.delivery_issues, public.policies
    in share row exclusive mode;

  -- The action UUID is its durable receipt. A retry never repeats its mutation.
  if p_policy is not null then
    select * into saved_policy from public.policies where id = p_action_id;
    if found then
      return jsonb_build_object('policy', to_jsonb(saved_policy), 'incidentId', null, 'alreadyCompleted', true);
    end if;
  else
    select * into saved_incident from public.incident_log where id = p_action_id;
    if found then
      return jsonb_build_object('policy', null, 'incidentId', saved_incident.id, 'alreadyCompleted', true);
    end if;
  end if;

  select coalesce(jsonb_agg(to_jsonb(p) order by p.id), '[]'::jsonb)
    into current_policies from public.policies p;
  if p_expected_fleet is distinct from public.demo_tools_snapshot()
    or p_expected_policies is distinct from current_policies then
    raise exception using errcode = '40001', message = 'Preview context changed';
  end if;

  if p_policy is not null then
    if jsonb_typeof(p_policy->'rules') is distinct from 'array' then
      raise exception using errcode = '22023', message = 'Invalid compiled policy';
    end if;
    if jsonb_array_length(p_policy->'rules') = 0 or nullif(p_policy->>'text', '') is null then
      raise exception using errcode = '22023', message = 'Empty policy';
    end if;
    insert into public.policies (id, text, rules, status, compiled_by, source)
      values (p_action_id, p_policy->>'text', p_policy->'rules', 'active', p_policy->>'compiled_by', 'llm')
      returning * into saved_policy;
    return jsonb_build_object('policy', to_jsonb(saved_policy), 'incidentId', null, 'alreadyCompleted', false);
  end if;

  if p_incident->'params'->>'source' = 'tomtom'
    or p_incident->>'category' not in ('breakdown', 'traffic', 'flood', 'hub_down')
    or jsonb_typeof(p_incident->'issues') is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Invalid manual simulation';
  end if;
  if exists (
    select 1 from unnest(coalesce(p_clear_ids, '{}'::uuid[])) selected(id)
    left join public.incident_log i on i.id = selected.id
    where i.id is null or i.status <> 'active'
      or i.category <> p_incident->>'category' or i.params->>'source' = 'tomtom'
  ) then
    raise exception using errcode = '40001', message = 'Manual simulation scope changed';
  end if;
  update public.delivery_issues set status = 'resolved', resolution = 'incident_cleared', resolved_at = stamp
    where incident_id = any(coalesce(p_clear_ids, '{}'::uuid[])) and status = 'open';
  update public.incident_log set status = 'cleared', cleared_at = stamp
    where id = any(coalesce(p_clear_ids, '{}'::uuid[]));
  insert into public.incident_log (id, category, label, params, triggered_by, session_id)
    values (p_action_id, p_incident->>'category', p_incident->>'label', p_incident->'params', 'api', p_incident->>'session_id')
    returning * into saved_incident;
  for issue in select value from jsonb_array_elements(p_incident->'issues') loop
    insert into public.delivery_issues
      (incident_id, delivery_id, issue_type, severity, cause, vehicle_id, eta_min, late_min, promise_end)
      values (saved_incident.id, issue->>'delivery_id', issue->>'issue_type', issue->>'severity',
        issue->>'cause', issue->>'vehicle_id', (issue->>'eta_min')::numeric,
        (issue->>'late_min')::numeric, (issue->>'promise_end')::integer);
  end loop;
  return jsonb_build_object('policy', null, 'incidentId', saved_incident.id, 'alreadyCompleted', false);
end;
$$;

revoke all on function public.confirm_chat_action(uuid, jsonb, jsonb, jsonb, jsonb, uuid[]) from public, anon, authenticated;
grant execute on function public.confirm_chat_action(uuid, jsonb, jsonb, jsonb, jsonb, uuid[]) to service_role;