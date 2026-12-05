# Shared AI tower chat history with asynchronous headings

Status: resolved

## Problem Statement

The AI tower currently retains only the active conversation in browser-tab session storage. Starting or clearing a chat discards the previous conversation from the interface. There is no durable list of conversations, no heading search, and no way to browse earlier conversations from another tab or browser. The local storage limit can also discard older exchanges, so it cannot serve as a complete archive.

The dispatcher needs saved conversations that retain understandable results, errors and decision outcomes. A conversation must remain available after navigation or reload without making historical results look like current operational approvals. Shared access must not cause concurrent questions to overwrite messages or mix unfinished turns.

The existing New chat and Clear chat controls have nearly identical visible behavior. Keeping both makes it unclear whether starting another conversation preserves the previous one.

## Solution

Persist shared AI tower conversations in Supabase. Add a collapsible right-side history drawer with an independently scrollable list, heading search and confirmed permanent deletion. Keep the conversation full width while the drawer is closed. Preserve the existing compact composer and retain only New chat.

Generate headings asynchronously after the first saved user message and after completed assistant replies 5, 10, 15 and subsequent multiples of five. Refreshed headings describe the latest five completed exchanges. Heading failures retain the previous heading or first-message preview. There are no timed generation retries and no manual Retry heading button; another completed assistant reply is the only trigger for retrying a failed heading.

Opening a saved conversation normally continues that same conversation. If another browser/tab participant submits while a response is already in progress, keep the first accepted submission in the original conversation and create a separate conversation for the overlapping submission. Use the last completed conversation snapshot before the overlap. Do not create copies merely because someone views or reopens history.

Require durable storage of a user message before starting its AI response. Preserve visible conversation content without storing executable approval tokens or hidden model context. Chat history must never substitute for fresh verification or operational approval.

## User Stories

