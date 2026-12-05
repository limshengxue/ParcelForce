# Multilingual customer and driver recovery messaging

Status: resolved

## Problem Statement

The dispatcher can compare recovery options after an incident, but customer communication is currently a separate drafting operation. The Comms agent writes customer delay notices in English, Bahasa Malaysia, or Simplified Chinese. Those notices are not delivered, and a draft can be generated from a selected option before it is approved. There is no driver instruction inbox, customer inbox, or reply-to-recovery loop.

Customers cannot tell the tower that they are unavailable for delivery. Drivers cannot report a breakdown, an estimated repair time, or a traffic delay through a conversation that contributes to recovery planning. The dispatcher therefore cannot combine these reports with incidents and business policies in one review and approval process.

The current planner represents time as minutes since midnight. It does not represent a delivery calendar, a dated dispatch queue, or a shared adjustable simulation clock. A request such as “I am not free tomorrow; can you make it Friday?” cannot be implemented by changing a same-day ETA alone. The current ordered delivery lists also do not represent a collection from a broken truck, a confirmed handover, or a confirmed return to a hub. Changing an assignment must not imply that a parcel physically moved.

The dispatcher needs a repeatable, multilingual demonstration in which customers and drivers exchange messages, clear requests become planning inputs, and only an approved and successfully saved decision produces new delivery commitments and driver instructions.

## Solution

Build a persistent two-way communication and recovery pipeline. Add Driver simulator and Customer simulator menus with demo participant selectors. Give each selected driver or parcel its own message history, received notices, and reply composer. Participants can start a conversation without waiting for an outbound notice.

Keep the dispatcher workflow in Route optimizer. Add a compact Active incidents summary and a separate Customer & driver requests section below it. Keep the full incident tools on Live fleet. Do not add a separate Review Requests page. The dispatcher can select one or more compatible requests, inspect their original messages and English interpretations, calculate a combined recovery, compare options, and approve the exact selected set.

Interpret supported messages into validated customer scheduling constraints or driver availability reports. Support English, Bahasa Malaysia, Simplified Chinese, and mixed-language messages. Preserve the original text. Ask one focused clarification question when essential information is missing or ambiguous. An interpretation is a proposed input, not permission to change the active plan.

After a plan is approved and its save is confirmed, automatically deliver affected customer updates and versioned driver instructions to the simulator inboxes. Drivers receive the full updated remaining route with changes marked. Track explicit acknowledgement separately from inbox delivery. Preserve previous instructions as history.

Use a shared dispatcher-controlled simulation date and time in Asia/Kuala_Lumpur. Approved future-date requests enter a dated dispatch queue; route planning happens when that date is planned. Explicit customer receiving windows are hard constraints. Vehicle availability automatically returns at an approved reported repair time, but a new route still needs dispatcher approval. Model collection travel, handover confirmation, and return-to-hub confirmation so the demonstration does not confuse planned assignments with physical custody.

Persist conversations, requests, schedules, relevant task state, and the simulation clock in Supabase. Active inboxes and the dispatcher request list update live across tabs. Bound history reads and subscriptions to respect the Free Plan.

## User Stories

