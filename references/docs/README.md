# R-Force architecture guide

The [technical handoff](../SPEC.md) documents the current runtime, API contracts and persistence. The [project README](../../README.md) contains setup and the migration order.

| Workflow | Current source |
|---|---|
| Fleet views and incident controls | [Fleet dashboard](../../src/modules/fleet/components/FleetDashboard.tsx), [TomTom API](../../src/app/api/demo-tools/route.ts), [shared Demo Tools](../../src/modules/recovery/components/DemoTools.tsx) |
| Recovery preview and approval | [Resolve workspace](../../src/modules/routing/components/ResolveWorkspace.tsx), [recovery service](../../src/modules/recovery/server.ts), [options engine](../../src/modules/routing/engine/options.ts) |
| Inbox delivery, dated dispatch and custody | [Recovery API](../../src/app/api/recovery/route.ts), [recovery planning](../../src/modules/recovery/planning.ts), [persistence](../../src/modules/recovery/persistence.ts) |
| AI Tower, action confirmation and history | [Chat API](../../src/app/api/agents/chat/route.ts), [actions API](../../src/app/api/agents/actions/route.ts), [history API](../../src/app/api/agents/history/route.ts), [Python service](../../services/optimizer/main.py) |

## Archived interactive diagram

The diagram and its generated evidence describe the earlier prototype at UltimateParcelSolution commit `899a1ddb9c7792fa316ba83718a8658ddeb659ca`. Use the current source above for approval, persistence, mapping and agent behavior.

- [Interactive diagram](architecture-r-force-20261203-123358/r-force.html)
- [Diagram specification](architecture-r-force-20261203-123358/candidate.json)
- [Validation and browser receipt](architecture-r-force-20261203-123358/r-force.finalize-summary.json)
