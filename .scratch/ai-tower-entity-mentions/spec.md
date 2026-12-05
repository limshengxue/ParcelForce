# AI tower entity mentions

Status: resolved

## Problem Statement

Dispatchers currently enter entity names and IDs as plain text in the AI tower composer. They must remember identifiers, distinguish similar names, and explain which record they mean. A mistyped ID or ambiguous driver name can make a question difficult to answer or send the agent toward the wrong target.

The composer has no entity picker or durable structured references. Current chat requests carry text and fleet context, local drafts are strings, and saved messages retain text rather than entity tags. Adding visual tags alone would not solve the problem: selection, server validation, agent context, shared history, and recovery must preserve the same entity identity.

The existing domain also requires clear naming. A delivery contains a parcel count; individual parcels are not separate records. A driver's name belongs to a vehicle record; an independent driver identity is not available. Hubs and distribution centres use the same domain model.

## Solution

Add an @ picker to the AI tower input. Selecting an entity inserts a removable inline chip bound to its type and stable record identity, rather than inserting an unverified name.

The picker starts on All and has four category tabs: Incidents, Deliveries / parcels, Drivers, and Hubs / centres. It searches current records through a bounded, debounced server lookup. Incidents are active only. Deliveries and parcels share existing delivery IDs. Driver tags identify the existing driver–vehicle assignment. Hubs / centres includes down locations.

A message can contain up to 10 tags across categories. On Send, the server resolves selected references against current data. Missing records, resolved incidents, and changed driver assignments block the request while preserving the draft. Ordinary status changes use current data. Tags provide exact context, not permissions or policies. A message containing only tags requests a brief, verified, read-only overview.

Keep tags in local drafts and shared conversations. Preserve historical display labels without silently changing old messages to match current records. Maintain the current explicit confirmation requirements for policies and operational actions.

## User Stories

