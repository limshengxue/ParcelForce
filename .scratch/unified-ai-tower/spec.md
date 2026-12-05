# Unified AI tower: conversational policies and fleet assistance

Status: resolved

## Problem Statement

The dispatcher uses two separate AI tower forms: Policy as text and Ask the tower. They must move between those forms to create business policies, inspect fleet problems, ask what-if questions, and preview corrective actions. Progress is mostly a busy indicator followed by a final response, so it is difficult to see what the agents actually did or where a request failed.

Policy compilation can also reject a request that the routing engine already supports. For example, the engine permits a policy that keeps priority-3 parcels with their original driver unless that driver's vehicle is down, but the current model instructions do not explain that exception. The model can return an empty rule list and a technical unsupported warning, which passes structural validation and leaves the dispatcher unsure whether anything was created.

The dispatcher needs a conversational interface that preserves the full meaning of a business request, asks clear questions when the meaning is uncertain, shows real execution progress, and presents understandable results. A suggestion, streamed interpretation, or conversation reply must never be mistaken for an activated policy or an applied route plan.

## Solution

Replace the two AI tower tabs and their forms with one chatbot-like conversation for business policies and fleet assistance. Keep saved policy management in a compact, collapsible Policies section above the conversation.

Run the Policy and Tower Planner/Narrator agents with Pydantic AI inside the existing optimizer FastAPI service. Require provider-native JSON Schema structured output and Pydantic validation for their model-generated contracts. Connect the unified chat to real execution events through AG-UI.

For policies, first interpret the request into typed intent. Then validate its references, conditions, and scope and compile an exact match to the existing eight policy capabilities in TypeScript. Ask one clarification at a time when needed. If any clause is unsupported or unresolved, do not create an activatable partial policy. Present a plain-language preview and require an explicit Activate action.

For fleet questions, retain the existing deterministic tools, cost calculations, what-if behavior, and Resolve previews. Show verified tool results as readable cards. Require explicit confirmation before policy activation or incident simulation. Route-plan approval remains in Resolve.

Keep conversation history in browser-tab session storage, including reloads. Do not introduce persistent server-side chat threads or per-event database writes. Model or service failures fail closed. If tools finish but narration fails, show the verified results and clearly identify the failed summary.

## User Stories