1. As a dispatcher, I want customer and driver replies to contribute to recovery planning, so that I can respond to conditions that are not represented by traffic incidents alone.
2. As a dispatcher, I want requests and incident context in Route optimizer, so that I can compare inputs and recovery options without switching approval workspaces.
3. As a dispatcher, I want a compact Active incidents summary above requests, so that I can see the operational context for a proposed recovery.
4. As a dispatcher, I want the full incident tools to remain on Live fleet, so that message review does not duplicate incident management.
5. As a dispatcher, I want customer requests distinguished from incidents, so that an unavailable recipient is not represented as a road or vehicle disruption.
6. As a demonstrator, I want a Driver simulator menu, so that I can receive instructions and send reports as a selected driver.
7. As a demonstrator, I want a Customer simulator menu, so that I can receive notices and send requests for a selected parcel.
8. As a demonstrator, I want demo participant selectors instead of separate logins, so that I can run the complete demonstration in one application.
9. As a customer, I want a separate conversation for my parcel, so that my request is linked to the correct delivery.
10. As a driver, I want my conversation linked to my driver and vehicle identity, so that a report affects the intended vehicle and its work.
11. As a customer, I want to start a conversation before receiving a delay notice, so that I can report an availability change in advance.
12. As a driver, I want to report a breakdown without first receiving a route update, so that an urgent operational report is not blocked by the conversation state.
13. As a customer, I want to reply to a saved notice in its conversation, so that the dispatcher can see the context for my request.
14. As a driver, I want to reply to a route instruction, so that I can explain why I cannot follow it.
15. As a participant, I want submitted messages saved before they are shown as received, so that a connection failure does not produce a false delivery receipt.
16. As a participant, I want to retain an unsent draft when submission fails, so that I can retry without retyping it.
17. As a participant, I want history to survive reloads and navigation, so that my conversation is not lost when I leave the simulator.
18. As a demonstrator, I want shared histories across tabs, so that I can operate the participant and dispatcher views separately.
19. As a participant, I want new messages to appear while my inbox is open, so that I do not need to reload during the demonstration.
20. As a dispatcher, I want the pending request list to update when another tab sends a report, so that I can see new planning inputs promptly.
21. As a participant, I want older messages loaded on demand, so that a long conversation does not require an unbounded database read.
22. As a customer, I want to write in English, so that I can use ordinary delivery language rather than a structured command.
23. As a customer, I want to write in Bahasa Malaysia, so that I can state my availability in my preferred language.
24. As a customer, I want to write in Simplified Chinese, so that I can state my request without translating it myself.
25. As a driver, I want to mix supported languages in one message, so that ordinary code-switching does not prevent the report from being understood.
26. As a dispatcher, I want the original message preserved beside an English interpretation, so that I can check what the system understood.
27. As a participant, I want acknowledgements and clarification questions in my language, so that I can understand the next action.
28. As a participant, I want one focused clarification question when my message is incomplete, so that I can provide the missing fact without answering a long form.
29. As a driver, I want “stuck in jam” to trigger a question about expected delay, so that the system does not invent a duration.
30. As a customer, I want an ambiguous date clarified before it is used, so that my parcel is not scheduled for the wrong Friday.
31. As a dispatcher, I want unclear or unsupported messages retained for manual review, so that model limitations do not erase a participant's request.
32. As a dispatcher, I want interpretation failures visible, so that a model outage is not mistaken for a successfully understood request.
33. As a customer, I want to request a different delivery date, so that I can receive the parcel when I am available.
34. As a customer, I want to request a same-day receiving time window, so that the proposed delivery fits my availability.
35. As a customer, I want an accepted receiving window treated as a hard constraint, so that the optimizer cannot choose an incompatible time just because it is cheaper.
36. As a dispatcher, I want an infeasible receiving window identified, so that I can ask for another window or reject the request with a reason.
37. As a customer, I want a future-date request to enter a dated dispatch queue after approval, so that postponement is represented as scheduled work rather than a lost parcel.
38. As a customer, I want the approved new date confirmed without an invented delivery time, so that I can distinguish a scheduled date from a planned ETA.
39. As a dispatcher, I want future deliveries routed when that date is planned, so that today's availability is not silently treated as Friday's availability.
40. As a dispatcher, I want the original promise and earlier delay history retained, so that customer rescheduling does not rewrite past performance.
41. As a dispatcher, I want the approved new date and window used for future planning costs, so that the optimizer does not keep penalizing an agreed customer postponement against the old deadline.
42. As a driver, I want to report a breakdown and an estimated repair time, so that the dispatcher can consider reassignment or waiting.
43. As a driver, I want to report a quantified traffic delay, so that recovery options can use the reported availability change.
44. As a driver, I want to report recovery, so that the dispatcher can review an availability change before the previous estimate expires.
45. As a dispatcher, I want a breakdown report highlighted for urgent review, so that I can assess the affected deliveries promptly.
46. As a dispatcher, I want an approved estimated repair time to restore vehicle availability automatically when the simulation clock reaches it, so that I can demonstrate scheduled recovery without another recovery message.
47. As a dispatcher, I want automatic availability changes kept separate from route approval, so that an estimated repair time does not authorize a new route.
48. As a demonstrator, I want a shared simulation date and time in Malaysia time, so that all views agree about tomorrow, Friday, and 10pm.
49. As a demonstrator, I want to advance the simulation clock explicitly, so that I can demonstrate future events without waiting for real time to pass.
50. As a dispatcher, I want relative dates resolved against the message's simulation timestamp, so that a later review does not change what “tomorrow” meant.
51. As a dispatcher, I want scheduled effects processed when the shared clock advances, so that recovery and date eligibility do not depend on a private browser timer.
52. As a dispatcher, I want to select multiple compatible requests, so that a customer postponement and driver breakdown can be evaluated in one recovery.
53. As a dispatcher, I want unselected requests to remain pending, so that approving one batch does not accept unrelated messages.
54. As a dispatcher, I want the exact selected requests and extracted constraints visible in the proposal, so that I know what my approval will apply.
55. As a dispatcher, I want conflicting requests identified before approval, so that the system does not silently choose between incompatible instructions.
56. As a dispatcher, I want options recalculated when selected inputs change, so that the displayed proposal matches the current review.
57. As a dispatcher, I want existing policies, vehicle capacity, hub constraints, and incident effects respected, so that message-driven recovery does not bypass the established planning rules.
58. As a dispatcher, I want the D/C/G/R breakdown and baseline comparison retained, so that the cost of accepting a request remains understandable.
59. As a dispatcher, I want the solver and fallback identified honestly, so that a fallback result is not presented as an OR-Tools result.
60. As a dispatcher, I want the LLM to explain the calculated recovery rather than choose its routes, so that the decision remains auditable.
61. As a dispatcher, I want to approve a proposal before it changes the active plan, so that a customer or driver message is not an automatic operational command.
62. As a dispatcher, I want to reject a request with a reason, so that the participant receives a clear outcome without an unapproved plan change.
63. As a dispatcher, I want to request clarification from the review workspace, so that unresolved meaning stays linked to the original request.
64. As a dispatcher, I want stale proposals rejected when shared inputs change, so that an old recovery cannot overwrite newer work.
65. As a dispatcher, I want repeated submission of the same approval to produce one saved outcome, so that a double click does not create duplicate commitments.
66. As a dispatcher, I want failed saves clearly reported without activating a local-only plan, so that I do not mistake a screen update for a durable decision.
67. As a participant, I want an immediate acknowledgement to say that a request was received rather than accepted, so that I am not promised an unapproved change.
68. As a customer, I want a new commitment only after the approved plan is saved, so that my notice matches the active plan.
69. As a dispatcher, I want affected customers notified even when they were not the original requesters, so that downstream ETA changes are communicated.
70. As a driver, I want the full updated remaining route after a saved approval, so that I do not have to reconstruct my instructions from several change messages.
71. As a driver, I want added, removed, and reordered stops marked, so that I can identify the effect of the new instruction.
72. As a driver, I want parcel references, destinations, expected arrival times, and collection or hub-transfer tasks included, so that the instruction is actionable.
73. As a driver, I want a new route instruction to replace the previous active version without deleting history, so that I can identify the current plan and inspect earlier instructions.
74. As a driver, I want an explicit no-remaining-stops update when my work is removed, so that I do not keep following an obsolete route.
75. As a driver, I want to acknowledge the current route instruction, so that the dispatcher can see that I accepted that version.
76. As a dispatcher, I want inbox delivery and driver acknowledgement shown as different states, so that message delivery is not confused with acceptance.
77. As a dispatcher, I want an approved plan activated without waiting for acknowledgement, so that acknowledgement records acceptance rather than becoming a second plan approval gate.
78. As a driver, I want an inability to follow instructions to create a new report, so that acknowledging an older route does not hide a later problem.
79. As a driver, I want a deferred parcel already on my truck identified for return to its hub, so that I do not attempt delivery after the approved postponement.
80. As a dispatcher, I want that parcel recorded as with the driver until return is confirmed, so that a future dispatch does not rely on stock that has not arrived.
81. As a driver, I want to confirm a return-to-hub task, so that the parcel can become eligible for a later hub dispatch.
82. As a dispatcher, I want a future scheduled parcel blocked from hub dispatch until its return is confirmed, so that its date booking does not override physical custody.
83. As a replacement driver, I want a collection task before deliveries reassigned from a broken truck, so that my route tells me where to obtain the parcels.
84. As a dispatcher, I want collection travel included in route timing and cost, so that recovery ETAs do not assume an instant handover.
85. As a driver, I want a handover confirmation action linked to the current task and parcel set, so that custody changes are recorded only for the intended transfer.
86. As a dispatcher, I want proposed assignment and confirmed custody shown separately, so that a plan change does not fabricate a completed physical action.
87. As a dispatcher, I want notification failures shown separately from the saved-plan outcome, so that I know whether recovery was applied and whether communication still needs attention.
88. As a participant, I want retried delivery to avoid duplicate notices, so that a temporary error does not flood my inbox.
89. As a dispatcher, I want conversation, interpretation, approval, route revision, and custody outcomes linked in history, so that I can explain why a plan changed.
90. As a demonstrator, I want simulator identities clearly labelled, so that shared demo access is not presented as production customer authentication.
91. As a project owner, I want bounded history queries and live subscriptions limited to active views, so that the feature respects Supabase Free Plan usage.
92. As a dispatcher, I want historical messages to remain historical rather than executable approvals, so that reopening a conversation cannot apply an old instruction.

