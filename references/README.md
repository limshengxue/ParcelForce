# R-Force: a self-healing action layer for SAP logistics

> **Turning SAP from a reactive system of record into an autonomous, self-healing system of action.**

Built for the **SEA OpenAI Hackathon** · Theme: **AI-Native Products & Operations**

R-Force is a working prototype of an **autonomous multi-agent layer that sits outside SAP**. It senses real-world disruption (truck breakdowns, traffic jams, floods, hub outages), works out *which deliveries are hurt*, compares corrective actions with a transparent cost formula and Google OR-Tools, lets dispatchers steer it in **plain language**, and writes the approved fix back through SAP APIs.

> This is a hackathon prototype running on **simulated data**. Names such as SAP, Shopee and SPX are used for context only; the project is not affiliated with or endorsed by them.

**Docs:** [Business logic and results](docs/BUSINESS_LOGIC.md) · [Demo user manual](docs/USER_MANUAL.md) · [Handoff spec](SPEC.md)

---

## 1. The problem

SAP S/4HANA (EWM/TM) runs fulfilment smoothly when everything goes to plan. When the real world interferes, it is **passive**.

| Gap | What happens today |
|---|---|
| **Reactive exception management** | A flash flood delays a sorting hub, a truck breaks down, hundreds of addresses fail geocoding. SAP registers a generic "Delayed" status hours later, after slow IDoc/API batch syncs. A human then manually reroutes, refunds, or finds another carrier, *after* the SLA is already breached. |
| **No operational context** | SAP understands data fields (status `DEL-V02`) but not context: weather, flood and road conditions, social posts, driver chat saying a linehaul truck has died. SAP works in an isolated environment, with no live on-the-ground or human-fed data. |

The result: higher last-mile failure rates, slow manual exception handling, and seller ratings that suffer from disruptions nobody could have prevented, only handled faster.

## 2. Objective

1. **Close the blind spot:** detect disruption and the exact deliveries it hurts, in seconds rather than hours.
2. **Decide, don't just report:** compare corrective actions (do nothing, re-sequence, re-assign, redirect via another hub) on one transparent cost scale, and recommend the best.
3. **Keep humans in control, with less effort:** dispatchers set policy and ask questions in plain language; the system enforces them, explains itself, and never acts without approval.
4. **Act on SAP:** write the approved correction back through SAP APIs and keep a full audit trail.

**Impact targets we are designing toward** (targets, **not measured** in this prototype): reduce last-mile delivery failures by about 25%, bring manual exception resolution from hours to seconds, and proactively protect merchant seller ratings.

## 3. The solution: ELA, an autonomous multi-agent layer outside SAP

```mermaid
flowchart LR
  subgraph IN["Signals"]
    S1["Incidents: truck breakdown, traffic jam, flood, hub outage (simulated today)"]
    S2["Live feeds: weather, driver and social reports (roadmap)"]
  end
  subgraph ELA["ELA: multi-agent layer outside SAP"]
    PA["Policy agent: plain-text rules to constraints"]
    TA["Planner and Narrator agents: Ask the tower"]
    SA["Solver agent: formula J and OR-Tools"]
    CA["Critic agent: policy and risk review"]
    RA["Recommender agent: explains the choice"]
    MA["Comms agent: customer notices EN, BM, ZH"]
  end
  HU["Dispatcher approves"]
  SAP["SAP S/4HANA EWM and TM (mock write-back today)"]
  DB[("Supabase: audit trail")]
  S1 --> SA
  S2 -.-> SA
  PA -->|constraints| SA
  TA -->|read-only tools| SA
  SA --> CA --> RA --> HU
  HU --> SAP
  HU --> MA
  HU --> DB
```

**The design rule: the LLM reads and explains; the formula decides.** Routing and costs are deterministic and auditable. LLMs handle what code cannot: understanding free-text rules and questions, phrasing explanations, and writing customer notices in several languages.

### What is new (the AI-native part)