1. As a dispatcher, I want one AI tower conversation for policies and fleet questions, so that I do not have to choose between two forms.
2. As a dispatcher, I want a familiar chat composer and message history, so that I can work through a request conversationally.
3. As a dispatcher, I want to enter my own wording rather than a fixed command, so that I can express the operational problem naturally.
4. As a dispatcher, I want clear example prompts without a large form, so that I can discover supported requests without losing the conversation.
5. As a dispatcher, I want follow-up questions to retain their relevant context, so that I do not have to repeat a delivery ID or policy request.
6. As a dispatcher, I want the assistant to distinguish policy creation from a fleet question or a what-if request, so that the correct workflow handles my message.
7. As a dispatcher, I want to see real progress while the agent works, so that I know whether it is interpreting, checking data, using tools, or preparing a result.
8. As a dispatcher, I want progress messages to describe actual completed or running work, so that I am not misled by simulated activity.
9. As a dispatcher, I want unfinished model output clearly separated from validated results, so that I do not treat a partial interpretation as a policy.
10. As a dispatcher, I want failed or interrupted runs to stop looking busy, so that I know whether I need to retry.
11. As a dispatcher, I want a business policy translated into an explicit meaning before it becomes an engine rule, so that important conditions are not lost.
12. As a dispatcher, I want the interpreted policy to retain the parcels, drivers, conditions, exceptions, quantities, and units I specified, so that the result matches my request.
13. As a dispatcher, I want the assistant to ask a specific clarification when my wording has materially different meanings, so that it does not choose an unsafe assumption.
14. As a dispatcher, I want only one clarification question at a time, so that I can answer without being overwhelmed.
15. As a dispatcher, I want clarification answers connected to my original request, so that the final policy reflects the complete instruction.
16. As a dispatcher, I want original-driver and current-driver references distinguished, so that a policy does not silently protect the wrong assignment.
17. As a dispatcher, I want vehicle, driver, hub, and delivery references checked against the available fleet context, so that invented or ambiguous identifiers cannot become active policies.
18. As a dispatcher, I want a breakdown exception evaluated when routes are planned, so that a standing policy remains correct as vehicle status changes.
19. As a dispatcher, I want priority-3 parcels kept with their original driver while that vehicle works, so that premium deliveries are protected from unnecessary reassignment.
20. As a dispatcher, I want reassignment permitted when the original vehicle is down under that conditional policy, so that stranded parcels can be recovered.
21. As a dispatcher, I want an unconditional prohibition distinguished from a prohibition with a breakdown exception, so that the assistant does not weaken my instruction.
22. As a dispatcher, I want an unsupported condition identified in plain language, so that I understand what the engine cannot enforce.
23. As a dispatcher, I want a request with several clauses compiled as a whole or not at all, so that an important unsupported clause cannot be silently discarded.
24. As a dispatcher, I want a clear statement when no policy was created, so that I know existing operational rules have not changed.
25. As a dispatcher, I want a readable preview of every rule in a ready policy, so that I can approve the actual behavior rather than technical JSON.
26. As a dispatcher, I want technical interpretation and validation details available on demand, so that I can inspect a problem without reading them in every normal reply.
27. As a dispatcher, I want policy activation disabled until the whole request is ready, so that unresolved or unsupported requests cannot take effect.
28. As a dispatcher, I want to activate a policy through an explicit action card, so that interpretation alone does not change operations.
29. As a dispatcher, I want a changed request to invalidate its older preview, so that I cannot activate rules compiled from text I have replaced.
30. As a dispatcher, I want an old action card rechecked against current fleet context before use, so that stale results do not authorize an incorrect change.
31. As a dispatcher, I want repeated clicks on the same confirmation to avoid duplicate changes, so that a slow response cannot create duplicate policies or incidents.
32. As a dispatcher, I want a collapsible Policies section with an active count above chat, so that I can inspect operational rules without searching old messages.
33. As a dispatcher, I want to inspect the text and interpreted rules of saved policies, so that I can understand what the optimizer must obey.
34. As a dispatcher, I want to enable or disable a saved policy through an explicit control, so that I can change which rules apply to the next Resolve.
35. As a dispatcher, I want to delete a saved policy through an explicit control, so that obsolete rules can be removed without a model making the decision.
36. As a dispatcher, I want active policies preserved when I clear the conversation, so that clearing messages is not an operational reset.
37. As a dispatcher, I want to adjust scoring weights through supported policy requests, so that corrective options reflect my operational priorities.
38. As a dispatcher, I want to increase the late or failed penalty for a selected parcel priority, so that the optimizer can protect more important deliveries.
39. As a dispatcher, I want to preserve original assignments for a priority or named deliveries with the supported exception, so that the restriction has a precise scope.
40. As a dispatcher, I want specified vehicles excluded from the solver's eligible pool, so that it does not propose new work for unavailable resources.
41. As a dispatcher, I want a minimum driver speed factor for a selected priority, so that compatible deliveries can be assigned to suitable drivers.
42. As a dispatcher, I want to cap vehicle load as a share of capacity, so that proposed plans respect a supported load policy.
43. As a dispatcher, I want hub redirects prohibited when requested, so that the optimizer does not move parcels between hubs against policy.
44. As a dispatcher, I want a limit on the number of parcels with driver or hub changes, so that disruption stays within an explicit bound.
45. As a dispatcher, I want the assistant to explain the supported meaning of a limit, so that driver-only requests are not silently treated as driver-or-hub limits.
46. As a dispatcher, I want a fleet overview in the conversation, so that I can understand the current operational state.
47. As a dispatcher, I want to list affected deliveries and use the existing supported filters, so that I can inspect the work that needs attention.
48. As a dispatcher, I want to ask why a named delivery is late, critical, or stranded, so that I can identify the cause.
49. As a dispatcher, I want to ask hypothetical disruption questions without changing the live fleet, so that I can compare possible outcomes safely.
50. As a dispatcher, I want read-only Resolve previews to use the existing formula, active policies, and optimizer, so that chat results agree with the rest of the application.
51. As a dispatcher, I want verified result cards with relevant identifiers and computed values, so that I can inspect evidence rather than rely only on prose.
52. As a dispatcher, I want narrated numbers checked against deterministic results, so that structured output is not mistaken for factual accuracy.
53. As a dispatcher, I want to open a proposed correction in Resolve with the selected deliveries and constraints, so that I can use the established approval workflow.
54. As a dispatcher, I want incident simulation to require a separate confirmation card, so that discussing a hypothetical incident never injects it.
55. As a dispatcher, I want the UI to report successful operational actions only after the action succeeds, so that a failed save is not presented as completion.
56. As a dispatcher, I want useful completed tool results retained if narration fails, so that a failed summary does not discard verified work.
57. As a dispatcher, I want narration failure clearly labelled, so that I know which part of the response is missing.
58. As a dispatcher, I want model, service, and schema failures reported clearly with a retry option, so that I can recover without receiving a guessed policy or plan.
59. As a dispatcher, I want messages and clarification context preserved across reloads in the same browser-tab session, so that a reload does not force me to start again.
60. As a dispatcher, I want restored action cards treated as stale until revalidated, so that saved messages cannot bypass current checks.
61. As a dispatcher, I want New chat and Clear chat controls, so that I can manage conversation context without deleting fleet data or saved policies.
62. As a dispatcher, I want keyboard-accessible messages, clarification controls, and confirmation cards, so that I can complete the workflow without a pointer.
63. As a dispatcher, I want the conversation and cards to work on narrow screens and in both themes, so that the unified interface remains usable on my device.
64. As a project maintainer, I want native structured output and Pydantic validation for the migrated agents, so that malformed model responses cannot enter the business workflow unchecked.
65. As a project maintainer, I want unsupported provider capabilities reported rather than silently replaced with weaker output modes, so that deployment behavior matches its configured guarantee.
66. As a project maintainer, I want the migrated agents hosted in the existing Python service, so that deployment does not require another agent service process.
67. As a project maintainer, I want deterministic routing tools and policy enforcement to remain in TypeScript, so that Python does not become a second source of business-rule truth.
68. As a project maintainer, I want the eight capability meanings, compiler mappings, and user descriptions kept consistent, so that a supported engine exception is not hidden from interpretation.
69. As a project maintainer, I want privileged keys and internal tool access kept server-side, so that chat history and streamed events cannot expose credentials or authorize arbitrary requests.
70. As a project maintainer, I want bounded model requests, tool calls, and event traffic, so that a conversation cannot create an uncontrolled cost or retry loop.
71. As a project maintainer, I want no per-token database writes or new server-persisted chat threads, so that the feature respects the Supabase Free Plan.
72. As a project maintainer, I want workflow-level tests with controlled external model responses and isolated data, so that failures can be reproduced without changing hosted fleet state.
73. As a project maintainer, I want existing Critic, Recommender, Comms, and Resolve behavior preserved outside the unified chat, so that this migration does not become an unplanned rewrite of all AI features.