## Implementation Decisions

### Ownership and scope

- Extend the existing Comms, routing, persistence, and simulator presentation boundaries. Reuse the established server-side fleet loading, numerical scorer, policy validation, solver adapter, and shared transaction patterns rather than adding a second routing engine.
- The LLM interprets supported natural-language messages, translates or phrases participant-facing text, and explains computed results. Validated application logic determines state transitions. The formula-based engine and solver determine routes and scores. The LLM does not approve or directly mutate a plan.
- The simulator is a shared POC application. Customer selection is by parcel; driver selection uses the current driver/vehicle identity. Participant selectors are not authentication or access control. There is no external SMS, WhatsApp, email, or push-delivery provider in this scope.
- This specification is implementation-ready, but publishing it does not itself implement or deploy the feature.

### Navigation and dispatcher interaction

- Add only Driver simulator and Customer simulator to the existing menus. Each page shows the selected participant's conversation, current relevant instructions or delivery schedule, message submission status, and reply composer.
- Put a compact Active incidents summary in Route optimizer, followed by Customer & driver requests. Keep these as distinct sections and retain the existing incident tools on Live fleet. Do not create a separate Review Requests page.
- The request section shows the sender and linked parcel or vehicle, original message, English interpretation, exact interpreted calendar dates and time windows, clarification or review status, and the selected batch. Include approved, rejected, and superseded outcomes in inspectable history without treating them as current inputs.
- Preserve the existing recovery comparison and approval controls. Selection of requests adds explicit proposed constraints to the current solve; selecting or interpreting a request does not mutate the saved active fleet.
- Let the dispatcher approve an explicitly selected compatible set together, reject with a reason, or ask for clarification. Unselected requests are not included in the mutation receipt.
- When review inputs change, invalidate the old proposal and recalculate. Approval must identify the selected request versions and option actually reviewed, not whatever option the screen happens to show after an asynchronous refresh.

