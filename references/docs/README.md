# R-Force implementation guide

[Open the Business, Technical and Deployment guide](index.html)

The [technical handoff](../SPEC.md) documents the runtime, API contracts and persistence. The [project README](../../README.md) contains setup and the migration order.

The current diagrams were generated **2026-12-05** from a working tree based on `15bcdfe52c4057156d60d79c05a5672354116e21`, including recovery, voice and route-playback additions. They are not commit-pinned release evidence. Current source also includes later `main` updates; use the source links for current behavior.

| Workflow | Current source |
|---|---|
| Fleet views and incident controls | [Fleet dashboard](../../src/modules/fleet/components/FleetDashboard.tsx), [TomTom API](../../src/app/api/demo-tools/route.ts), [shared Demo Tools](../../src/modules/recovery/components/DemoTools.tsx) |
| Recovery preview and approval | [Resolve workspace](../../src/modules/routing/components/ResolveWorkspace.tsx), [recovery service](../../src/modules/recovery/server.ts), [options engine](../../src/modules/routing/engine/options.ts) |
| Inbox delivery, dated dispatch and custody | [Recovery API](../../src/app/api/recovery/route.ts), [recovery planning](../../src/modules/recovery/planning.ts), [persistence](../../src/modules/recovery/persistence.ts) |
| Flow Bot, action confirmation and history | [Chat API](../../src/app/api/agents/chat/route.ts), [actions API](../../src/app/api/agents/actions/route.ts), [history API](../../src/app/api/agents/history/route.ts), [Python service](../../services/optimizer/main.py) |

## Guides and diagram artifacts

- [Current project setup and feature guide](../../README.md)
- [Current business diagram](architecture-r-force-20261205-143102/business.html) · [specification](architecture-r-force-20261205-143102/business.json)
- [Current technical diagram](architecture-r-force-20261205-143102/technical.html) · [specification](architecture-r-force-20261205-143102/technical.json)
- [Business validation receipt](architecture-r-force-20261205-143102/business.finalize-summary.json) · [technical validation receipt](architecture-r-force-20261205-143102/technical.finalize-summary.json)
- Project context: [overview](../README.md), [business logic and scenario results](../BUSINESS_LOGIC.md), [demo manual](../USER_MANUAL.md), [technical handoff](../SPEC.md). Use current source for details changed after their updates.

The current diagrams summarize inspected working-tree code. They have no commit-pinned source-evidence claim. Their receipts check the generated artifacts, not the runtime behavior of the app. The [older pinned diagram](architecture-r-force-20261203-123358/r-force.html) and its receipts remain unchanged as historical artifacts.

## Built now

| Surface | Current behavior |
| --- | --- |
| Live fleet (`/fleet`) | Globe and 2D map, delivery status, route geometry and instructions, manual incident simulation, and on-demand TomTom incident scans. |
| Route optimizer (`/routes`) | Active incidents, customer/driver request review, combined recovery options, policy checks, 2D comparison, read-only 3D playback, and explicit route approval. |
| AI Tower (`/tower`) | Unified fleet and policy chat, validated entity mentions, verified tool results, clarification, signed action cards, shared saved history, and asynchronous headings. |
| Manage Policy (`/policies`) | Inspect, enable/disable and delete standing policies. New policy activation needs explicit confirmation. |
| Customer and Driver simulators (`/customer`, `/driver`) | Shared participant inboxes, typed information questions and recovery requests, clarification, saved notices and versioned driver instructions. Drivers separately acknowledge instructions and confirm custody tasks. |
| Voice | Dictation, live conversation and saved-reply playback in Tower and both simulators. Voice submits reviewed requests; it does not perform final operational approvals. |
| Demo Tools | Shared Malaysia-time simulation clock, manual incident simulation, browser-local live microphone threshold and a confirmed demo-data reset. Traffic scans open from the fleet map's Incidents panel. Reset is destructive shared-demo maintenance, not a deployment step. |

## Runtime responsibilities