## Implementation Decisions

### Scope and service boundary

- Replace the separate AI tower policy and question interfaces with one conversation. Preserve their existing supported capabilities and the agent-crew help content where it remains useful.
- Host Pydantic AI Policy and Tower Planner/Narrator agents in the existing optimizer FastAPI application. Do not introduce a separate agent service process.
- Use asynchronous model handling and preserve the optimizer's existing request behavior. Model waiting must not block the application event loop or introduce global conversation state shared across users.
- Keep formula scoring, policy enforcement, fleet tools, and route-option construction in TypeScript. Keep OR-Tools as the optimizer. Existing deterministic solver fallback behavior outside model interpretation is not removed by the fail-closed policy decision.
- The shared service becomes a runtime dependency for the unified chat. If it is unavailable, chat must report that failure; it must not route back to the old native model client or an offline keyword planner.
- Retain existing model clients only for the unmigrated Critic, Recommender, and Comms workflows outside chat. Remove obsolete Policy and Tower model-call paths and the replaced UI, rather than retaining hidden alternate implementations.

### Model configuration and structured contracts

- Preserve the configured server-side provider, model, and endpoint settings for the migrated agents. Python must receive configuration through trusted server configuration, not browser-supplied keys or arbitrary provider URLs.
- Use provider-native JSON Schema output with Pydantic validation for policy interpretation and structured Tower planning/narration envelopes. Do not silently substitute tool-output mode, prompt-only JSON, plain text parsing, or another model.
- Check capability support against the configured endpoint/model. Report unsupported capabilities, provider refusal, malformed output, exhausted validation repair, and transport failure as explicit run failures.
- Use one normal policy-interpretation model request. Permit at most one bounded schema-repair attempt for malformed output; do not use repeated model calls to guess away unsupported meanings. Planner and Narrator requests remain separate stages when a fleet question needs tools.
- Pydantic verifies structure; reference checks, exact capability matching, numerical grounding, and human approval remain separate safeguards. Do not claim that a valid schema proves the request was understood correctly.
- Define a versioned typed exchange contract between Python and TypeScript. Keep intent field meanings and validation aligned across that boundary and reject incompatible payloads, rather than trusting model-generated dictionaries.