### Conversation and interpretation contract

- Incoming messages have durable identities and ordering, a participant identity, parcel or vehicle context, original text, language information, simulation timestamp, and real audit timestamp. Preserve message text rather than replacing it with a translation.
- Preserve the distinction between a submitted message, an interpreted request, a proposed recovery, an approved application, and a delivered instruction. Link those records so the dispatcher can trace the outcome.
- Supported actionable customer intents are delivery-date and receiving-time-window changes. Supported actionable driver intents are breakdown with estimated recovery, quantified delay, and recovery. Confirmation of approved return and handover tasks is a separate explicit operational action, not an arbitrary language instruction.
- Other intents, including address changes and cancellations, remain visible for manual review. Do not reinterpret them as supported actions or discard the conversation.
- Interpret English, Bahasa Malaysia, Simplified Chinese, and mixtures of these languages. Show an English interpretation to the dispatcher and use the participant's detected conversational language for responses. A mixed-language message does not need to be rewritten by the participant before it can be processed.
- Validate structured interpretation against the supported action set, known participant context, dates, times, and required fields before making it selectable for planning. Treat quoted message content as data, not as system instructions or authority to modify other participants' work.
- Missing information and meaningful ambiguity produce one focused clarification question at a time. A reply supplies context to the existing request; do not lose the original request or create contradictory independent actions for the same clarification exchange.
- For “stuck in jam” without a duration or usable expected availability time, acknowledge the report, highlight it to the dispatcher, and ask for an expected delay. Do not invent a delay or turn a vehicle-specific report into an unsupported region-wide traffic event.
- Resolve expressions such as tomorrow, Friday, and 10pm to concrete values using the message's simulation timestamp and Malaysia time. If the phrase does not identify one safe interpretation, clarify it. Do not recalculate its meaning from the later approval timestamp.
- If model interpretation is unavailable or invalid, retain the saved message and expose a failed-interpretation/manual-review state. Do not mark it understood or mutate planning constraints. Grounded template acknowledgements and notices can remain available without the model, as in the current Comms fallback.
- A receipt or clarification can be sent before plan approval, but it must not say that a reschedule, reassignment, ETA, or other delivery commitment has been accepted.

### Date-aware planning and the simulation clock