1. As a dispatcher, I want typing @ to open an entity picker, so that I can refer to records without remembering their IDs.
2. As a dispatcher, I want email addresses and URLs to remain ordinary text, so that normal writing does not open unwanted suggestions.
3. As a dispatcher, I want to insert a tag at the caret in the middle of a sentence, so that the surrounding text remains intact.
4. As a dispatcher, I want the picker to start on All, so that I can search without first choosing an entity type.
5. As a dispatcher, I want category tabs, so that I can narrow a search when many entity types match.
6. As a dispatcher, I want to tag active incidents, so that the agent can inspect current disruptions.
7. As a dispatcher, I want resolved incidents excluded from the picker, so that I do not mistake an old disruption for an active one.
8. As a dispatcher, I want recorded active incidents from manual and TomTom sources to be selectable, so that the picker does not depend on how a disruption was introduced.
9. As a dispatcher, I want templates and unapplied scan candidates excluded, so that each selected incident refers to a real active record.
10. As a dispatcher, I want to find deliveries by ID or label, so that I can select a particular delivery quickly.
11. As a dispatcher, I want one Deliveries / parcels category, so that two names for the same delivery record do not create duplicate entities.
12. As a dispatcher, I want delivery IDs retained in parcel-related questions, so that the agent does not invent individual parcel IDs.
13. As a dispatcher, I want to search by driver name, so that I can work with familiar names instead of vehicle IDs alone.
14. As a dispatcher, I want driver results to show the associated vehicle ID and plate, so that I can distinguish similar names and assignments.
15. As a dispatcher, I want a driver tag bound to the selected assignment, so that it cannot silently switch to another person on the same vehicle.
16. As a dispatcher, I want hubs and centres in one category, so that all supported locations are available.
17. As a dispatcher, I want down locations to remain selectable, so that I can ask about their disruption and recovery.
18. As a dispatcher, I want IDs and readable labels in results, so that I can verify the target before selecting it.
19. As a dispatcher, I want ID, name and vehicle-plate searches to ignore case, so that capitalization does not prevent a match.
20. As a dispatcher, I want exact matches before prefix and substring matches, so that the most direct match is easy to find.
21. As a dispatcher, I want partial names and IDs to match, so that I do not need to type the complete value.
22. As a dispatcher, I want punctuation treated literally, so that a search does not unexpectedly become a wildcard query.
23. As a dispatcher, I want no fuzzy or AI-generated guesses, so that a similar identifier is not presented as the record I entered.
24. As a dispatcher, I want search to cover current records beyond the visible fleet panel, so that display pagination does not hide valid targets.
25. As a dispatcher, I want small, scrollable result pages, so that large collections remain usable.
26. As a dispatcher, I want further result pages to remain reachable, so that the first page is not an artificial limit on selectable records.
27. As a dispatcher, I want a clear loading state, so that I know a search is in progress.
28. As a dispatcher, I want no-match results distinguished from search failure, so that I know whether to change my query or retry.
29. As a dispatcher, I want my query and draft retained after a search failure, so that a network problem does not erase my work.
30. As a dispatcher, I want late responses from earlier searches ignored, so that they cannot replace the results for my current query.
31. As a dispatcher, I want to choose results with a pointer, so that the feature works with mouse and touch input.
32. As a keyboard user, I want Up and Down to navigate results, so that selecting an entity does not require a pointer.
33. As a keyboard user, I want Enter to select a result while the picker is open, so that selection does not accidentally send my message.
34. As a keyboard user, I want Enter not to send when the open picker has no selectable result, so that an incomplete search is not submitted by mistake.
35. As a keyboard user, I want Escape to dismiss the picker without inserting a tag, so that I can continue writing ordinary text.
36. As a dispatcher, I want Enter to send when the picker is closed, so that the existing send shortcut remains familiar.
37. As a dispatcher, I want Shift+Enter to create a new line, so that multi-line requests remain possible.
38. As a keyboard user, I want category navigation without a focus trap, so that every picker function is accessible.
39. As a dispatcher, I want a selected entity shown as a readable chip with its identity, so that I can distinguish it from unlinked text.
40. As a dispatcher, I want to remove a complete tag without editing its internal label, so that its displayed name and bound identity cannot drift apart.
41. As a dispatcher, I want normal text editing around tags, so that I can revise a question without rebuilding the entire draft.
42. As a dispatcher, I want undo and redo to restore text and tag identity together, so that editing does not create invisible references.
43. As a dispatcher, I want supported in-composer copy and paste to preserve valid tags, so that moving text does not lose its entity links.
44. As a dispatcher, I want external pasted text and HTML handled safely, so that clipboard content cannot forge trusted references or execute markup.
45. As a dispatcher using an input method, I want composition and selection to work without accidental sends, so that multilingual input remains reliable.
46. As a dispatcher, I want up to 10 tags in one message, so that I can compare records and ask about relationships across categories.
47. As a dispatcher, I want a clear error when adding an eleventh tag, so that the application does not silently discard references.
48. As a dispatcher, I want to repeat a reference in different parts of a sentence, so that I can describe routes and comparisons naturally.
49. As a dispatcher, I want current data loaded for the selected identities on Send, so that a stale browser snapshot does not determine the answer.
50. As a dispatcher, I want a deleted target identified before the agent runs, so that I can replace the specific invalid tag.
51. As a dispatcher, I want an incident that was resolved after selection marked invalid, so that an active-only tag cannot silently become a historical target.
52. As a dispatcher, I want a changed driver assignment marked invalid, so that the request cannot target a different person.
53. As a dispatcher, I want ordinary status updates to use current data, so that a harmless update does not force me to rebuild the message.
54. As a dispatcher, I want my complete draft kept after validation failure, so that I only need to correct the affected tags.
55. As a dispatcher, I want the agent to identify exactly which records I tagged, so that similar names do not change the target.
56. As a dispatcher, I want related records inspected when my question requires them, so that tagging an incident can lead to an explanation of affected deliveries.
57. As a dispatcher, I want my question to determine the requested scope, so that a tag does not become a permanent policy or conversation-wide restriction.
58. As a dispatcher, I want a tag-only message to produce a brief read-only overview, so that I can inspect selected entities quickly.
59. As a dispatcher, I want policy creation and operational changes to retain explicit confirmation, so that a tag is never treated as authorization.
60. As a dispatcher, I want ordinary text-only messages to keep working, so that tagging remains optional.
61. As a dispatcher, I want follow-up questions to retain prior reference identities, so that the agent can understand the conversation without treating old data as current.
62. As a dispatcher, I want tagged requests retained through clarification, so that answering a clarification does not lose the original targets.
63. As a dispatcher, I want local drafts to restore their text and tags after reload, so that unfinished work is recoverable.
64. As a dispatcher, I want local-storage failures reported honestly, so that I am not told a draft is safe when it was not saved.
65. As a dispatcher, I want sent tags retained in shared history, so that another app user can understand which records were discussed.
66. As a dispatcher, I want old display labels retained in saved messages, so that a later rename does not silently rewrite the conversation.
67. As a dispatcher, I want historical tags to remain readable after the target disappears, so that the transcript remains understandable.
68. As a dispatcher, I want historical tags distinguished from current verified data, so that archived references do not appear to be live approvals or fresh status checks.
69. As a dispatcher, I want a new tagged submission to validate its selected references again, so that reopening a conversation does not bypass current checks.
70. As a dispatcher, I want references preserved in concurrent conversation copies, so that overlapping questions do not mix identities or lose context.
71. As a dispatcher, I want submission retries to remain idempotent, so that they do not duplicate tagged messages or model work.
72. As a dispatcher, I want response-save recovery to preserve references, so that a storage outage does not corrupt the saved conversation.
73. As a dispatcher, I want interrupted requests to retain their original references, so that the record of what I asked remains clear.
74. As a dispatcher, I want New chat to start with a clean composer, so that tags from another conversation do not leak into a new request.
75. As a dispatcher, I want older plain-text conversations and drafts to remain readable, so that adding tags does not require discarding existing work.
76. As a dispatcher, I want message and context limits to preserve complete references or report an error, so that tags are not silently cut in half.
77. As a dispatcher, I want readable conversation previews and headings, so that editor-specific data does not appear in the history viewer.
78. As a keyboard or screen-reader user, I want named controls, announced result state and predictable focus, so that the picker is usable without sight or a pointer.
79. As a mobile user, I want the picker and tags to fit above the composer, so that the keyboard and viewport do not hide the available choices.
80. As a dispatcher, I want readable light and dark themes and reduced-motion support, so that the feature fits the existing interface.
81. As an app operator, I want autocomplete to use bounded database reads and no model calls, so that the feature respects the Supabase Free Plan.
82. As an app operator, I want malformed or forged references rejected by the server, so that browser state is not trusted as proof of entity identity.
83. As an app operator, I want entity labels treated as data rather than executable HTML or agent instructions, so that names and descriptions cannot override application safeguards.

