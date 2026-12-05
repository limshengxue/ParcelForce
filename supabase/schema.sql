-- =====================================================================
-- R-Force Control Tower  |  Supabase project: ParcelLastSeenDB
-- Run once in: Supabase Dashboard > SQL Editor > New query > Run
-- Safe to re-run (idempotent). Order matters: master data -> logs -> solutions.
-- Writes are done by the Next.js server with the service-role key (bypasses RLS).
-- The browser (anon key) can only READ.
-- =====================================================================

-- ---------- A. MASTER DATA (seeded from the app: POST /api/admin/seed) ----------
create table if not exists public.hubs (
  id    text primary key,
  name  text not null,
  type  text not null check (type in ('hub','center')),
  lat   double precision not null,
  lng   double precision not null,
  load  numeric(4,2) not null default 0.5 check (load >= 0)   -- base load 0..1; incidents raise it in memory
);

create table if not exists public.lanes (
  id        text primary key,
  from_hub  text not null references public.hubs(id),
  to_hub    text not null references public.hubs(id)
);

create table if not exists public.vehicles (
  id            text primary key,
  plate         text not null,
  driver        text not null,
  model         text,
  hub_id        text not null references public.hubs(id),
  lat           double precision not null,
  lng           double precision not null,
  speed_factor  numeric(3,2) not null default 1 check (speed_factor > 0)  -- 1.3 = fast driver
);

create table if not exists public.deliveries (
  id               text primary key,                 -- e.g. DLV-48201
  label            text not null,                    -- tracking no.
  lat              double precision not null,
  lng              double precision not null,
  window_start     integer not null,                 -- minutes since midnight
  promise_end      integer not null,                 -- promised delivery time
  service_min      integer not null default 5,
  priority         smallint not null default 1 check (priority between 1 and 3),
  vehicle_id       text references public.vehicles(id),   -- current driver
  hub_id           text not null references public.hubs(id),  -- current hub
  at_hub           boolean not null default false,   -- still waiting at hub
  orig_vehicle_id  text references public.vehicles(id),
  orig_hub_id      text references public.hubs(id),
  transfer_km      numeric not null default 0,
  ready_min        integer,
  updated_at       timestamptz not null default now()
);
create index if not exists deliveries_vehicle_idx on public.deliveries(vehicle_id);

-- The incident "table": 3 concrete variants per category (mirrors src/config/simulation.ts)
create table if not exists public.incident_types (
  id          text primary key,                      -- BRK-1, TRF-2, FLD-3, HUB-1 ...
  category    text not null check (category in ('breakdown','traffic','flood','hub_down')),
  label       text not null,
  vehicle_id  text references public.vehicles(id),
  hub_id      text references public.hubs(id),
  load_boost  numeric(3,2),
  zone        jsonb                                  -- {kind, lat, lng, radiusKm, factor}
);

-- ---------- B. MUST-HAVE 1: INCIDENT LOG (one row every time an incident is simulated) ----------
create table if not exists public.incident_log (
  id               uuid primary key default gen_random_uuid(),
  incident_type_id text references public.incident_types(id),
  category         text not null check (category in ('breakdown','traffic','flood','hub_down')),
  label            text not null,
  params           jsonb not null default '{}'::jsonb,   -- snapshot: vehicleId, hubId, loadBoost, zone
  triggered_by     text not null default 'manual' check (triggered_by in ('manual','random','api')),
  session_id       text,                                 -- groups one demo run
  status           text not null default 'active' check (status in ('active','resolved','cleared')),
  triggered_at     timestamptz not null default now(),
  cleared_at       timestamptz
);
create index if not exists incident_log_status_idx on public.incident_log(status, triggered_at desc);

-- ---------- C. MUST-HAVE 3: SOLUTIONS (created when the dispatcher decides) ----------
create table if not exists public.solutions (
  id                    uuid primary key default gen_random_uuid(),   -- the unique solution ID
  created_at            timestamptz not null default now(),
  preset                text not null,                     -- balanced | speed | cost
  weights               jsonb not null,                    -- {w1,w2,w3,w4}
  target_delivery_ids   text[] not null default '{}',     -- deliveries the dispatcher asked to resolve
  options               jsonb not null,                    -- every option evaluated, with D/C/G/R scores
  recommended_option    text check (recommended_option in ('none','resequence','reassign','hub')),
  agent_explanation     text,                              -- agent recommendation explanation
  solver                text,                              -- ortools | fallback | mixed
  user_choice           text check (user_choice in ('none','resequence','reassign','hub')),  -- final decision
  followed_recommendation boolean generated always as (user_choice = recommended_option) stored,
  decided_by            text not null default 'dispatcher',
  decided_at            timestamptz,
  j_baseline            numeric,                           -- J of "do nothing"
  j_chosen              numeric,                           -- J of the chosen option
  saving                numeric generated always as (j_baseline - j_chosen) stored,
  sap_write_back        text[] not null default '{}',      -- log lines written to SAP (array)
  status                text not null default 'applied' check (status in ('proposed','applied','no_action'))
);
create index if not exists solutions_created_idx on public.solutions(created_at desc);

