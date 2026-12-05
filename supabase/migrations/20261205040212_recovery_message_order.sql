-- Preserve the saved exchange order even when multiple messages share a timestamp.
create or replace function public.recovery_messages_page(p_role text,p_participant text,p_before text default null) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with page as (
    select m.* from public.recovery_messages m where participant_role=p_role and participant_id=p_participant
      and (p_before is null or sequence<p_before::bigint) order by sequence desc limit 51
  ), visible as (select * from page order by sequence desc limit 50)
  select jsonb_build_object(
    'messages',coalesce((select jsonb_agg(data || jsonb_build_object('sequence',sequence) order by sequence) from visible),'[]'::jsonb),
    'nextCursor',case when (select count(*) from page)>50 then (select min(sequence)::text from visible) else null end,
    'currentInstruction',(select data || jsonb_build_object('sequence',sequence) from public.recovery_messages
      where participant_role=p_role and participant_id=p_participant and kind='instruction' and active limit 1));
$$;
revoke all on function public.recovery_messages_page(text,text,text) from public,anon,authenticated;
grant execute on function public.recovery_messages_page(text,text,text) to service_role;