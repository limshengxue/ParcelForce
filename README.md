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
- **Multilingual recovery messages.** Customers and drivers exchange messages in English, Bahasa Malaysia, Simplified Chinese, or mixed language. Ready requests feed Route optimizer; saved approvals deliver customer updates and complete driver instructions to simulator inboxes.
- **Vision (not built yet): the address-fix agent.** When an order has an ambiguous or un-geocodable address, an embedded LLM agent parses it, checks historical successful deliveries in the area, corrects the Outbound Delivery in SAP, and refreshes the shipping label before the picker touches the box.

### Built today vs roadmap

| Capability | Status |
|---|---|
| Live fleet oversight: 3D globe / 2D map, KPIs, hub and driver load, per-delivery status | Built |
| Randomized incident simulator (12 rows: breakdown, traffic, flood, hub outage) | Built |
| Demo Tools: current TomTom incidents, impact preview, shared injection, refresh and scoped clearing | Built |
| Impact detection per delivery ID, persisted with the incident | Built |
| Formula J = w1·D + w2·C + w3·G + w4·R with capacity limits, OR-Tools VRPTW + fallback solver | Built |
| Policy as text, one-off special requests, Ask the tower, Critic, Recommender, Comms agents | Built |
| Human approval, mock SAP write-back log, Supabase audit trail | Built |
| Customer and driver simulator inboxes, reply-driven recovery, dated dispatch queue and confirmed parcel handovers | Built |
| Independent weather feeds; social and driver report verification with confidence score | Designed, not built |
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
  /routes   incidents, request batches, simulation clock, recovery options and approval
  /driver   driver inbox, current route, acknowledgement and custody confirmations
  /customer customer inbox and parcel scheduling requests
  /tower    unified chat, policy clarification/approval, verified fleet results
        │
        ▼