-- A solution can resolve several incidents (e.g. "Resolve all affected")
create table if not exists public.solution_incidents (
  solution_id  uuid not null references public.solutions(id) on delete cascade,
  incident_id  uuid not null references public.incident_log(id) on delete cascade,
  primary key (solution_id, incident_id)
);

-- ---------- D. MUST-HAVE 2: DELIVERY ISSUES (caused by a specific incident) ----------
create table if not exists public.delivery_issues (
  id            uuid primary key default gen_random_uuid(),
  incident_id   uuid not null references public.incident_log(id) on delete cascade,
  delivery_id   text not null references public.deliveries(id),
  issue_type    text not null check (issue_type in ('stranded','late')),   -- stranded = cannot be delivered
  severity      text not null check (severity in ('delayed','critical')),
  cause         text not null check (cause in ('vehicle_down','hub_down','traffic_slowdown','flood_slowdown')),
  vehicle_id    text,                                  -- driver at detection time
  eta_min       numeric,                               -- projected ETA (null when stranded)
  late_min      numeric not null default 0,
  promise_end   integer,
  detected_at   timestamptz not null default now(),
  status        text not null default 'open' check (status in ('open','resolved')),
  resolution    text check (resolution in ('solution','incident_cleared')),
  resolved_at   timestamptz,
  solution_id   uuid references public.solutions(id) on delete set null,   -- solution that acted on it
  unique (incident_id, delivery_id)
);
create index if not exists delivery_issues_open_idx on public.delivery_issues(delivery_id, status);

-- ---------- E. PERFORMED ACTION per affected delivery (the resolution) ----------
create table if not exists public.solution_actions (
  id              uuid primary key default gen_random_uuid(),
  solution_id     uuid not null references public.solutions(id) on delete cascade,
  delivery_id     text not null references public.deliveries(id),
  action_type     text not null check (action_type in ('no_action','resequenced','reassigned_driver','redirected_hub','unassigned')),
  from_vehicle_id text,
  to_vehicle_id   text,
  from_hub_id     text,
  to_hub_id       text,
  stop_sequence   integer,                            -- position in the new route
  status_before   text,                               -- ok | delayed | critical
  status_after    text,
  eta_before      numeric,
  eta_after       numeric,
  sap_log         text,                               -- the line written to SAP for this delivery (null if none)
  performed_at    timestamptz not null default now(),
  unique (solution_id, delivery_id)
);

-- ---------- F. ROUTE PLAN SNAPSHOTS (current plan = latest row) ----------
create table if not exists public.route_plans (
  id          uuid primary key default gen_random_uuid(),
  solution_id uuid references public.solutions(id) on delete set null,
  kind        text not null default 'after_solution' check (kind in ('initial','after_solution')),
  plan        jsonb not null,                         -- { vehicleId: [deliveryId, ...] }
  created_at  timestamptz not null default now()
);
create index if not exists route_plans_created_idx on public.route_plans(created_at desc);

-- ---------- G. AUDIT VIEW for the demo ----------
create or replace view public.v_incident_summary with (security_invoker = true) as
select i.id, i.incident_type_id, i.category, i.label, i.status, i.triggered_at, i.cleared_at,
       count(d.id)                                  as issues_total,
       count(d.id) filter (where d.status = 'open') as issues_open,
       (select count(*) from public.solution_incidents si where si.incident_id = i.id) as solutions
from public.incident_log i
left join public.delivery_issues d on d.incident_id = i.id
group by i.id;

-- ---------- H. SECURITY: RLS on, anon/authenticated may only SELECT ----------
do $$
declare t text;
begin
  foreach t in array array['hubs','lanes','vehicles','deliveries','incident_types','incident_log','solutions',
                           'solution_incidents','delivery_issues','solution_actions','route_plans'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "read all" on public.%I', t);
    execute format('create policy "read all" on public.%I for select to anon, authenticated using (true)', t);
  end loop;
end $$;

-- ---------- I. CAPACITY (added later; idempotent, also in migration_capacity.sql) ----------
alter table public.hubs           add column if not exists capacity_parcels integer not null default 20 check (capacity_parcels > 0);
alter table public.vehicles       add column if not exists capacity_parcels integer not null default 6  check (capacity_parcels > 0);
alter table public.deliveries     add column if not exists parcel_units     integer not null default 1  check (parcel_units > 0);
alter table public.incident_types add column if not exists capacity_factor  numeric(3,2) check (capacity_factor > 0 and capacity_factor <= 1);

-- ---------- J. POLICIES + AGENT AUDIT (added later; same as migration_agents.sql) ----------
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
