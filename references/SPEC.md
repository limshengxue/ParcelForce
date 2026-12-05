# R-Force: project specification and handoff

**Purpose of this file:** a complete handoff. A fresh AI session (Claude, ChatGPT or similar) or a new developer should be able to read this file and continue the work without the original conversation. It contains no secrets. Companion docs: `README.md` (judge-facing), `docs/BUSINESS_LOGIC.md` (formula and scenario results), `docs/USER_MANUAL.md` (demo flow).

**How to use it with an AI tool:** paste the whole file (or attach it), then the "Resume prompt" in section 17, then your request. Ask the tool to read the code before changing anything.

---

## 1. Project in one paragraph

R-Force is a hackathon prototype (SEA OpenAI Hackathon, Theme 2: AI-Native Products & Operations) of an **autonomous multi-agent layer that sits outside SAP** for Shopee/SPX-style e-commerce logistics. It simulates disruption (truck breakdown, traffic jam, flood, hub outage), detects which deliveries are hurt, compares corrective options (do nothing, re-sequence, re-assign, hub redirect) with a transparent cost formula and Google OR-Tools, lets dispatchers steer it in plain language (policy as text, Ask the tower), and writes the approved fix back to SAP (mocked) with a full audit trail in Supabase. Pitch hook: *"turn SAP from a reactive system of record into an autonomous, self-healing system of action."* Builder: GWJ (full-stack developer, Malaysia, works on Windows with PowerShell).

## 2. Problem statement (source context from the builder)

1. **SAP SCM is passive, not reactive.** It automates end-to-end supply-chain processes but lacks reactive remediation for the unexpected: lost parcels, floods, sorting-hub delays, slow status sync, mishandled parcels from address typos.
2. **No operational context.** SAP works in an isolated environment; it should be fed live on-the-ground and human-provided data (weather, flood and road conditions) that cause delays.
3. **The blind spot.** SAP EWM/TM handles normal fulfilment well but struggles with real-time, unstructured anomalies (a flash flood delaying a hub, a courier strike, thousands of addresses failing geocoding). It registers a generic "Delayed" hours or days late via slow IDoc/API batch syncs. Operators reroute, refund or find alternative 3PLs manually after SLA breaches. SAP understands fields (status `DEL-V02`) not context (social reports of regional flooding, driver chat about a dead linehaul truck).
4. **Target flow:** `[Shopee/SPX network data: API telemetry, webhooks, external anomaly signals] → [ELA: autonomous multi-agent layer: evaluates context, predicts delays, decides corrective actions] → [SAP S/4HANA core: triggers automated BAPI rerouting or carrier swap]`.
5. **AI-native vision:** AI drives the data flow instead of being a side-car dashboard. Example (NOT built): when an order has an ambiguous or un-geocodable address, an embedded LLM agent parses it, queries historical successful deliveries in the area, corrects the address metadata in the SAP Outbound Delivery document, and updates the Shopee shipping label before the picker touches the box.
6. **Impact targets (not measured):** reduce last-mile delivery failure by ~25%, cut manual exception resolution from hours to seconds, proactively protect seller ratings.

### Hackathon themes
- **Theme 1: Autonomous & Adaptive AI.** "Can you trust the agent to run autonomously, and does it get better the more it runs?"
- **Theme 2 (chosen): AI-Native Products & Operations.** "What can users or businesses now do that wasn't realistically possible before?" Answers in this build: policy as text, Ask the tower (what-if and special requests over a formula-based optimizer), multilingual customer notices. Theme 1 elements present: guardrails and audit. Not built: earned-autonomy ladder, learning loop.

## 3. Status