- **Policy as text.** A dispatcher writes *"Never move priority-3 parcels unless their driver is down"*. The Policy agent compiles it into validated constraints that the optimizer enforces; options that break the rule are rejected and cannot be approved.
- **Ask the tower.** *"What if the Klang hub goes offline?"* or *"Resolve all affected but don't use V-KLG-3"*. A Planner agent picks read-only tools, the formula engine and OR-Tools compute, and a Narrator agent explains with numbers checked against the data.
- **Special requests on top of the optimizer.** One-off plain-language constraints reshape a single resolve without touching the formula.
- **Multilingual comms.** Draft customer delay notices in English, Bahasa Malaysia and Chinese from the approved plan.
- **Vision (not built yet): the address-fix agent.** When an order has an ambiguous or un-geocodable address, an embedded LLM agent parses it, checks historical successful deliveries in the area, corrects the Outbound Delivery in SAP, and refreshes the shipping label before the picker touches the box.

### Built today vs roadmap

| Capability | Status |
|---|---|
| Live fleet oversight: 3D globe / 2D map, KPIs, hub and driver load, per-delivery status | Built |
| Randomized incident simulator (12 rows: breakdown, traffic, flood, hub outage) | Built |
| Impact detection per delivery ID, persisted with the incident | Built |
| Formula J = w1·D + w2·C + w3·G + w4·R with capacity limits, OR-Tools VRPTW + fallback solver | Built |
| Policy as text, one-off special requests, Ask the tower, Critic, Recommender, Comms agents | Built |
| Human approval, mock SAP write-back log, Supabase audit trail | Built |
| Live weather, flood, traffic feeds; social and driver report verification with confidence score | Designed, not built |
| Address-fix agent writing to the SAP Outbound Delivery | Designed, not built |
| Real SAP BAPI/API calls | Mocked |
| Earned-autonomy ladder and learning loop | Proposed |

## 4. Business logic in brief

Every candidate fix is scored on one scale, **J** (lower is better):

```
J = w1·D + w2·C + w3·G + w4·R
```

| Term | Meaning | How it is computed |
|---|---|---|
| **D** | Expected SLA delay penalty | minutes late × RM 2 × parcel priority (1 to 3), capped at RM 60 × priority; a stranded or unserved parcel counts as the cap |
| **C** | Transportation cost | road km × RM 0.8 (hub-to-hub transfers at half rate) |
| **G** | Hub congestion penalty | RM 10 per parcel still at a hub × congestion (0 below 70% load, 1 at 100%, 3 if the hub is down) |
| **R** | Operational change cost | RM 8 per parcel moved to another driver, RM 16 per parcel moved to another hub |

The weights `w1..w4` come from a dispatcher preset (Balanced, Speed-first, Cost-saver). **J is a priority-weighted score, not money**; the unweighted sum is shown as *Real cost RM*.

**The four options**

| Option | What it does | Fixes |
|---|---|---|
| **Do nothing** | Keeps the plan and lets the incident play out (the baseline) | Nothing |
| **Re-sequence** | Working drivers keep their own parcels; only the broken truck's parcels are redistributed; stop order is optimized | Light disruptions |
| **Re-assign** | OR-Tools may also rebalance parcels between working drivers when the saving beats the change cost | Jams, floods, breakdowns |
| **Hub redirect** | Moves parcels waiting at a down or congested hub to a nearby healthy hub, then re-plans | Hub outages |

**Decision rule:** recommend the lowest-J option that obeys every active policy and beats *Do nothing* by at least RM 1; otherwise recommend holding.

### Results on the seeded demo (OR-Tools, Balanced preset)