## Implementation Decisions

### Domain and identity

- Use four canonical reference kinds: incident, delivery, driver assignment, and hub/centre. All is a picker view, not another entity kind.
- Incidents are active recorded incidents only. Use the stable recorded incident identity, not a template name or a scan candidate's position. Include active manual and TomTom incidents; exclude resolved records, templates and unapplied candidates. Map any differing log and fleet identities explicitly on the server.
- Deliveries / parcels is one category backed by existing delivery IDs. Do not create individual parcel records or infer parcel IDs from the delivery's units value. Include current delivery records regardless of whether they are normal or affected.
- A driver reference identifies the existing driver–vehicle assignment. Show the driver name and vehicle ID, with the plate where available. Carry enough selection-time assignment identity to detect a changed driver before submission. This is not a new independent person identity or a driver assignment-history system.
- Hubs / centres includes both existing location types, including down locations. Bind to the location ID rather than the name.
- Display sufficient ID information to distinguish equal or similar names. References retain type as well as ID so equal ID strings in different categories cannot collide.

### Composer and picker

- Upgrade the existing plain-text composer to an editor that supports atomic inline mention nodes. Use one maintained editor integration with reliable selection, composition, clipboard, undo and accessibility behavior; do not build a second independent input state or hand-roll a rich editor around uncontrolled HTML.
- Keep the input compact and retain the send-icon row, suggested questions, New chat behavior and existing layout. Wrap long chips and text without introducing horizontal page overflow.
- Typing a qualifying @ at the caret opens the picker above the composer. Do not trigger inside email addresses or URLs. Escape dismisses the current picker without fabricating or deleting a selected reference.
- Start on All. Provide tabs for Incidents, Deliveries / parcels, Drivers, and Hubs / centres. Retain the query when changing tabs. Allow narrow-screen tab navigation without hiding categories.
- Search text comes from the active @ query. Insertion replaces that query only, preserves text before and after it, closes the picker, and leaves the caret ready to continue writing. Clicking a category or result must not lose the insertion location.
- Show typed, readable result rows with canonical IDs and relevant existing metadata. Do not run routing calculations, scan TomTom or call a model merely to decorate autocomplete rows.
- Support pointer selection and accessible keyboard selection. Up/Down navigates results while the composer has picker focus; Enter selects the highlighted result and never submits the message while the picker is open. If no result can be selected, Enter does not send. Escape dismisses. Outside the picker, retain Enter to send and Shift+Enter for a new line.
- Preserve normal focus navigation and provide an accessible route to category tabs. Do not trap Tab or interfere with input-method composition, clipboard shortcuts or ordinary caret movement.
- A chip is not editable as independent label text. Remove it as one item through its removal control or editor deletion behavior. Undo, redo, insertion and deletion update both visible content and reference identity.
- Support up to 10 chip occurrences per message, across categories. Repeated references are allowed and count toward the limit; deduplicate record lookup and agent context where the same identity appears more than once.
- Enforce the limit consistently for selection, structured paste, draft restoration and server input. An eleventh tag produces an explicit error; do not silently discard any part of a message or convert excess tags into misleading verified chips.
- Supported structured copy/paste within the composer preserves valid text/reference content. External HTML is sanitized or reduced to text. Ordinary pasted IDs are not automatically promoted into selected, verified chips.
- Preserve the existing 4,000-character user-message limit and 24,000-character recent text-context budget. Apply the existing length convention to the readable message representation, including tags. Keep reference metadata separately bounded. Preserve the complete current request or report a clear error; never truncate a chip, lose its identity or silently change instructions.
- Expose loading, empty, no-match and failure states separately. Failed or superseded searches must not insert tags. Ignore late results for older queries or categories and cancel unnecessary work when the picker closes.