### Built and working
- Fleet oversight (3D globe `react-globe.gl` / 2D Leaflet), KPIs, hub and driver load, delivery list with status, info popups (ⓘ) everywhere.
- Randomized incident simulator: 4 categories × 3 variants = 12 rows (`INCIDENT_CATALOG`), each click rolls one (never repeats the active one), plus Random incident and Clear all.
- Impact detection per delivery ID (`detectIssues`: status before vs after the incident), persisted.
- Engine: formula J, statuses, capacity (drivers, hubs), time model, options generation, policy rules.
- Solvers: OR-Tools (Python FastAPI service) and a TypeScript greedy fallback with the same cost model.
- Agents: Policy, Planner + Narrator (Ask the tower), Solver, Critic, Recommender, Comms; each with an offline fallback; number-grounding guardrail.
- UI: `/fleet`, `/routes` (resolve, policies strip, one-off special request, critic, trace, comms, SAP log), `/tower` (crew, policy as text, Ask the tower).
- Supabase persistence (schema, seed, RLS, server-side writes, audit trail); mock-data mode without Supabase.
- Diagnostics endpoints (solver, LLM, database).

### Not built (designed or discussed)
- Evidence verification panel (cross-check an incident against social posts and driver reports, explainable confidence score).
- Live signals (Open-Meteo, MET Malaysia via data.gov.my, traffic), driver-contingency inputs.
- Address-fix agent (SAP Outbound Delivery correction).
- Earned-autonomy ladder, shadow mode, learning loop.
- Real SAP API integration (write-back is a logged mock).
- History/audit page in the UI (data is in Supabase; `/api/history` exists).
- Fallback LLM model (try a second named model on failure).

### Verification status
- **Verified by the AI in a sandbox:** TypeScript type-check passes; the engine, solvers, policies and agents were exercised across all 12 incident rows, presets and policy cases against the real OR-Tools service; all SQL (schema, migrations, seed) ran on a real embedded Postgres; the DML payloads generated by the app were inserted into Postgres with all constraints passing; agents ran against a local mock OpenAI-compatible server (success, 401, timeout, empty content, reasoning-model behaviour, invalid JSON, ungrounded numbers).
- **Verified by the builder in their environment:** the app runs; OR-Tools service online; `/api/llm-status?test=1` succeeded with OpenRouter (`openrouter/free` router, an `nvidia/…:free` model answered); `/api/db-status` reported tables existing; Policy and Tower endpoints were called.
- **Not verified:** real Supabase writes through `supabase-js` with the new `sb_publishable_` / `sb_secret_` keys end to end after seeding; quality of real-LLM policy compilation and narration; globe rendering under all browsers; any production deployment.

## 4. Tech stack

| Layer | Choice |
|---|---|
| Frontend | Next.js 14.2.15 (App Router), React 18, TypeScript, `react-globe.gl`, `react-leaflet` 4 + Leaflet (OpenStreetMap tiles), plain CSS (`src/app/globals.css`), no Tailwind |
| Server | Next.js route handlers (`src/app/api/**`) |
| Engine | TypeScript, pure functions (`src/modules/routing/engine`) |
| Optimizer | Python 3.10+, FastAPI, `ortools`, uvicorn (`services/optimizer`) |
| Data | Supabase Postgres via `@supabase/supabase-js` (anon/publishable key in the browser, read-only via RLS; secret key on the server for writes) |
| LLM | Any OpenAI-compatible `/chat/completions` endpoint, via `fetch` (tested: OpenRouter); no SDK |
| Tooling | `tsx` for scripts, `npm run seed:sql` regenerates `supabase/seed.sql` |

## 5. Repository map

