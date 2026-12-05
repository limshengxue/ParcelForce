# Demo Tools: TomTom incidents in Live fleet

Status: resolved

## Problem Statement

The dispatcher can simulate predefined incidents in Live fleet, but cannot find current TomTom incidents, inspect their estimated effect on the delivery plan, and choose which incidents to inject into the control tower.

The dispatcher needs a controlled demonstration that uses real incident data and the normal incident, Resolve, plan, and solution workflows. The dispatcher must also be able to refresh or clear TomTom incidents without changing manually simulated incidents or deleting the audit history.

An incident being near a delivery does not prove that the delivery uses the affected road. The demonstration must make its geographic and travel-time limits clear.

## Solution

Add a **Demo Tools** button at the top-right of the Live fleet heading, as marked in the supplied screenshot. Keep all existing simulation controls.

The button opens a modal with **Scan Now**. A scan gets current TomTom road disruptions near active vehicles and their planned delivery stops, independent of map zoom. It lists incidents with a usable reported delay that make at least one delivery delayed or critical, or worsen an existing late delivery, using the same status rules as the main screen. The dispatcher can inspect the results, select several incidents, review their combined estimated impact, and use **Confirm injection** to save them to the existing shared Supabase incident workflow.

Confirmed incidents appear on the main screen and in both map modes. They affect the fleet calculations and normal Resolve options. Applied plans and solutions are saved normally. A separate **Refresh active incidents** action previews updates and removals before confirmation. **Clear selected** and **Clear all TomTom incidents** use the same clearing behavior as the existing incident Clear all action.

This is a geographic simulation using live incident data, not road-accurate routing. Do not invent incidents, substitute simulated results for failed scans, or claim that a reported road disruption belongs to a fleet vehicle or hub.

## User Stories

