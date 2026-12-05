-- =====================================================================
-- Migration: policies (policy-as-text), agent_runs (multi-agent audit trail), solutions.policies_applied
-- Run once in Supabase SQL Editor. Idempotent. (Also appended to schema.sql.)
-- =====================================================================
create table if not exists public.policies (
  id          uuid primary key default gen_random_uuid(),
  text        text not null,                        -- the dispatcher's plain-language rule
  rules       jsonb not null,                       -- compiled, validated rules the optimizer enforces
  status      text not null default 'active' check (status in ('active','inactive')),
  compiled_by text,                                 -- LLM model name or 'offline parser'
  source      text,                                 -- llm | heuristic
  created_at  timestamptz not null default now()
);

create table if not exists public.agent_runs (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('policy_compile','tower_query','options','comms')),
  input       text,
  output      jsonb,
  trace       jsonb,                                -- [{agent, role, ms, ok, note}]
  model       text,
  created_at  timestamptz not null default now()
);
create index if not exists agent_runs_created_idx on public.agent_runs(created_at desc);

alter table public.solutions add column if not exists policies_applied jsonb not null default '[]'::jsonb;  -- rules in force when decided

do $$
declare t text;
begin
  foreach t in array array['policies','agent_runs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "read all" on public.%I', t);
    execute format('create policy "read all" on public.%I for select to anon, authenticated using (true)', t);
  end loop;
end $$;