```
.env.example                 all environment variables (documented)
README.md                    judge-facing overview
SPEC.md                      this handoff
docs/BUSINESS_LOGIC.md       formula, scenarios, measured results
docs/USER_MANUAL.md          setup, demo script, troubleshooting, Q&A
scripts/generate-seed-sql.ts generates supabase/seed.sql from mock seed + incident table
supabase/schema.sql          full idempotent schema (+ capacity + agent tables appended), RLS
supabase/seed.sql            generated seed (hubs, lanes, vehicles, deliveries, incident types, initial plan)
supabase/migration_capacity.sql   capacity columns (already inside schema.sql)
supabase/migration_agents.sql     policies, agent_runs, solutions.policies_applied (already inside schema.sql)
services/optimizer/          FastAPI + OR-Tools (main.py, solver.py, requirements.txt)
src/config/simulation.ts     EVERY simulated variable (see section 7)
src/lib/mock/seed.ts         deterministic mock fleet (hubs, vehicles, deliveries, plan)
src/lib/supabase/            client.ts (browser, nullable), server.ts (secret key), repo.ts (reads), db.ts (all DML), mappers.ts (row <-> model)
src/shared/                  types.ts, db-types.ts, geo.ts, store/ControlTower.tsx (global state + actions), components (Nav, InfoButton), hooks
src/modules/fleet/           GlobeView, LeafletView, FleetDashboard
src/modules/routing/engine/  model.ts, solver.ts, options.ts, policy.ts, explain.ts (+ chat()), issues.ts, apply.ts, solutionPayload.ts
src/modules/routing/components/ ResolveWorkspace, RouteMap, infoContent (all ⓘ texts)
src/modules/agents/          policyAgent, towerAgent, towerTools, criticAgent, commsAgent, llmJson, ground, trace + components (TowerWorkspace, AgentTrace, RuleChips)
src/app/                     pages: /fleet /routes /tower (/ redirects to /fleet); api routes (section 10)
```

## 6. Domain model (`src/shared/types.ts`)

- `Hub {id, name, type, lat, lng, capacity, capacityNow?, load, down?}`; `load` is the share of capacity in use (can exceed 1). `capacityNow` is set in the effective state (incidents).
- `Vehicle {id, plate, driver, model, hubId, lat, lng, speedFactor, capacity, broken?}`.
- `Delivery {id, label, lat, lng, windowStart, promiseEnd, serviceMin, priority 1|2|3, units, vehicleId, hubId, atHub, origVehicleId, origHubId, transferKm?, readyMin?}`. Times are minutes since midnight. `orig*` are the assignments the R term compares against; they are reset to current values when a decision is applied.
- `Incident {id (= category), type, templateId?, logId?, label, vehicleId?, hubId?, zone?, loadBoost?, capacityFactor?}`; `Zone {kind, lat, lng, radiusKm, factor}`.
- `FleetState {nowMin, hubs, lanes, vehicles, deliveries, plan (vehicleId -> ordered delivery ids), incidents}`.
- `Weights {w1..w4}`; `Score {D,C,G,R (weighted), total, raw, onTime, failed, n, peakDriver, peakHub, perDelivery}`; `Option {id: none|resequence|reassign|hub, title, note, plan, deliveries, score, changes, savings, solver, violations}`.
- `PolicyRule` (8 types, section 9), `Policy {id, text, rules, active, compiledBy}`, `AgentStep {agent, role, ms, ok, note}`.

## 7. Configuration of simulated variables (`src/config/simulation.ts`)

1. `CLOCK.nowMin = 600` (10:00).
2. `TRAVEL`: speed 30 km/h, detour 1.3.
3. `COST_PARAMS`: late RM 2/min, failure cap RM 60, per km RM 0.8, G RM 10/parcel, reassign RM 8 (hub change 2×).
4. `PRESETS`: balanced 1/1/1/1; speed 2.5/1/1/0.5; cost 0.7/2/1/1.5 (w1..w4).
5. `HUB_RULES`: congestion starts at load 0.7 with range 0.3, cap 2, down factor 3; `stuckLoad` 0.75; `altMaxLoad` 0.85; `altMaxKm` 80; `hubMaxProjectedLoad` 1.0; transfer 50 km/h; transfer km at 0.5 of the per-km rate.
6. `STATUS_RULES`: critical if late > 30 min (or priority-3 late); hub amber at 0.75, red at 0.9; `minSavingRM` 1.
7. `INCIDENT_CATEGORIES` (4 buttons) and 8. `INCIDENT_CATALOG` (12 rows): BRK-1..3 (V-KLG-1, V-PNG-1, V-JHB-1), TRF-1..3 (Shah Alam ×2.2 r12, Penang ×2.0 r12, Johor ×2.5 r10), FLD-1..3 (Klang cap ×0.5, Penang ×0.55, Kuantan ×0.58; zones with factors 3.0 to 3.5), HUB-1..3 (Shah Alam, Klang, Seremban). Helpers `pickTemplate`, `toIncident`.
9. Capacity: `HUB_CAPACITY` (12 to 30), `VEHICLE_CAPACITY` (Ford Transit 6, Isuzu NPR 8), `BULKY` (every 7th parcel = 2 units).

