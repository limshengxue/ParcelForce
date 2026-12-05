-- Conversation-only writes reuse server-only recovery history and operation receipts.
-- They invalidate this participant's history, never a planning/global revision.
create or replace function public.recovery_save_exchange(p_operation_id uuid,p_fingerprint jsonb,p_messages jsonb)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare prior jsonb; inbound jsonb; outbound jsonb; participant_role text; participant_id text;
begin
  set local lock_timeout='5s';
  perform pg_advisory_xact_lock(hashtextextended(p_operation_id::text,0));
  prior := public.recovery_operation(p_operation_id,p_fingerprint);
  if prior is not null then return prior; end if;
  if p_fingerprint is null or jsonb_typeof(p_messages) is distinct from 'array' or jsonb_array_length(p_messages) <> 2 then
    raise exception using errcode='22023',message='A conversation exchange requires exactly two messages';
  end if;
  inbound := p_messages->0; outbound := p_messages->1;
  participant_role := inbound->'participant'->>'role'; participant_id := inbound->'participant'->>'id';
  if participant_role is null or participant_role not in ('customer','driver') or participant_id is null
    or outbound->'participant' is distinct from inbound->'participant'
    or inbound->>'kind' is distinct from 'question' or inbound->>'direction' is distinct from 'inbound'
    or outbound->>'kind' is distinct from 'answer' or outbound->>'direction' is distinct from 'outbound'
    or length(btrim(coalesce(inbound->>'text',''))) not between 1 and 4000
    or length(btrim(coalesce(outbound->>'text',''))) not between 1 and 48000
    or inbound->>'language' is null or inbound->>'language' not in ('en','ms','zh')
    or outbound->>'language' is distinct from inbound->>'language'
    or inbound ?| array['requestId','planRevision','active','acknowledgedAt','stops','removedDeliveryIds']
    or outbound ?| array['requestId','planRevision','active','acknowledgedAt','stops','removedDeliveryIds'] then
    raise exception using errcode='22023',message='Invalid conversation-only message';
  end if;
  if (participant_role='customer' and not exists(select 1 from public.deliveries where id=participant_id))
    or (participant_role='driver' and not exists(select 1 from public.vehicles where id=participant_id)) then
    raise exception using errcode='PT404',message='Selected participant no longer exists';
  end if;
  perform public.recovery_save_message(inbound);
  perform public.recovery_save_message(outbound);
  insert into public.recovery_operations(id,fingerprint,receipt)
    values(p_operation_id,p_fingerprint,'{"conversation":true}'::jsonb);
  return '{"conversation":true,"alreadyCompleted":false}'::jsonb;
end;
$$;

-- Bounded history of this identity only; conversational answers are not facts.
create or replace function public.recovery_participant_facts(p_role text,p_participant text)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'messages',coalesce((select jsonb_agg(x.data order by x.active desc,x.sequence desc) from (
      select m.data,m.active,m.sequence from public.recovery_messages m
      where m.participant_role=p_role and m.participant_id=p_participant
        and m.kind in ('notice','instruction','outcome')
      order by m.active desc,m.sequence desc limit 8
    ) x),'[]'::jsonb),
    'requests',coalesce((select jsonb_agg(x.data order by x.sequence desc) from (
      select r.data,r.sequence from public.recovery_requests r
      where r.participant_role=p_role and r.participant_id=p_participant
      order by r.sequence desc limit 8
    ) x),'[]'::jsonb)
  );
$$;
revoke all on function public.recovery_save_exchange(uuid,jsonb,jsonb),public.recovery_participant_facts(text,text) from public,anon,authenticated;
grant execute on function public.recovery_save_exchange(uuid,jsonb,jsonb),public.recovery_participant_facts(text,text) to service_role;