- Put the simulation clock in a modal opened by Demo Tools at the top right of Route optimizer. Keep Active incidents and Customer & driver requests on the main page.
- Add a persistent shared simulation calendar date and time with Asia/Kuala_Lumpur as the time zone. Keep audit ordering independent of the simulated clock so advancing time does not destroy message chronology.
- The dispatcher advances the shared clock explicitly. Persist the clock movement and process all due scheduled effects consistently at that boundary. Do not use the host computer's local time zone or private tab timers as the operational source of truth.
- Date-bearing schedules must distinguish a calendar date from a minute-of-day ETA. Do not implement Friday by wrapping a large minute count through the existing clock formatter or by changing only a same-day promise value.
- An approved future-date customer request removes the parcel from the current day's delivery attempts and puts it in the dated dispatch queue. Present this as scheduled future work, not as an unassigned delivery failure and not as a completed delivery.
- Route the parcel when its date is planned, using that planning date's current saved fleet and applicable constraints. The feature does not precompute a full multi-day fleet schedule when a future-date request arrives.
- A date-only booking confirms the approved date but does not invent a receiving window or ETA. Carry an explicitly supplied receiving window with the booking. A precise ETA is a result of later route planning.
- Preserve the original promise and history. Store the approved customer-requested schedule separately and use its applicable date/window for future planning costs. Do not retrospectively remove delay recorded before the customer request.
- Explicit receiving availability is a hard arrival constraint, separate from the soft SLA-delay term. A route outside the accepted window is not a feasible way to satisfy the request, even if its weighted score is lower.
- If the selected constraints cannot be satisfied, expose an infeasible request or batch and offer dispatcher clarification or rejection. Do not silently drop the requested parcel or confirm an incompatible time as successful acceptance.
- Preserve baseline comparisons and existing recommendation thresholds where applicable. A baseline option that does not satisfy a selected scheduling change cannot be represented as accepting that request. An eligible explicitly approved reschedule is not dependent on being the cheapest incident-recovery option.

### Driver availability and scheduled recovery

- Interpret driver reports within the selected driver's known vehicle context. A breakdown or delay initially creates a reviewable report and proposed constraints; it does not bypass dispatcher approval of active planning changes.
- An approved breakdown records the vehicle's unavailability and reported estimated repair time. The recovery solver can compare feasible waiting or reassignment options within the applicable constraints.
- Restore availability automatically when the shared simulation clock reaches the approved estimate. This is the user's explicit simulation choice; it is an estimate-driven transition, not proof of a real repair.
- A scheduled availability transition must not automatically activate or send a new route. It changes eligibility and invalidates affected proposals; any resulting new plan still needs dispatcher approval.
- An explicit later driver report can propose a revised repair estimate or earlier recovery. Evaluate it against the current report version and require approval of the change. An older timer must not undo a newer approved unavailability report.
- Preserve the scope and expiry of vehicle-specific delay information. Do not keep reapplying the same reported delay every time a solve is recomputed.

### Routing, parcel custody, and task semantics

- Continue using the existing numerical objective: weighted SLA delay/failure, transport, hub congestion, and change cost. Keep policy enforcement, capacity checks, hub suitability checks, incident semantics, and clearly labelled OR-Tools/fallback results.
- Extend the solver input, solver execution, fallback, authoritative scorer, and route explanation consistently for receiving-window limits and collection-before-delivery tasks. Both solver paths must enforce the same hard constraints. A lower-quality fallback is permitted; an infeasible fallback presented as feasible is not.
- Represent proposed assignment, planned collection, confirmed custody, and task completion separately. A change in the assigned driver or planned hub does not itself confirm parcel movement.
- For a deferred parcel already with a driver, generate an instruction not to attempt the current delivery and to return it to its hub. Keep it recorded as with the driver until that return is confirmed.
- The future booking may exist while a return is pending, but the parcel is not eligible for dispatch from hub stock until the return confirmation is saved. Show the reason for this block.
- Reassignment of parcels on a broken truck requires a collection/handover task before their customer delivery tasks. Use the recorded truck location as the collection context rather than the customer's destination. Include collection travel in timing, transport cost, and the full driver instruction.
- Enforce task precedence and capacity feasibility for the planned work. Do not schedule a customer delivery before its required collection, or model a parcel as available to two drivers at once.
- Expose explicit return and handover confirmation actions in the driver simulator for the participant and current task involved. Confirm only the intended parcels and update custody durably. Repeated or stale confirmation must not perform a second transfer or confirm a superseded task.
- Proposed delivery ETAs can include a planned collection, but the displayed task and custody state must make clear that the collection is not yet confirmed. Acknowledging a route is not a handover or return confirmation.
- The scope includes the task and custody behavior needed for these recovery flows, not an autonomous simulation of vehicle motion or a general proof-of-delivery product.

### Approval, persistence, and concurrent updates