Seed data (`src/lib/mock/seed.ts`, deterministic): 10 hubs (KLG, KLG2, PNG, IPH, JHB, KTN, KTE, KCH, BKI, SBN), 9 lanes, 15 vehicles (ids `V-<HUB>-<n>`, e.g. `V-KLG-1`; every 5th has speedFactor 1.3), 60 deliveries (4 per vehicle, ids `DLV-48201...`; every 5th priority 3, every 3rd priority 2; the last two per vehicle are `atHub`; promise = free-flow ETA + 45 min, +20 for priority 3).

## 8. Business logic

Full detail and measured results are in `docs/BUSINESS_LOGIC.md`. Implementation notes:

- **`effective(state)` (model.ts):** applies incidents to a copy: `broken` vehicles, `down` hubs, flood `capacityFactor` (usable capacity × factor, load / factor), zones.
- **`evaluate(state, eff, plan, weights, ids?, boost?)`:** simulates each vehicle's route from its position at `nowMin`: leg time = km / (30 × speedFactor) × max zone factor; ETA = max(arrival, windowStart, readyMin); late = ETA − promise. Stranded cases (broken vehicle, or `atHub` at a down hub) and parcels not in any plan count as failed (D at the cap). Per counted parcel: `D += min(late × 2, 60) × priority × boost`; `C += km × 0.8 + transferKm × 0.8 × 0.5`; `G += 10 × congestion(projected hub load)` if `atHub`; `R += 8` if driver ≠ original, `+16` if hub ≠ original. **Projected hub load** = `eff.load + (units redirected in − out) / capacityNow`. Returns weighted parts, `raw` (unweighted sum), on-time/failed counts, `peakDriver`, `peakHub`.
- **`derive(state)`:** statuses for deliveries (`ok`, `delayed`, `critical`), vehicles (`active|idle|delayed|down`) and hubs, plus `score` under Balanced.
- **`generateOptions(state, targets, weights, solve, rules)` (options.ts):**
  1. effective weights/boost/excluded drivers/capacity scale from rules;
  2. scope = hubs of the target deliveries; scope vehicles = vehicles at those hubs; `S0` = deliveries on those vehicles (plus targets);
  3. if a target hub is down or ≥ 0.75 load and hub redirects are allowed, pick the nearest alternative hub (not down, load < 0.85, within 80 km, projected load ≤ 1.0 after receiving the moved parcels), and include that hub's own deliveries in the scored set;
  4. `Do nothing` = evaluate the current plan;
  5. options: **resequence** (solver with `locked = true`: parcels may only go to their original driver, except parcels of a broken driver), **reassign** (free), **hub** (moved parcels get new `hubId`, `transferKm`, `readyMin`; pool = scope + alternative hub vehicles);
  6. `violationsOf` checks hard rules per option; **recommended** = lowest J among options with no violations, if savings ≥ RM 1, else `none`.