1. As a dispatcher, I want a Demo Tools button beside the Live fleet heading, so that I can open the live-incident demonstration from the main screen.
2. As a dispatcher, I want the existing simulation buttons to remain available, so that my current demonstration workflow still works.
3. As a dispatcher, I want Demo Tools to open a modal, so that I can review incidents without leaving Live fleet.
4. As a dispatcher, I want an explicit Scan Now action, so that I control when external incident requests occur.
5. As a dispatcher, I want scans to cover the active fleet's planned delivery area, so that zooming the map does not hide relevant incidents.
6. As a dispatcher, I want scans to consider current incidents rather than future incidents, so that the demonstration uses conditions active at scan time.
7. As a dispatcher, I want the real scan time shown separately from the demo clock, so that I do not mistake the fixed simulation time for live dispatch time.
8. As a dispatcher, I want all reported road-disruption categories considered, so that accidents, jams, weather hazards, road works, and other eligible disruptions can appear.
9. As a dispatcher, I want TomTom's original incident description and category retained, so that I can understand the source report.
10. As a dispatcher, I want road names or other available location information, so that I can identify the affected area.
11. As a dispatcher, I want incidents without a usable positive numeric delay excluded, so that the demonstration does not invent travel-time penalties.
12. As a dispatcher, I want new scan candidates to affect delayed or critical deliveries, so that scanning and the main screen use the same definition of affected.
13. As a dispatcher, I want ETA increases that still meet delivery promises excluded from affected previews, so that on-time deliveries are not presented as delayed.
14. As a dispatcher, I want estimated impact clearly labelled, so that I do not mistake approximate matching for a verified road-route intersection.
15. As a dispatcher, I want the influence area to cover the reported incident geometry plus a 1 km buffer, so that the matching rule is consistent and explainable.
16. As a dispatcher, I want TomTom's reported delay shown in minutes, so that the time penalty is based on reported data rather than a severity multiplier.
17. As a dispatcher, I want the same incident counted only once per vehicle, so that several nearby stops do not multiply the same delay.
18. As a dispatcher, I want overlapping reports first encountered on one trip to use the largest delay, so that the same congestion is not blindly added several times.
19. As a dispatcher, I want separate incidents first encountered on later trips to affect those trips, so that distinct disruptions can still accumulate along a route.
20. As a dispatcher, I want affected vehicle and delivery identifiers and counts, so that I can inspect which work is exposed.
21. As a dispatcher, I want estimated arrival-time and deadline effects in the review, so that I can judge the operational effect of an incident.
22. As a dispatcher, I want all result checkboxes initially clear, so that scanning alone does not select incidents on my behalf.
23. As a dispatcher, I want to select one or several incidents, so that I can control the demonstration scenario.
24. As a dispatcher, I want a combined preview for the current selection, so that I do not have to add individual estimates that may overlap.
25. As a dispatcher, I want selection impact compared with the current fleet state, so that manually simulated and previously injected incidents are included in the baseline.
26. As a dispatcher, I want Confirm injection disabled without a valid selection, so that I cannot submit an empty or invalid injection.
27. As a dispatcher, I want selected new incidents added without replacing existing incidents, so that separate demonstrations can coexist.
28. As a dispatcher, I want duplicate active TomTom reports identified, so that repeated scans and submissions do not inject the same incident twice.
29. As a dispatcher, I want successful injections saved in Supabase, so that reloading the page retains the shared incident state.
30. As a dispatcher, I want other clients to see saved changes when they reload, so that they load the same shared fleet state without a new live-sync feature.
31. As a dispatcher, I want visible success only after the database save succeeds, so that a failed write is not presented as a completed injection.
32. As a dispatcher, I want incident markers and estimated influence zones in both 2D and 3D, so that changing map mode does not hide the injected incidents.
33. As a dispatcher, I want active incident details and fleet calculations updated after injection, so that the main screen reflects the saved scenario.
34. As a dispatcher, I want normal delivery status and KPI rules retained, so that a positive delay does not automatically mean a delivery is late or critical.
35. As a dispatcher, I want the usual Resolve options for affected deliveries, so that I can demonstrate the full response workflow.
36. As a dispatcher, I want approved plan changes, delivery assignments, solutions, and incident links saved normally, so that the demonstration uses the existing audit workflow.
37. As a dispatcher, I want TomTom incidents to follow the existing resolution lifecycle, so that incidents with no open delivery issues can become resolved through the normal flow.
38. As a dispatcher, I want Scan Now to leave active incidents and plans unchanged, so that reviewing live data is not an operational mutation.
39. As a dispatcher, I want refresh to be separate from injecting new candidates, so that I can choose between adding incidents and updating existing incidents.
40. As a dispatcher, I want to preview refresh updates and removals before confirmation, so that live-data changes do not silently alter the demonstration.
41. As a dispatcher, I want failed or unscanned areas excluded from refresh removals, so that a missing response is not treated as proof that an incident ended.
42. As a dispatcher, I want to clear selected TomTom incidents, so that I can remove only the disruptions I choose.
43. As a dispatcher, I want to clear all active TomTom incidents in one action, so that I can end the live-data demonstration without clearing manual simulations.
44. As a dispatcher, I want cleared incidents and their issue and solution history retained, so that I can still inspect what happened.
45. As a dispatcher, I want clearing to preserve applied plans, so that removing a traffic condition does not silently reverse a decision already approved.
46. As a dispatcher, I want the existing fleet Clear all action to continue clearing every incident source, so that its current meaning remains intact.
47. As a dispatcher, I want an honest empty result when no eligible impactful incidents are found, so that the demonstration does not manufacture events or broaden matching without my choice.
48. As a dispatcher, I want partial scans clearly labelled with the failed areas, so that I know the limits of the results I can select.
49. As a dispatcher, I want valid results from successful areas to remain usable, so that one failed area does not discard the whole scan.
50. As a dispatcher, I want actionable scan and save errors with retry, so that I can recover without duplicate incidents or false success.
51. As a dispatcher, I want closing the modal without confirming to leave the shared fleet unchanged, so that review remains a safe operation.
52. As a project maintainer, I want TomTom and Supabase privileged credentials kept on the server, so that the browser and error messages cannot expose them.
53. As a project maintainer, I want bounded, user-triggered requests and targeted writes, so that the feature respects the Supabase Free Plan and external API limits.
54. As a project maintainer, I want workflow-level acceptance tests with controlled external responses, so that behavior is repeatable without depending on changing live traffic.

## Implementation Decisions

### Existing seams and affected modules

- Extend the existing Fleet dashboard, ControlTower state provider, incident API and persistence layer, map views, routing evaluation, optimizer integration, and Resolve workflow. Do not create a separate demo fleet, storage layer, or competing incident engine.
- Keep incident identity separate from incident category. Several active TomTom traffic incidents must coexist without replacing one another or colliding with manually simulated traffic incidents.
- Preserve category-based replacement and re-roll behavior for the existing manual simulation controls. A manual category re-roll must not replace a TomTom incident of the same category.
- Use the existing shared Supabase data and normal incident-to-issue-to-solution relationships. Do not use localStorage, session storage, or a local-only sandbox for injected incidents.