### Policy interpretation and context

- The Policy agent returns typed intent, unresolved clauses, and ambiguity information. It does not directly author executable engine rules or decide that unsupported intent can be approximated.
- Intent must represent scope, requested restriction or preference, original/current assignment reference, conditions, exceptions, values, and units. Include an explicit unresolved representation for clauses that cannot be interpreted safely.
- Support typed intent families for all eight existing capabilities, not just the reported priority-3 example. Do not build a general-purpose expression evaluator or execute model-generated code.
- Instructions must require meaning preservation, forbid invented identifiers, distinguish user data from instructions, and require a specific clarification instead of silently resolving a material ambiguity. Do not hard-code the reported sentence as a privileged translation example.
- Supply the original request, relevant clarification answers, domain meanings, and the minimal entity catalog needed to resolve references. The catalog includes vehicle IDs and driver names, hub IDs and names, and delivery IDs needed by scoped requests.
- Do not send the entire fleet history or unrelated conversation as policy context. Do not treat browser history, model claims, or streamed state as authority for operational changes.
- Clarification proceeds one question at a time. A follow-up answer must remain attached to the original policy request; it must not be interpreted as an unrelated new instruction unless the user starts a new request.
- When the meaning of original driver versus current driver, an exception, or a unit is unresolved, ask the dispatcher. Do not apply undocumented defaults.
- Policy conditions are standing rules. Current vehicle-down state is evaluated during route planning; it must not be compiled into a fixed list based on the status at interpretation time.

### Exact capability matching and compilation

- Establish an explicit capability contract that records supported meaning, parameters, bounds, conditions, exact compiler mappings, and dispatcher-facing descriptions. Check that contract against real enforcement behavior rather than copying incomplete prompt text or comments.
- Keep the current eight engine rule types: scoring-weight adjustment, priority penalty boost, original-assignment preservation with a down-vehicle exception, vehicle exclusion from the eligible solver pool, minimum speed by priority, maximum driver load, hub-redirect prohibition, and maximum changed-parcel count.
- Scoring weights refer to the existing delay, transport, congestion, and change-cost terms. Priority scopes refer to priorities 1, 2, and 3. Assignment preservation can be scoped by priority or delivery identifiers as supported by the engine.
- Original-assignment preservation includes the original-vehicle-down exception. An unconditional prohibition, a current-assignment reference, or a different exception is not an exact match merely because the request contains the words keep or reassign.
- The changed-parcel limit covers driver or hub changes under current engine behavior. A driver-only limit must not silently become a driver-or-hub limit.
- Respect existing legal values and supported units. Do not silently clamp, round, broaden, narrow, or replace requested semantics to make a rule pass validation.
- Validate intent structure, entity existence and unambiguous references, unresolved clauses, exact capability matching, and the compiled engine rules. Return an explicit result at the first applicable failure boundary without producing activatable partial output.
- Compilation is all-or-nothing for a submitted request. A mixed supported/unsupported request, an empty interpretation, or an unresolved clause cannot produce a ready policy.
- Distinguish ready, needs clarification, unsupported, and failed outcomes. Only ready outcomes carry rules that can be activated. Clarification and unsupported outcomes are not transport failures and must not trigger regex or keyword fallback.
- Check deterministic conflicts where they can be established from the supported rule contracts, but do not promise a general contradiction solver or declare a standing policy invalid just because no current delivery matches it.
- Existing persisted policy rules retain their current meaning. No new business capability or broad migration of stored policies is part of this change.