- **`buildProblem` (solver.ts):** nodes = vehicle starts + stops + open ends; matrices `km` and per-vehicle `time` (includes service time, zone factors); `earliest`, `due` (relative to now), `priority` (× boost), `prev` (original driver index), `allowed` (per stop vehicle indices), `capacity` (× cap scale), `demand` (units), weights `wKm = w2·0.8`, `wLate = w1·2`, `wFail = w1·60`, `wMove = w4·8`, `locked`.
- **OR-Tools model (`services/optimizer/solver.py`):** per-vehicle arc cost = `wKm·km + wMove` when the stop leaves its original driver; time dimension with per-vehicle transit callbacks; soft upper bound at `due` with coefficient `wLate·priority`; disjunction penalty `wFail·priority` (stop may be dropped); capacity dimension; `VehicleVar(idx).RemoveValues(...)` for `allowed`/`locked`; PATH_CHEAPEST_ARC + GUIDED_LOCAL_SEARCH, 2 s. Note: `SetAllowedVehiclesForIndex` is broken in this Python wrapper, hence `RemoveValues`.
- **Greedy fallback (`greedy` in solver.ts):** parcels by due time; best vehicle by `wKm·km + lateness·wLate·priority + move penalty`; respects capacity and allowed drivers; drops a parcel if lateness cost ≥ failure penalty.
- **`solve(problem)`:** POSTs to `OPTIMIZER_URL/optimize` (8 s timeout) and falls back to greedy, recording `solver` and `error` on each option (shown in the UI badge).
- **Costs are computed once in TypeScript** (`evaluate`); the Python service only builds routes.

## 9. Policy rules (`src/modules/routing/engine/policy.ts`)

`weight {term D|C|G|R, multiplier 0-10}`, `priority_boost {priority, multiplier 1-10}`, `forbid_move {priority? | deliveryIds?}`, `exclude_vehicle {vehicleIds}`, `min_speed_for_priority {priority, minSpeedFactor 1-2}`, `max_driver_load {value 0.3-1}`, `forbid_hub_redirect`, `max_moves {value 0-50}`. `validateRules` drops anything else with a message. `describeRule` gives the plain-English echo shown as "Understood as". `effectiveWeights`, `boostOf`, `excludedVehicles`, `capScaleOf`, `hubAllowed`, `allowedFor`, `violationsOf` apply them. `forbid_move` exempts parcels whose driver is down.

## 10. Agents and LLM layer

- **`chat()` (`engine/explain.ts`):** OpenAI-compatible call. Budget = visible tokens × `LLM_MAX_TOKENS_MULT` (default 4, cap 8000). For OpenRouter it sends `reasoning: {effort: LLM_REASONING_EFFORT (default low)}` and `HTTP-Referer` / `X-OpenRouter-Title`. Empty content with `finish_reason=length` triggers a retry with a doubled budget and `minimal` effort; a provider error mentioning reasoning triggers a retry without it; `<think>` blocks are stripped. Errors are human-readable and surfaced in the UI. `llmConfig()` reads `LLM_*` (and `OPENROUTER_API_KEY`/`OPENROUTER_MODEL` aliases).
- **`chatJson` (`agents/llmJson.ts`):** extracts the first JSON object, validates with a caller-supplied validator, retries once with the error fed back.
- **`ground.ts`:** `groundCheck(text, allowedNumbers)`: numbers ≤ 10 are free, IDs ignored, other numbers must appear (±1) in the data given to the model. Used for the explanation, Critic review and tower narration; on failure a deterministic text replaces the LLM text.
- **Policy agent (`policyAgent.ts`):** system prompt defines the 8 rule types; output validated; `heuristicCompile` is the offline parser (common phrasings such as "don't use V-XXX-n", "never move priority 3", "keep priority 3 with their drivers", "speed first", "max N moves", "no hub redirect").
- **Ask the tower (`towerAgent.ts`, `towerTools.ts`):** Planner (LLM → JSON plan, ≤ 4 steps, tool whitelist) → executor (read-only tools: `state_summary`, `list_deliveries`, `explain_delivery`, `what_if`, `resolve`) → Narrator (LLM, grounded) → optional suggestion (`resolve` hand-off with one-off rules, or `incident` template to simulate). `what_if` runs on a copy of the state; nothing is applied. Heuristic planner when no LLM.
- **Solver agent:** `generateOptions` + OR-Tools (no LLM).
- **Critic (`criticAgent.ts`):** deterministic flags (policy rejections, driver/hub ≥ 95%, unserved parcels, > 8 changes, marginal saving, fallback solver, policies in force) plus an optional LLM review; memoized.
- **Recommender (`explain()`):** template or LLM, grounded, mentions policies.
- **Comms (`commsAgent.ts`):** SMS drafts in `en`/`ms`/`zh` with template fallback; drafts only.
- **`/api/options` pipeline:** Solver agent → (Recommender ∥ Critic) → response `{options, recommendedId, ids, explanation, explanationMeta, critic, trace}`; `agent_runs` is written best-effort.