1. As a dispatcher, I want submitted conversations saved in Supabase, so that they survive closing a browser tab.
2. As a dispatcher, I want to reload an active conversation, so that navigation does not erase my work.
3. As a dispatcher, I want shared conversation history across browsers, so that app users can review the same operational discussion.
4. As a dispatcher, I want messages preserved in their original order, so that I can understand how a decision developed.
5. As a dispatcher, I want old result cards retained, so that I can inspect the figures and options that were actually shown.
6. As a dispatcher, I want execution progress and errors retained, so that I can distinguish completed work from failed work.
7. As a dispatcher, I want confirmed action outcomes retained, so that a conversation records what was acknowledged rather than only what was proposed.
8. As a dispatcher, I want interrupted responses identified, so that partial output is not presented as a completed answer.
9. As a dispatcher, I want the full saved transcript available beyond the old local message limit, so that older exchanges are not silently lost.
10. As a dispatcher, I want the currently retained local conversation imported once, so that the persistence change does not discard the history still available in my tab.
11. As a dispatcher, I want the app to be honest about unrecoverable older chats, so that it does not fabricate missing history.
12. As a dispatcher, I want unsent drafts to remain local, so that typing does not publish unfinished instructions to the shared archive.
13. As a dispatcher, I want conversations ordered by recent message activity, so that I can find recent work quickly.
14. As a dispatcher, I want history in a right-side drawer, so that it does not permanently reduce the chat width.
15. As a dispatcher, I want to expand and collapse that drawer, so that I can choose between browsing history and reading the conversation.
16. As a dispatcher, I want the history list to scroll independently, so that a long archive does not move the composer off screen.
17. As a dispatcher, I want the drawer to work on a narrow screen, so that history remains usable without horizontal overflow.
18. As a dispatcher, I want the selected history entry identified, so that I know which conversation I am viewing.
19. As a dispatcher, I want keyboard-accessible history controls, so that I can browse, search and close the drawer without a mouse.
20. As a dispatcher, I want additional history entries loaded on demand, so that pagination does not make older conversations disappear.
21. As a dispatcher, I want heading search to ignore letter case, so that capitalization does not affect discovery.
22. As a dispatcher, I want a partial heading match, so that a short query such as truck finds Truck breakdown review.
23. As a dispatcher, I want search to cover the whole saved archive, so that results are not limited to the currently loaded page.
24. As a dispatcher, I want a first-message preview searchable before a heading exists, so that new conversations can still be found.
25. As a dispatcher, I want search to use the current heading after a refresh, so that results match the heading displayed in the list.
26. As a dispatcher, I want an empty search to restore the ordinary history list, so that clearing the field is predictable.
27. As a dispatcher, I want a clear no-results state, so that a missing match is not mistaken for a loading failure.
28. As a dispatcher, I want search punctuation treated as text, so that wildcard characters do not unexpectedly broaden the results.
29. As a dispatcher, I want an initial heading generated after my first saved message, so that I do not have to name every conversation.
30. As a dispatcher, I want the assistant response to proceed independently of heading generation, so that naming the chat does not delay useful work.
31. As a dispatcher, I want headings refreshed at replies 5, 10 and subsequent five-reply checkpoints, so that titles follow changes in the discussion without being regenerated every turn.
32. As a dispatcher, I want refreshed headings based on the latest five completed exchanges, so that they describe the recent topic rather than only the first question.
33. As a dispatcher, I want failed responses, interrupted responses and progress events excluded from the reply count, so that heading checkpoints have a stable meaning.
34. As a dispatcher, I want a failed refresh to keep the previous heading, so that a transient model failure does not remove a useful name.
35. As a dispatcher, I want a first-message preview when initial heading generation fails, so that the entry remains identifiable.
36. As a dispatcher, I want a failed heading attempted again after a new completed assistant reply, so that recovery follows actual conversation activity.
37. As a dispatcher, I want no manual heading retry control or timer-based generation retries, so that recovery does not add interface clutter or uncontrolled model calls.
38. As a dispatcher, I want duplicate completion events to produce only one eligible heading job, so that retries of an application request do not waste quota.
39. As a dispatcher, I want an older heading job prevented from overwriting a newer one, so that asynchronous completion order does not restore an obsolete topic.
40. As a dispatcher, I want queued heading work to continue after I leave the page, so that headings do not depend on keeping the drawer open.
41. As an app operator, I want queued work retained across a worker restart, so that a process restart does not lose jobs or cause unbounded generation retries.
42. As a dispatcher, I want only New chat rather than both New chat and Clear chat, so that there is one clear way to begin another conversation.
43. As a dispatcher, I want New chat to preserve previously submitted messages, so that starting another topic does not erase the archive.
44. As a dispatcher, I want unused empty chats excluded from history and heading generation, so that repeated New chat clicks do not create clutter or model costs.
45. As a dispatcher, I want New chat to stop the current response and retain its partial history as Interrupted, so that cancellation is visible and predictable.
46. As a dispatcher, I want ordinary reopening to continue the original saved chat, so that every visit does not create a duplicate.
47. As a dispatcher, I want a reload of my active chat to avoid creating a copy, so that refreshing the page does not multiply history entries.
48. As a dispatcher, I want overlapping submissions from different participants separated automatically, so that neither question overwrites the other.
49. As a dispatcher, I want the overlapping submission to use the last completed conversation snapshot, so that it does not inherit another participant's unfinished turn.
50. As a dispatcher, I want copies created only by a real submission conflict, so that browsing history remains read-only.
51. As a dispatcher, I want double-clicks and request retries to remain idempotent, so that my own submission does not create duplicate responses or conversations.
52. As a dispatcher, I want separate browser/tab sessions treated as participants without a new login flow, so that concurrency handling works in the current app.
53. As a dispatcher, I want to be told when my submission was redirected into a separate chat, so that the automatic copy is understandable.
54. As a dispatcher, I want to cancel a deletion confirmation without losing data, so that an accidental Delete click is harmless.
55. As a dispatcher, I want confirmed deletion to permanently remove that conversation and its heading jobs, so that deletion is not merely hiding an entry.
56. As a dispatcher, I want deletion of the open conversation to return me to a blank chat, so that I cannot keep submitting to a deleted thread.
57. As a dispatcher, I want late heading results prevented from recreating deleted chats, so that background work cannot reverse deletion.
58. As a dispatcher, I want deleting a chat to leave activated policies and applied recoveries unchanged, so that removing discussion does not undo operational decisions.
59. As a dispatcher, I want a concurrency-created copy to remain independent when its original is deleted, so that deleting one chat does not silently delete another.
60. As a dispatcher, I want new submissions paused if their messages cannot be saved, so that the app does not request an AI answer for an instruction that was never retained.
61. As a dispatcher, I want a visible distinction between saved and unsaved content, so that a database failure is not mistaken for successful persistence.
62. As a dispatcher, I want old operational approvals to require fresh verification, so that reading history cannot apply stale decisions.
63. As an app operator, I want hidden prompts, credentials and approval tokens excluded from the archive, so that shared history does not expose privileged runtime data.
64. As a dispatcher, I want stale non-overlapping submissions handled without silent overwrites, so that an outdated tab cannot replace newer messages.
65. As an app operator, I want message-boundary persistence and paginated reads, so that chat history respects the Supabase Free Plan.
66. As a dispatcher, I want a heading-only update to leave message-activity ordering unchanged, so that background naming does not make an old chat look newly active.
67. As a dispatcher, I want a late response prevented from reviving a deleted conversation, so that deletion remains final even while an agent is running.
68. As a dispatcher, I want an unsaved response retained locally with a clear error, so that a storage failure after generation does not falsely claim success or immediately discard visible work.
69. As a dispatcher, I want heading failures separated from chat response failures, so that an unavailable heading does not make a valid answer look failed.
70. As a dispatcher, I want another submission from my own tab blocked while its response is active, so that the different-participant copy rule does not turn repeated clicks into branches.