### Modal and action boundaries

- Opening Demo Tools is read-only. Provide scanning, new-candidate selection and preview, active TomTom incident management, refresh preview, and clearing within the modal.
- Keep **Scan Now**, **Confirm injection**, **Refresh active incidents**, **Clear selected**, and **Clear all TomTom incidents** distinct in purpose. Injection confirms new selected candidates; refresh confirms changes to existing active TomTom incidents.
- A scan must not write incident records, modify a route plan, clear an incident, or apply a solution.
- Keep current active incidents available for management even when a new scan fails or returns no eligible new candidates.
- A combined selection preview must be recomputed from the selection and current fleet state, not calculated by summing candidate cards. If the fleet or relevant scan data changes, the confirmation must not apply a misleading stale preview.
- Keep the modal keyboard accessible, with a labelled dialog, managed focus, usable checkbox labels, clear loading/error states, and an accessible close action. Closing without confirmation must not mutate shared fleet data.

### Scan contract and coverage

- Use the configured server-side TomTom credential. Never return it to the browser or include it in logs or error text.
- Request present incidents. Show the real fetch time and preserve the existing fixed demo clock; explain that live conditions are applied to a simulated plan.
- Derive coverage from active vehicles and their ordered planned delivery stops, independent of map viewport. Do not scan an entire country merely because distant fleet clusters exist.
- Split or group coverage into valid TomTom query areas. The documented Incident Details bounding-box limit is 10,000 km² per request. Merge overlapping coverage where practical and deduplicate source incident IDs across results.
- Return sufficient data for a preview: source identity, category and description, available road/location fields, reported geometry, reported delay, fetch time, and the successful/failed scan coverage. Return explicit complete, partial, empty, and error outcomes.
- Use the existing ordered delivery plan to estimate impact. Skip vehicles with no planned work; if no scannable planned work exists, return an honest empty state without broad fallback coverage.
- No background polling or automatic live incident injection. Use bounded request concurrency, timeouts, and explicit retry. Do not persist the full scan response merely to populate a modal.

### Eligibility, geometry, and delay semantics

- Consider all reported road disruptions, retaining their original source category. Represent eligible effects as traffic or flood conditions in the existing domain, not as unsupported proof of a fleet vehicle breakdown or hub damage.
- An eligible numeric delay must be finite and greater than zero. Exclude missing, zero, and indefinite delay values. A road closure without a usable positive delay is excluded, not treated as an open road or assigned an invented penalty.
- Convert reported seconds to minutes without changing the meaning through premature rounding. Round only for display as needed.
- Build a geographic circle covering the reported incident geometry and add a 1 km radius buffer. Matching remains the existing endpoint-based approximation: a trip matches when its start or destination falls within the incident circle. Include the boundary.
- Do not claim to match actual roads or detect a crossing when both trip endpoints lie outside the circle. These are accepted model limits.
- Extend travel evaluation to accept fixed incident delay minutes in addition to the existing manual simulation slowdown rules. Preserve existing manual behavior.
- Track encounters per vehicle and per candidate route. Apply each incident only on that vehicle's first matching trip. Carry its time effect forward through the route, respecting existing service times, delivery windows, and ready times.
- If several previously unencountered incidents first match the same trip, apply the maximum of their reported delays rather than their sum. Treat those reports as encountered for that vehicle. Distinct incidents first encountered on later trips may add further delay.
- Recompute encounters when a candidate plan changes stop order or vehicle assignments. Never reuse encounter state from the original plan, another vehicle, or another evaluation.
- A new candidate is listed and accepted for injection only if adding it to the current incident baseline increases at least one finite delivery arrival time and that delivery is delayed or critical under the main dashboard's existing status rules. There is no minimum added delay. Include short delays that cause lateness and reports that worsen already-late deliveries. Exclude later arrivals that still meet the promise and delay fully absorbed by waiting. Do not invent a finite ETA for an already stranded delivery. Retain all usable source data for accurate refreshes; the scan display filter must not delete saved incidents or history.
- The combined preview uses the same evaluator as the main dashboard and resolution scoring. Keep the original delivery-status, priority, SLA, and KPI rules; a later arrival can still be on time.
- The optimizer adapter, OR-Tools integration, greedy fallback, candidate rescoring, and explanation inputs must honor the same route-contextual delay semantics. The current static per-edge travel-time matrix alone cannot encode a once-per-vehicle incident encounter; simply adding the full penalty to every matching matrix edge is not acceptable.