## 11. API reference (all under `src/app/api`)

| Route | Method | Purpose |
|---|---|---|
| `/options` | POST `{state, targets, weights, rules}` | Multi-agent resolve pipeline (above) |
| `/agents/policy` | POST `{text, vehicles, hubs}` | Compile text to rules (preview only) → `{rules, echo, warnings, notes, source, model, error, trace}` |
| `/agents/tower` | POST `{question, state, rules}` | Ask the tower → `{answer, grounded, source, model, error, intent, unsupported, steps, trace, suggestion}` |
| `/agents/comms` | POST `{items, language, category}` | Customer notice drafts |
| `/incidents` | POST / PATCH | Log an incident + delivery issues (re-roll closes the previous); PATCH `{ids}` clears |
| `/solutions` | POST `SolutionPayload` | Record a decision (solution, incidents link, per-delivery actions, SAP lines, state updates) |
| `/policies` | POST / PATCH / DELETE | Save, enable/disable, delete a policy |
| `/history` | GET | Recent incidents (view) and solutions |
| `/admin/seed` | POST `[?reset=1]` | Upsert master data and incident table; reset wipes logs and solutions; `x-admin-key` if `ADMIN_KEY` set |
| `/db-status`, `/llm-status[?test=1]`, `/solver-status` | GET | Diagnostics (never return keys) |

All write routes return `{persisted: false}` when Supabase is not configured.

## 12. Database (Supabase project `ParcelLastSeenDB`)

Run order: `supabase/schema.sql` (idempotent; includes capacity and agent tables and RLS) → `supabase/seed.sql`. Older databases: `migration_capacity.sql`, `migration_agents.sql`, then re-run the seed (it resets deliveries). Truncate-all (before reseeding): `truncate table public.solution_actions, public.solution_incidents, public.delivery_issues, public.route_plans, public.solutions, public.incident_log, public.incident_types, public.deliveries, public.vehicles, public.lanes, public.hubs restart identity cascade;`

| Table | Notes |
|---|---|
| `hubs`, `lanes`, `vehicles`, `deliveries` | Master data. Columns: `capacity_parcels` (hubs, vehicles), `parcel_units` (deliveries), `speed_factor`, `orig_*` |
| `incident_types` | The 12-row incident table; `capacity_factor`, `load_boost`, `zone jsonb` |
| `incident_log` | One row per simulated incident (`params jsonb`, `triggered_by`, `session_id`, status active/resolved/cleared) |
| `delivery_issues` | Deliveries broken by an incident (FK `incident_log`, `issue_type` stranded/late, `severity`, `cause`, status open/resolved, `solution_id`) |
| `solutions` | Decision record: `options jsonb`, `recommended_option`, `agent_explanation`, `user_choice`, `followed_recommendation` and `saving` (generated), `sap_write_back text[]`, `policies_applied jsonb` |
| `solution_incidents`, `solution_actions` | Link to incidents; performed action per affected delivery |
| `route_plans` | Plan snapshots; latest = current plan |
| `policies` | Plain text + compiled rules + status |
| `agent_runs` | Audit of agent runs (kind, input, output, trace, model) |
| `v_incident_summary` (view) | Incidents with issue counts |