## Implementation Decisions

### Ownership, persistence and security

- History is shared by everyone with app access. There is no per-person privacy boundary or new authentication feature in this scope. Browser/tab participant identity is a concurrency hint, not proof of a person's identity or an authorization credential.
- Supabase is authoritative for saved conversations. Persist ordered user and assistant messages, visible result cards, execution progress/errors and confirmed action outcomes. Preserve complete durable history independently of browser cache and model-context limits.
- Extend the existing chat server, database access layer, AG-UI client/session handling and conversation interface rather than introduce a second chat stack.
- Add durable conversation, message/run and heading-job records. Support stable ordering, conversation revisions, submission idempotency, participant/run ownership for concurrency, completed-reply checkpoints, heading publication revisions and parent/snapshot lineage for conflict-created copies.
- Use atomic database operations for admission of a submission, conflict-copy creation and the associated initial run records. The same applies to durable message completion and any heading job made due by that completion.
- Keep persistence and job-control writes behind the server-side application boundary. Enable RLS on exposed tables and grant only the access required by the approved shared-history model. Do not expose service-role credentials or direct job-control privileges to browser clients.
- Do not persist hidden model prompts, full hidden execution context, credentials or signed operational approval tokens. Persist display-safe historical action descriptions, completion states and receipts instead. Newly issued live approvals remain ephemeral.
- Reading history is not an operational mutation. Reopening, searching, generating a heading or creating a conversation copy must not activate policies, inject incidents or apply a route plan.
- Import the currently retained local conversation once through an idempotent migration. Do not duplicate an imported thread across reloads. Existing locally retained action tokens are not imported as executable approvals. Unsent drafts stay local.
- Do not reconstruct discarded conversations from incomplete agent audit logs. Only history actually available in local storage can be imported.

### Save and restore contract

- Save the user message durably before requesting its AI response. If that save fails, keep the draft locally, report the failure and pause new submissions; do not call the model for an unsaved instruction.
- Persist response content, visible progress and outcomes at stable message/run boundaries, including completion, failure and interruption. Do not write a database row for each streamed token or transient progress repaint. Use bounded checkpoints where needed to retain partial work without token-by-token writes.
- If response persistence fails after output is visible, keep unsaved content local, clearly identify it as unsaved and pause further submissions. Do not silently switch to an offline shared-chat queue or claim cloud persistence.
- On restore, distinguish completed, failed and interrupted responses. An abandoned run must not remain an indefinite running indicator or be relabeled as successful.
- Restore historical result cards as historical evidence. Do not reissue approval tokens merely because the transcript was loaded. Require a fresh verified preview before another operation can be approved.
- Maintain bounded model context separately from the full archive. Loading older messages is not permission to send the entire archive or hidden tool payloads to the model.
- Expose paginated conversation listing/search and message retrieval, plus submission, interruption and deletion behavior through versioned application contracts. Consumers receive the actual admitted conversation/run identity, including a conflict-created copy identity when applicable.