### Persistence and API contracts

- Reuse the incident log, delivery issues, solution links, and normal plan persistence. Dynamic TomTom incidents must not require fabricated predefined incident templates.
- Persist enough structured metadata to restore the same effect after reload: source marker, TomTom incident ID and original category/description, reported geometry and delay, computed influence area, and source/fetch timestamps when available. Keep the metadata through mapping, refresh, reload, and API round trips.
- Provide a database-enforced active-incident uniqueness rule for TomTom source identity. Concurrent submissions, overlapping scan areas, or a retry must not create duplicate active reports. Do not prevent a previously cleared or resolved report from being injected in a later run solely because history exists.
- The injection mutation accepts selected scanned candidates, validates their usable source data on the server, evaluates them against current persisted fleet state, and returns saved incident identities and the resulting mutation outcome. Do not trust browser-provided affected-delivery counts, source flags, issue records, or arbitrary database IDs.
- Save only confirmed new incidents and their applicable delivery issues. Do not manufacture late issues for deliveries that remain on time just because their ETA increases.
- Only present a successful injection after persistence succeeds. If Supabase is unavailable, do not silently replace shared persistence with local-only injection. A failed or partially completed write must have an explicit result and must be safe to retry without duplication or lost audit links.
- Use a coherent, atomic mutation where related incident/issue updates must succeed together. If an operation cannot commit in full, preserve a recoverable and accurately reported state rather than reporting full success.
- Preserve the existing privileged server-write/read-only browser access boundary. Any new exposed data, constraints, or database functions must preserve RLS and least privilege; do not expose administrative writes to browser roles.
- Saved data is shared. Other clients load changes on reload through the current read workflow; a new real-time subscription is not required.

### Resolve lifecycle

- Use the existing Resolve flow for the new incidents, including approved assignments, route-plan snapshots, solution records, incident links, delivery issues, scoring, and audit history.
- Retain the existing resolution rule: incidents with no open delivery issues can become resolved after a solution is applied. Do not introduce a special rule that keeps TomTom incidents active until the provider reports them ended.
- Clearing or resolving an incident does not roll back approved driver assignments, hub changes, or route plans. Do not add an implicit plan reset.

### Refresh and clear semantics

- A later scan alone does not update or remove an active incident. Clearly identify already-injected TomTom IDs and prevent duplicate new injection.
- Refresh operates on existing active TomTom incidents. Show the proposed effect updates and removals and require confirmation before saving. Keep new-incident selection and injection separate from refresh.
- A refresh can update the stored delay, description, geometry, and resulting modeled effect from eligible current source data. It can remove an active effect when a successful, adequately covered scan establishes that the report is no longer present or no longer eligible for this numeric-delay model.
- Refresh decisions must use source results and coverage, not merely absence from the filtered new-candidate list. An active incident already in the baseline will not appear as a new incremental candidate, and a still-present report need not currently cause a missed deadline.
- Never remove incidents on the basis of a failed, unscanned, or incompletely covered area. Partial scans may update or remove only records for which successful coverage supports that action.
- **Clear selected** and **Clear all TomTom incidents** operate only on active TomTom-origin incident records. Validate that source scope on the server; do not allow submitted IDs to clear manual incidents through a TomTom-only action.
- Match existing Clear all persistence semantics: mark active incident records cleared, record the clear time, resolve their still-open delivery issues with the incident-cleared reason, retain audit rows and solution links, and remove their active map/calculation effects.
- Preserve the current fleet **Clear all** meaning: it clears all active incident sources, including manual simulations and TomTom injections.
- Physical incident deletion and cascading loss of delivery-issue or solution-link history are not part of this feature.

### Main screen and errors

- Pass active incident locations and influence zones to both 2D and 3D views. Distinguish incident overlays from fleet assets and label the zones as estimates.
- Show source incident information in the active list and update the existing derived fleet state after successful mutations. Do not force a delayed or critical status when the normal SLA rules still say on time.
- Show **No impactful incidents found** for a successful scan with no eligible candidates. Keep injection disabled until a valid candidate is selected.
- Distinguish no results from an upstream error, invalid credentials, rate limiting, invalid coverage, and database save failure. Never invent fallback incidents, expand the agreed buffer automatically, or present stale results as a fresh successful scan.
- Permit selection from successful scan areas when other areas fail. Mark the scan partial, identify failed areas, and offer an explicit retry without hiding successful results.
- Guard against duplicate action submission and stale asynchronous scan responses. A dismissed or superseded scan must not overwrite the latest displayed result or mutate the main screen.