| ID | Incident | Deliveries affected | Do nothing (J) | Best fix | Best fix (J) | On time, before → after |
|---|---|---|---|---|---|---|
| BRK-1 | Truck V-KLG-1 broke down on the Federal Highway (Shah Alam) | 4 | 446 | Re-assign drivers | 192 | 16/20 → 20/20 |
| BRK-2 | Truck V-PNG-1 engine failure near the Penang Bridge | 4 | 399 | Re-sequence only | 224 | 4/8 → 5/8 |
| BRK-3 | Truck V-JHB-1 broke down on the Skudai Highway (Johor Bahru) | 4 | 462 | Re-sequence only | 234 | 4/8 → 5/8 |
| TRF-1 | Heavy traffic on the Federal Highway around Shah Alam | 9 | 928 | Re-assign drivers | 202 | 11/20 → 20/20 |
| TRF-2 | Rush-hour jam around the Penang Bridge | 3 | 303 | Re-assign drivers | 109 | 5/8 → 7/8 |
| TRF-3 | Causeway and Tebrau Highway congestion in Johor Bahru | 6 | 532 | Re-assign drivers | 167 | 2/8 → 6/8 |
| FLD-1 | Flash flood in Klang, hub access road under water | 16 | 1445 | Re-assign drivers | 612 | 8/24 → 15/24 |
| FLD-2 | Flash flood around Bayan Lepas (Penang) | 6 | 753 | Re-assign drivers | 431 | 2/8 → 3/8 |
| FLD-3 | Flash flood around Kuantan, hub backing up | 4 | 295 | Re-sequence only | 207 | 0/4 → 3/4 |
| HUB-1 | SPX Shah Alam Mega Hub offline (power failure) | 6 | 750 | Redirect via SPX Klang Hub | 283 | 14/20 → 20/20 |
| HUB-2 | SPX Klang Hub offline (sorting system outage) | 4 | 499 | Redirect via SPX Shah Alam Mega Hub | 314 | 16/20 → 20/20 |
| HUB-3 | SPX Seremban Hub offline (evacuation) | 2 | 314 | Redirect via SPX Shah Alam Mega Hub | 268 | 14/16 → 16/16 |

What the numbers show:

- **Truck breakdown:** doing nothing strands the truck's parcels (maximum delay penalty). Re-assign or re-sequence give them to other drivers. Where only one other driver exists (BRK-2, BRK-3), driver capacity is the limit and some parcels stay unserved.
- **Traffic jam:** re-sequencing alone barely helps, because the same drivers stay on the same slow roads. Re-assigning work to drivers outside the jam cuts J from 928 to 202 (TRF-1).
- **Flood:** slows roads *and* shrinks hub capacity. Re-assign helps most; redirecting is worse when the backup hub is also affected.
- **Hub outage:** drivers cannot fix parcels stuck at an offline hub. Re-sequence and re-assign change almost nothing; **only a hub redirect works** (HUB-1: J 750 to 283, on time 14/20 to 20/20). This is why a network-level view matters.

Full scenario table, worked examples, preset and policy effects: **[docs/BUSINESS_LOGIC.md](docs/BUSINESS_LOGIC.md)**.

## 5. Architecture

```
Browser (Next.js 14, React, TypeScript)
  /fleet    globe / 2D map, incident simulator, delivery list, hub and driver load
  /routes   resolve: options, policies, special request, critic, agent trace, comms
  /tower    policy as text, Ask the tower, agent crew
        │
        ▼
Next.js API routes (server)                 FastAPI + OR-Tools (Python)
  /api/options  /api/agents/*  /api/...  ──▶  POST /optimize   (VRPTW, capacity, time windows)
        │            │
        │            └──▶ OpenAI-compatible LLM (OpenRouter, OpenAI, ...)
        ▼
Supabase (Postgres): master data, incident log, delivery issues, solutions, policies, agent runs
```

| Layer | Technology |
|---|---|
| Frontend | Next.js 14, TypeScript, `react-globe.gl`, Leaflet (OpenStreetMap tiles) |
| Engine | TypeScript: formula J, scoring, options, policy rules (single source of truth for cost) |
| Optimizer | Google OR-Tools (Python FastAPI service) with a built-in greedy fallback |
| LLM | Any OpenAI-compatible endpoint (tested path: OpenRouter), with offline fallbacks for every agent |
| Data | Supabase Postgres (mock data mode when not configured) |