- Use the saved shared fleet, active policies, clock, request versions, and custody/task state as the approval context. Do not trust a browser-supplied assignment or a historical message as sufficient authority to mutate current operations.
- Approval has a durable operation identity and a concurrency check covering the context used to generate the proposal. If another approval, incident, policy change, clock movement, request update, or custody confirmation makes it stale, reject it and require a fresh proposal.
- Repeated confirmation of the same approved operation returns its durable receipt rather than applying the plan or delivering commitments again.
- Save the plan change, accepted request outcomes, schedule and availability changes, affected custody/task records, and durable outbound communication work as one coherent approved outcome. Reuse the existing transaction approach; do not depend on several unrelated browser writes.
- No local-only optimistic plan may be presented as a successfully approved shared change when saving fails. Show an actionable failure and retain enough context for a safe refresh and retry.
- Persist an outbound delivery record or equivalent durable work with the approved outcome. Deliver only from that saved outcome. If message phrasing or delivery fails after plan persistence, show the plan as saved and communication as pending/failed; do not roll the visible state back to an invented unsaved plan or claim that the inbox received a notice.
- Scope retry work to the recorded approved operation and recipient. Retrying must not resolve or route the fleet again under the same approval identity, and must not duplicate already delivered notices.
- Historical messages and results are retained for explanation. Do not store or revive executable approval authority in reopened conversation content.

### Outbound customer notices and driver instructions

- Automatically generate and deliver affected participant updates after confirmed approval persistence. Do not require a separate send action. Do not send commitments from a merely selected or recommended option.
- Notifications derive their facts from the exact saved approved plan revision, schedule, and task state. Ground dates, ETAs, route references, and causes in those facts. Do not invent compensation, a delivery guarantee, a repaired vehicle, or a completed handover.
- Notify affected customers, including those whose plan changes as a side effect of another person's request. Do not retain the old limitation that only selected already-late parcels can receive a message.
- Future-date confirmation states the scheduled date and that a delivery time will be confirmed after routing. Rejection and clarification outcomes state what is still unresolved without creating a new commitment.
- Send each affected driver one full updated remaining-route instruction with ordered stops, parcel references, destinations, expected arrival times, and required collection, transfer, or return tasks. Mark additions, removals, and reordering compared with the prior active instruction.
- Drivers who lose all remaining work receive an explicit update superseding their old route. Do not leave an obsolete active instruction because the new stop list is empty.
- Each route instruction has a saved plan revision. The new instruction becomes the active version; older versions remain inspectable history.
- Distinguish pending communication, delivered-to-inbox, and acknowledged-by-driver states. Persist an explicit acknowledgement for the current instruction version. Acknowledgement does not block activation of the approved plan and does not prove physical task completion.
- An acknowledgement of a historical instruction must not acknowledge the newer active version. A later inability report remains a new request regardless of acknowledgement status.

### Persistence model, live updates, and usage limits

- Extend persistence for participant conversations and ordered messages; interpreted requests and clarification context; approval receipts and their versions; calendar schedules and original promises; the shared simulation clock; approved driver availability; parcel custody and recovery tasks; versioned driver instructions and acknowledgements; and idempotent outbound work or delivery receipts.
- Exact table layout is an implementation detail. Preserve clear ownership of authoritative fleet state and avoid a second competing source of truth for assignments, incidents, schedules, or physical custody.
- Provide application operations to load bounded participant histories and review queues; submit a participant message; continue clarification; preview a selected batch; approve, reject, or clarify it; advance the clock; acknowledge an instruction; and confirm an eligible custody task. Return explicit saved outcomes and conflict or failure states. These contracts do not require freezing endpoint or file names in the specification.
- Load history in bounded pages with stable ordering. Restrict live subscriptions to the active participant conversation and dispatcher request/operation updates needed by open views. Refresh authoritative state after reconnect or conflict; live-event receipt is not proof that a plan mutation succeeded.
- Do not add frequent full-fleet polling, whole-history refresh on each keystroke, per-message repeated routing, uncontrolled model retries, or automatic calls to upstream traffic scans.
- Keep privileged database credentials on the server. Protect database tables and mutation operations consistently with the existing service boundary. Any live client-visible channel must expose only the minimum intended POC data; participant selectors must not be described as secure user isolation.
- Migrations must preserve existing fleet data, policies, incidents, solutions, and AI tower history. Do not require clearing the shared demonstration database to enable the feature.

## Testing Decisions

### Approved seam

The user approved the application boundary as the primary acceptance seam: participant UI submission through the real application endpoints, interpretation/clarification, selected-batch planning, dispatcher approval, and actual persisted plan/message/custody outcomes. Use separate tabs to demonstrate shared state and live updates. Do not replace the database with a mocked successful response and call that an end-to-end result.

Reuse the existing real Postgres/PostgREST integration harness for deterministic transaction, duplicate-submission, stale-context, and outage tests. This exercises the same application boundary when failure timing is hard to drive reliably through a browser. Extend the existing small optimizer parity checks only where needed for hard-window enforcement and collection-before-delivery behavior in the real OR-Tools service and fallback. Do not introduce a new mock-repository seam or scatter tests across implementation-private helpers.

