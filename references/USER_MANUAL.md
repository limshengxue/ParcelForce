# User manual: running a clean demo

A step-by-step guide to set up, rehearse and present R-Force. Times assume a 7 to 8 minute slot; a 4-minute cut is at the end.

## 1. One-time setup

1. Install Node.js 22+ and Python 3.11+. In the repository root, run `npm install` and copy `.env.example` to `.env.local`.
2. Install the optimizer dependencies with `python -m pip install -r services/optimizer/requirements.txt`.
3. For route previews, shared approval, inboxes and chat, follow the [database migration order](../README.md#6-try-it). For AI Tower, choose a model endpoint with native JSON Schema output.

Minimum `.env.local` for the full experience:

```
OPTIMIZER_URL=http://127.0.0.1:8000
LLM_API_KEY=...
LLM_BASE_URL=https://openrouter.ai/api/v1
LLM_MODEL=<provider/model>
NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
SUPABASE_SECRET_KEY=sb_secret_...
```

Use `127.0.0.1`, not `localhost`, for the optimizer on Windows. Restart `npm run dev` after any change to `.env.local`.

## 2. Pre-demo checklist (T minus 30 minutes)

Start two terminals (PowerShell):

```powershell
# Terminal 1: optimizer
cd services\optimizer
python -m uvicorn main:app --port 8000

# Terminal 2: app
npm run dev        # note the port; it may say 3001 if 3000 is busy
```

Then verify, in this order:

| Check | How | Good result |
|---|---|---|
| Sidebar | Open `http://localhost:3000/fleet` | **OR-Tools online**, **LLM: your model**, **Data: Supabase** (or mock) |
| Optimizer | `http://127.0.0.1:8000/health` | `{"ok":true,"solver":"ortools"}` |
| LLM | `http://localhost:3000/api/llm-status?test=1` | `"ok":true`, small `ms`, `reasoningChars` empty or 0 |
| Database | `http://localhost:3000/api/db-status` | `"ok":true` and row counts (hubs 10, deliveries 60) |
| Fresh state | Open sidebar **Demo Tools → Reset demo data** and confirm on the shared rehearsal database | Starting fleet, routes, custody and 10:00 Malaysia clock restored. Rerouting and inbox history cleared. |
| Policies clean | Open **Manage Policy** from the sidebar and check active policies | The policies intended for the rehearsal are enabled. |

Open three browser tabs: `/fleet`, `/routes`, `/tower`. Keep the Supabase table editor open in a fourth tab (`incident_log`, `solutions`) for the audit-trail moment.

**Rehearse once** with the exact script below and note the numbers you see. The solver is a heuristic, so figures can differ slightly from this manual.

## 3. The demo script

Each scene lists what to do, what to say, and what the judges should see.

### Scene 1: The hook (30 s)
*Say:* "SAP runs fulfilment perfectly until the real world interferes. A flood, a broken truck, a hub outage: SAP finds out hours later through batch syncs, and a human reroutes by hand. We turned that into an autonomous, self-healing layer outside SAP."

### Scene 2: Oversight (45 s), `/fleet`
- Use **Layers** to switch between the globe and the street view. Open **Hubs**, **Vehicles** or **Deliveries** in the map to review the current fleet.
- Click any hub or driver to show **used/total parcels**; click an **ⓘ** to show the built-in explanations.

*Say:* "This is live fleet oversight: 60 deliveries, 15 drivers, 10 hubs. Everything is green."

### Scene 3: An incident strikes (45 s)
- Open **Demo Tools** from the sidebar. Under **Simulate incident**, click **Truck breakdown**. The banner shows the row ID, for example `[BRK-1]`. Each category has three variants; **click again to re-roll** (it never repeats the same one). For the script below, re-roll until you see **BRK-1** (truck V-KLG-1, Shah Alam).
- Four deliveries turn **red (critical)** and sort to the top; the driver and hub markers change colour.

*Say:* "The system doesn't just say 'something is delayed'. It identifies exactly which delivery IDs are hurt and why: their truck is down."

### Scene 4: Compare fixes (90 s), `/routes`
- Click **Resolve** on a delivery (or **Resolve all affected**).
- Show the four option cards. Historical reference with Balanced and OR-Tools: **Do nothing J 446** (16/20 on time), **Re-sequence 209**, **Re-assign 192 (recommended)**, **Hub redirect 299**.
- Explain the colour bar: **D** SLA delay (amber), **C** transport (blue), **G** hub congestion (red), **R** change cost (purple). Point at **Real cost RM**, **Peak driver load**, and the J savings relative to the baseline.
- Show the **Recommender** text ("Written by <model> · numbers verified"), the **Critic agent** (it warns that driver load is at 100%), the **OR-Tools · 3 solves** badge, and the **Agent trace** (Solver, Recommender, Critic).
- Click **ⓘ** next to the formula to show what D, C, G and R mean.

*Say:* "Every option is scored on one transparent formula. The AI explains and reviews; the math decides."

### Scene 5: Policy as text (60 s), `/tower` then back to `/routes`
- On **AI Tower**, type: *"Do not use V-KLG-3 today"* and send the message.
- Show **Understood as: Do not use V-KLG-3**, the model that compiled it, then **Activate policy**.
- Return to **Route optimizer**: recalculate recovery if the preview is stale. Historical benchmark: re-sequence and re-assign rise to about **510**, and **Hub redirect (about 383)** becomes the recommendation.
- Optional safety moment: add *"At most 2 parcels may change driver or hub"*. Every fix is **⛔ Rejected by policy** and the system recommends **Do nothing**. Then **Disable** that policy.

*Say:* "A dispatcher changes business policy in plain English. The LLM compiles it into validated constraints; the optimizer enforces them. The LLM never routes anything."

### Scene 6: Ask the tower (60 s), `/tower`
- Ask *"What if the Klang hub goes offline?"* and review the verified result cards.
- **Confirm simulation** saves the incident to the shared fleet. Use **Open in Resolve** for a route preview and the normal approval workflow.

*Say:* "The agents run a what-if on the current fleet. A dispatcher confirms a simulation or approves the reviewed route separately."

### Scene 7: Approve and write back (60 s), `/routes`
- Select the recommended option and click **Approve … and write back to SAP**.
- Show the **SAP write-back log** (lines such as `PATCH /sap/ewm/outbound-deliveries/DLV-… { driver V-KLG-1 → V-KLG-2 }`) and the green **Saved to Supabase · solution <id>**.
- Open **Customer simulator** and **Driver simulator** to see the inbox updates after saving. A driver can acknowledge current instructions and separately confirm required physical handovers.
- Return to `/fleet`: KPIs have improved.
- Optional: in the Supabase table editor open `incident_log`, `delivery_issues`, `solutions` and `agent_runs` to show the audit trail.

*Say:* "Every decision is recorded: which incident, which deliveries, what the agents recommended, what the human chose, which policies applied, and what was written to SAP. SAP write-back is mocked in this prototype."

### Scene 8 (optional): A network-level incident (45 s)
- In sidebar **Demo Tools**, select **Clear all incidents**, then choose the hub scenario until you see `[HUB-1]` (Shah Alam Mega Hub). The hub turns red and its lanes dashed.
- **Resolve all affected**: expected **Do nothing 750**, re-sequence and re-assign about **753** (no help), **Hub redirect 283** (on time 14/20 to 20/20).

*Say:* "Driver tricks can't fix parcels stuck at an offline hub. Only a network-level decision works, and the agent found it."

### Scene 9: Close (30 s)
*Say:* "Next: live weather, driver and social signals with an explainable confidence score, an address-fix agent that corrects bad addresses inside SAP before the box is picked, and real SAP APIs. Our targets are about 25% fewer last-mile failures and resolution in seconds rather than hours. Those are targets; today's prototype is built on simulated data."

### The 4-minute cut
Scenes 1, 3, 4, 5 (compile and activate only), 7 (approve and log), 9.

## 4. Resetting between runs

1. In **Demo Tools**, select **Clear all incidents** if you only need to remove active incidents.
2. To restore the seeded fleet and clear operational history for everyone, select **Reset demo data**, review the scope and confirm. Policies and AI Tower chats carry over. Use **Manage Policy** to prepare the next rehearsal.

For live traffic, open **Live fleet → Incidents → Scan live incidents**. Review the effects before confirming injection. [Live scan workflow](../README.md#live-traffic-incident-scanning)

## 5. If something goes wrong on stage

| What you see | What it means | What to do |
|---|---|---|
| LLM labels say **Template** or **offline** | The LLM is unavailable or slow | Show deterministic scores and available route explanation templates. AI Tower and policy interpretation require the configured model service. |
| Badge says **Fallback solver** | OR-Tools service not reachable | Plans are still valid (greedy solver). Restart `uvicorn` after the demo. |
| Sidebar **Data: mock** | Supabase unavailable | Use it for fleet exploration. Run persisted approval and inbox scenes with migrated Supabase. |
| The incident variant is not the one in your script | Incidents roll at random | Click the same incident button again (re-roll) until the row ID matches. |
| Numbers differ slightly from this manual | Heuristic solver | Present the pattern, not the exact figure. |

## 6. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| `Data: mock` although you set Supabase | `.env.local` missing, in the wrong folder, wrong variable names, or the dev server was not restarted | Put it next to `package.json`, restart `npm run dev`, then open `/api/db-status` |
| "Supabase tables are empty" banner | Seed not run | Click **Seed database now**, or run `supabase/seed.sql` |
| **OR-Tools offline** | Service not running or `localhost` resolving to IPv6 | Start `uvicorn`; set `OPTIMIZER_URL=http://127.0.0.1:8000` |
| "empty response" from the LLM | A reasoning model spent its token budget thinking, or `openrouter/free` routed to one | Choose a specific non-reasoning model; see `/api/llm-status?test=1` |
| AI Tower cannot compile a policy | The agent service or native structured output is unavailable, or the request is unsupported | Check the service and model settings, then review the clarification or error in the conversation. |
| Seed returns 401 | `ADMIN_KEY` is set | Send `-Headers @{ "x-admin-key" = "<key>" }` |
| Requests fail on missing database objects | The database is behind the current app | Apply the missing migrations in the order listed in the [README](../README.md#6-try-it). |

## 7. Questions judges may ask (honest answers)

- **Is the LLM deciding the routes?** No. Formula J and OR-Tools decide. The LLM compiles rules, answers questions, explains and drafts text, and its output is validated.
- **What is real and what is simulated?** The seeded fleet, manual incident scenarios and SAP write-back are simulated. TomTom scans can show current traffic reports. The optimizer, policy checks and shared database run in the prototype.
- **How is this different from a dashboard?** It decides, enforces dispatcher policy, and acts (with approval), rather than charting lateness.
- **What if the LLM makes something up?** Rules are validated, rule-breaking options cannot be approved, numbers in LLM text must match the data (else a template is shown), and a human approves every write-back.
- **Where does the 25% come from?** It is a target we are designing toward. Measuring it needs a pilot or a replay on real exception data.
- **How would this scale?** The engine scores a scoped subset (affected hubs and drivers), so work grows with the incident, not the whole network.
- **What data does the LLM see?** Tower tools use fleet records and verified results. The recovery interpreter receives simulator message text. Use demo data for the rehearsal.