### History drawer and search

- Add a right-side history drawer to AI tower. Closed history leaves the chat full width. The list scrolls independently; opening history must not push the composer outside the usable viewport.
- Adapt the drawer to small screens using the existing UI patterns and theme tokens. Provide labeled controls, keyboard navigation, expanded state, focus handling and readable light/dark presentation.
- A history entry opens its saved transcript in the main conversation area and can then be continued. Merely opening the entry does not create a copy or run a heading job.
- Show a generated heading when available; otherwise use a bounded first-message preview without pretending it was AI-generated. Keep the selected conversation identifiable.
- Order entries by latest message activity, with a stable tie-breaker for pagination. Heading publication alone does not change message-activity ordering.
- Search current displayed headings using a case-insensitive literal substring. If a generated heading does not exist, search the displayed first-message preview instead. Do not search hidden metadata, previous headings or full conversation bodies.
- Apply search to the full saved archive before pagination. An empty query restores the normal list; a nonmatching query has an explicit empty state. Treat search punctuation and wildcard characters as literal user text, not query instructions.
- Debounce search and load entries/messages in bounded pages. Update displayed heading results without requiring a page reload and without resetting the composer or conversation scroll position. Avoid continuous polling of the entire archive.

### Heading jobs and failure recovery

- Use a durable background job, not a browser task or request-scoped fire-and-forget promise as the only delivery mechanism. Process heading work independently of interactive chat responses, reusing the existing long-running optimizer/agent service and Pydantic AI structured output.
- Store the heading request durably with the message/run event that makes it due. Closing the tab does not cancel that work. Queued work that has not been attempted remains available after a worker restart.
- Generate the initial heading after the first submitted user message is saved. Do not create stored empty conversations or heading jobs for unused New chat sessions.
- Regular refreshes occur after completed assistant replies 5, 10, 15 and subsequent multiples of five. Clarification questions that are completed assistant replies count; progress events, failed responses and interrupted responses do not.
- The initial heading is based on the first submitted message. Regular refreshes and activity-triggered recovery use recent conversation text, with refreshed headings based on the five most recent completed user/assistant exchanges. Do not include raw result-card payloads or hidden model context just to name a chat.
- Validate a short, bounded, single-line plain-text heading using structured output. Render it as text, not HTML. Heading failure must not invalidate a successful chat answer.
- On failure, retain the last successful heading; if none exists, retain the first-message preview. Do not expose a manual Retry heading button.
- Do not retry failed generation on a timer, worker restart, page reload, drawer open or search. Avoid automatic provider/validation retry loops that would defeat this title-generation policy. The next completed assistant reply is the only failure-retry trigger, even when its count is not a multiple of five.
- A successful activity-triggered retry does not reset the normal cadence: replies 5, 10, 15 and subsequent checkpoints remain due. If one reply is both a regular checkpoint and a failure-retry trigger, create only one job for it.
- Deduplicate jobs for the same triggering message/reply checkpoint. A pending or running job is not a failed job merely because another reply arrives. Do not create a job for every ordinary reply while a valid initial job remains pending.
- Publish only the newest requested heading revision. Older successes and failures cannot overwrite a newer heading or its job state. Handle multiple workers and duplicate deliveries without duplicate publication or unbounded model calls.
- An abandoned in-progress generation attempt is failed/interrupted and waits for a new completed reply before another attempt. Recovering never-attempted queued work is not a timed retry of a failed generation.
- Bound background concurrency, model input/output and database activity. This project uses the Supabase Free Plan; avoid token-by-token persistence, archive-wide polling and unbounded background retries.

### Concurrent submissions and copies