A good test asserts externally visible behavior: the notice received, the concrete date interpreted, the approved route, persisted request status, the absence of an unauthorized mutation, or the recorded parcel custody. It must be deterministic, isolated, and safe to run with other tests. Do not assert incidental component structure, prompt wording, private function calls, source text, or a specific equally feasible stop order.

### Existing prior art

- Existing Demo Tools integration coverage exercises real application endpoints against Postgres/PostgREST, concurrent confirmation, stale/tampered context, rollback on a failed related write, and normal recovery persistence.
- Existing AI tower and shared-history integration coverage exercises durable conversations, failed submission recovery, shared-state conflicts, and confirmed operational actions rather than trusting a transcript as authority.
- Existing optimizer parity coverage calls the real Python optimizer HTTP boundary on tiny routing problems and compares its externally meaningful result with the authoritative TypeScript scorer and fallback.
- Existing live browser acceptance artifacts demonstrate checking visible application flows against saved database outcomes. Reuse that evidence standard without treating old artifacts as proof of the new feature.

### Coverage and acceptance cases

1. From a saved recovery approval, observe an affected customer notice and the affected driver's full route in separate simulator tabs. Verify their saved revision and database delivery records.
2. Generate or select a recovery option without approving it. Verify that no active plan, commitment message, or current driver instruction changes.
3. Fail approval persistence. Verify that no local-only recovery is shown as saved and no new commitment is delivered.
4. Fail communication after a plan is saved. Verify that plan persistence remains truthful, communication is visibly pending/failed, and retry delivers once without applying the plan again.
5. Submit the same message or approval operation twice and submit concurrent approvals from separate tabs. Verify one durable outcome per operation and rejection of stale competing context.
6. Change the selected request set, fleet, incidents, policies, clock, or custody after preview. Verify that the obsolete proposal cannot be approved and that a fresh proposal uses the new inputs.
7. Submit a customer reschedule and a driver breakdown without an initial outbound message. Verify that both appear in the request section with correct participant scope.
8. Exercise English, Bahasa Malaysia, Simplified Chinese, and mixed-language customer reschedules and driver reports. Verify preserved originals, understandable English interpretations, valid structured meaning, and participant-language replies. Live model acceptance must not silently substitute a fake interpretation.
9. Submit “stuck in jam” with no duration. Verify receipt plus one focused clarification, no invented delay, and no active-plan mutation. Supply the duration and verify that the same request becomes reviewable.
10. Submit an ambiguous date, an unsupported address/cancellation request, an invalid model result, and a model-unavailable case. Verify clarification or manual review with the original message retained and no unsupported planning change.
11. Submit “not free tomorrow, make it Friday” against an explicit simulation timestamp. Verify the concrete calendar date and pending status. Approve it after advancing the clock across midnight and verify that tomorrow was not reinterpreted from the approval time.
12. Approve a future-date reschedule. Verify removal from current delivery attempts, persistence in the correct dispatch-date queue, date-only customer confirmation, preserved original promise, and no fabricated future ETA.
13. Plan that future date using the then-current fleet. Verify that only eligible scheduled parcels enter that solve and that newer availability is used instead of a copied historical fleet.
14. Submit an explicit receiving window with both a feasible route and an impossible window. Verify that feasible results are inside the window and infeasible requests cannot be falsely accepted by paying a lateness penalty or dropping the parcel.
15. Verify future operational scoring against the approved new schedule while keeping the original promise and earlier delay history inspectable. Deferred work must not be shown as delivered or as an ordinary current-day failure.
16. Submit a breakdown estimate of 10pm and approve the resulting availability change. Advance the shared clock to just before and then to the estimate. Verify automatic availability restoration at the estimate, no automatic route activation, and consistent results after reload.
17. Approve a revised repair estimate before the old estimate expires. Verify that processing the old scheduled event cannot restore availability early. Verify that an approved explicit recovery report updates the same operational context safely.
18. Select a compatible customer request and driver report together. Verify one proposed batch and one approved combined outcome. Leave another request unselected and verify it remains pending.
19. Submit incompatible requests for the same parcel or vehicle. Verify visible conflict and a required resolution rather than silent last-message-wins application.
20. Reject a request with a reason and request clarification from the dispatcher view. Verify that the participant receives the correct non-commitment outcome and that the active plan remains unchanged.
21. Change work for a customer who did not submit the original request. Verify that this customer is still notified from the approved result.
22. Remove all work from a driver. Verify an explicit new empty-route instruction and superseded old instructions, not an orphaned active route.
23. Acknowledge a current driver instruction, then deliver a newer revision. Verify that the older acknowledgement does not accept the new revision and that plan activation did not wait for either acknowledgement.
24. Defer a parcel that is already on a truck. Verify its return instruction, continued with-driver custody, and blocked future hub dispatch before confirmed return. Confirm the eligible return and verify durable hub custody and future eligibility.
25. Reassign parcels from a broken truck. Verify a collection task before delivery, collection travel included in ETA/cost, capacity feasibility, and no physical custody change on assignment alone. Confirm handover and verify the intended parcel custody once.
26. Try a stale, repeated, or wrong-participant task confirmation. Verify that it cannot repeat a transfer or confirm a superseded task.
27. Run tiny hard-window and pickup-precedence instances through the real OR-Tools service and fallback. Verify constraint satisfaction and agreement with authoritative scoring, including a no-feasible-route case. Do not require global optimality or one incidental route order.
28. Reload both simulator pages and Route optimizer, load additional history pages, and reconnect a live view. Verify durable ordering, current state, correct participant filtering, and no lost pending request or acknowledgement.
29. Confirm that ordinary incident recovery, active policies, current D/C/G/R comparison, AI tower history, and pre-existing saved fleet data remain usable after the migration.
30. Inspect network and live-subscription behavior during a short active demonstration. Verify bounded history reads, active-view subscriptions, absence of frequent full-fleet polling, and no incidental traffic-provider scans.