### Tower planning and deterministic tools

- The unified conversation must handle policy requests and the existing fleet overview, delivery listing, delivery explanation, what-if, and Resolve-preview workflows. Routing a message must retain relevant conversation context without granting that context authority over fleet state.
- The Pydantic AI Planner produces typed plans using an explicit allowlist of supported tools. Preserve bounded execution and reject unknown tools, invented arguments, and unsupported requests instead of silently substituting a different tool action.
- Bridge Python orchestration to the existing TypeScript tools through a constrained server-to-server contract. Bind each invocation to the intended run and fleet snapshot; do not expose arbitrary code execution, model-selected callback URLs, or unrestricted HTTP tools.
- Treat what-if and Resolve tool runs as read-only previews. The LLM does not select numerical costs, weaken active policies, apply route plans, activate policies, or inject incidents.
- The Narrator describes verified tool results. Retain the existing numerical grounding requirement and identify unsupported parts and tool failures clearly.
- If planning or interpretation fails, stop that work without an offline model substitute. If tools succeed but narration fails, show their verified result cards, mark the summary failure, and retain only next-step actions whose prerequisites can still be verified.
- Opening a proposed correction in Resolve must preserve the relevant delivery targets and one-off constraints. Existing route-plan approval remains in that screen.

### AG-UI and run lifecycle

- Use AG-UI as the external event contract for the unified chat. Provide a same-origin server entry point for the browser and keep Python/provider credentials and privileged tool access behind the server boundary.
- Associate messages, tool activity, results, and actions with conversation/run identifiers. Isolate concurrent conversations and reject out-of-order or superseded results that would overwrite newer request state.
- Emit progress from actual execution: planning or interpretation, tool start/completion/failure, validation, compilation, narration, and terminal outcome where those stages occur. Do not fabricate percentage progress, tool calls, thoughts, or delays for animation.
- Distinguish validated result cards from partial structured data. Do not expose hidden reasoning or present unchecked policy clauses or narrative numbers as approved facts.
- Each run must reach a clear completed, failed, or interrupted UI state. A broken event stream or reload must not leave an indefinite busy indicator or imply that pending operational actions completed.
- Do not transparently replay mutating actions when a stream disconnects or a request is retried. The same confirmation action must not create duplicate changes.
- Bound model attempts, tool execution, and conversation context. Select bounded defaults consistent with the existing application; no unbounded history replay or agent loops.

### Conversation UI and policy management

- Use a single accessible message list, composer, clarification interaction, progress presentation, verified result cards, and explicit approval cards. Do not recreate the two forms inside a new visual wrapper.
- Normal messages use dispatcher-facing language. A ready policy shows the interpreted effect; an unsupported or failed request states that no policy was created and existing policies are unchanged. Put technical JSON, traces, and validation details behind an optional Details disclosure.
- Permit only one active clarification question at a time for a policy request. Keep activation unavailable until the complete policy is ready.
- Include a compact collapsible Policies section above chat with an active count. Preserve inspection, enable/disable, and deletion of saved policies through explicit user controls; these actions must not require searching conversation history.
- Reuse established theme tokens, help behavior, and accessible interaction conventions. Verify keyboard focus, readable status announcements, scroll behavior, narrow-screen layout, and light/dark presentation.
- Preserve the existing operational workflows and controls outside the replaced AI tower forms. Do not redesign Live fleet or Resolve as part of this work.

### Approval, freshness, and persistence