## Testing Decisions

### Approved primary seam

- The user approved one primary acceptance seam: the existing **Live fleet and Resolve workflow through its UI and server APIs**, checked against persisted state and reload behavior.
- Prefer tests at this seam to separate tests of modal internals, mapping helpers, private geometry functions, or component wiring. Assert what a dispatcher can see and what the application actually saves.
- Use deterministic TomTom responses at the external HTTP boundary and a small isolated test database. Exercise the real application incident, routing, persistence, and Resolve code. Fixtures are test inputs, not a production fallback or a simulated completion of page actions.
- A good test establishes a controlled fleet and source response, performs user-visible operations, and checks meaningful output: delivery ETA/status, candidate eligibility, selected combined impact, persisted incident identity, solution/plan state, and clear/refresh behavior. Do not assert implementation text, internal call counts without a resource contract, or merely that an operation did not throw.
- No automated test files, test-runner configuration, or package test script were found in the inspected project. The existing documented manual demonstration provides prior art: Live fleet incident injection, affected deliveries, Resolve options, approval, and persisted history. Do not claim an existing automated suite covers this feature.

### Acceptance coverage at that seam

1. **Entry and cancellation:** Open Demo Tools from the marked heading location. Existing simulation controls remain usable. Closing the modal or scanning without confirmation leaves incidents and plans unchanged. Check keyboard focus and dialog/checkbox labels.
2. **Fleet-derived coverage:** Use two separated vehicle groups with planned stops and an idle vehicle. Map zoom must not change coverage. Query areas must remain within the provider limit; no planned work must not trigger a broad scan.
3. **Current, attributable data:** Present reports from several eligible categories. Check original descriptions, road labels, source attribution, real scan time, and the unchanged demo clock. Do not mark an unrelated reported broken-down vehicle as a fleet truck or a flooded area as a damaged hub.
4. **Delay eligibility:** Exercise absent, zero, negative, non-finite, and positive delay inputs, including a zero-delay closure. Only usable positive delays can become candidates. Check sub-minute conversion without unintended rounding loss.
5. **Endpoint approximation:** Exercise an endpoint within the geometry-plus-1 km circle, exactly on its boundary, and outside it. A leg crossing the circle with both endpoints outside remains unmatched, documenting the accepted limitation rather than silently claiming road accuracy.
6. **Arrival-time versus lateness:** Exclude positive ETA changes that leave every delivery on time, even for a large reported delay. Include delays shorter than ten minutes, including sub-minute changes, when they cause or worsen delayed/critical deliveries. Arrival exactly at the promise remains on time. Fully absorbed waiting-time delays must not qualify merely because a delivery is already late. A stranded delivery must not acquire an invented finite ETA. After injection and reload, affected preview IDs must remain delayed or critical on the main screen.
7. **Once per vehicle:** Several matching trips on one route receive one penalty for the same incident; another vehicle can receive its own first-encounter penalty. Delay must carry forward through later stops.
8. **Overlap and distinct encounters:** Reports first matched on the same trip use the largest delay. A different incident first matched on a later trip adds further delay. Already encountered reports must not be added again on later legs.
9. **Plan-context consistency:** Resequence stops and reassign deliveries through Resolve. Check the resulting ETAs and saved plan against the once-per-vehicle rule, including OR-Tools and the existing greedy fallback path. A prior evaluation must not leak encounter state into the next evaluation.
10. **Multi-selection:** No candidate starts selected. Selecting overlapping candidates produces a combined evaluation, not a sum of cards. Manual incidents and existing injections remain in the baseline; an empty or stale selection cannot be confirmed misleadingly.
11. **Persistence and identity:** Inject several incidents of the same category, reload, and check that all effects and metadata remain distinct. Manual category re-roll must not replace them. Repeat and concurrent submissions of the same active source ID must not duplicate it.
12. **Save failure:** Fail persistence during injection and refresh. Do not show full success or silently retain a local-only scenario. Check retry behavior and the actual saved incident/issue relationships.
13. **Main screen:** Verify active incident details, both map modes and their influence zones, delivery ETAs/statuses, and KPIs after injection and clearing. Check that map toggling preserves the active incident view.
14. **Normal Resolve:** Approve a solution and reload. Check saved assignments, plan, solution, incident links, and issue resolution. Verify the existing incident resolution rule rather than a special keep-active rule.
15. **Refresh boundaries:** Scanning alone changes nothing. Explicit refresh previews and confirms source changes; absence from the new-candidate list alone is not removal evidence. Updates/removals affect only covered active TomTom records, never manual incidents.
16. **Clear scope and history:** Clear one selected TomTom incident, then all TomTom incidents. Remaining manual incidents stay active; history and applied plans stay intact. The original fleet Clear all still clears all sources. A cleared or resolved historical source ID can be injected again when eligible.
17. **Empty, errors, partial results:** Exercise a successful empty scan, total upstream failure, rate limiting, and a partially failed multi-area scan. Successful-area selection remains possible with an explicit partial label; failed or incomplete coverage must never remove active incidents. Check explicit retry and late-response ordering.
18. **Credentials and resource safety:** Check browser-visible responses and errors for secret exposure. Scope writes to confirmed incidents and reads to needed state. Use a bounded live TomTom smoke check only when practical and authorized; no broad hosted-database scans, destructive hosted test fixtures, or quota-heavy test loops.