| Component | Responsibility | Source |
| --- | --- | --- |
| Browser and shared state | Load saved recovery snapshots; adopt fleet changes only after a confirmed save. Without browser database configuration, show a view-only mock fleet. | [ControlTower](../../src/shared/store/ControlTower.tsx#L47-L84), [confirmed apply](../../src/shared/store/ControlTower.tsx#L136-L159) |
| Next.js API and routing engine | Load authoritative state, validate policies and selected requests, build options, score them, issue signed proposals, and verify approval. | [preview and approval](../../src/modules/recovery/server.ts#L171-L225), [options engine](../../src/modules/routing/engine/options.ts#L34-L127) |
| Python FastAPI | Run OR-Tools, native-schema Tower planner/narrator agents, and the durable saved-chat heading worker. Agent endpoints require a server token and reject browser Origin headers. | [entry and lifespan](../../services/optimizer/main.py#L17-L78), [agent authentication](../../services/optimizer/agents.py#L68-L82) |
| Server persistence | Use server-only credentials and RPCs. Recovery commit checks shared context and atomically stores operational changes, audit rows and pending notifications. | [RPC adapter](../../src/modules/recovery/persistence.ts), [recovery migration](../../supabase/migrations/20261204044538_customer_driver_recovery.sql) |
| Text models | Interpret supported intent and produce narration, explanations and messages. Next.js adapters and Python native-schema agents have different failure contracts. The model does not choose the lowest-J plan. | [native agents](../../services/optimizer/agents.py#L236-L284), [routing explanations](../../src/modules/routing/engine/explain.ts), [participant assistant](../../src/modules/recovery/participantAssistant.ts) |
| Navigation providers | TomTom or OSRM supplies road geometry and driving instructions. OpenStreetMap supplies map tiles. Sea display uses the configured port/corridor data. | [road adapter](../../src/modules/navigation/server.ts#L95-L168), [sea connections](../../src/modules/navigation/seaConnections.ts#L64-L83) |
| OpenAI voice | Next.js owns admission, transcription, saved turn receipts and playback requests; WebRTC carries live browser audio. Completed text goes through the normal Tower or recovery path. | [configuration](../../src/modules/voice/config.ts), [session endpoint](../../src/app/api/voice/session/route.ts), [turn orchestration](../../src/modules/voice/turnServer.ts) |

Next.js and Python are **two processes**, not one deployment unit. The Python heading worker runs inside FastAPI; no separate queue service is required.

## Recovery and approval

```text
Participant message -> save -> interpret -> ready / clarify / manual review
                                            |
Dispatcher selects ready requests or affected parcels
  -> server loads saved fleet + active policies
  -> compare options -> signed 15-minute proposal
  -> dispatcher approves an exact feasible option
  -> verify signature, expiry and unchanged shared context
  -> atomic plan + audit + request outcomes + notification outbox
  -> deliver simulator notices -> return confirmed snapshot
       -> retry unfinished delivery only if needed
```

1. **Receive and review.** Customer/driver messages are saved before interpretation. Unsupported or failed interpretation needs manual review; ambiguous input needs clarification. Information questions use saved participant facts and do not create recovery requests.
2. **Preview.** `/api/options` accepts selected IDs, weights, rules, request IDs and preset, not a browser-supplied fleet. The server adds current active policies. Selected requests must still be ready.
3. **Compare.** The engine builds a baseline, re-sequence and re-assign options, plus hub redirect when an eligible alternative exists. Receiving windows, vehicle availability, scheduled dates and physical custody constrain recovery.
4. **Approve.** `/api/solutions` accepts `approvalToken`, `optionId` and `operationId`. It verifies the reviewed option and token. The database transaction rejects changed shared context. The same completed operation returns its saved receipt rather than applying again.
5. **Adopt and notify.** The browser adopts only a confirmed saved snapshot. Customer updates and versioned driver routes are delivered to simulator inboxes after commit. A delivery failure does not undo the plan; retry pending notices without rerunning optimization.
6. **Confirm physical work.** Acknowledgement accepts the current driver instruction; it does not move a parcel. Return, collection and handover require separate task confirmations. Future-date parcels stay scheduled without an invented ETA.

**Do nothing** is monitor-only: it cannot accept selected participant requests. Changing the shared simulation clock can make an approved repair estimate available, but it does not approve a new route. There is no separate customer acceptance gate after dispatcher approval.

Sources: [recovery server](../../src/modules/recovery/server.ts), [planning](../../src/modules/recovery/planning.ts), [notifications](../../src/modules/recovery/messaging.ts), [participant assistant](../../src/modules/recovery/participantAssistant.ts).

## Decision rules and route preview

The engine evaluates `J = w1*D + w2*C + w3*G + w4*R`: delay, transport, congestion and operational change. Lower J is better. J is a weighted score, not the unweighted **Real cost RM**.

- Active policies and workspace one-off rules affect weights, eligible drivers, capacities and option validity. One-off rules remain until cleared; they are not automatically consumed by one resolve.
- Hard-rule violations exclude an option from recommendation and approval.
- When a valid baseline exists, a fix normally must improve J by at least `STATUS_RULES.minSavingRM` (`1`). If the baseline is invalid, the engine can recommend a feasible alternative without that saving. Recovery can also make Do nothing invalid for selected requests.
- OR-Tools searches candidate routes with a two-second limit; Next.js evaluates the full J score. This is not a global-optimum guarantee.
- The solver call has an eight-second HTTP timeout. A failed call uses the labeled TypeScript greedy fallback. With no available vehicles, the wrapper returns all stops dropped without calling Python.

**Road maps are not the scoring model.** The server selects TomTom when a routing key is present, otherwise OSRM, unless `ROAD_ROUTING_PROVIDER` overrides it. Routes are cached for six hours, temporary provider failures retry once within a 45-second total budget, and road snapping is bounded to 5 km. Provider times do not replace simulated costs or delivery ETAs. Use a self-hosted OSRM endpoint for sustained usage.

**3D playback** compares Current and Selected plans with a driver filter, follow mode, time slider, Play/Pause, Restart and 1×–120× speed. It starts paused at 60× and follows simulation ETAs, waiting and service time, not live GPS. Switching plans pauses at the same time; changing driver keeps playback running. Missing road geometry stays stationary with a warning; a renderer failure returns to 2D. Playback cannot change the shared clock, approve a plan, record delivery or confirm custody.

The configured Shah Alam–Kuching display uses road → departure port → sea → arrival port → road. It is not a cross-sea road request or an implemented sailing schedule in the optimizer.

Sources: [candidate selection](../../src/modules/routing/engine/options.ts#L125-L127), [solver wrapper](../../src/modules/routing/engine/solver.ts#L146-L158), [cost settings](../../src/config/simulation.ts#L18-L59), [map controls](../../src/modules/routing/components/RouteMap.tsx), [playback engine](../../src/modules/routing/playback.ts).

## AI Tower, policies and history

- Next.js obtains a typed plan from Python, validates references, runs bounded read-only tools, and checks narrated numbers against deterministic results. If narration fails, verified cards can remain visible without an invented answer or executable actions.
- Policy intent must fit a supported capability. Unresolved or unsupported clauses block the whole policy; there is no keyword-parser fallback for Tower.
- Policy activation and incident simulation use signed **10-minute** confirmation cards. Resolve handoff opens the normal route review path; it does not approve a plan. Expired, stale and historical cards cannot authorize a new action.
- `@` mentions search current records without an AI call. A message supports up to 10 tags; stale entities or changed assignments block Send and keep the draft for correction.
- Shared history saves user submissions and run boundaries, not every token. Repeated submissions replay a run; overlapping browser sessions can fork from a saved snapshot. Unsaved-result recovery pauses new submissions; **Retry save** need not call the model again.
- The Python worker generates a heading after the first saved message and after completed replies 5, 10, 15, etc. Each claimed job gets one model attempt. A failed heading keeps its prior text or preview; later completed replies, not a timer or manual retry, can queue another attempt.
- All visitors share the archive. Deleting a chat does not undo activated policies, incidents or approved recoveries.

Sources: [chat orchestration](../../src/modules/agents/chatServer.ts), [signed actions](../../src/modules/agents/chatActions.ts), [Tower UI](../../src/modules/agents/components/TowerWorkspace.tsx), [heading worker](../../services/optimizer/heading_worker.py).

## Voice and participant conversations

Tower, Customer and Driver share a voice launcher beside **Send**. Supported voice browsers are desktop Chrome and Edge on HTTPS or localhost, with microphone permission.

- **Dictate message** records speech and appends recognized text without replacing existing text or tags. Review it, then use normal Send.
- **Start voice mode** opens a focused voice frame. Completed utterances send directly; replies play automatically. Speaking can interrupt playback. Change requests and proposals are read back before voice confirmation submits them for review.
- Voice cannot activate policies, confirm simulations, approve routes, acknowledge driver instructions or confirm custody. Those actions still need their existing buttons.
- Dictation supports English, Bahasa Malaysia, Mandarin and mixed speech with automatic detection or a manual language override. Live voice is English-only and replies in English. Typed participant information questions use the same saved facts.
- **Mute** stops live microphone transmission. **End voice** releases capture and playback. Leaving/hiding the page, changing participant or starting a new Tower chat ends voice. Restart explicitly; no live turn is automatically replayed.
- After an uncertain submission, use **Check saved outcome** or inspect saved history before repeating it. **Reconnect** does not authorize replay.
- Reply playback uses accessible Play/Stop icon buttons. A fresh reply after dictation plays automatically.
- **Demo Tools → Live voice** sets this browser's microphone threshold from 0–100%, default 70%. It gates live microphone audio before transmission, not dictation or reply playback; changes also affect active live sessions.

Voice credentials use `OPENAI_VOICE_API_KEY`, then `OPENAI_API_KEY`, then `LLM_API_KEY` only for the exact OpenAI text endpoint. Third-party text keys are not reused. Current defaults use `gpt-realtime-2.1`, `gpt-transcribe` and voice `marin`; recorded dictation requires `gpt-transcribe`. Voice does not replace the text-model or Python configuration.

Default limits: 15-minute live session, two-minute idle/recording limits, 8 MiB recording payload, three concurrent live sessions, and API admission limits of 10 per minute per browser session and 60 globally. These are not authenticated-user quotas or a hard spending cap.

OpenAI processes audio. The app saves submitted text and completed exchanges in shared histories, not original recordings or generated playback audio. This does not claim disabled provider retention. Saved simulator messages use database sequence order, including messages with the same timestamp.

Sources: [voice configuration](../../src/modules/voice/config.ts), [voice controls](../../src/modules/voice/VoiceControls.tsx), [voice turns](../../src/modules/voice/turnServer.ts), [participant assistant](../../src/modules/recovery/participantAssistant.ts), [message ordering](../../src/modules/recovery/messageHistory.ts).

## Configuration and failure behavior

| Condition | Implemented behavior |
| --- | --- |
| Browser Supabase configuration is absent | View-only mock fleet; no fake successful plan or message save. |
| Shared database read/write fails | Show an error or unconfirmed save; do not replace the fleet with an optimistically applied plan. |
| Optimizer is absent, fails or times out | Labeled greedy routing fallback; this does not replace Python's Tower agents. |
| Native-schema model or Python agent service fails | Tower fails explicitly. No weaker model, provider or keyword fallback. Planner/narrator allow at most one schema repair; heading generation allows one attempt. |
| Recommendation or critique model fails | Grounded recommendation template or rule-based critique remains available. This is not approval. |
| Participant interpretation fails | Manual review, not a guessed constraint. |
| Notice delivery fails after plan commit | Saved plan remains active; unfinished outbox delivery can be retried. |
| Road geometry is unavailable | Display warnings/omit unavailable road paths; do not invent a drivable connection. |
| Voice credentials or browser support are absent | Use text. |

Use [`.env.example`](../../.env.example) for the current variable names. The example sets `LLM_TIMEOUT_MS=45000`; code defaults can differ. Never put server secrets in `NEXT_PUBLIC_*`.

## Deployment

Use the [Vercel deployment guide](../../docs/deployment.md) for the current projects and redeployment steps. The options below are earlier hosting research, not the current deployment configuration.

[Open the deployment view](index.html#deployment) for commands, environment settings, acceptance steps and hosting sources. Hosting information in that view was checked on **2026-12-05**; app capacity was not measured.

- **Simplest full-app option:** two Railway services, one for Next.js and one for Python. Keep the existing Supabase project. Python is required for AI Tower and runs the heading worker.
- **Railway cost:** Free includes $5/month in usage credits, 0.5 GB RAM per service and sleeping services. This is not a verified capacity fit. Heading-worker database traffic can prevent sleep. Hobby costs $5/month with $5 included usage; excess usage costs extra. A new-account trial is separate: $5 once for 30 days.
- **GitHub Pages:** can host this self-contained static guide, not Next.js APIs or Python.
- **ChatGPT Sites:** needs a repository compatibility check and separate Python planning. OpenAI states hosting is free through January 31, 2027, then plan allowances and overage charges apply. Building/editing uses Codex allowance; external APIs remain separately billed.

Apply required migrations to the existing project before enabling features. See the [root setup guide](../../README.md#6-try-it). Voice adds [voice persistence](../../supabase/migrations/20261205031954_voice_service.sql), [participant exchanges](../../supabase/migrations/20261205032022_participant_conversation_exchanges.sql) and [message ordering](../../supabase/migrations/20261205040212_recovery_message_order.sql). Do not reset or reseed shared data to deploy. The reset feature needs the [safe-delete migration](../../supabase/migrations/20261205014916_reset_demo_safe_deletes.sql) and explicit shared-data deletion confirmation.

Use an external access gate for both pages and API routes before sharing. Demo identities are not private accounts. Signed proposals, browser IDs and the server's RLS-bypassing credential do not provide end-user authorization. Keep Python private: agent endpoints authenticate requests, but `/optimize` is not an end-user access boundary.

**SAP write-back is only mock audit text.** [The payload builder](../../src/modules/routing/engine/solutionPayload.ts) does not call a real SAP service. Customer/driver inbox delivery is simulated; no real SMS or WhatsApp integration is asserted.

Sources: [Railway pricing](https://railway.com/pricing), [Railway monorepos](https://docs.railway.com/deployments/monorepo), [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages), [Sites runtime](https://learn.chatgpt.com/docs/sites), [Sites costs](https://learn.chatgpt.com/docs/sites/usage-and-cost).

## Diagram regeneration and checks

Keep the current diagram specifications, HTML and receipts together in `architecture-r-force-20261205-143102/`. Motion is off. From the repository root, replace `<archify-cli>` with the installed skill's `bin/archify.mjs`:

```bash
node "<archify-cli>" finalize architecture references/docs/architecture-r-force-20261205-143102/business.json references/docs/architecture-r-force-20261205-143102/business.html --quality showcase --json
node "<archify-cli>" finalize architecture references/docs/architecture-r-force-20261205-143102/technical.json references/docs/architecture-r-force-20261205-143102/technical.html --quality showcase --json
```

For a changed candidate with existing browser evidence, use a new `--out-dir` and retain previous receipts. Do not add a repository pin until the relevant code is committed and its source ranges are checked against that revision.

`index.html` embeds both generated HTML documents as escaped JSON in `guide-documents`; refresh those embedded bytes after regenerating the standalone diagrams. Keep the deployment view and tab controller. The finalizer checks schema, artifact integrity and browser containment; it does not test the application or prove speech quality.

For implementation checks, use the focused commands defined in [package.json](../../package.json): `npm run check`, `test:roads`, `test:recovery`, `test:tower`, `test:agents`, and `test:voice`. Recovery/Tower/voice integration tests need the disposable local stack described in the root README. Do not point resettable tests at hosted data. Documentation-only validation does not require database writes or billable model/audio calls.

## Historical diagram

The diagram and its generated evidence describe the earlier prototype at UltimateParcelSolution commit `899a1ddb9c7792fa316ba83718a8658ddeb659ca`. Use the current source above for approval, persistence, mapping and agent behavior.

- [Interactive diagram](architecture-r-force-20261203-123358/r-force.html)
- [Diagram specification](architecture-r-force-20261203-123358/candidate.json)
- [Validation and browser receipt](architecture-r-force-20261203-123358/r-force.finalize-summary.json)