- Policy compilation, data inspection, what-if analysis, and Resolve previews require no operational approval because they are read-only. Policy activation and incident simulation require an explicit action-card click. A model reply or ambiguous yes message is not authorization.
- Bind each approval to the exact validated request, result, action, and relevant context. Editing or superseding a policy request invalidates its older preview. Do not allow an edited input to activate a previously compiled policy.
- Revalidate an action card against the current fleet and policy context before executing it. If its assumptions or referenced entities changed, invalidate or refresh the preview and require confirmation of the current result.
- Use existing policy, incident, and solution persistence semantics. Report success only when the real operation succeeds; a saved-looking card or optimistic message is not proof of persistence. Where current affected actions cannot report completion or failure reliably, update their caller/result contract as part of this feature rather than displaying false success.
- Retain existing audit behavior for completed agent runs and confirmed operational actions as appropriate. Do not store one database row per token, progress event, or intermediate interpretation.
- Store conversation messages and required clarification context in browser-tab session storage. Provide New chat and Clear chat. Keep conversation state separate from fleet state and saved policies; clearing chat must not delete or disable operational data.
- Restored cards are historical, not trusted permissions. Revalidate them before execution, and mark interrupted runs honestly instead of claiming automatic background completion or guaranteed resumption.
- Do not introduce persistent server-side chat threads, cross-device history, or database schema changes for conversation retention. If browser session storage is unavailable, report the inability to retain history rather than pretending reload persistence is working.

## Testing Decisions

### Confirmed seams and prior art

- The user explicitly approved the unified chat workflow as the primary acceptance boundary: real Next.js application, real Python agent service, real TypeScript compiler/routing tools, and an isolated test database, with controlled responses only at the external LLM boundary.
- Reuse the existing isolated demo application, loopback HTTP fixture gateway, isolated PostgreSQL/PostgREST setup, and route-handler integration patterns. Existing Demo Tools tests already exercise real application operations with controlled external responses and assert saved outcomes rather than source-code wiring.
- Prefer a small number of workflow-level acceptance tests. Add focused Python structured-contract tests and TypeScript intent/compiler/enforcement tests for combinations that would make full browser scenarios too large. Do not introduce a separate mock-heavy test seam for every implementation module.
- Tests must assert consumer-visible behavior: the interpreted effect, readiness or rejection, real tool results, allowed/blocked reassignment, confirmation requirements, saved outcomes, usable controls, and observable failure states. Do not test prompt substrings, component internals, function invocation counts without an external consequence, or incidental model prose.
- Deterministic tests use controlled model responses at the external provider boundary. Do not replace the compiler, enforcement engine, tool execution, or approval path with mocks. Focused schema tests can use Pydantic AI's supported testing interfaces where they exercise the public output contract.

### Policy interpretation, compilation, and enforcement

- Exercise valid intents and invalid parameters for all eight supported capabilities, including their scope and numeric boundaries. Assert the resulting behavior or explicit rejection, not just that a rule object has the expected shape.
- Cover the reported priority-3 request through the complete interpretation-to-preview workflow. Confirm that it produces a ready policy with the breakdown exception rather than an empty success or a false unsupported result.
- Verify that a working original vehicle blocks reassignment, a down original vehicle permits it, and a later status change is evaluated without recompiling the standing rule. Check candidate construction and final option validation, not only the description shown in the UI.
- Verify that an unconditional prohibition, a current-driver restriction, a different exception, and a driver-only change limit are not silently mapped to the closest existing capability.
- Cover ambiguous names, unknown identifiers, missing fields, wrong units, unsupported clauses, empty interpretations, and mixed supported/unsupported requests. Activation must remain unavailable for the whole request.
- Cover one-at-a-time clarification, the original request plus its clarification answer, a new unrelated request while clarification is pending, and stale preview invalidation after an edit or superseding request.
- Verify reference and action freshness after fleet or policy changes and after restoring session history. Repeated confirmation must not duplicate a saved policy or incident.

### Structured output, service, and tool integration

- Exercise successful native structured output, unsupported native output capability, provider refusal, malformed structured responses, exhausted repair, provider timeout, Python-service unavailability, and service-contract mismatch. Assert fail-closed outcomes without old-client, keyword, or regex fallback.
- Confirm that output validation failures do not leak partial activatable policies and that policy conditions are not discarded merely to pass a schema check.
- Exercise the migrated Planner/Narrator against real TypeScript overview, listing, explanation, what-if, and Resolve-preview tools on small fixtures. Verify that read-only requests leave operational state unchanged and agree with the normal deterministic engine.
- Test fabricated tool names or invalid references as rejected requests, not arbitrary execution. Verify separate conversation/run isolation and that untrusted conversation text cannot authorize a mutation.
- Verify narration grounding and the partial-failure case: completed tool cards remain available, summary failure is explicit, and retained action cards still require freshness checks and confirmation.
- Keep existing optimizer behavior and the unmigrated AI workflows compatible. Run only the affected callers' focused checks, not unrelated suites or production-scale optimization cases.