RLS is enabled on every table with a `select` policy for `anon, authenticated`; all writes use the server-side secret key. Supabase's new key names are accepted: `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (or legacy `..._ANON_KEY`) and `SUPABASE_SECRET_KEY` (or legacy `SUPABASE_SERVICE_ROLE_KEY`). Writes are sequential, not one transaction (`recordSolution` orders them to limit damage; strict atomicity would need a Postgres function via `rpc`).

## 13. State flow (client)

`ControlTower` store (`src/shared/store/ControlTower.tsx`) loads everything through `repo` (read-only), holds `FleetState`, policies and one-off rules, and exposes `inject`, `injectTemplate`, `injectRandom`, `clear`, `apply`, `addPolicy`, `togglePolicy`, `removePolicy`, `setOneOff`. On inject it computes issues locally (`detectIssues`) and POSTs to `/api/incidents`. `apply` calls `applyOption` (updates plan, deliveries' `orig*`, hub loads), builds the solution payload (`buildSolutionPayload`: actions, SAP lines, changed deliveries/hubs, policies) and POSTs to `/api/solutions`. If Supabase is configured but empty, the store falls back to mock data, shows a banner with a **Seed database now** button, and sends no writes.

## 14. Environment variables (`.env.example`)

`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `ADMIN_KEY`, `OPTIMIZER_URL` (use `http://127.0.0.1:8000`), `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL`, `LLM_TIMEOUT_MS` (15000), `LLM_REASONING_EFFORT` (low), `LLM_MAX_TOKENS_MULT` (4), `APP_URL`. Never commit `.env.local`. NEXT_PUBLIC variables are inlined at start-up: restart `npm run dev` after changes.

## 15. Commands

```powershell
npm install
npm run dev                         # app
npm run seed:sql                    # regenerate supabase/seed.sql from TS sources
npx tsc --noEmit                    # type-check (currently passes)
cd services\optimizer; pip install -r requirements.txt; python -m uvicorn main:app --port 8000
Invoke-RestMethod -Method Post -Uri "http://localhost:3000/api/admin/seed?reset=1"
```

## 16. Decisions, gotchas and lessons learned

**Design decisions**
- Formula and solver decide; LLMs interpret, explain and draft. All LLM output is validated or grounded.
- One place for cost: TypeScript `evaluate`; the Python service only builds routes (consistent scoring across solvers).
- Simulated variables live in one file (`src/config/simulation.ts`); the seed SQL is generated from code.
- All writes are server-side; the browser is read-only (RLS).
- J is a weighted score; show **Real cost RM** for cross-preset comparison.
- Hub load is calculated from capacity and redirected parcels so redirecting has a congestion cost.
- Incidents are randomized from a table of 3 variants per category; re-click re-rolls.
- Policies are structured rules (not free-form code) so enforcement is deterministic.

**Gotchas encountered**
- Windows: `localhost` can resolve to IPv6; use `127.0.0.1` for the optimizer.
- `.env.local` must be in the project root; `NEXT_PUBLIC_*` needs a dev-server restart.
- Leaflet crashed (`_leaflet_pos`) when a map unmounted during a zoom animation; animations are disabled on both maps.
- OR-Tools `SetAllowedVehiclesForIndex` fails in the Python wrapper; use `VehicleVar().RemoveValues`.
- Reasoning models can return empty text (budget spent thinking); `openrouter/free` is a router that may pick such a model. Prefer a specific non-reasoning model.
- Supabase "publishable/secret" keys replace "anon/service_role"; the app accepts both names.
- `postgres_changes`/Realtime is not used. `seed.sql` re-runs reset deliveries to initial values.
- `generateOptions` scope changes the scored set, so "Do nothing" J can differ slightly across runs with different options.

**Known modeling limitations** (see `docs/BUSINESS_LOGIC.md` section 9): failure cost equals the lateness cap so the solver may abandon hopeless parcels (visible as "failed"); 2 s heuristic solver; straight-line × 1.3 geography; static incident window; simulation-unit capacities; a re-sequence option with many "failed" parcels can show a lower J than doing nothing (TRF-1) without being recommended.

## 17. Backlog and design notes (priority order)

1. **Fix failure-vs-lateness modeling:** make the failure penalty larger than the lateness cap so late delivery always beats abandoning.
2. **Evidence verification panel** (designed): panel under the dashboard cross-checking an incident with driver reports/social posts. Confidence is a deterministic formula (source reliability, recency decay ~30 min half-life, proximity, independence, stance), shown as a breakdown; fleet telemetry (own vehicles' measured speeds) is the strongest evidence and needs no LLM. The LLM is used only to extract structure from multilingual text (BM/EN/ZH/Manglish), classify stance (supports/denies/question/past), resolve landmarks, and summarize. Gate decisions on confidence and scale slowdown by confidence (expected delay). Demo with a scripted feed labelled "Scripted evidence", including tricky posts. New tables: evidence linked to `incident_log`, plus confidence and verdict columns.
3. **Live signals** (designed): Open-Meteo (free for non-commercial use; flood API is coarse river-discharge data, a regional indicator only), MET Malaysia open API via data.gov.my (forecast, warnings), traffic (paid or partner-restricted; derive from weather and time for MVP), X API (pay-per-use; prefer a curated/replayed feed for demos). Common signal record (source, type, area, severity, confidence, validity window), translation layer to model effects, human gate for low-confidence signals, replay mode for deterministic demos.
4. **Address-fix agent** (pitch feature): parse ambiguous addresses, consult historical successful deliveries, correct SAP Outbound Delivery metadata, refresh the label. Needs a data source and SAP API design.
5. **Autonomy ladder and learning loop (Theme 1):** graduated autonomy earned from track record (accept rate, savings) with blast-radius limits, reversible actions, kill switch; learning of slowdown factors, source reliability, dispatcher preferences; shadow mode and backtesting; learning curve over simulated episodes (disclose synthetic ground truth).
6. Fallback LLM model; history/audit page; atomic `recordSolution` via Postgres function; real SAP API adapter; driver-contingency inputs (availability windows, no-go areas); time-bucketed travel times.

## 18. Working agreements (how the builder likes to work)

- Concise, code-first answers; step-by-step instructions for anything run on their machine (Windows/PowerShell).
- For this proof of concept: skip exhaustive testing, but verify core logic and be honest about what was and was not tested.
- Add ⓘ info popups for anything confusing; keep existing UI and extend it.
- No fabricated claims: targets are targets, simulated is simulated; label offline fallbacks in the UI.
- Never paste secrets into chat or docs.

## 19. Resume prompt (paste into a fresh session)

> You are continuing development of **R-Force**, a Next.js 14 + TypeScript + OR-Tools (FastAPI) + Supabase hackathon prototype described in the attached `SPEC.md` (read `README.md`, `docs/BUSINESS_LOGIC.md` and `docs/USER_MANUAL.md` if needed). First read the relevant source files before changing anything. Keep these rules: all simulated variables stay in `src/config/simulation.ts`; costs are computed only in `src/modules/routing/engine/model.ts` (`evaluate`); LLMs interpret and explain but never decide routes, and their output must be validated or number-checked; browser access to Supabase is read-only, writes go through `src/lib/supabase/db.ts` on the server; every agent keeps an offline fallback and the UI labels it. After changes run `npx tsc --noEmit`. The builder is on Windows/PowerShell and prefers concise, step-by-step answers. My request: **[describe the next task]**.
