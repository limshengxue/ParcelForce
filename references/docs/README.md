# R-Force architecture guide

[Open the interactive architecture diagram](architecture-r-force-20261203-123358/r-force.html)

This guide describes the implemented prototype, not the planned production system. Source evidence is pinned to commit `899a1ddb9c7792fa316ba83718a8658ddeb659ca` in [UltimateParcelSolution](https://github.com/WJG01/UltimateParcelSolution/tree/899a1ddb9c7792fa316ba83718a8658ddeb659ca). The diagram includes links to the source ranges that support each component.

## Documentation

- [Project overview](../README.md)
- [Business logic and scenario results](../BUSINESS_LOGIC.md)
- [Demo user manual](../USER_MANUAL.md)
- [Handoff specification](../SPEC.md)
- [Diagram specification](architecture-r-force-20261203-123358/candidate.json)
- [Validation and browser receipt](architecture-r-force-20261203-123358/r-force.finalize-summary.json)

## Runtime responsibilities

| Component | Responsibility | Source |
| --- | --- | --- |
| Browser workspace | Displays Fleet, Resolve and Tower views. Holds the current fleet state, active policies and one-off rules. Applies an approved option locally. | [ControlTower](../../src/shared/store/ControlTower.tsx#L27-L94), [ResolveWorkspace](../../src/modules/routing/components/ResolveWorkspace.tsx#L29-L57) |
| Next.js API and routing engine | Builds and scores candidate plans. Applies policy constraints. Runs the Critic and Recommender after the solver step. | [Options API](../../src/app/api/options/route.ts#L11-L22), [options engine](../../src/modules/routing/engine/options.ts#L15-L61) |
| Python optimizer | Receives a VRPTW problem at `POST /optimize`. Uses OR-Tools for capacity constraints, soft delivery deadlines, allowed drivers and optional dropped stops. | [FastAPI entry](../../services/optimizer/main.py#L16-L21), [solver](../../services/optimizer/solver.py#L9-L61) |
| LLM endpoint | Uses an OpenAI-compatible chat API for rule compilation, explanations, risk commentary, Tower planning and customer drafts. It does not choose the lowest-cost plan. | [Chat and explanation](../../src/modules/routing/engine/explain.ts#L7-L62), [policy agent](../../src/modules/agents/policyAgent.ts#L39-L49), [Tower agent](../../src/modules/agents/towerAgent.ts#L49-L90) |
| Browser data repository | Reads reference data, the latest plan, active incidents and policies directly from Supabase. Uses built-in mock data when the browser client is not configured. | [Read-only repository](../../src/lib/supabase/repo.ts#L7-L48) |
| Server persistence | Uses a server-only privileged client. Stores decisions, actions, policies and agent runs. Updates delivery assignments, hub loads, plan snapshots and issue status. | [Database writes](../../src/lib/supabase/db.ts#L42-L70), [policies and traces](../../src/lib/supabase/db.ts#L100-L117), [server client](../../src/lib/supabase/server.ts#L3-L9) |

The API layer and persistence layer run in the same Next.js application. They are separate diagram nodes to show which code owns database writes. No queue, separate agent worker, live incident feed or real SAP service is asserted by this diagram.

## Dispatcher journey

1. **Load the fleet.** The browser reads hubs, lanes, vehicles, deliveries, the latest plan, incident types, active incidents and policies. If a configured database returns no hubs, the provider loads the mock fleet and disables its persistence calls. See [initialization](../../src/shared/store/ControlTower.tsx#L38-L53).
2. **Simulate a disruption.** A manual or random incident changes browser state. The provider detects affected deliveries and submits the incident and issues to `/api/incidents`. See [incident injection](../../src/shared/store/ControlTower.tsx#L68-L85).
3. **Resolve selected deliveries.** Resolve sends the fleet state, selected targets, preset weights and combined rules to `/api/options`. A target, preset, state or rule change starts a new evaluation. See [request construction](../../src/modules/routing/components/ResolveWorkspace.tsx#L48-L57).
4. **Build candidate plans.** The engine scores the current plan as the baseline, then builds re-sequence and re-assign options. It adds hub redirect only when a target hub is down or congested and an eligible alternative exists. See [option generation](../../src/modules/routing/engine/options.ts#L15-L61).
5. **Review the result.** The API runs Recommender and Critic in parallel after option generation. It returns scores, recommendation, explanation, flags and agent trace. Agent-run persistence is best effort. See [options pipeline](../../src/app/api/options/route.ts#L12-L21).
6. **Approve or hold.** The dispatcher can choose an option. The UI disables approval when that option has policy violations. Approval applies the option to local state, adds mock SAP log lines, then submits the solution payload to `/api/solutions`. Local state changes do not wait for database success. See [approval control](../../src/modules/routing/components/ResolveWorkspace.tsx#L130-L144) and [apply](../../src/shared/store/ControlTower.tsx#L87-L93).

## Decision rules

The engine evaluates every option with `J = w1*D + w2*C + w3*G + w4*R`. The terms cover SLA delay, transport, hub congestion and operational changes. Lower J is better. J is a weighted score; it is not the same as the unweighted RM cost.

- Active policies and one-off rules affect weights, eligible drivers, capacities and option checks.
- Options with hard policy violations are excluded from recommendation.
- The best valid option must improve J by at least `STATUS_RULES.minSavingRM`, currently `1`. Otherwise the engine recommends `none`.
- The Python solver searches over transport, delay and reassignment costs. The TypeScript engine then evaluates the complete J score, including congestion.
- OR-Tools has a two-second search limit. The result is not a guarantee of a global optimum.

Sources: [candidate scoring and selection](../../src/modules/routing/engine/options.ts#L15-L61), [threshold](../../src/config/simulation.ts#L59), [Python objective and search](../../services/optimizer/solver.py#L1-L49).

## Agent control and limits

- **Policy agent:** compiles text to validated rules. Compilation is a preview; activation is a separate action. If the LLM fails or has no key, a limited keyword parser is used. See [policy endpoint](../../src/app/api/agents/policy/route.ts#L7-L15) and [compiler](../../src/modules/agents/policyAgent.ts#L22-L49).
- **One-off constraints:** combine with active policies. Despite the name, they remain active for later resolves in the current workspace until cleared. See [rule combination](../../src/shared/store/ControlTower.tsx#L51-L52) and [UI behavior](../../src/modules/routing/components/ResolveWorkspace.tsx#L90-L95).
- **Recommender and Critic:** describe the deterministic result. Their generated numbers are checked against supplied facts; failed checks use template or rule text. Critic flags are not a separate server approval gate. See [explanation](../../src/modules/routing/engine/explain.ts#L44-L62), [critic](../../src/modules/agents/criticAgent.ts#L8-L39) and [approval button](../../src/modules/routing/components/ResolveWorkspace.tsx#L130-L133).
- **Ask the tower:** selects read-only tools and explains their results. It can suggest a Resolve action or an incident simulation; it does not apply either automatically. The endpoint may still write an audit record of the query. See [Tower orchestration](../../src/modules/agents/towerAgent.ts#L49-L90) and [query audit](../../src/app/api/agents/tower/route.ts#L6-L14).
- **Comms agent:** drafts English, Bahasa Malaysia or Chinese notices from the selected plan. Drafting does not require prior approval in the current UI. It sends no customer messages. Do not assume that the recommendation's numeric grounding check also runs on Comms output. See [draft request and controls](../../src/modules/routing/components/ResolveWorkspace.tsx#L68-L73), [draft-only display](../../src/modules/routing/components/ResolveWorkspace.tsx#L136-L144) and [Comms implementation](../../src/modules/agents/commsAgent.ts#L21-L34).

## Configuration and failure behavior

| Condition | Implemented behavior |
| --- | --- |
| Browser Supabase URL or publishable key is missing | The read-only repository uses built-in mock data. |
| Configured browser data returns no hubs | The provider shows a warning, uses the mock fleet and suppresses its persistence calls. |
| Server Supabase URL or secret key is missing | Server write functions return `persisted: false`. Browser and server configuration are independent. |
| Optimizer returns an error, is unreachable or exceeds the eight-second HTTP timeout | The Next.js solver wrapper runs the local TypeScript greedy solver and reports the fallback reason. |
| No available vehicles | The solver wrapper returns all stops as dropped without calling the optimizer. |
| LLM is absent, fails or produces rejected output | The relevant agent uses its parser, rule-based, offline or template fallback. Free-text understanding is limited in offline mode. |

Sources: [browser config](../../src/lib/supabase/client.ts#L3-L9), [mock repository](../../src/lib/supabase/repo.ts#L19-L48), [empty-data guard](../../src/shared/store/ControlTower.tsx#L38-L53), [server config](../../src/lib/supabase/server.ts#L5-L9), [write result](../../src/lib/supabase/db.ts#L42-L43), [solver fallback](../../src/modules/routing/engine/solver.ts#L49-L62), [policy fallback](../../src/modules/agents/policyAgent.ts#L39-L49), [Tower fallback](../../src/modules/agents/towerAgent.ts#L49-L90).

## Trust and persistence limits

**Approval is a UI control, not a server authorization boundary.** `/api/solutions` forwards the supplied payload to `recordSolution`. This path does not independently verify approval or recompute policy eligibility. The privileged server client bypasses RLS. Do not treat this prototype path as a production authorization design. See [solution endpoint](../../src/app/api/solutions/route.ts#L4-L7) and [server client](../../src/lib/supabase/server.ts#L3-L9).

**Solution persistence is not one database transaction.** `recordSolution` inserts the solution first, then related audit rows, issues, delivery and hub updates, the plan snapshot and incident status. It deletes the new solution if the early child-row writes fail. A later failure can leave partial updates. The UI's local state is already changed when the persistence request starts. See [write order](../../src/lib/supabase/db.ts#L42-L70) and [local-first apply](../../src/shared/store/ControlTower.tsx#L87-L93).

**SAP write-back is only a mock log.** `sapLine` creates a string that resembles a PATCH request and explicitly marks it as mock. The browser displays that string; this is not evidence of a real SAP request. See [mock line construction](../../src/modules/routing/engine/solutionPayload.ts#L5-L7).

## Diagram artifacts and regeneration

The diagram is static by default: trace motion is not enabled. Keep the HTML, candidate and receipts together in `architecture-r-force-20261203-123358/`.

From the repository root, run the installed Archify CLI with the paths below. Replace `<archify-cli>` with the installed skill's `bin/archify.mjs` path:

```bash
node "<archify-cli>" finalize architecture references/docs/architecture-r-force-20261203-123358/candidate.json references/docs/architecture-r-force-20261203-123358/r-force.html --repo-root . --quality showcase --json
```

If the candidate changes after browser evidence exists, keep the HTML path and add a fresh evidence directory, such as `--out-dir references/docs/architecture-r-force-20261203-123358/review-2`. Keep the old receipts. Recheck source references when the pinned revision changes.

The finalizer checks the schema and source evidence, delivers the HTML, performs strict artifact checks, then checks the exact HTML in a real browser. Its receipt is not a screenshot review. No perceptual visual review was requested for this diagram.
