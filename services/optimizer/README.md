# R-Force Control Tower (prototype)

Self-healing logistics layer outside SAP: sense incident → find affected delivery IDs → agent scores fixes against a "do nothing" baseline → approve → write back (mock SAP).

**Cost model:** `J = w1·D + w2·C + w3·G + w4·R`
D = expected SLA delay penalty · C = transport cost · G = hub congestion penalty · R = operational change cost (all in RM; w's are priority presets).

## Demo flow
1. **/fleet** – globe/2D map, KPIs, delivery list. Press *Simulate incident* (truck breakdown, traffic, flood, hub breakdown).
2. Affected delivery IDs turn amber/red. Click one → **Resolve**.
3. **/routes** – options (do nothing / re-sequence / re-assign / hub redirect) with D·C·G·R breakdown, before/after map, agent explanation. Pick a priority preset, **Approve** → SAP write-back log.

## Layout
```
src/modules/fleet/        map views + dashboard
src/modules/routing/      engine/ (model, solver, options, explain) + resolve UI
src/shared/               types, geo, incidents, store (ControlTower)
src/lib/supabase/         client.ts (null until env set) + repo.ts (mock <-> Supabase)
src/lib/mock/seed.ts      hubs, 14 vehicles, 56 deliveries
src/app/api/options       agent endpoint
services/optimizer/       FastAPI + OR-Tools VRPTW
```

## Run
```bash
npm install && cp .env.example .env.local && npm run dev
cd services/optimizer && pip install -r requirements.txt && uvicorn main:app --port 8000   # optional
```
No Python service → built-in greedy fallback (UI shows which solver ran). Set `LLM_API_KEY` (+ `LLM_BASE_URL`, `LLM_MODEL`) for LLM-written explanations; otherwise a template is used.

## Supabase (later)
Set `NEXT_PUBLIC_SUPABASE_URL/ANON_KEY`. Tables: `hubs, lanes, vehicles, deliveries` (columns = `src/shared/types.ts`), `route_plans(plan jsonb, write_back jsonb, created_at)`.

## AI tower history

AI tower also requires this service and a provider with native structured JSON Schema output. It does not use the route-explanation template fallback. Use the project-root `.env.local` settings shared with Next: `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL`, `AGENT_SERVICE_SECRET`, `NEXT_PUBLIC_SUPABASE_URL` and the private `SUPABASE_SECRET_KEY` (or legacy `SUPABASE_SERVICE_ROLE_KEY`).

Apply the chat-action and shared-chat-history migrations before enabling history. The FastAPI lifespan starts one durable heading worker; no additional queue service is required. It processes queued jobs on startup/wake and a slow idle sweep. Failed generation is not retried on a timer: the next completed chat reply must enqueue recovery. Never configure isolated tests with hosted Supabase credentials.
