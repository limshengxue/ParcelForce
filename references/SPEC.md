# R-Force technical handoff

R-Force is a Next.js 14 and TypeScript logistics simulation backed by Supabase. A Python FastAPI service runs OR-Tools and Pydantic AI agents. Dispatchers compare recovery options, approve changes to the shared demo fleet and see a mock SAP write-back record. Customer and driver messages stay in simulator inboxes.

- [Setup, configuration and migration order](../README.md#6-try-it)
- [Scoring, policy rules and historical benchmarks](BUSINESS_LOGIC.md)
- [Demo workflows](USER_MANUAL.md)
- [Architecture and source references](docs/README.md)

## Runtime and API contracts

| Entry point | Implementation and contract |
|---|---|
| `/fleet` | Search hubs, vehicles, drivers, deliveries and incidents. The map supports a 3D globe and 2D Google Maps or street rendering. The Incidents panel opens the TomTom scan workflow. [Fleet dashboard](../src/modules/fleet/components/FleetDashboard.tsx) |
| `/routes` | Select delivery targets and compatible ready customer or driver requests, review options and approve a specific option. Recalculate if inputs or the shared revision change. [Resolve workspace](../src/modules/routing/components/ResolveWorkspace.tsx) |
| `/tower` | Unified conversation for policy intent and verified fleet questions, with entity tags and shared saved history. Policy activation and simulation each require explicit confirmation. Route approval remains in Resolve. [Chat API](../src/app/api/agents/chat/route.ts), [action API](../src/app/api/agents/actions/route.ts), [mentions API](../src/app/api/agents/mentions/route.ts) |
| `/customer`, `/driver` | Shared simulator identities expose conversations. Drivers can acknowledge a route and separately confirm physical tasks. [Recovery API](../src/app/api/recovery/route.ts) |
| `POST /api/options` | Receives targets, preset/weights, rules and selected request IDs. The server loads recovery context, evaluates options and issues a signed review token. [Options handler](../src/app/api/options/route.ts) |
| `POST /api/solutions` | Submits the reviewed option with its approval token and an operation ID. The server verifies the signature, expiry, eligibility and current operational context. A successful retry returns the persisted solution receipt. [Solutions handler](../src/app/api/solutions/route.ts), [recovery service](../src/modules/recovery/server.ts) |
| `GET/POST /api/demo-tools` | Reads the shared fleet and handles TomTom scan, injection, refresh and scoped clearing. Scans are previews. Confirmation uses the reviewed scan and fleet version. [Demo Tools handler](../src/app/api/demo-tools/route.ts) |
| `POST /api/admin/seed` | Seeds reference data. With `?reset=1` it performs a shared reset. Supply `x-admin-key` when `ADMIN_KEY` is configured. [Seed handler](../src/app/api/admin/seed/route.ts) |

## Recovery and persistence

- The TypeScript engine evaluates **J** and enforces policy rules. OR-Tools searches candidate routes when available. TypeScript supplies the greedy fallback. The map’s road and sea geometry is independent of the simulated scoring model. [Options engine](../src/modules/routing/engine/options.ts)
- The recovery service combines active incidents, ready requests, the dated clock, custody and driver availability. Future deliveries can sit in a dispatch queue and physical tasks gate custody transfers. [Planning](../src/modules/recovery/planning.ts)
- Approval uses the signed review snapshot, valid for fifteen minutes. The database commit applies confirmed changes and stages inbox notices. The browser adopts the saved snapshot after confirmation. Pending notifications can be retried independently of route approval. [Recovery service](../src/modules/recovery/server.ts), [persistence](../src/modules/recovery/persistence.ts), [client store](../src/shared/store/ControlTower.tsx)
- **Demo Tools → Reset demo data** resets the shared seeded fleet, initial routes, custody and clock to 10:00 Malaysia time on the current date. It clears operational history and agent runs. Policies and AI Tower chats persist across resets. The reset RPC checks the shared revision and keeps receipts so a duplicate submission cannot erase a later run. [Reset RPC](../supabase/migrations/20261205014916_reset_demo_safe_deletes.sql)

## Agent and data boundaries

- AI Tower requires the Python service, native JSON Schema model output and Supabase for shared history. Policy compilation fails closed when intent cannot be compiled in full. Fleet answers use bounded read-only tools and grounded narration. Verified result cards can remain usable when narration fails. The routing Critic and Recommender can use rule-based or template responses.
- Shared history saves at message and run boundaries. Durable heading jobs run in Python. Historical action cards are read-only, and live actions require a current, explicit confirmation. [Python service](../services/optimizer/main.py), [shared history migration](../supabase/migrations/20261204020548_shared_chat_history.sql)
- Privileged Supabase credentials stay on the server. Browser users share demo identities and history. SAP operations are represented by mock log entries, and customer and driver notices are delivered inside the simulator.
- Google Maps uses an optional referrer-restricted browser key. TomTom traffic, tiles and routing use server credentials. The street view can use OpenStreetMap tiles, and road geometry can use OSRM. [Map configuration](../README.md#fleet-map-and-optional-google-maps), [road routing configuration](../.env.example)

## Verification commands

Run `npm run check` for TypeScript and `npm run test:roads` for road routing tests. Set `ROAD_ROUTE_TEST_URL` to include the live road tests. The [isolated test instructions](../README.md#focused-demo-tools-checks) cover `npm run test:demo`, `npm run test:recovery` and the demo UI launcher. [AI Tower setup](../README.md#ai-tower-conversation) covers `npm run test:tower` and `npm run test:agents`. The [package scripts](../package.json) define the exact suites.
