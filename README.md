# R-Force

**A dispatcher-controlled recovery layer for logistics operations.**

R-Force finds deliveries affected by a disruption, compares recovery plans with a transparent cost model and Google OR-Tools, and explains the results in plain language. Dispatchers approve operational changes; customers and drivers receive updates in simulator inboxes.

Built for the **SEA OpenAI Hackathon** · Theme: **AI-Native Products & Operations**

> **Prototype, not a production SAP integration.** Manual incidents and participant identities are simulated. TomTom can supply current traffic reports, but impact and arrival times are estimates. SAP write-back is a mock audit log; no real SAP system is updated. SAP, Shopee and SPX names are used for context only, without affiliation or endorsement.

[Quick start](#quick-start) · [Database setup](#database-setup) · [Demo](#five-minute-demo) · [Features](#feature-guide) · [Tests](#development-and-tests) · [Documentation](#documentation)

## What is included

| Workspace | What you can do |
| --- | --- |
| **Live fleet** · `/fleet` | View the globe or 2D map, delivery status, hub/driver load, road routes and traffic incidents. |
| **Route optimizer** · `/routes` | Review incidents and participant requests, compare recovery options, preview routes and approve a plan. |
| **Flow Bot (AI Tower)** · `/tower` | Ask fleet questions, draft supported policies, review verified results and open shared conversation history. |
| **Manage Policy** · `/policies` | Inspect, enable/disable or delete saved policies. |
| **Customer simulator** · `/customer` | Read parcel updates, ask questions and request a delivery date or receiving window. |
| **Driver simulator** · `/driver` | Report problems, read current route instructions, acknowledge them and confirm custody tasks. |
| **Demo Tools** · sidebar icon | Simulate incidents, adjust the shared Malaysia-time clock, set the local microphone threshold or reset demo data. |

Voice input is available in Tower and both simulators. **Dictation is multilingual; live voice is English-only.**

<a id="6-try-it"></a>

## Quick start

### 1. Choose a mode

Requirements: **Node.js 22+** and, for the Python service, **Python 3.11+**.

| Mode | Required services | Limits |
| --- | --- | --- |
| View-only fleet | Next.js | With no Supabase configuration, uses built-in mock data. Plans and messages cannot be saved. |
| Saved fleet and recovery | Next.js + Supabase | Routing can use the labeled greedy fallback if Python is unavailable. |
| AI Tower | Next.js + Supabase + Python + text model | The model must support native JSON Schema output. No keyword or weaker-model fallback. |
| Voice | The relevant workspace services + OpenAI audio access | Requires microphone permission and desktop Chrome/Edge on HTTPS or localhost. |

### 2. Start the web app

From the repository root:

```bash
npm install
cp .env.example .env.local
# Edit .env.local for your project and enabled features.
npm run dev
```

In PowerShell, use `Copy-Item .env.example .env.local` instead of `cp`.

Open **http://localhost:3000**. For shared data, complete [database setup](#database-setup) and [configuration](#configuration).

### 3. Start Python in a second terminal

```bash
cd services/optimizer
pip install -r requirements.txt
python -m uvicorn main:app --port 8000
```

Python runs OR-Tools, native-schema Tower agents and the saved-chat heading worker. It reads the project-root `.env.local`, then `.env`, without replacing existing environment variables.

### 4. Check connectivity

The sidebar shows solver, model and data status:

- `/api/solver-status` — optimizer connectivity.
- `/api/db-status` — database connectivity.
- `/api/llm-status?test=1` — model check; **can make a billable request**.

### Fleet map and optional Google Maps

`/fleet` shows its heading above the map. Fleet summaries and active incidents are available in the map panels; incident simulation lives in **Demo Tools** in the sidebar. The map has a floating search bar. **Hubs**, **Vehicles**, **Deliveries** and **Incidents** open one results panel. Select an item for its details; vehicle stops and turn-by-turn directions appear in the same panel. Close the panel with **X** or Escape, or use its edge arrow to hide it while retaining the selected route. On small screens the panel becomes a bottom sheet. **Layers** contains the map source, light/dark appearance, 2D/3D view, vehicle/connection visibility and map key. The search matches hub names, plates, drivers, parcel IDs and incidents.

For Google cartography and native Street View, configure a browser key in your active `.env` or `.env.local`:

```dotenv
NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=your_browser_key
# Optional: your Google Cloud JavaScript map ID. Local prototypes use DEMO_MAP_ID.
NEXT_PUBLIC_GOOGLE_MAP_ID=
```

Enable the **Maps JavaScript API** for the key's Google Cloud project and attach billing. Restrict this browser key to **Maps JavaScript API** and website HTTP referrers, including `http://localhost:3000/*` and your deployed origin. This is intentionally a public browser key; keep server credentials private. Restart `npm run dev` after changing it; deployed builds need rebuilding because `NEXT_PUBLIC_` settings are compiled into the client.

Google Maps is selected automatically when the key is present. Without one, the same interface uses the TomTom street map, then OpenStreetMap if those tiles are unavailable. A Google script/authentication failure switches back to the street map and shows a notice. Fleet state, incident actions, road geometry and optimizer scoring are shared across map renderers; changing map sources does not create a new fleet or save operational changes.

Setup references: [Google Maps JavaScript API keys](https://developers.google.com/maps/documentation/javascript/get-api-key), [advanced markers and map IDs](https://developers.google.com/maps/documentation/javascript/advanced-markers/migration).

## Database setup

### New teammate project

1. Create a new Supabase project.
2. Open its **SQL Editor** as `postgres`.
3. Run the **whole** [supabase/initialize_teammate.sql](supabase/initialize_teammate.sql) file once.
4. Configure the teammate project's own URL, publishable key and server secret in `.env.local` and the Python service.

The file includes the base schema, current migrations, permissions, Realtime invalidations and demo fleet. It runs in one transaction and refuses existing R-Force objects.

**It is not a live database clone.** It does not copy policies, chats, incidents, Auth users, keys, Storage objects or dashboard settings. Do not run the older setup files again after this bootstrap.

To regenerate the bundle after changing SQL or seed data:

```bash
npm run init:sql
```

The bundle stays outside `supabase/migrations/` so incremental deployments cannot run it by mistake. It does not modify Supabase CLI migration history.

### Existing project

Apply only missing migrations. **Do not rerun the seed or reset shared data to enable a feature.**

<details>
<summary>Migration order and feature dependencies</summary>

The baseline is [schema.sql](supabase/schema.sql), which already includes the capacity and agent-audit definitions. [seed.sql](supabase/seed.sql) is for initial demo data; rerunning it resets fleet assignments.

| Order | SQL file | Adds |
| --- | --- | --- |
| 1 | [TomTom migration](supabase/migration_tomtom.sql) | Traffic metadata and atomic incident updates. |
| 2 | [Unified chat actions](supabase/migrations/20261203112754_unified_chat_actions.sql) | Atomic policy/simulation confirmations. |
| 3 | [Shared chat history](supabase/migrations/20261204020548_shared_chat_history.sql) | Conversations, run receipts and heading jobs. |
| 4 | [Customer/driver recovery](supabase/migrations/20261204044538_customer_driver_recovery.sql) | Requests, custody, shared clock, approval and notification outbox. |
| 5 | [Entity mentions](supabase/migrations/20261204053158_ai_tower_entity_mentions.sql) | Bounded lookup and safe tagged messages. |
| 6 | [Recovery-aware mentions](supabase/migrations/20261204090354_ai_tower_recovery_mentions.sql) | Tags that respect schedules, custody and availability. |
| 7 | [Demo reset](supabase/migrations/20261205012128_reset_demo_data.sql) | Confirmed shared-demo reset. |
| 8 | [Safe-delete reset](supabase/migrations/20261205014916_reset_demo_safe_deletes.sql) | Reset compatible with Supabase safe-update checks. |
| 9 | [Voice persistence](supabase/migrations/20261205031954_voice_service.sql) | Shared admission, sessions and turn receipts. |
| 10 | [Participant exchanges](supabase/migrations/20261205032022_participant_conversation_exchanges.sql) | Saved question/answer exchanges. |
| 11 | [Message ordering](supabase/migrations/20261205040212_recovery_message_order.sql) | Stable simulator history order, including equal timestamps. |

For older demo coordinates, apply [the Penang location correction](supabase/migration_penang_locations.sql). It preserves assignments, promises, custody, plans and history.

</details>

## Configuration

Use [`.env.example`](.env.example) for the complete variable list.

| Feature | Settings |
| --- | --- |
| Browser database access | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` |
| Server database access | `SUPABASE_SECRET_KEY`; Python also accepts `SUPABASE_URL` for the project URL |
| Optimizer | `OPTIMIZER_URL=http://127.0.0.1:8000` — use `127.0.0.1`, not `localhost`, on Windows |
| Text model | `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL`, `LLM_TIMEOUT_MS` |
| Agent bridge | Matching `AGENT_SERVICE_SECRET` in Next.js and Python; falls back to `LLM_API_KEY` when empty |
| Traffic scans | Server-only `TOMTOMAPI_KEY` with Traffic API access |
| Road geometry | Optional `TOMTOM_ROUTING_API_KEY`, `ROAD_ROUTING_PROVIDER`, `OSRM_URL` |
| OpenAI audio | `OPENAI_VOICE_API_KEY` or `OPENAI_API_KEY`, plus `OPENAI_VOICE_*` model/limit settings |
| Seed endpoint | Optional `ADMIN_KEY`; protects that endpoint only, not the whole app |

**Keep server secrets out of `NEXT_PUBLIC_*` variables.** Use the same database and text-model settings for Next.js and Python. Restart both services after changing server model settings.

<details>
<summary>Model defaults, voice credentials and heading-worker storage</summary>

The example quality profile uses:

- [GPT-6.2 Astra](https://developers.openai.com/api/docs/models/gpt-6.2-astra) for text reasoning.
- [GPT-Realtime-2.1](https://developers.openai.com/api/docs/models/gpt-realtime-2.1) for live replies and saved playback.
- [GPT-Transcribe](https://developers.openai.com/api/docs/models/gpt-transcribe) for live and recorded recognition.
- Voice `marin`.

This profile favors capability over price and can increase response time. Other text providers need their own endpoint/model IDs and native JSON Schema support.

Voice credentials use `OPENAI_VOICE_API_KEY`, then `OPENAI_API_KEY`. They reuse `LLM_API_KEY` only when the text endpoint is exactly `https://api.openai.com/v1`. OpenRouter and other third-party keys are never reused for OpenAI audio. Voice does not replace the text-model configuration or Python service.

The Python heading worker needs the same Supabase URL and private server key as Next.js. It discovers durable queued jobs at startup, on wake and during a bounded idle sweep; no separate queue service is needed.

</details>

## Five-minute demo

> This walkthrough changes shared POC data. All visitors use the same demo state and conversations.

1. **Inspect the fleet.** Open Live fleet, then **Demo Tools** in the sidebar and select **Truck breakdown**.
2. **Compare plans.** Open Route optimizer, select affected deliveries and compare cost, delay, constraints and agent commentary.
3. **Try a policy.** In Flow Bot, enter “Do not use V-KLG-3 today.” Review the supported meaning, then explicitly select **Activate policy**.
4. **Ask a what-if question.** Try “What if the Klang hub goes offline?” A preview alone does not change the fleet.
5. **Approve a recovery.** Return to Route optimizer and approve the exact reviewed option. Inspect the saved result, mock SAP log and simulator notices.
6. **Continue as a participant.** Open Customer or Driver simulator, send a request, then review and approve it through Route optimizer.

See the [demo manual](references/USER_MANUAL.md) for the scripted pitch flow and the [implementation guide](references/docs/README.md) for feature controls.

## Feature guide

### Recovery requests and physical custody

Customers and drivers can start a conversation before receiving a notice. They can ask about saved facts or submit date/window requests, breakdown estimates, traffic delays and recovery reports.

- Information questions do not create recovery requests.
- Ambiguous requests receive a clarification question. Unsupported or failed interpretations need manual review, not a guessed constraint.
- In Route optimizer, review **Active incidents** and **Customer & driver requests**. Select compatible ready requests and compare the combined recovery.
- Approval uses a signed server proposal. The server checks feasibility and unchanged shared context, then atomically saves the plan, request outcomes, audit and notification outbox.
- Confirmed saves deliver customer updates and full versioned driver routes. Failed notices can be retried without applying the plan again.
- **Acknowledge** accepts the current driver instruction. It does not activate a plan or move a parcel.
- **Return to hub**, **collection** and **handover** need separate confirmations. Reassignment alone does not change physical custody; collection travel is included in route timing.

Open **Demo Tools → Simulation clock** to change shared Malaysia time. Future-date parcels enter a dated dispatch queue without an invented ETA. Vehicles become available at approved repair estimates, but new routes still need approval. A deferred parcel cannot leave hub stock before its return is confirmed.

**Reset demo data** is destructive shared maintenance: it clears incidents, participant conversations/requests, notices, recovery tasks, agent runs and rerouting history, then restores the seeded fleet and today's 10:00 AM Malaysia clock. Saved policies and Tower chats remain. Use it only after explicit confirmation, not during deployment.

Inbox delivery is simulated; no SMS or WhatsApp messages are sent. Histories survive reloads, use paged reads and receive small live invalidations instead of frequent full-fleet polling.

### Flow Bot, AI Tower and policies

Ask fleet questions and describe policies in one conversation. Progress reflects actual agent/tool work. The assistant asks one clarification at a time; **Start new request** leaves a pending clarification.

**Policy control:** review the interpreted meaning before **Activate policy**. Unsupported clauses block the whole policy; wording cannot add a new engine capability. Eight rule types are supported. Use **Manage Policy** to inspect, enable/disable or delete saved rules.

**Action control:** what-if and Resolve results are previews. **Confirm simulation** changes the fleet; **Open in Resolve** opens route review, not approval. Live action cards expire after ten minutes and become invalid when request or operating context changes. Archived cards are read-only.

<details>
<summary>Entity tags, saved history and failure recovery</summary>

**Entity tags**

- Type `@` to search incidents, parcels, driver/vehicle assignments and hubs/centres, including down locations.
- Search matches IDs, names and plates without an AI call. Up/Down and Enter select; Escape closes the picker.
- A message allows up to **10 tags**, including repeated references. Tags alone request a verified read-only overview.
- Missing records, resolved incidents or changed assignments block Send and preserve the draft for correction.
- Tags do not approve changes. Saved labels retain their reference identities instead of following later renames.
- Outside the picker, Enter sends and Shift+Enter inserts a line.

**Shared history**

- **History** opens a searchable drawer with confirmed permanent deletion. Deleting a chat does not undo policies, simulations or recoveries.
- **New chat** keeps prior submissions. A running reply is stopped and saved as Interrupted. Empty chats are not saved; unsent drafts stay local.
- Normal continuation uses the same chat. Overlapping browser/tab submissions can fork the second conversation from the last completed snapshot.
- Repeated delivery of one submission does not create another run. Save failures pause new submissions; **Retry save** stores the retained verified response without another model request.
- Writes occur at message/run boundaries, not on each streamed token.

**Headings**

Headings are generated after the first saved message, then after completed assistant replies 5, 10, 15, etc., using the latest five completed exchanges. Each claimed job gets one model attempt. Failure keeps the previous heading or first-message preview; only a later completed reply triggers another attempt. There is no manual or timed generation retry.

**Model failures**

Tower planning and narration require native structured output and fail explicitly if the service/model is unavailable. Numeric summaries are checked against tool results. If narration fails, verified cards can remain visible without an invented answer or executable actions.

</details>

### Voice conversations

Use the voice launcher beside **Send** in Tower, Driver or Customer. Desktop Chrome/Edge on HTTPS or localhost are supported.

| Mode | Input | What happens |
| --- | --- | --- |
| **Dictate message** in Voice options | English, Bahasa Malaysia, Mandarin or mixed speech; automatic detection or manual language selection | Finish dictation to append editable text without replacing existing text/tags. Review it and use normal Send. The reply plays automatically. |
| **Start voice mode** · waveform icon | English only, independent of the dictation selector | Opens a focused voice frame. Completed utterances send directly and replies speak in English. Speak to interrupt playback. |

Live voice reads back change requests, policy proposals and simulation/recovery previews before voice confirmation submits them for review. **Submission is not approval.** Policy activation, simulation confirmation, route approval, driver acknowledgement and custody confirmation still require their existing buttons.

Driver/Customer assistants answer questions about the selected participant's saved route, instructions, schedule and updates. These also work when typed and do not create recovery requests. An unavailable ETA is not a delivery promise.

<details>
<summary>Voice controls, microphone threshold, limits and privacy</summary>

**Controls**

- **Voice options** contains dictation, language selection and the audio privacy notice.
- **Mute** stops live microphone transmission; **End voice** releases capture and playback.
- **Cancel dictation** stops recording/transcription without changing the input. Overlong or unclear recordings are rejected using provider-reported duration and detected languages.
- Hiding the tab, leaving the page, changing participant or starting a new Tower chat ends voice. Restart explicitly.
- After a live failure, use **Reconnect**. For an uncertain submission, use **Check saved outcome** or inspect history before repeating it. No live turn is automatically replayed or copied into the text composer.
- Older replies have accessible **Play/Stop** icon buttons outside live mode.

**Microphone threshold**

In **Demo Tools → Live voice**, adjust this browser's microphone threshold from 0–100%; the default is **70%**.

The logarithmic meter maps −60 dBFS to 0% and 0 dBFS to 100%, so 70% is −18 dBFS RMS. This is not speaker volume or OpenAI VAD confidence. Audio that never reaches the threshold is silenced before transmission. Changes affect active live audio; dictation and reply playback are not gated.

**Default limits**

| Limit | Default |
| --- | --- |
| Live session | 15 minutes |
| Idle while waiting for speech | 2 minutes |
| Recording | 2 minutes |
| Concurrent live sessions | 3 |
| Voice API admissions per browser session | 10 per minute |
| Voice API admissions globally | 60 per minute |

Admission state is shared between servers. This demo has no access code or daily voice allowance. Browser IDs are not authenticated users; these limits are **not a hard spending cap**. Client cleanup does not guarantee a provider-side billing cutoff.

**Privacy and fallback**

The voice is AI-generated and OpenAI processes audio. Submitted text and completed exchanges are saved in shared demo history, not private accounts. The app does not retain original recordings or generated playback audio; this does not claim disabled provider retention. Use text when voice credentials or browser support are unavailable.

</details>

### Maps and route playback

On Live fleet, select a vehicle or parcel to see its complete road route, numbered stops, driving distance/time and **Fit route**.

In Route optimizer, select an option and switch to **3D playback**:

- **Current / Selected** compares plans; **Driver** filters affected drivers.
- Use **Fit routes**, rotate/pan/zoom, or select one driver and enable **Follow truck**.
- **Play/Pause**, **Restart**, the time slider and **1×–120×** speed control the preview.
- Playback starts paused at **60×**: one simulated hour per real minute.
- Switching plans preserves time and pauses; changing driver preserves playback. New solution data resets it.
- Missing road routes stay stationary with a warning and **Reload routes**. A rendering failure returns to 2D.

**Playback is read-only.** It follows simulation ETAs, waiting and service time, not live GPS or provider driving times. It cannot change the shared clock, approve a route, record a delivery or confirm custody.

<details>
<summary>Road providers, road access and cross-sea display</summary>

**Road geometry**

TomTom Routing supplies road geometry and turn instructions when a routing key is present; otherwise the default is OSRM. Override with `ROAD_ROUTING_PROVIDER`. Use a private OSRM endpoint for sustained use; the public endpoint is for light demos.

Both map modes use returned road geometry. Before/after previews include full stop sequences and saved collection/return tasks. Unavailable connections are omitted, not invented. These previews have no live GPS or truck-dimension restrictions. Provider times exclude service stops and do not replace optimizer costs, incident matching or delivery ETAs.

Road snapping is bounded to **5 km**. Numbered stops use returned road-access positions; offsets above **100 m** are marked **Road access** in tooltips. Saved coordinates, custody, assignments and scoring do not change. This also covers the seeded V-IPH-1 parcel about 2.72 km from a road.

**Shah Alam–Kuching**

This configured connection uses road, departure port, sea, arrival port and road stages. The nearest eligible port on each landmass is selected from Northport/Westports and Pending/Senari; the seeded hubs select Northport and Pending.

Road legs use the normal provider. Port access and waterfront berths are joined by short terminal transfers. Sea geometry uses a water-only grid derived from Natural Earth coastlines and OpenStreetMap harbour waterways, including the Malacca/Singapore Strait and Sarawak River approach. Select a ship or port to fit the full journey and list its stages.

The sea layer does not change scoring or claim vessel clearance, sailing schedules or nautical navigation. It never converts an ordinary road failure into a sea link.

Regenerate bundled geometry with `python scripts/generate-sea-corridors.py` (NumPy and Shapely required). The generator rejects land crossings; sources and OSM attribution are in `src/modules/navigation/data/sea-corridors.json`.

</details>

### Live traffic scanning

1. On Live fleet, open the map's **Incidents** panel, then **Scan live incidents → Scan now**. Scanning does not save or inject reports.
2. Select reports, review their combined impact, then **Confirm injection**.
3. Use **Refresh active incidents** to preview updates; **Confirm refresh** saves them.
4. Use **Clear selected** or **Clear all TomTom incidents** to remove TomTom effects without clearing manual simulations.

**Clear all incidents** in the sidebar's **Demo Tools** clears all sources. History and approved plans remain. These are shared Supabase changes, not a private sandbox; other clients load them on reload. Scans do not use browser-storage persistence or background polling.

<details>
<summary>Traffic impact rules</summary>

- Impact uses a circle covering the reported geometry plus a **1 km buffer**, checking trip endpoints rather than actual roads.
- A report adds its numeric delay once per vehicle. Reports first encountered together use the largest delay.
- Missing, zero or indefinite delays are excluded. Empty scans do not invent events.
- A candidate must make a delivery late or worsen an already-late delivery. An ETA increase that still meets the promise does not qualify.
- There is no minimum added-minute threshold. Filtering does not delete saved incidents/history.
- Failed or uncovered scan areas never justify removing an active report.

</details>

## Decision model

The model compares four actions: **Do nothing**, **Re-sequence**, **Re-assign** and, when eligible, **Hub redirect**.

```text
J = w1*D + w2*C + w3*G + w4*R
```

| Term | Meaning | Demo assumptions |
| --- | --- | --- |
| **D** | SLA delay penalty | RM 2 × late minutes × priority (1–3), capped at RM 60 × priority. Stranded/unserved parcels reach the cap. |
| **C** | Transport | RM 0.8 per modeled road km; hub transfers use half that rate. |
| **G** | Hub congestion | RM 10 per parcel still at the hub × congestion factor: 0 below 70% load, 1 at 100%, 3 when down. |
| **R** | Operational changes | RM 8 per driver change; RM 16 per hub change. |

**Lower J is better.** Balanced, Speed-first and Cost-saver presets set the weights. J is a weighted score, not money; **Real cost RM** shows the unweighted sum.

Hard rules exclude invalid options. With a valid Do nothing baseline, a fix normally needs at least **1 J** improvement; otherwise the recommendation is to hold. If the baseline is invalid, a feasible alternative can be recommended without that saving. Do nothing cannot accept selected participant requests.

Re-sequence keeps working drivers' own parcels and can redistribute a broken truck's work. Re-assign can rebalance between drivers. Hub redirect is offered only when an eligible alternative can accept work from a down or congested hub.

The TypeScript engine owns scoring and constraints; OR-Tools searches routes with a **two-second limit**, not a global-optimum guarantee. A failed or timed-out optimizer call uses the labeled TypeScript greedy fallback.

Active policies and one-off rules affect the comparison. Despite their name, one-off rules remain in the workspace until cleared.

See [business logic and historical seed results](references/BUSINESS_LOGIC.md) for the scenario table and worked examples. Those figures are historical model outputs, not current measurements or guaranteed savings.

## Architecture

```text
Browser: Fleet | Resolve | Tower | Customer | Driver
    |
    +--> Next.js API and TypeScript engine
             |
             +--> Python FastAPI: OR-Tools + native-schema agents
             |        |
             |        +--> Text-model provider
             |        +--> Supabase heading jobs
             |
             +--> Supabase: fleet, recovery, chat, voice and audit
             +--> Text-model, road, traffic and audio APIs

Browser also loads map tiles and sends live WebRTC audio to OpenAI.
```

Next.js and Python are separate processes. Next.js validates and executes bounded tools, checks policies, scores plans and verifies approvals. Python returns candidate routes and structured agent output; it does not approve operational changes.

<details>
<summary>Agent roles and technology</summary>

| Role | Responsibility | Failure behavior |
| --- | --- | --- |
| Policy | Interpret intent; validate and compile supported constraints | Fails closed; no offline parser. |
| Planner | Choose bounded read-only fleet tools | Fails closed; no keyword fallback. |
| Solver | Build routes and score recovery options | OR-Tools with labeled greedy fallback. |
| Critic | Check policies and operational risk | Rule flags remain if optional model review fails. |
| Recommender / Narrator | Explain verified results | Tower narration is structured/checked; route recommendations retain a grounded template fallback. |
| Participant interpretation and Comms | Interpret EN/BM/ZH/mixed requests and prepare simulator notices/routes | Failed interpretation needs manual review; grounded notice templates remain available. |

The frontend uses Next.js 14, React, TypeScript, `react-globe.gl`, Leaflet and Three.js. Data uses Supabase Postgres. Python agents use Pydantic AI native structured output; Next.js explanation/interpretation adapters use OpenAI-compatible requests.

The rule is: **models interpret and explain; code constrains and scores; dispatchers approve.**

</details>

## Development and tests

Run focused checks for the area you change:

| Command | Scope |
| --- | --- |
| `npm run check` | TypeScript static check. |
| `npm run test:roads` | Road routing and map-provider contracts. |
| `npm run test:demo` | Traffic scan/preview/injection and optimizer integration. |
| `npm run test:recovery` | Requests, scheduling, custody, approval, and affected incident/Tower callers. |
| `npm run test:tower` | Policy intent, grounding, tools, history, mentions and chat integration. |
| `npm run test:agents` | Python native-output and heading contracts; install `services/optimizer/requirements-dev.txt` first. |
| `npm run test:voice` | Voice admission, transcription, turns, playback, microphone and participant contracts. |
| `npm run seed:sql` | Regenerate demo seed SQL from TypeScript. |
| `npm run init:sql` | Regenerate the standalone teammate initialization bundle. |

> **Never point resettable integration tests at hosted fleet data.** Use the disposable loopback database below. Automated provider fixtures do not prove real speech quality, multilingual interpretation or visible cross-tab delivery; check those separately in the POC app.

<details>
<summary>Disposable integration stack and UI launchers</summary>

1. Create a disposable local PostgreSQL database ending in `_test`, with roles `anon`, `authenticated` and `service_role` (`BYPASSRLS`).
2. Start PostgREST against it with `db-anon-role = "anon"` and test-only JWT secret `rforce-isolated-tests-only-not-a-production-secret`.
3. Start the test optimizer:

   ```bash
   python -m uvicorn main:app --app-dir services/optimizer --host 127.0.0.1 --port 55441
   ```

4. Run the relevant focused command above. The tests apply schema/migrations and replace only isolated fixtures.

| Setting | Default / override |
| --- | --- |
| Database | `postgresql://postgres@127.0.0.1:55438/demo_tools_test` · `DEMO_TEST_DATABASE_URL` |
| PostgREST | Port `55439` · `DEMO_TEST_REST_URL` |
| Fixture gateway | Port `55440` |
| Optimizer | Port `55441` · `DEMO_TEST_OPTIMIZER_URL` |

`npm run demo:test-app` starts a separate UI at **http://127.0.0.1:3307**, with controlled TomTom responses and the isolated database. It does not change `.env` or share the main build output.

`npm run test:tower` starts a controlled external model fixture and the real Python agent service. `npm run tower:test-app` starts its separate UI on port **3307**. Do not run both Tower launchers, or both UI launchers, at once.

Voice tests control external responses for deterministic errors and races. Real OpenAI audio acceptance is a separate, potentially billable check.

</details>

## Limits and roadmap

### Current limits

- **Shared demo, not private accounts.** All visitors share participant identities, operational data and chat archives. Use an external gate for pages and APIs before sharing publicly.
- **Mock SAP only.** Saved audit text is not a real SAP API call.
- **Estimated outcomes.** Costs, capacities, delay impact and ETAs are model assumptions. Cost settings live in `src/config/simulation.ts`.
- **Partial live signals.** TomTom traffic is available on demand; independent weather, social and verified driver feeds are not built.
- **Human control.** Policies, simulations, routes and custody changes require their explicit confirmation paths. Voice cannot bypass them.
- **Usage costs.** Model/audio APIs and hosting have separate limits and charges. Voice admission limits are not a monetary cap.

The original impact targets—about 25% fewer last-mile failures, faster exception handling and better seller-rating protection—remain **unmeasured targets**.

### Planned, not built

1. Evidence verification across driver reports and social posts, with explainable confidence.
2. Independent Open-Meteo / MET Malaysia weather and flood feeds.
3. Address correction that updates SAP Outbound Deliveries and shipping labels.
4. Earned-autonomy controls and outcome-based learning.
5. Real SAP API integration and a separately designed model fallback.

## Repository map

```text
src/app/                   Pages and API routes
src/modules/fleet/         Fleet dashboard, globe and 2D map
src/modules/routing/       Scoring, constraints, solver and route playback
src/modules/agents/        Tower chat, policies, tools and history
src/modules/recovery/      Participant requests, approval, messaging and custody
src/modules/navigation/    Road providers and sea display
src/modules/voice/         Dictation, live audio, playback and limits
src/config/simulation.ts   Demo costs, presets, incidents and capacity rules
src/lib/                   Supabase adapters and mock fleet
services/optimizer/        FastAPI, OR-Tools, native agents and heading worker
supabase/                  Schema, seed, incremental migrations and bootstrap
scripts/                   SQL and sea-geometry generators
tests/                     Focused tests and disposable-stack support
references/                Product context and implementation guide
docs/agents/               Contributor documentation conventions
```

## Documentation

| Guide | Use it for |
| --- | --- |
| [Deployment](docs/deployment.md) | Current Vercel projects, environment settings and redeployment. |
| [Interactive guide](references/docs/index.html) | Business, technical and deployment views. |
| [Implementation guide](references/docs/README.md) | Source-linked behavior, controls and limits; diagrams summarize a working tree, not a commit-verified release. |
| [Business logic](references/BUSINESS_LOGIC.md) | Scenario results and worked scoring examples. |
| [Demo manual](references/USER_MANUAL.md) | Scripted pitch walkthrough. |
| [Technical handoff](references/SPEC.md) | Runtime, API contracts and persistence. |

The files under `references/` include historical material. Use this README and the current code for setup; do not treat old scenario numbers or plans as current acceptance evidence.