Next.js API routes (server)                 FastAPI + OR-Tools (Python)
  /api/options  /api/agents/*  /api/...  ──▶  OR-Tools and Pydantic AI native structured agents
        │            │
        │            └──▶ OpenAI-compatible provider with native JSON Schema support
        ▼
Supabase (Postgres): master data, incident log, delivery issues, solutions, policies, agent runs
```

| Layer | Technology |
|---|---|
| Frontend | Next.js 14, TypeScript, `react-globe.gl`, Leaflet (OpenStreetMap tiles) |
| Engine | TypeScript: formula J, scoring, options, policy rules (single source of truth for cost) |
| Optimizer | Google OR-Tools (Python FastAPI service) with a built-in greedy fallback |
| LLM | Pydantic AI native structured output for AI tower; existing provider calls for Critic, route recommendations, and Comms |
| Data | Supabase Postgres (mock data mode when not configured) |

| Agent | Job | LLM? |
|---|---|---|
| Policy agent | Interprets intent; code validates and compiles an exact supported policy | Yes (fails closed; no offline parser) |
| Planner agent | Chooses bounded read-only tools for fleet questions | Yes (fails closed; no keyword fallback) |
| Solver agent | Formula J + OR-Tools build and score plans | No |
| Critic agent | Checks plans against policies and risks | Rules always, LLM review optional |
| Recommender / Narrator | Explains results | Tower narration is structured and checked; route recommendations retain their template fallback |
| Comms agent | Interprets EN / BM / ZH and mixed-language replies; sends saved-plan notices and driver instructions to simulator inboxes | Interpretation uses LLM; grounded notice templates remain available |

**Trust guardrails:** policy intent must match an exact supported capability; unresolved or unsupported clauses block the whole policy. Humans activate policies and simulate incidents through explicit confirmation cards. Route-plan approval stays in Resolve. Numeric summaries are checked against deterministic tool results; if narration fails, verified cards remain available without a guessed AI answer.

## 6. Try it

**Prerequisites:** Node.js 22+, Python 3.11+. Live fleet and deterministic routing can use mock data without credentials. AI tower requires configured Supabase server credentials, the Python service, and a model endpoint that supports native JSON Schema output.

```bash
# 1) App
npm install
cp .env.example .env.local        # then edit (see below)
npm run dev                        # http://localhost:3000

# 2) Python service — required for AI tower; routing alone retains its greedy fallback
cd services/optimizer
pip install -r requirements.txt
python -m uvicorn main:app --port 8000
```

Key settings in `.env.local` (full list in `.env.example`): `OPTIMIZER_URL=http://127.0.0.1:8000`, `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL`, and optionally `AGENT_SERVICE_SECRET`. Next and Python must use the same model credentials and agent secret. Python reads project-root `.env.local` then `.env` without overriding environment variables. Native structured output is required; an unsupported model or unavailable service produces an explicit error, not a weaker fallback. For persistence configure `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SECRET_KEY`. For a new database, apply the base schema, seed and TomTom migration. Apply [the unified-chat action migration](supabase/migrations/20261203112754_unified_chat_actions.sql) for atomic AI tower approvals; existing databases do not need reseeding. Demo Tools also requires a server-side `TOMTOMAPI_KEY` with Traffic API access.

Apply [the shared-chat history migration](supabase/migrations/20261204020548_shared_chat_history.sql) after the unified-chat action migration before using AI tower. The existing Python service also runs durable heading jobs; it needs the same Supabase URL and server key as Next. Those credentials must never use a browser-public variable. Queued jobs survive page closure and are discovered at startup or by a bounded wake/sweep.

Apply [the entity-mention migration](supabase/migrations/20261204053158_ai_tower_entity_mentions.sql) after the shared-chat history migration before using @ tags. It adds bounded live lookup and safe tagged-message storage without new parcel or driver master records. After the recovery migration, also apply [the recovery-aware mention migration](supabase/migrations/20261204090354_ai_tower_recovery_mentions.sql) so tagged records respect scheduled parcels, custody, and driver availability without changing operational data.

**Health checks:** the sidebar shows OR-Tools, LLM and data status. Details at `/api/solver-status`, `/api/llm-status?test=1` and `/api/db-status`.

### Fleet map and optional Google Maps

`/fleet` shows its heading above the map. Fleet summaries and active incidents are available in the map panels; incident simulation lives in **Demo Tools** in the sidebar. The map has a floating search bar. **Hubs**, **Vehicles**, **Deliveries** and **Incidents** open one results panel. Select an item for its details; vehicle stops and turn-by-turn directions appear in the same panel. Close the panel with **X** or Escape, or use its edge arrow to hide it while retaining the selected route. On small screens the panel becomes a bottom sheet. **Layers** contains the map source, light/dark appearance, 2D/3D view, vehicle/connection visibility and map key. The search matches hub names, plates, drivers, parcel IDs and incidents.

For the actual Google cartography and native Street View, configure a browser key in your active `.env` or `.env.local`:

```dotenv
NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=your_browser_key
# Optional: your Google Cloud JavaScript map ID. Local prototypes use DEMO_MAP_ID.
NEXT_PUBLIC_GOOGLE_MAP_ID=
```

Enable the **Maps JavaScript API** for the key's Google Cloud project and attach billing. Restrict this browser key to **Maps JavaScript API** and website HTTP referrers, including `http://localhost:3000/*` and your deployed origin. This is intentionally a public browser key; keep server credentials in their existing private environment variables. Restart `npm run dev` after changing it; deployed builds need rebuilding because `NEXT_PUBLIC_` settings are compiled into the client.

Google Maps is selected automatically when the key is present. Without one, the same interface uses the existing TomTom street map, then OpenStreetMap if those tiles are unavailable. A Google script/authentication failure switches back to the street map and shows a notice. Fleet state, incident actions, road geometry and optimizer scoring are shared across map renderers; changing map sources does not create a new fleet or save operational changes.

Setup references: [Google Maps JavaScript API keys](https://developers.google.com/maps/documentation/javascript/get-api-key), [advanced markers and map IDs](https://developers.google.com/maps/documentation/javascript/advanced-markers/migration).

### Customer and driver recovery messages

Apply [the recovery migration](supabase/migrations/20261204044538_customer_driver_recovery.sql) after the existing chat migrations before using these pages. The new tables preserve the existing fleet and conversation history; do not reset the shared database to enable messaging.

1. Open **Customer simulator** and select a parcel, or **Driver simulator** and select a driver. These are shared demo identities, not private accounts. Participants can start messages before receiving a notice.
2. Send a receiving-date/window request, breakdown estimate, traffic-delay report, or recovery report. Original text remains visible. Incomplete or ambiguous messages receive one clarification question; unsupported or failed interpretations need manual review rather than a guessed constraint.
3. In **Route optimizer**, review **Active incidents**, then **Customer & driver requests**. Select compatible ready requests, compare the combined recovery, and approve the exact reviewed option. Hard receiving windows cannot be ignored for a cheaper plan. Nothing changes merely because a request was received or selected.
4. A confirmed save automatically delivers affected customer updates and full versioned driver routes. Previous instructions remain in history. **Acknowledge** records acceptance of the current instruction; it does not activate a plan or confirm parcel movement.
5. Open the **Demo Tools** icon at the bottom of the sidebar, beside the light/dark mode icon, to use the shared **Simulation clock** in Malaysia time and **Simulate incident** controls from any page. Incident scenarios, Random incident and Clear all incidents are available there. Active incidents and customer/driver requests stay on Route optimizer. Future-date parcels enter a dated dispatch queue without an invented ETA. Vehicles become available automatically at approved repair estimates, but new routes still need approval.
6. Confirm required **return to hub** and **collection/handover** tasks in Driver simulator. A reassigned parcel does not physically move until handover is confirmed; collection travel is included in route timing. A deferred parcel cannot be dispatched from hub stock before its return is confirmed.
7. To start a fresh demo, apply [the latest demo reset migration](supabase/migrations/20261205014916_reset_demo_safe_deletes.sql), then open **Demo Tools → Reset demo data** and confirm. This clears shared incidents, customer/driver conversations and requests, notices, recovery tasks, and rerouting history. It restores the seeded fleet, routes, custody, and today's 10:00 AM Malaysia clock. Saved policies and AI tower chats are kept.

Inbox delivery is simulated inside the app; no real SMS or WhatsApp messages are sent. Conversations and request outcomes survive reloads. Open views receive small live invalidations, and history loads in pages instead of frequent full-fleet polling. If communication fails after plan persistence, retry the pending notices without applying the plan again.


### AI tower conversation

Ask fleet questions or describe a business policy in the same conversation. Progress reflects real agent and tool work. The assistant asks one clarification at a time; use **Start new request** to leave a pending clarification.

Type **@** to search current records, then select an inline tag. **All** searches across active incidents, deliveries / parcels, driver–vehicle assignments, and hubs / centres, including down locations. Search matches IDs, names and vehicle plates without an AI call. Use Up/Down and Enter to select; Escape closes the picker. Outside the picker, Enter sends and Shift+Enter adds a line.

Use up to **10 tags per message**, including repeated references. Sending tags alone asks for a verified read-only overview. On Send, missing records, resolved incidents or changed driver assignments block the request and keep the draft for correction. Tags do not activate policies or approve operational changes. Drafts and saved history retain their reference identities; archived labels do not silently follow later renames.

Review a ready policy's meaning before selecting **Activate policy**. Unsupported conditions and mixed supported/unsupported requests do not produce partial policies. The engine supports eight rule types; wording alone cannot add a new capability. Open **Manage Policy** in the sidebar to inspect, enable/disable, or delete saved policies.

What-if and Resolve results are previews. **Confirm simulation** changes the shared fleet; **Open in Resolve** opens the normal route-plan approval workflow. Live action cards expire after ten minutes and are invalidated by changed requests or operational context. Archived cards are read-only; request a fresh verified preview before acting.

Open **History** for a right-side drawer with shared saved conversations, heading search and confirmed permanent deletion. **New chat** preserves prior submissions; if a reply is running, it is stopped and retained as Interrupted. Empty chats are not saved. Unsent drafts stay local. Deleting chat content does not undo activated policies, simulations or recoveries.

Headings are generated independently after the first saved message, then after completed assistant replies 5, 10, 15, etc., using the latest five completed exchanges. A failed heading keeps its prior text or first-message preview; only another completed reply triggers a retry. There is no manual heading retry or timed generation retry. History writes occur at message/run boundaries, not on every streamed token.

All app users share this archive; no sign-in or per-person privacy is provided. Normal continuation uses the same chat. Overlapping submissions from different browser/tab sessions create a separate conversation for the second participant from the last completed snapshot. Repeated delivery of one submission does not create another run. Database save failures pause new submissions and keep local recovery visible; **Retry save** stores a verified retained response without another model request.

For isolated verification, install `services/optimizer/requirements-dev.txt` in the Python environment and start the disposable PostgreSQL/PostgREST stack described below, then run `npm run test:tower`. It starts a controlled external model fixture and the real Python agent service. `npm run tower:test-app` starts a separate UI on port `3307`; do not run both launchers at once. With the Python environment activated, run `npm run test:agents` for native-output service contract tests. Do not point these checks at hosted fleet data.

### Live Traffic Incident Scanning

1. Open **Scan Live Incident** at the top-right of **Live fleet**, then select **Scan Now**. Scanning does not save or inject incidents.
2. Review the reported delay and estimated delivery impact. Select one or more reports, inspect their combined preview, then select **Confirm injection**. Saved incidents appear in both map modes and use the normal Resolve workflow.
3. Use **Refresh active incidents** to scan and preview changes to existing reports. Only **Confirm refresh** saves those changes. Failed or uncovered areas never justify removing a report.
4. Use **Clear selected** or **Clear all TomTom incidents** to remove active TomTom effects without clearing manual simulations. History and approved plans remain. The original fleet **Clear all** still clears all sources.

These are shared Supabase changes, not a private sandbox. Other clients load them on reload. No browser-storage persistence or background polling is used.

Impact uses a circle covering the reported geometry plus a 1 km buffer and checks trip endpoints, not actual roads. Each report adds its numeric delay once per vehicle; reports first encountered together use the largest delay. Reports with missing, zero, or indefinite delay are excluded. A scan with no impactful results stays empty; it does not invent events.

Scanning uses the same **delayed or critical** delivery rules as the main screen. A candidate must make at least one delivery late or worsen an existing late delivery. An ETA increase that still meets the delivery promise does not qualify. There is no minimum number of added minutes. This filter does not delete saved incidents or history.

### Focused Demo Tools checks

Use a disposable local PostgreSQL database ending in `_test`, with `anon`, `authenticated`, and a `service_role` role with `BYPASSRLS`. Never point the test stack at hosted fleet data. The default database URI is `postgresql://postgres@127.0.0.1:55438/demo_tools_test`; override it with `DEMO_TEST_DATABASE_URL`.

Start PostgREST on port `55439` against that database, with `db-anon-role = "anon"` and the test-only JWT secret `rforce-isolated-tests-only-not-a-production-secret`. Set `DEMO_TEST_REST_URL` if needed. The tests apply the schema and migration and replace only the isolated test fixtures.

Start the optimizer with its dependencies installed: `python -m uvicorn main:app --app-dir services/optimizer --host 127.0.0.1 --port 55441`. Then run `npm run check` and `npm run test:demo`. `DEMO_TEST_OPTIMIZER_URL` can select another loopback optimizer.

With the same disposable database and optimizer running, `npm run test:recovery` checks the message-to-approval pipeline, scheduling, custody confirmations, real-optimizer/fallback parity, and directly affected incident/tower callers. Keep these tests on loopback; they reset only the isolated test fleet. Verify multilingual interpretation and live cross-tab inbox delivery separately in the configured POC application.

For UI checks, `npm run demo:test-app` serves a separate app at `http://127.0.0.1:3307`, using controlled TomTom HTTP responses and the isolated database. It does not change `.env` or share the main app's build output. The loopback fixture gateway uses port `55440`.


### Five-minute walkthrough

1. **Live fleet:** see the whole network. Press **Truck breakdown**; four deliveries turn red.
2. **Resolve:** open the Route optimizer, compare the four options with their D/C/G/R breakdown, and read the Recommender and Critic.
3. **Policy as text:** on **AI Tower**, type *"Do not use V-KLG-3 today"*, check "Understood as", activate, and watch the recommendation change.
4. **Ask the tower:** *"What if the Klang hub goes offline?"*
5. **Approve:** see the mock SAP write-back log and saved solution, then open the customer and driver simulator inboxes. Send a reply, review the request in Route optimizer, and approve a recovery.

The complete, scripted pitch flow is in **[docs/USER_MANUAL.md](docs/USER_MANUAL.md)**.

## 7. Honest limits

- Road rendering searches up to 5 km for mapped road access around demo coordinates. Numbered stops use the returned road-access positions; offsets over 100 m are identified as **Road access** in the stop tooltip. Saved delivery coordinates, custody, assignments and optimizer scoring are unchanged. The bounded search includes the seeded V-IPH-1 parcel about 2.72 km from a road without allowing unbounded cross-region snapping.

- The Shah Alam–Kuching connection uses **road → departure port → sea → arrival port → road** in both map views. The nearest geographically suitable port is selected from the configured freight-port catalog on each landmass (Northport/Westports and Pending/Senari). For the seeded hubs this selects Northport and Pending. Road legs use the normal routing provider. Port access and waterfront berths are separate and joined by short terminal-transfer segments. Sea geometry follows a water-only grid derived from Natural Earth coastlines and OpenStreetMap harbour waterways, including Malacca/Singapore Strait and the Sarawak River approach. Clicking a ship or port fits the complete journey and lists its stages. Sea links do not make impossible cross-sea road requests, and other road failures are never converted into sea links. This map layer does not change optimizer scoring or claim vessel clearance, sailing schedules or nautical navigation. Regenerate the bundled geometry with `python scripts/generate-sea-corridors.py` (requires NumPy and Shapely); the generator rejects land-crossing segments. Sources and OSM attribution are included in `src/modules/navigation/data/sea-corridors.json`.

- Maps now request road-following geometry and turn instructions from TomTom Routing (or OSRM when configured / when no TomTom key is present). Select a vehicle or its parcel on **Live fleet** for the complete route, numbered stops, driving distance and time, and **Fit route**. Both 2D and 3D use the returned road geometry; the optimizer compares full before/after stop sequences, including saved collection/return tasks. Unavailable connections are omitted rather than drawn across the map. This is a road preview, without live GPS or truck-dimension restrictions. Provider driving times exclude service stops and do not replace simulated optimizer costs, incident matching or delivery ETAs. See `.env.example` for provider configuration. The public OSRM endpoint is for light demos; configure your own endpoint for sustained use.

- Manual incidents are **simulated**. Demo Tools uses current TomTom reports, but geographic matching and arrival times are estimates, not verified road routes or live ETAs. Independent weather, social and driver feeds are not built.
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