### Search boundary and quota

- Add a read-only server search boundary inside the existing app backend. It searches current operational records, not only the browser's loaded or visible fleet rows.
- Use the existing database access layer and app access model. The browser must not receive a service-role key or direct access to private chat storage.
- Search IDs and names, and vehicle plates for driver assignments. Matching is case-insensitive and literal: rank exact matches first, then prefixes, then substrings. Escape wildcard syntax and bind query values. Do not add fuzzy, vector or model-based search.
- Use stable ordering and pagination so additional records remain reachable. The All view must expose the available types rather than misleadingly treating the first category's page as the complete collection.
- Engineering defaults: debounce edits by 250 milliseconds and return at most 20 result rows per page. Use bounded query, cursor and response sizes. Fetch only fields needed for identification and display, not full operational snapshots on every keystroke.
- Result pages contain typed record identities and safe display data. A driver result also contains the assignment identity needed for later validation. Search results are suggestions, not authority to execute an action.
- Reuse query results within the current picker interaction where valid, avoid duplicate lookups, and do not poll continuously in the background. A failure has an explicit retry path; never substitute stale browser data while claiming it is live search.
- Do not introduce new parcel or driver master tables, a search platform, or a background search worker. If a database function or index is required for the bounded search, use the existing migration workflow and access rules rather than broadening public table access.

### Submission, agent context and safeguards