| Agent | Job | LLM? |
|---|---|---|
| Policy agent | Plain-language rule to validated constraints | Yes (offline parser fallback) |
| Planner agent | Chooses read-only tools to answer a question | Yes (keyword fallback) |
| Solver agent | Formula J + OR-Tools build and score plans | No |
| Critic agent | Checks plans against policies and risks | Rules always, LLM review optional |
| Recommender / Narrator | Explains results | Yes (template fallback) |
| Comms agent | Customer delay notices, EN / BM / ZH, drafts only | Yes (template fallback) |

**Trust guardrails:** rules from an LLM pass a strict validator; options that break a policy are never recommended or approvable; LLM text is replaced by a plain summary if it contains numbers that are not in the data; Ask the tower is read-only; every decision stores the policies in force and an agent trace; humans approve every write-back.

## 6. Try it

**Prerequisites:** Node.js 18+, Python 3.10+. Supabase and an LLM key are optional; without them the app runs on built-in mock data and offline agent fallbacks.

```bash
# 1) App
npm install
cp .env.example .env.local        # then edit (see below)
npm run dev                        # http://localhost:3000

# 2) Optimizer (second terminal) — optional but recommended; the app falls back to a greedy solver without it
cd services/optimizer
pip install -r requirements.txt
python -m uvicorn main:app --port 8000
```

Key settings in `.env.local` (full list in `.env.example`): `OPTIMIZER_URL=http://127.0.0.1:8000`, `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` (a non-reasoning model works best), and for persistence `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`. For Supabase, run `supabase/schema.sql` then `supabase/seed.sql` in the SQL editor.

**Health checks:** the sidebar shows OR-Tools, LLM and data status. Details at `/api/solver-status`, `/api/llm-status?test=1` and `/api/db-status`.

### Five-minute walkthrough

1. **Live fleet:** see the whole network. Press **Truck breakdown**; four deliveries turn red.
2. **Resolve:** open the Route optimizer, compare the four options with their D/C/G/R breakdown, and read the Recommender and Critic.
3. **Policy as text:** on **AI Tower**, type *"Do not use V-KLG-3 today"*, check "Understood as", activate, and watch the recommendation change.
4. **Ask the tower:** *"What if the Klang hub goes offline?"*
5. **Approve:** see the mock SAP write-back log and the saved solution; draft a Malay customer notice.

The complete, scripted pitch flow is in **[docs/USER_MANUAL.md](docs/USER_MANUAL.md)**.

## 7. Honest limits

- Incidents are **simulated**; live weather, social and driver feeds are designed but not built.
- SAP write-back is a **mock** log; no real SAP system is called.
- OR-Tools runs with a 2-second limit, so results are near-optimal, not guaranteed optimal.
- Hub and driver capacities are simulation units, chosen so effects are visible.
- The cost rates (RM 2/min late, RM 0.8/km and so on) are assumptions, adjustable in `src/config/simulation.ts`.
- Impact figures above are targets, not measurements.

## 8. Roadmap

1. Evidence verification panel: cross-check an incident against driver reports and social posts, with an explainable confidence score.
2. Live signals: Open-Meteo and MET Malaysia weather and flood data into the same incident pipeline.
3. Address-fix agent writing corrections to the SAP Outbound Delivery.
4. Earned-autonomy ladder and a learning loop that improves from outcomes.
5. Real SAP API integration and a fallback LLM model.

## Repository map

```
src/app/                 pages (/fleet, /routes, /tower) and API routes
src/modules/fleet/       globe, 2D map, dashboard
src/modules/routing/     engine (formula, solver, options, policy, explain) and resolve UI
src/modules/agents/      Policy, Planner/Narrator, Critic, Comms agents and Tower UI
src/config/simulation.ts every simulated variable: costs, presets, rules, incident table, capacities
src/lib/                 Supabase data layer (read-only client, server-side writes) and mock data
services/optimizer/      FastAPI + OR-Tools VRPTW service
supabase/                schema, seed and migrations
docs/                    business logic, user manual
SPEC.md                  full handoff specification
```
