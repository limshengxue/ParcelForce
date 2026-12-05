-- Shared admission and metadata only. Audio never enters persistence.
create table if not exists public.voice_requests (
  id bigint generated always as identity primary key,
  browser_id uuid not null,
  admitted_at timestamptz not null default clock_timestamp()
);
create index if not exists voice_requests_time_idx on public.voice_requests(admitted_at);
create index if not exists voice_requests_browser_time_idx on public.voice_requests(browser_id, admitted_at);

create table if not exists public.voice_sessions (
  id uuid primary key,
  browser_id uuid not null,
  context jsonb not null check (jsonb_typeof(context) = 'object' and octet_length(context::text) <= 24576),
  language text not null check (language in ('auto','en','ms','zh')),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  ended_at timestamptz,
  provider_call_id text,
  pending jsonb check (pending is null or (jsonb_typeof(pending) = 'object' and octet_length(pending::text) <= 131072)),
  running_item text,
  check (expires_at > created_at)
);
create index if not exists voice_sessions_expiry_idx on public.voice_sessions(expires_at);
create index if not exists voice_sessions_live_idx on public.voice_sessions(expires_at) where ended_at is null;

create table if not exists public.voice_turns (
  session_id uuid not null references public.voice_sessions(id) on delete cascade,
  item_id text not null check (length(item_id) between 1 and 200),
  fingerprint text not null,
  started_at timestamptz not null default clock_timestamp(),
  completed_at timestamptz,
  result jsonb check (result is null or octet_length(result::text) <= 1048576),
  primary key (session_id,item_id)
);
create index if not exists voice_turns_completed_idx on public.voice_turns(session_id,completed_at desc);

alter table public.voice_requests enable row level security;
alter table public.voice_sessions enable row level security;
alter table public.voice_turns enable row level security;
revoke all on public.voice_requests,public.voice_sessions,public.voice_turns from public,anon,authenticated;
grant all on public.voice_requests,public.voice_sessions,public.voice_turns to service_role;
revoke all on sequence public.voice_requests_id_seq from public,anon,authenticated;
grant usage,select on sequence public.voice_requests_id_seq to service_role;

create or replace function public.voice_session_json(p_row public.voice_sessions)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id',p_row.id,'context',p_row.context,'language',p_row.language,
    'expiresAt',p_row.expires_at,'providerCallId',p_row.provider_call_id
  )) || jsonb_build_object('pending',p_row.pending);
$$;

create or replace function public.voice_admit(
  p_browser uuid,p_live jsonb default null,p_session_ms integer default 900000,
  p_browser_limit integer default 10,p_global_limit integer default 60,p_concurrent integer default 3
) returns void language plpgsql security invoker set search_path = '' as $$
declare
  v_now timestamptz;
  v_context jsonb;
  v_screen text;
  v_participant text;
begin
  if p_browser is null or p_session_ms not between 1 and 900000
    or p_browser_limit not between 1 and 600 or p_global_limit not between 1 and 3600
    or p_concurrent not between 1 and 100 then
    raise sqlstate 'PT400' using message='Invalid voice admission limits.';
  end if;
  -- One short shared critical section: separate instances cannot both admit
  -- the final concurrent slot or the final rolling-window request.
  perform pg_advisory_xact_lock(74823905);
  v_now := clock_timestamp();
  delete from public.voice_requests where admitted_at <= v_now - interval '1 minute';
  -- Retain receipts for one hour beyond session expiry, bounded by admission.
  delete from public.voice_sessions where expires_at <= v_now - interval '1 hour';
  if (select count(*) from public.voice_requests where browser_id=p_browser) >= p_browser_limit then
    raise sqlstate 'PT429' using message='This browser has reached the voice request limit. Wait a minute or use text.';
  end if;
  if (select count(*) from public.voice_requests) >= p_global_limit then
    raise sqlstate 'PT429' using message='Voice is busy across the demo. Wait a minute or use text.';
  end if;
  if p_live is not null then
    if jsonb_typeof(p_live) <> 'object' or coalesce(p_live->>'language','') not in ('auto','en','ms','zh')
      or jsonb_typeof(p_live->'context') is distinct from 'object' then
      raise sqlstate 'PT400' using message='Invalid voice session context.';
    end if;
    v_context := p_live->'context';
    v_screen := v_context->>'screen';
    if v_screen='tower' then
      if coalesce(v_context->>'threadId','') !~ '^[A-Za-z0-9_-]{8,100}$' then
        raise sqlstate 'PT400' using message='Invalid Tower conversation.';
      end if;
      if exists(select 1 from public.chat_history_tombstones where id=v_context->>'threadId') then
        raise sqlstate 'PT410' using message='This Tower conversation was deleted. Start a new conversation.';
      end if;
    elsif v_screen in ('driver','customer') then
      v_participant := v_context->'participant'->>'id';
      if coalesce(v_context->'participant'->>'role','')<>v_screen
        or (v_screen='driver' and not exists(select 1 from public.vehicles where id=v_participant))
        or (v_screen='customer' and not exists(select 1 from public.deliveries where id=v_participant)) then
        raise sqlstate 'PT404' using message='The selected voice participant no longer exists.';
      end if;
      if v_context ? 'requestId' and not exists(
        select 1 from public.recovery_requests where id=(v_context->>'requestId')::uuid
          and participant_role=v_screen and participant_id=v_participant
      ) then
        raise sqlstate 'PT404' using message='The recovery request does not belong to this participant.';
      end if;
    else
      raise sqlstate 'PT400' using message='Unsupported voice screen.';
    end if;
    if (select count(*) from public.voice_sessions where ended_at is null and expires_at>v_now) >= p_concurrent then
      raise sqlstate 'PT429' using message='All live voice slots are in use. End another session, wait, or use text.';
    end if;
    insert into public.voice_sessions(id,browser_id,context,language,created_at,expires_at)
      values((p_live->>'id')::uuid,p_browser,v_context,p_live->>'language',v_now,v_now+p_session_ms*interval '1 millisecond');
  end if;
  insert into public.voice_requests(browser_id,admitted_at) values(p_browser,v_now);