- Extend the chat input and validation contracts to carry a portable ordered representation of text and selected references, with a deterministic readable-text representation for the existing text consumers. Do not make editor-vendor JSON or HTML the sole stored message format.
- Validate supported reference kinds, identity shapes, chip count, text/part consistency and payload bounds on the server. Plain-text requests remain supported without fabricated mention metadata.
- Resolve selected references against authoritative current data before durable admission or model execution. Invalid references must not create a misleading saved user turn, an empty conversation, approval tokens or a provider request. Return per-tag reasons so the composer can identify the items needing attention.
- Deleted or unavailable records, incidents that are no longer active, and changed driver assignments block the request and preserve the complete draft. A database or validation-service failure also preserves the draft and reports the actual failure rather than presenting an empty result as success.
- Other status changes use current data. Resolve identity and construct the tagged request's verified agent context from the same validated request snapshot; do not combine a fresh tag lookup with contradictory stale browser values. Do not keep a database transaction or lock open during a model call.
- Browser labels, HTML, cached rows and message text are not authority for identity, current status or permission. Use canonical server-resolved identities and display data for the admitted message. Retain the accepted display snapshot after persistence.
- Pass explicit, bounded reference context through the existing planner, policy interpretation, tools and narration boundaries, including the native structured PydanticAI interfaces where applicable. The model must not infer a different entity merely because its name is similar.
- Treat entity labels and descriptions as data, not instructions. Reject unsupported or inconsistent model targets through the existing validation and guardrail pattern. If the user's intended target cannot be determined, clarify rather than silently substitute an entity.
- Tags provide context, not a restriction to tagged rows only. The text determines the requested scope, and existing tools may inspect related records as required. A tag is not a standing policy, a permanent constraint or permission for mutation.
- Tag-only messages request a brief, verified overview of the selected entities. Cover the selected records without inventing status or silently ignoring unsupported targets. Keep the operation read-only and retain existing result/progress and numeric-grounding safeguards.
- Keep policy activation, incident changes and route application behind their existing explicit confirmation and freshness checks. Preserve action invalidation after edits and never make a tag or a historical reference replay an approval.
- Preserve reference identities through clarification and follow-up context. Historical references are historical evidence, not proof that their old status is still current. Validate a newly submitted selection again; do not turn every archived tag into a current request constraint.

### Persistence and integration

- Extend local draft storage, chat messages, shared archive projection, validation, restoration and signed recovery to retain portable reference data. Keep plain-text history and local drafts readable when reference metadata is absent.
- Local storage keeps unsent text and tags together under the existing storage bounds. If saving fails, report it honestly and retain the current in-memory draft. Do not claim recovery data exists when writing it failed.
- Store only safe identity and display evidence with sent tags, including the minimal driver-assignment identity required by the contract. Do not store service credentials, live approval tokens, raw hidden prompts, unnecessary full entity rows or executable editor markup.
- Saved messages retain their accepted labels and IDs. Renames, deletions, incident resolution and assignment changes do not rewrite prior messages. Missing historical referents remain understandable in the transcript; they do not become fresh verified status displays.
- Preserve reference data through ordinary resume, older-message pagination, explicit interruption, signed response recovery, idempotent retries and overlap-created copies. Maintain the existing rule that only overlapping submissions from different participants create a copy.
- Opening history does not run the agent or refresh old answers. New chat clears its composer and pending picker without deleting saved conversations or leaking tags into a new thread.
- Existing archive credential stripping and action-replay restrictions remain in force. Deleting a chat removes its reference content with the transcript, without deleting the referenced operational entities or independent conversation copies.
- Conversation previews and asynchronous headings use the readable message representation, not raw editor data. Retain the existing heading schedule and failure/retry rules.
- Keep database reads bounded and reuse existing records and message storage. This spec does not authorize a bulk import, a live reset, a destructive migration or high-quota Supabase activity.

## Testing Decisions