- Normal reopening, page reload and non-overlapping continuation use the original conversation. The final decision is not fork-on-every-resume.
- Treat separate browser/tab sessions as different participants without adding login. Keep participant identity stable enough within a tab for reload and request-retry handling; do not present it as authenticated human identity.
- The first atomically accepted submission owns the active response in the original chat. Only a submission from a different participant that overlaps that active response creates a new shared conversation.
- Create that conversation from the last completed snapshot before the overlapping turn, then append only the second participant's new instruction. Do not copy the first participant's unfinished question, partial answer or pending approvals into the second run's context.
- The copied visible history is historical. It does not replay confirmed actions or make inherited approvals executable. The new conversation has independent subsequent messages, deletion and heading scheduling; copied replies do not consume its new-reply heading checkpoints.
- Admit the conflict-created conversation and its first new message atomically. Return and display the actual new conversation identity, announce the copy and continue the response there. Do not require a second click that could resend the question.
- Repeated delivery of one submission has one outcome. Double-clicks or transport retries never create another conversation, heading job or model run. A distinct extra submission from the same tab while its response is active is rejected clearly rather than treated as another participant.
- A stale request arriving after another response has already completed is not an overlapping run. Require resynchronization while retaining the draft rather than silently overwriting newer messages or automatically forking a non-overlapping request.

### New chat and deletion

- Remove Clear chat and update related recovery/help text so it does not direct users to a control that no longer exists.
- New chat starts a blank conversation while preserving submitted history. During an active response, stop that response and retain available partial output/progress as Interrupted. It does not turn full agent replies into background tasks.
- Heading jobs for preserved conversations are independent of New chat and can finish after the dispatcher moves elsewhere.
- Each history entry has a Delete control with an accessible confirmation dialog. Cancel is non-destructive. Confirmation clearly states that deletion is permanent and does not undo operational changes.
- Permanently remove the selected conversation's transcript and heading jobs, including stored headings/previews. Do not add Trash, restore or automatic retention expiry.
- Deleting the open chat returns the interface to a blank conversation and prevents its late events from populating that blank chat. Deleting another entry does not clear the active conversation.
- Cancel or invalidate remaining work for a deleted chat. Late heading results, message completion callbacks, stale saves and retries must not recreate it. In-flight external work need not be falsely reported as canceled; its result must not restore deleted content.
- Independent copies remain available if their original is deleted. Already activated policies, applied recovery decisions and independent operational/audit records remain unchanged. Chat deletion is not a rollback or a promise to erase all existing audit systems.

## Testing Decisions