end;
$$;

create or replace function public.voice_session(p_action text,p_id uuid,p_browser uuid,p_patch jsonb default '{}'::jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare v_row public.voice_sessions;
begin
  select * into v_row from public.voice_sessions where id=p_id and browser_id=p_browser for update;
  if not found then raise sqlstate 'PT404' using message='This voice session is not available to this browser.'; end if;
  if p_action='end' then
    update public.voice_sessions set ended_at=coalesce(ended_at,clock_timestamp()),pending=null
      where id=p_id returning * into v_row;
    -- Keep running/completed receipts so a lost response can still be checked.
    return public.voice_session_json(v_row);
  end if;
  if v_row.ended_at is not null or v_row.expires_at<=clock_timestamp() then
    raise sqlstate 'PT410' using message='This voice session ended. Start voice again explicitly.';
  end if;
  if p_action='get' then return public.voice_session_json(v_row); end if;
  if p_action<>'update' or jsonb_typeof(p_patch)<>'object'
    or exists(select 1 from jsonb_object_keys(p_patch) k where k not in ('providerCallId','pending')) then
    raise sqlstate 'PT400' using message='Invalid server voice session update.';
  end if;
  if p_patch ? 'providerCallId' then
    if coalesce(p_patch->>'providerCallId','') !~ '^[A-Za-z0-9_-]{1,200}$' then
      raise sqlstate 'PT400' using message='Invalid provider call identifier.';
    end if;
    if v_row.provider_call_id is not null and v_row.provider_call_id<>p_patch->>'providerCallId' then
      raise sqlstate 'PT409' using message='This voice session already has a provider call.';
    end if;
  end if;
  if p_patch ? 'pending' and p_patch->'pending'<>'null'::jsonb
    and (jsonb_typeof(p_patch->'pending')<>'object' or octet_length((p_patch->'pending')::text)>131072) then
    raise sqlstate 'PT413' using message='The voice read-back is too large.';
  end if;
  update public.voice_sessions set
    provider_call_id=case when p_patch ? 'providerCallId' then p_patch->>'providerCallId' else provider_call_id end,
    pending=case when p_patch ? 'pending' then nullif(p_patch->'pending','null'::jsonb) else pending end
    where id=p_id returning * into v_row;
  return public.voice_session_json(v_row);
end;
$$;

create or replace function public.voice_turn(
  p_action text,p_session uuid,p_browser uuid,p_item text,p_hash text default null,p_result jsonb default null
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_session public.voice_sessions;
  v_turn public.voice_turns;
  v_found boolean;
begin
  if p_item is null or length(p_item) not between 1 and 200 then
    raise sqlstate 'PT400' using message='Invalid voice turn identifier.';
  end if;
  select * into v_session from public.voice_sessions where id=p_session and browser_id=p_browser for update;
  if not found then raise sqlstate 'PT404' using message='This voice session is not available to this browser.'; end if;
  select * into v_turn from public.voice_turns where session_id=p_session and item_id=p_item;
  v_found := found;
  if p_action='read' then
    return case when v_session.expires_at>clock_timestamp()-interval '1 hour' and v_found and v_turn.completed_at is not null then v_turn.result else null end;
  end if;
  if p_action='finish' then
    if not v_found then raise sqlstate 'PT409' using message='This voice turn was not admitted.'; end if;
    if v_turn.completed_at is not null then return v_turn.result; end if;
    if jsonb_typeof(p_result) is distinct from 'object' or octet_length(p_result::text)>1048576 then
      raise sqlstate 'PT413' using message='The saved voice response is too large.';
    end if;
    if p_result ? 'pending' and p_result->'pending'<>'null'::jsonb
      and (jsonb_typeof(p_result->'pending')<>'object' or octet_length((p_result->'pending')::text)>131072) then
      raise sqlstate 'PT413' using message='The saved voice read-back is too large.';
    end if;
    update public.voice_turns set completed_at=clock_timestamp(),result=p_result where session_id=p_session and item_id=p_item;
    update public.voice_sessions set
      running_item=case when running_item=p_item then null else running_item end,
      pending=case when ended_at is null and expires_at>clock_timestamp() and p_result ? 'pending'
        then nullif(p_result->'pending','null'::jsonb) else pending end
      where id=p_session;
    -- Keep fingerprints for every admitted item. An evicted result must never
    -- become permission to repeat an old submission.
    update public.voice_turns set result=null where session_id=p_session and completed_at is not null and result is not null
      and item_id not in (select item_id from public.voice_turns where session_id=p_session and completed_at is not null order by completed_at desc,item_id limit 16);
    return p_result;
  end if;
  if p_action='abort' then
    if v_found and v_turn.completed_at is null then
      delete from public.voice_turns where session_id=p_session and item_id=p_item;
      update public.voice_sessions set running_item=null where id=p_session and running_item=p_item;
    end if;
    return null;
  end if;
  if p_action<>'begin' or p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then
    raise sqlstate 'PT400' using message='Invalid voice turn admission.';
  end if;
  if v_session.ended_at is not null or v_session.expires_at<=clock_timestamp() then
    raise sqlstate 'PT410' using message='This voice session ended. Start voice again explicitly.';
  end if;
  if v_found then
    if v_turn.fingerprint<>p_hash then raise sqlstate 'PT409' using message='This voice turn identifier was already used for different speech.'; end if;
    if v_turn.completed_at is not null then
      if v_turn.result is null then raise sqlstate 'PT409' using message='This old turn is already complete. Check the saved conversation instead of resubmitting.'; end if;
      return jsonb_build_object('replay',v_turn.result);
    end if;
    if v_turn.started_at>clock_timestamp()-interval '90 seconds' then
      raise sqlstate 'PT409' using message='This voice turn is still processing. Check its saved outcome before retrying.';
    end if;
    -- Only the identical stale turn may resume; deterministic application
    -- operation IDs reconcile any write made before its response was lost.
    update public.voice_turns set started_at=clock_timestamp() where session_id=p_session and item_id=p_item;
    update public.voice_sessions set running_item=p_item where id=p_session;
    return '{}'::jsonb;
  end if;
  if v_session.running_item is not null then raise sqlstate 'PT409' using message='Wait for the current voice turn or check its saved outcome.'; end if;
  if (select count(*) from public.voice_turns where session_id=p_session)>=256 then
    raise sqlstate 'PT429' using message='This voice conversation reached its turn limit. Start a new voice session.';
  end if;
  insert into public.voice_turns(session_id,item_id,fingerprint) values(p_session,p_item,p_hash);
  update public.voice_sessions set running_item=p_item where id=p_session;
  return '{}'::jsonb;
end;
$$;

revoke all on function public.voice_session_json(public.voice_sessions) from public,anon,authenticated;
revoke all on function public.voice_admit(uuid,jsonb,integer,integer,integer,integer) from public,anon,authenticated;
revoke all on function public.voice_session(text,uuid,uuid,jsonb) from public,anon,authenticated;
revoke all on function public.voice_turn(text,uuid,uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.voice_session_json(public.voice_sessions) to service_role;
grant execute on function public.voice_admit(uuid,jsonb,integer,integer,integer,integer) to service_role;
grant execute on function public.voice_session(text,uuid,uuid,jsonb) to service_role;
grant execute on function public.voice_turn(text,uuid,uuid,text,text,jsonb) to service_role;