- The user approved two existing testing boundaries: real-site browser acceptance as the primary user-visible proof, plus the existing chat/history HTTP integration harness for deterministic regression. Do not create a second frontend testing framework or a parallel service-only architecture just to expose internals to tests.
- Good tests verify external behavior: the chosen record, actual request and response, absence of unintended provider calls or mutations, retained draft/reference identity, and readable restored history. Do not assert private editor nodes, source text, component wiring, incidental class names or merely that a helper does not throw.
- Prior art is the existing real-provider acceptance evidence and the chat/history HTTP tests that run the actual app handlers, optimizer service and isolated database gateway. Reuse their provider gating, database-failure controls, origin checks, idempotency checks and operational-data verification rather than inventing new seams.
- Isolated regression tests may use the existing controlled provider fixture for repeatability. Live browser acceptance must use the actual site, Supabase and configured model, without a mocked website or model response. Keep those two forms of evidence clearly distinguished.
- Cover live search across all four categories, All and category tabs, case variants, exact/prefix/substring order, literal punctuation, similar IDs, duplicate display names, plate matching, empty queries, no matches, next pages, failures and out-of-order responses. Include records beyond a first page and beyond the browser's visible subset.
- Cover active manual and TomTom incident selection and exclusion of resolved incidents, templates and unapplied candidates. Do not depend on a live TomTom scan to make the regression suite deterministic.
- Cover delivery/parcel aliasing, driver name/vehicle disambiguation, current driver-assignment validation, hubs and centres, and down locations. Verify the resulting agent context uses the selected IDs rather than a similar record or stale browser data.
- Through the real composer, cover pointer selection, keyboard selection, category focus, insertion in the middle of text, Enter behavior with and without results, Escape, Shift+Enter, chip removal, undo/redo, clipboard handling, IME composition and literal email/URL input.
- Run explicit boundaries for zero tags, one tag, 10 mixed tags, repeated identities, and an attempted eleventh tag. Cover forged API payloads above the cap and oversized message/context input. A rejected operation must preserve the draft and must not silently trim or downgrade tags.
- Change state between selection and Send to test a deleted target, resolved incident, changed driver assignment and ordinary status update. Invalid cases must identify the affected tag, save no submitted turn and start no provider request. Ordinary updates must use the current verified data.
- Run real-agent cases for a tagged entity question, a related-record question, a mixed-category comparison, a tag-only overview, and a normal untagged question. Check verified outputs and IDs, not an exact LLM sentence. Verify that none of these inspection cases creates a policy, changes an incident or applies a plan without the existing confirmation.
- Exercise local draft reload, shared-history reload, another participant opening a saved thread, clarification, concurrent submissions, interruption, response-save recovery, pagination and legacy text-only messages. Check that identities survive and historical labels are not silently rewritten after data changes.
- Test search and validation failures independently of a provider outage. Search performs no model calls, and a failed identity check is not an unsuccessful model run disguised as validation.
- Check keyboard/screen-reader semantics, focus and caret retention, 375-pixel layouts, light and dark themes, and reduced motion on the actual rendered surface. Screenshots are proof only after visual inspection.
- Use isolated or acceptance-owned test records where practical. For live POC state changes, record the original state, clean up only test-owned changes, and do not overwrite unrelated user activity. Keep calls and row counts bounded; obtain confirmation before any unusually large Supabase operation.
- Preserve initial failures and passing retests in acceptance evidence. Report the checks and actual outcomes rather than claiming all attempts passed or treating old reports as newly executed tests.

## Out of Scope

- Individual parcel records, parcel tracking IDs, and a new parcel lifecycle.
- Independent driver master records, permanent person identity, driver accounts, and assignment-history management.
- Resolved-incident browsing or a resolved-incident filter in the picker.
- Selecting incident templates or unapplied TomTom candidates as if they were active recorded incidents.
- Fuzzy, vector, semantic or AI-generated autocomplete, and external search services.
- New permissions, authentication, private per-user entity catalogs, or a change to the app's shared-history access model.
- Treating tags as policies, approvals or permanent query restrictions; bypassing existing policy, simulation or recovery confirmations.
- New mutation abilities or optimizer objectives beyond the existing agent/tool capabilities, or an unrelated redesign of the AI tower, history drawer or navigation. Read-only entity resolution, overviews and reference-aware tool filtering needed for this feature remain in scope.
- An entity details inspector, operational editing inside chips, or new entity-specific navigation pages.
- A new queue, Realtime subscription system, bulk data migration or unbounded background polling for mentions.
- Re-running old saved answers or silently refreshing archived messages when their entities change.

## Further Notes

- The user confirmed the feature design and the proposed testing boundaries.
- The project uses a local Markdown issue tracker; no GitHub Issue is required.
- Driver identity remains the existing name–vehicle assignment. It cannot provide stronger person-identity guarantees than the current data model supports. A later independent-driver requirement would be a separate domain change, not a hidden dependency of this feature.
- The numbered user stories and interaction invariants define acceptance. Internal names, editor package choice and query implementation may follow the repository's current conventions, provided they preserve these behaviors and bounds.