- The user confirmed one primary behavioral seam: the application HTTP chat/history contracts backed by an isolated Postgres/PostgREST database and the existing Pydantic AI service. Extend the existing chat integration infrastructure rather than build a separate testing stack for each layer.
- Existing chat integration tests already exercise streamed progress, provider-native structured output, real database side effects, explicit confirmation, idempotency, stale context and failure handling. Reuse that prior art and the isolated tower launcher/provider fixture for deterministic cases.
- Good tests assert consumer-visible outcomes: saved content retrieved after reload, correct conversation identity, unchanged operational state, observable heading publication, clear errors and stable deletion. Do not test source text, internal helper calls, incidental defaults, private table layout or bare not-throw behavior.
- Controlled model responses and injected failures are allowed in isolated automated tests only. Their output is not evidence that a real model or the actual site passed acceptance.
- Exercise saving and retrieving text, result cards, progress/errors, receipts and interrupted runs. Include a transcript longer than the old local retention window and pagination over multiple message and history pages.
- Verify idempotent import of the locally retained conversation, handling of obsolete result formats, exclusion of executable tokens and preservation of a local unsent draft. Do not invent missing older chats.
- Verify storage failure before a user message is saved makes no model request. Verify failure after output retains an explicit unsaved state and pauses further submissions without falsely reporting success.
- Verify the initial heading is asynchronous and does not delay an interactive reply. Verify ordinary replies before a checkpoint do not each create jobs, and that replies 5 and 10 produce the required refreshes from the recent topic.
- Verify completed clarification replies count, while progress, failure and interruption do not. Verify heading updates do not reorder conversations as if a new message arrived.
- Verify failed initial generation keeps the preview, failed refresh keeps the prior heading, elapsed time/reload/drawer/search do not retry, and the next completed assistant reply does retry. Include a non-checkpoint retry and a retry coinciding with reply 5; the latter must cause only one generation attempt.
- Verify duplicate completion delivery, overlapping job completion and worker restart cannot publish obsolete headings or create duplicate attempts. Distinguish resumable never-attempted queue entries from abandoned attempts that must wait for a new reply.
- Verify search is heading-only, literal, case-insensitive and applied across all pages, including pending-heading previews, changed headings, punctuation, empty queries and no-match results.
- Verify New chat preserves old history, removes the need for Clear chat, does not store an unused blank conversation, and records interruption without permitting late output to populate the new chat.
- Verify normal reopen and reload continue the original conversation. Use a controlled provider gate to create genuinely overlapping submissions from two participant sessions; assert exactly one original continuation and one independent copy from the prior completed snapshot.
- Verify each concurrent question gets its own answer context, the UI/API receives the correct admitted thread, same-submission retries do not fork, and same-tab extra sends do not use the different-participant copy path. Verify a stale non-overlapping submission requires resynchronization rather than creating a copy.
- Verify deletion cancel and confirm, deletion of active versus inactive entries, pending/running heading jobs, late response completion and stale-save attempts. No callback may restore deleted content. Independent copies and existing operational records must remain intact.
- Exercise RLS and direct-client grant boundaries with nonprivileged access as well as the server integration. Verify shared visibility is intentional while job-control writes and privileged credentials remain protected.
- Use the actual site and configured real model for bounded browser acceptance. Exercise the right drawer, search, New chat, reload/continuation, confirmation cancel/delete, asynchronous headings and two-tab concurrency. Record real screenshots; do not use a fixture site or substitute model responses as live proof.
- Verify the real interface at desktop and narrow widths, in light and dark themes, with keyboard/focus behavior, independent scrolling, long headings and loading/error/empty states. Existing agent approval and compact-composer behavior must remain usable.
- Run the project-defined type check and the focused chat/agent tests affected by the change after the last edit. Extend the existing HTTP integration checks for the new contracts; no new broad test framework or unrelated whole-project benchmark is required.
- Keep verification isolated or explicitly test-owned. Avoid large hosted data scans and uncontrolled model calls. Delete only test-owned chat records during cleanup; preserve unrelated operational state.

## Out of Scope

- Authentication, user accounts, private per-person chat ownership, roles or tenant isolation.
- Forking every resumed chat, copying history merely when it is opened, or identifying actual people behind browser/tab sessions.
- Concurrent users writing over each other, silent stale-context merging or a full collaborative document editor.
- Background completion of full agent responses after New chat; only heading generation is background work in this scope.
- Offline multi-writer synchronization or continued unsaved AI submissions while Supabase is unavailable.
- Trash, undelete, automatic chat expiry and cascading deletion of independent copies or operational audit records.
- Manual heading editing, a manual Retry heading button, timed generation retries or generating a new heading after every reply.
- Full conversation-content search, semantic/embedding search, fuzzy matching or searching every historical heading.
- Persisting hidden prompts, raw privileged context, credentials or reusable action tokens.
- Reconstructing chats that were already discarded by the old browser-only implementation.
- New routing capabilities, new executable policy types, automatic policy expiry or changes to the explicit operational approval model.
- A new external queue platform or a replacement for the existing Pydantic AI/AG-UI stack.

## Further Notes

- This spec supersedes the earlier Unified AI tower requirement that chat remain browser-tab-only. Existing policy interpretation, numeric grounding, deterministic tools and explicit approval boundaries remain in force.
- Later interview answers override earlier alternatives: ownership is shared, the viewer is a right drawer, heading refreshes occur initially and every five completed replies, failed headings wait for a new completed reply, and copies are created only for overlapping submissions from different tab participants.
- In particular, the earlier fork-on-resume answer was replaced by the explicit concurrency-only rule. Opening or normally continuing an old chat must not create a copy.
- The user confirmed the API-first integration seam with separate real-site/model browser verification while requesting this specification.
- Publication is to the local Markdown issue tracker with ready-for-agent status, not to GitHub Issues. This document does not itself change application code, deploy a migration or authorize unbounded hosted usage.