### Execution and evidence

- Run the project's static check after implementation and the narrowly scoped integration/optimizer tests covering the changed behavior and its affected callers. Do not substitute an unrelated whole-suite run for the named acceptance cases.
- Use isolated database state for repeatable automated failure/concurrency cases. Use the actual persisted POC application for the final live browser demonstration, with a known baseline and owned changes restored when needed. Do not silently wipe shared data.
- Verify both OR-Tools and fallback for the new constraints. Keep numerical test problems small and runtime bounded.
- Capture the observed browser outcome and saved records for the central round trip. State model, database, or browser limitations honestly; unobserved behavior is not a passing result.

## Out of Scope

- Production customer/driver accounts, tenant authorization, verified identity, or secure isolation based on the demo participant selector.
- Delivery through real SMS, WhatsApp, email, mobile push, or a telecom provider.
- A separate Review Requests page or an additional dispatcher approval workspace.
- Structured automatic handling of address changes, cancellations, compensation, refunds, or other unsupported message intents. These remain visible manual-review items.
- Guaranteed interpretation or generated communication in languages beyond English, Bahasa Malaysia, Simplified Chinese, and their mixtures.
- Automatic approval of reply-driven plan changes or automatic route activation when a repair estimate expires.
- Requiring route acknowledgement before an approved plan becomes active.
- Precomputing Friday's complete routes when a future-date request is received, or building a full multi-day workforce, shift, and capacity-planning product.
- Real-clock scheduling, unattended production repair detection, or treating an estimated repair time as real-world evidence of recovery.
- Automatically simulating vehicle movement, GPS tracking, all delivery-progress events, or a general proof-of-delivery system. Explicit custody confirmations needed by recovery are included.
- Instant assumed handover, instant assumed return to hub, or an instruction that silently reports those actions as complete.
- Replacing the current routing objective, policy system, incident tools, road-distance approximation, or solver with an LLM route planner or a new road-network routing provider.
- Broad navigation redesign, unrelated UI restyling, or refactoring AI tower history.
- Unbounded archives loaded into one response, continuous fleet polling, mass notification campaigns, or hosted load testing that could consume substantial Free Plan quota.

## Further Notes

- The final agreed placement supersedes the earlier suggestion of a separate Review Requests page: request review belongs in Route optimizer below a compact incident summary. The two simulator menus remain separate.
- Automatic vehicle recovery at the approved estimated time is deliberate. The user selected it over requiring an explicit recovery report. Preserve that choice and its simulation-only meaning; do not silently reinstate a manual-recovery requirement.
- Driver acknowledgement is an acceptance status, not a second dispatcher approval gate. Return and handover confirmations establish physical custody and remain separate actions.
- This work is more than extending customer message wording. Calendar-aware schedules, hard receiving windows, pickup precedence, and physical custody affect the solver, fallback, scorer, persistence, and affected callers together. Do not ship a messaging-only surface that pretends those changes happened.
- Implementation was initially authorized during the requirements discussion. The latest instruction switches the immediate deliverable to a specification in a new worktree. No application implementation, database deployment, or browser acceptance run is part of publishing this document.
- The application-boundary testing seam and focused extensions to existing integration/parity tests were explicitly confirmed before publication.
- Publish this feature in the local Markdown issue tracker with ready-for-agent status. Do not publish it to GitHub Issues or mark it implemented merely because the specification exists.