### Browser acceptance and resource safety

- Drive the actual unified UI to create a policy, answer clarification, inspect its preview, activate it through a confirmation card, inspect the saved policy, enable/disable it, and delete it on isolated data.
- Drive fleet questions and a what-if request, inspect actual progress and verified results, confirm that previews do not inject incidents, confirm simulation only through its action card, and verify the Resolve handoff retains targets and constraints.
- Inspect events before the controlled provider completes so live progress cannot pass as a final transcript replay. Check terminal states after completion, failures, interrupted streams, and reloads.
- Reload the same browser-tab session and verify history and clarification retention. Verify New chat/Clear chat, stale-card handling, and preservation of active policies when messages are cleared.
- Verify keyboard operation, screen-reader names and status semantics, light/dark themes, narrow-screen rendering, scroll/focus behavior, and the collapsible Policies controls on the actual rendered interface.
- Run deterministic acceptance checks without paid provider calls. Make a bounded live-provider smoke check separately to establish that the configured endpoint/model actually supports native structured output; do not use a live model as the only regression test or assert exact prose.
- Use loopback fixture services and a disposable test database. Do not seed, reset, activate policies, inject incidents, or apply plans against hosted fleet data during verification. Keep provider and privileged database secrets out of logs, streams, history, and fixtures.
- Run the project's TypeScript static check and focused Python/TypeScript tests after the implementation is complete. No tests or model calls are required merely to publish this specification.

## Out of Scope

- Migrating every AI feature or replacing model calls used by Critic, Recommender, and Comms outside the unified chat.
- A separate Python agent service process or a general application-backend migration to Python.
- Porting or duplicating deterministic TypeScript scoring, routing tools, or policy enforcement in Python.
- New policy rule types, arbitrary logical expressions, general theorem proving, or unsupported time, geography, road, or driver-status conditions beyond existing engine capabilities.
- Silent approximation, partial-policy activation, automatic regex/keyword interpretation fallback, or provider/model/output-mode fallback.
- Autonomous policy activation, incident injection, or route-plan application based only on model text. Route approval stays in Resolve.
- Raw chain-of-thought display, artificial progress, or unchecked model-generated facts presented as verified results.
- Persistent server-side chat storage, cross-device threads, vector memory, document retrieval, or a new Supabase chat schema.
- Per-token database writes, background polling introduced for chat, unbounded agent runs, or production-scale benchmarks.
- Real SAP integration, live road-accurate routing, or redesigning the Live fleet and Resolve surfaces.

## Further Notes

- The final approved scope supersedes the earlier Policy-only UI migration: the unified conversation also migrates Tower planning and narration. The earlier decisions to use the existing optimizer service, strict native structured output, fail-closed interpretation, exact matching to eight capabilities, explicit clarification, and all-or-nothing policies remain in force.
- The user approved the complete implementation contract and then requested this specification. This artifact records that agreement; publishing it does not mean the feature has been implemented or verified.
- Schema conformance cannot prove that an interpretation preserves every nuance of natural language. The clear preview and explicit human approval remain essential even after deterministic validation succeeds.
- The reported failure is a mismatch between the Policy agent's understanding and a supported engine exception, not evidence that the engine needs a ninth rule type. Avoid a sentence-specific patch or a more elaborate prompt that still bypasses exact capability checking.
- No prototype was produced for this feature, so no prototype-derived code snippets or frozen implementation schemas are included.
- Primary protocol/framework references: [Pydantic AI structured output](https://ai.pydantic.dev/output/), [Pydantic AI AG-UI integration](https://ai.pydantic.dev/ui/ag-ui/), and [AG-UI overview](https://docs.ag-ui.com/introduction). Check the supported APIs of the selected dependency versions during implementation.
