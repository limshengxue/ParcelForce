-- Tag verification reads the same recovery inputs as the fleet page, without
-- initializing recovery_state or admitting any operational write.
create or replace function public.mention_context_snapshot()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'snapshot', public.demo_tools_snapshot(),
    'policies', coalesce((select jsonb_agg(to_jsonb(p) order by p.id) from public.policies p), '[]'::jsonb),
    'recovery', (select r.data from public.recovery_state r where r.id)
  );
$$;

revoke all on function public.mention_context_snapshot() from public, anon, authenticated;
grant execute on function public.mention_context_snapshot() to service_role;