### Verification boundary

- These are implementation acceptance requirements, not a claim that the feature already exists or that these tests have run.
- Test the UI in a real browser during implementation, including actual 2D and 3D visual output. Use an isolated test environment for writes; do not consume the shared Supabase Free Plan with a large fixture run.
- Any new test harness should expose this workflow-level seam with the fewest new abstractions. Focused lower-level tests are justified only if a required deterministic case cannot be exercised clearly through that seam.

## Out of Scope

- Implementing application code as part of publishing this specification.
- Real road-route geometry, road-direction matching, route-edge intersection, or road-closure blocking and detour calculation.
- Future incident scheduling or changing the fixed demo clock into a live dispatch clock.
- Synthetic fallback incidents, automatic influence-area expansion, fabricated delay multipliers, or user-entered delay overrides.
- Incidents with missing, zero, or indefinite reported delay, including closures without a usable numeric delay.
- Treating reported third-party vehicle breakdowns as fleet breakdowns or inferring hub damage from nearby road incidents.
- A local-only sandbox, browser-storage persistence, or a separate Supabase demo dataset.
- Automatic polling, automatic injection, automatic refresh mutations, or new real-time cross-client subscriptions.
- Undoing applied route plans or assignments when incidents are cleared.
- Permanently deleting incident history, delivery-issue history, or solution links.
- Replacing existing simulation controls, redesigning the whole dashboard, or changing the existing SLA/status policy.
- Unrelated security, authentication, optimizer, or database refactors. Necessary changes to preserve the agreed delay contract and server-write boundary remain in scope.

## Further Notes

- The user confirmed the plan after the interview and requested a specification rather than immediate implementation. The user also explicitly approved the workflow-level test seam.
- Later decisions supersede earlier suggestions: persistence is shared Supabase, not localStorage or session-only state; numeric reported delay replaces proposed severity multipliers; missing/zero/indefinite delays are excluded; normal existing resolution lifecycle applies; clearing matches the existing Clear all behavior rather than hard deletion.
- The circle approximation can flag a trip whose real road avoids the incident and can miss a crossing trip whose endpoints are both outside the circle. The UI must disclose these limits. TomTom's delay is measured against free-flow travel, so adding it to the demo travel estimate is still a model estimate, not a verified live ETA.
- The configured TomTom credential was detected without exposing its value. Configuration presence does not prove provider access, product entitlement, geographic coverage, or successful live responses.
- The route-history delay rule is a material integration requirement: the current optimizer interface uses static per-edge times. Resolve must not silently use different semantics from the preview and dashboard.
- The project uses Supabase Free Plan. Keep reads and writes targeted and obtain confirmation before any implementation or verification operation that could consume substantial quota. No hosted data or schema was changed to prepare this spec.
- Provider reference: [TomTom Incident Details](https://docs.tomtom.com/traffic-api/documentation/tomtom-maps/v1/traffic-incidents/incident-details/) documents incident geometry, categories, positive delay seconds, current/future validity, and query-area limits. Check the current supported API and configured key entitlement during implementation.
