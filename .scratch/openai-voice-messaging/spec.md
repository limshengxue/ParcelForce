# OpenAI voice for AI Tower, Driver simulator, and Customer simulator

Status: ready-for-agent

## Problem Statement

AI Tower, Driver simulator, and Customer simulator currently depend on typed messages. A dispatcher cannot have a spoken conversation with the Tower. A driver cannot speak a breakdown or delay report, and a customer cannot speak a receiving-date request and answer clarification aloud. Users also cannot request spoken playback of an assistant response.

The existing application has important safeguards that voice must preserve. Tower questions, policy proposals, and simulation previews are separate from confirmed operational actions. Participant messages become validated recovery requests, not automatic changes to delivery commitments. Approved and saved recovery decisions produce customer notices and driver instructions. Driver acknowledgement and physical custody confirmation remain separate actions.

Adding only a microphone would not provide the agreed experience. Users need both natural live conversation and recorded dictation, consistent context across text and voice, understandable multilingual replies, and a clear distinction between a spoken request and an approved change. Speech errors in IDs, dates, times, or participant identity must not silently change fleet state. Paid voice access must also have bounded request and concurrency use without pretending that these controls impose a daily spending cap.

## Solution

Add two voice modes to all three existing conversation screens:

- **Record message:** record speech, convert it to an editable transcript, review it, and use the normal Send action. The app retains the submitted text, not the original recording.
- **Live voice:** explicitly start a session, speak naturally, hear concise AI replies, and interrupt by speaking. Show the transcript and Listening, Thinking, and Speaking states in a compact panel beside the existing conversation. Provide Mute and End controls.

Read-only live questions can run immediately. Before a live report, change request, or Tower action request is submitted, the assistant reads back the key details and waits for explicit spoken confirmation. This confirms submission only. Existing on-screen buttons remain mandatory for policy activation, simulation confirmation, route approval, driver acknowledgement, and custody-task confirmation.

Voice and text share the current conversation. Tower continues to use its existing capabilities and verified records. Driver and Customer assistants can explain the selected participant's saved route, instructions, parcel schedule, and updates, as appropriate, and handle the existing supported reports and requests. These participant information questions also work when typed. A read-only question must not create a recovery request.

Support English, Bahasa Malaysia, Mandarin, and mixed-language input, with automatic detection and a manual language override. Use one configured AI voice. Keep complete verified information visible while speaking short summaries. Outside live mode, speech playback starts only when the user selects Play.

Target desktop Chrome and Edge. Preserve text use when voice is unavailable. End the microphone session and playback when the tab becomes hidden or its conversation context changes. Use explicit reconnect after failure, without automatic request replay.

## User Stories

1. As a dispatcher, I want live voice in AI Tower, so that I can ask operational questions without typing.
2. As a driver, I want live voice in Driver simulator, so that I can explain a vehicle problem and answer clarification aloud.
3. As a customer, I want live voice in Customer simulator, so that I can discuss a delivery request in conversation.
4. As a dispatcher, I want recorded dictation in AI Tower, so that I can review a spoken request before sending it.
5. As a driver, I want to record a report and review its transcript, so that recognition errors do not become my submitted report.
6. As a customer, I want to record a receiving-date request and review its transcript, so that the requested date and window are correct.
7. As a user, I want a clear distinction between Record message and Start live voice, so that I know whether speech needs a manual Send action.
8. As a user, I want the normal text composer to remain available, so that voice does not replace a working input method.
9. As a user, I want an explicit Start control, so that opening a conversation does not activate my microphone.
10. As a user, I want visible microphone permission guidance, so that I can recover when the browser blocks recording.
11. As a user, I want the app to explain when a secure browser context is required, so that I know why voice cannot start.
12. As a user, I want a visible recording state and elapsed time, so that I know when audio is being captured.
13. As a user, I want to stop a recording, so that I control when transcription begins.
14. As a user, I want to cancel a recording, so that unwanted speech is not submitted.
15. As a user, I want to edit the returned transcript, so that I can correct names, IDs, dates, and times.
16. As a user, I want dictation to require the normal Send action, so that transcription alone does not submit a request.
17. As a user, I want dictation to preserve my existing draft, so that recording does not silently destroy unsent text.
18. As a user, I want silence or unintelligible recording to produce a clear result without a submission, so that empty audio does not create a request.
19. As a user, I want transcription failures to leave existing text intact, so that a voice failure does not remove my work.
20. As a user, I want original recordings omitted from app storage, so that history contains the text I submitted rather than retained audio.
21. As a live-voice user, I want pauses to end my turn automatically, so that I do not need to press Send for each sentence.
22. As a live-voice user, I want to see whether the assistant is listening, thinking, or speaking, so that I know what is happening.
23. As a live-voice user, I want to interrupt the assistant by speaking, so that I can correct or redirect the conversation.
24. As a live-voice user, I want interrupted playback to stop promptly, so that the assistant does not speak over me.
25. As a live-voice user, I want a Mute control, so that I can stop microphone transmission without ending the session.
26. As a live-voice user, I want an End control, so that I can release the microphone and stop playback immediately.
27. As a live-voice user, I want read-only questions answered without a submission read-back, so that simple questions stay conversational.
28. As a live-voice user, I want reports and action requests read back before submission, so that I can catch errors.
29. As a live-voice user, I want to confirm a read-back with a spoken yes, so that I can submit without a mouse click.
30. As a live-voice user, I want to reject or correct a read-back, so that the wrong request is not submitted.
31. As a live-voice user, I want corrections to require a new read-back, so that an earlier yes cannot authorize different details.
32. As a user, I want confirmation to identify the relevant parcel, driver, or hub, so that a request is not attached to the wrong record.
33. As a user, I want confirmation to state concrete dates, times, and time zone where relevant, so that relative phrases are not misunderstood.
34. As a dispatcher, I want spoken requests to use the current Tower tools, so that voice does not invent a second operational workflow.
35. As a dispatcher, I want spoken record names and IDs checked against current data, so that the Tower uses real records.
36. As a dispatcher, I want a unique spoken record match shown on screen, so that I can inspect what the Tower selected.
37. As a dispatcher, I want ambiguous references clarified by voice or selection, so that the Tower does not guess between records.
38. As a dispatcher, I want missing or changed records revalidated before submission, so that a read-back cannot authorize stale context.
39. As a dispatcher, I want voice to request policy proposals and previews, so that I can prepare actions conversationally.
40. As a dispatcher, I want final policy activation to remain on its existing button, so that speech alone cannot activate a policy.
41. As a dispatcher, I want final simulation confirmation to remain on its existing button, so that a spoken hypothetical does not change shared fleet state.
42. As a dispatcher, I want route approval to remain in the existing approval workflow, so that spoken submission does not create delivery commitments.
43. As a driver, I want to ask for my next stop and saved remaining route, so that I can understand my current instructions.
44. As a driver, I want the assistant to distinguish current and historical instructions, so that old routes are not presented as executable.
45. As a driver, I want to report a breakdown, delay, or recovery using supported requests, so that the dispatcher can review validated planning inputs.
46. As a driver, I want missing repair or delay details clarified in the same request, so that I do not create disconnected reports.
47. As a driver, I want spoken submission to leave acknowledgement on the existing button, so that conversation is not treated as acceptance of an instruction.
48. As a driver, I want handover, collection, and return confirmations to stay on their existing controls, so that words do not falsely establish physical custody.
49. As a customer, I want to ask about my selected parcel's saved schedule and updates, so that I can understand its current state.
50. As a customer, I want to request a delivery date or receiving window by voice, so that the existing dispatcher review process can consider it.
51. As a customer, I want to hear when no confirmed ETA is available, so that an AI does not invent a promise.
52. As a participant, I want answers limited to my selected demo identity, so that a parcel question does not expose fleet-wide Tower capabilities.
53. As a participant, I want typed information questions to work like spoken questions, so that switching input method does not change the available information.
54. As a participant, I want read-only questions kept out of recovery requests, so that asking for information does not create dispatcher work.
55. As a participant, I want unsupported changes identified honestly, so that voice does not imply support for cancellations or address changes.
56. As a participant, I want receipt and pending-review language to remain explicit, so that I do not mistake a saved request for an approved change.
57. As a user, I want English speech support, so that I can speak and receive understandable English replies.
58. As a user, I want Bahasa Malaysia speech support, so that I can speak and receive understandable Bahasa Malaysia replies.
59. As a user, I want Mandarin speech support with readable Chinese transcripts, so that I can communicate in Chinese.
60. As a user, I want mixed-language speech support, so that ordinary code-switching does not require a new session.
61. As a user, I want language detection to follow my latest clear language, so that replies match the conversation.
62. As a user, I want a manual language override, so that I can correct detection errors.
63. As a user, I want IDs and vehicle plates preserved across languages, so that translation does not change a reference.
64. As a user, I want one consistent assistant voice, so that the three screens feel like one product.
65. As a user, I want a clear AI-generated voice label, so that I do not mistake synthesized speech for a human dispatcher.
66. As a user, I want concise spoken answers, so that I do not have to listen to every route stop or table row by default.
67. As a user, I want full verified answers visible on screen, so that a short spoken summary does not remove detail.
68. As a user, I want to ask for more spoken detail, so that I can inspect a longer answer when needed.
69. As a user, I want exact confirmation read-backs despite concise replies, so that critical request details are not omitted.
70. As a user, I want Play and Stop controls outside live mode, so that speech only starts when I request it.
71. As a user, I want typed and dictated replies to remain silent by default, so that the app does not produce unexpected audio.
72. As a user, I want one active playback at a time, so that multiple replies do not speak over each other.
73. As a user, I want voice and text in the same conversation history, so that I can change input method without losing context.
74. As a user, I want completed spoken exchanges saved with truthful status, so that history reflects what actually happened.
75. As a user, I want unconfirmed live requests distinguished from submitted requests, so that a transcript is not a false receipt.
76. As a user, I want saved voice transcripts to survive reloads like text messages, so that the conversation remains usable later.
77. As a user, I want the current shared-demo visibility explained, so that I do not assume transcripts are private accounts.
78. As a user, I want an inline voice panel, so that routes, action cards, and approval buttons remain visible.
79. As a user, I want voice controls to follow the existing light and dark themes, so that they remain readable on either theme.
80. As a keyboard user, I want named, focusable voice controls, so that microphone and playback use do not require a mouse.
81. As a user, I want state text as well as visual indicators, so that color or animation is not the only signal.
82. As a desktop Chrome or Edge user, I want both voice modes supported, so that the agreed demo environment works end to end.
83. As a user without working voice support, I want usable text and a clear explanation, so that voice failure does not block the conversation.
84. As a user, I want the microphone and playback to stop when my tab becomes hidden, so that capture does not continue unnoticed.
85. As a user, I want voice to end when I navigate away, so that a session is not left running on another screen.
86. As a demonstrator, I want changing driver or parcel identity to end voice, so that speech cannot cross participant contexts.
87. As a dispatcher, I want starting a new Tower chat to end voice, so that pending confirmations cannot affect a different conversation.
88. As a user, I want Start voice required after a context change, so that a new context does not automatically acquire my microphone.
89. As a user, I want explicit Reconnect after a failure, so that recovery does not resume listening without my choice.
90. As a user, I want completed saved messages retained after failure, so that reconnect does not lose confirmed history.
91. As a user, I want an available unsent transcript retained after failure, so that I can review or send it as text.
92. As a user, I want uncertain submissions checked against saved receipts, so that retry does not duplicate requests.
93. As a user, I want no automatic request or confirmation replay, so that reconnect cannot submit an old instruction.
94. As a user, I want an honest warning when untranscribed audio is lost, so that the app does not promise recovery it cannot provide.
95. As a demo visitor, I want voice without a separate access code, so that I can try the shared demonstration directly.
96. As a demo operator, I want configurable live-session and recording limits, so that accidental usage remains bounded per interaction.
97. As a demo operator, I want a 15-minute live-session limit with a warning, so that a forgotten session does not remain active indefinitely.
98. As a demo operator, I want a 2-minute idle timeout that excludes active processing, so that silence ends abandoned sessions without cutting off working requests.
99. As a demo operator, I want a 2-minute recording limit, so that recorded dictation cannot upload unbounded audio.
100. As a demo operator, I want shared concurrency and request-rate limits, so that separate application instances do not each grant the full allowance.
101. As a demo visitor, I want a clear limit response and usable text, so that a busy voice service does not look like a successful connection.
102. As a demo operator, I want voice to use a separate server-only OpenAI credential, so that adding audio does not replace the existing text-model configuration.
103. As a demo operator, I want no permanent provider credential exposed to browsers, so that visitors cannot reuse it outside the app.
104. As a demo operator, I want no app-enforced daily voice allowance, so that the open demo is not stopped by a daily quota selected without my agreement.
105. As a demo operator, I want the remaining billing risk stated explicitly, so that rate limits are not mistaken for a hard monetary cap.
106. As a demo operator, I want bounded context and database writes, so that voice respects the Supabase Free Plan.
107. As a reviewer, I want tests of visible results and saved outcomes, so that implementation wiring is not mistaken for working voice behavior.
108. As a reviewer, I want deterministic failure tests distinguished from live OpenAI acceptance, so that fixture responses do not falsely prove speech recognition or multilingual quality.
109. As a reviewer, I want unavailable browser or microphone checks reported as unverified, so that the release record is evidence-based.
110. As a dispatcher, I want existing text chats, recovery approval, and participant instructions to remain usable, so that voice does not regress the current workflow.

## Implementation Decisions

### Scope and shared capabilities

- Extend the existing Tower conversation, participant conversation, recovery request, history, and record-reference modules. Add a shared voice interface and server-side voice service rather than three independent audio stacks.
- Voice is an input/output layer over authoritative application capabilities. A realtime model must not become an independent source of fleet facts, route approval, policy state, or commitments.
- Reuse Tower's existing planning, tool execution, result, progress, action-card, history, and stale-context contracts. Preserve the current text-model endpoint and model configuration.
- Extend participant conversations with a bounded, participant-scoped information-query capability shared by typed, dictated, and live input. Read-only questions can produce saved conversational exchanges without creating recovery requests or planning constraints.
- Drivers can ask about their selected vehicle's current saved instructions, remaining route, and relevant recovery tasks. Customers can ask about their selected parcel's saved schedule, status, and notices. Do not expose arbitrary fleet queries or cross-participant tools through these assistants.
- Supported participant writes remain customer rescheduling and driver breakdown, delay, or recovery reporting through the existing validated request pipeline. Existing clarification and manual-review behavior remains available for missing details, unsupported requests, or invalid interpretations.
- Use the existing simulation clock and Asia/Kuala_Lumpur semantics for operational dates and times. Do not silently switch voice to wall-clock date interpretation.

### Recorded dictation

- Record only after an explicit user action. Provide visible capture status, Stop, Cancel, and elapsed time. Enforce a configurable 2-minute maximum, supported audio formats, bounded upload size, and existing message-size limits.
- Convert captured audio through OpenAI to text. Place the result in the editable composer without sending it. Preserve existing draft content; a transcript must not silently overwrite it. Keep the participant or Tower context captured at recording start.
- Normal Send is the submission gate for both typed and dictated messages. Do not impose live spoken-confirmation rules on a reviewed dictation submission.
- Empty, silent, canceled, unsupported, and unintelligible recordings must not produce invented messages or recovery requests. A transcription failure preserves pre-existing text and exposes a useful error.
- Audio is transient for capture, transfer, transcription, or playback. Do not persist recordings or generated playback audio in app databases, object storage, conversation history, or durable browser storage. Release transient resources after use. The provider's own data handling is a separate matter.

### Live session and submission contract

- Start live voice explicitly and use OpenAI's supported realtime browser-audio transport. Use the currently supported official API contracts at implementation time. Keep model and voice selection server-configurable rather than assuming that the current text endpoint supports audio.
- A live session is bound to one screen, conversation, and selected participant, if applicable. Reject tool requests or events that do not match that context. Only one capture mode can own the microphone in an active interface at a time.
- Expose Listening, Thinking, Speaking, Muted, reconnect/error, and ended states through accessible text and controls. Use automatic turn detection. Support spoken interruption by stopping current playback and accepting the new turn without replaying the interrupted response.
- Execute read-only live questions immediately. A report, change request, clarification answer that changes request details, or Tower action request enters a pending-submission state first.
- Build a read-back from the exact intended request, resolved records, participant, dates, times, and relevant scope. Ask for an explicit spoken yes. No request is submitted before that confirmation. A no, correction, ambiguity, interruption that prevents a complete confirmation exchange, context change, or reconnect must not be treated as authorization.
- Bind confirmation to the exact pending request and conversation on the server. A model-supplied claim that the user confirmed is not permission to submit arbitrary content. Changes require a fresh read-back and confirmation; a previous yes is not reusable.
- Preserve an unconfirmed exchange as conversation content where appropriate, but never label it as a submitted recovery request or receipt. Conversation persistence is not operational permission.
- Final operational actions are excluded from voice execution. Policy activation, simulation confirmation, route approval, driver acknowledgement, and collection/handover/return or other custody-task confirmation stay on the existing on-screen controls. Reuse their current validation and stale-context rules. Do not expose an unrestricted action-execution tool to the realtime model.
- Use existing operation identities and durable receipts for submissions. Duplicate callbacks, repeated confirmation delivery, and uncertain network outcomes must not create multiple logical requests. A confirmed retry checks the existing outcome rather than rerunning blindly.

### Facts, references, and response content

- Read current information through existing bounded application services. Do not trust browser-supplied fleet state or an audio model's memory as authoritative operational data.
- Resolve spoken Tower references against current records. Use unique matches and show the result on screen. If a name or ID is ambiguous, ask a focused clarification and support spoken or on-screen selection. Never invent a record or silently select between candidates.
- Revalidate resolved references before request submission. Apply the existing missing-record, assignment-change, and obsolete-context behavior. A reference is context, not permission.
- Distinguish an approved saved route from a proposal, an inbox receipt from driver acknowledgement, and a planned assignment from physical parcel custody. Historical instructions remain labeled historical during playback or explanation.
- State when an ETA or commitment is unavailable. Do not infer an approved delivery promise from a requested date or a spoken report.
- Keep the full verified answer and structured result available in the conversation. Speak a concise summary that preserves facts and status. Critical read-backs state exact confirmation details rather than using a shortened general summary. Allow follow-up requests for more detail without making long route or table playback the default.

### Language, speech, and interface

- Support English, Bahasa Malaysia, Mandarin, and mixed input. Use readable Simplified Chinese text for Chinese participant transcripts and replies in line with existing messaging conventions. Do not claim support for every Chinese dialect.
- Detect language automatically and normally reply in the latest clear conversational language. Provide a manual override. Do not translate or mutate parcel IDs, hub IDs, vehicle IDs, or plates.
- Configure one consistent OpenAI voice across all screens. No per-user voice picker. Identify generated speech as AI-generated.
- Add separate Record message and Start live voice controls beside each composer. Use an inline live panel, not a new page or focused overlay. Preserve visible routes, conversation context, action cards, and final approval controls.
- Provide Play and Stop for assistant replies outside live mode. Do not automatically play replies to typed or dictated messages. Prevent overlapping playback and make playback failure independent of the saved text answer.
- Reuse existing light/dark styling and semantic controls. Provide keyboard access, clear labels, visible focus, text status, appropriate state announcements, and reduced-motion behavior. Do not use color or animated audio indicators as the only status signal.
- Desktop Chrome and Edge are the required platforms. Detect unavailable capture, recording, or live-audio capabilities and retain text use with a clear explanation. Do not describe an unavailable voice service as a successful session or silently replace it with an unrelated provider.

### History, lifecycle, and recovery

- Continue the current Tower thread or selected participant's conversation. Save completed spoken exchanges and complete verified responses in the same persistent history as text, using truthful completion/submission status. Do not create a separate voice archive.
- Extend participant message persistence only as needed to represent read-only exchanges and distinguish assistant answers from recovery receipts or approved instructions. Reuse existing pagination and ordering. Do not force read-only chat through a recovery request merely to store it.
- Respect the existing shared-demo visibility. A selected participant is a demo context, not authenticated identity or private authorization. Voice adds no new privacy boundary.
- End live capture and all audio playback when the tab becomes hidden, the user navigates away, the participant changes, or a new Tower chat starts. Apply equivalent capture cleanup to recording. Release microphone tracks and provider/session resources; ignore late events from the old context.
- Never transfer a pending transcript or confirmation to another identity. Keep recoverable text associated with its original conversation. Require a fresh Start action after a context change.
- On voice or connection failure, stop audio and show an explicit reconnect option. Keep completed saved messages and any already available unsent transcript. Do not automatically reconnect, replay a request, replay a confirmation, or resume capture.
- If submission outcome is uncertain, reconcile through its saved receipt before retry. Existing text remains available when its own services are healthy. Untranscribed audio is not recoverable after transient audio resources are discarded; say so honestly.

### Provider access, usage limits, and data cost

- Use a separate server-only OpenAI credential for voice. Never expose a permanent provider credential in client configuration, client bundles, responses, or logs. Where a browser connects directly for realtime audio, give it only the narrowly scoped, short-lived credentials or session material required by the official API.
- Bind voice requests, pending confirmations, and session lifecycle to server-owned context. Reuse existing request validation and operational permission boundaries. A browser claim of confirmation is not a reason to bypass application validation.
- Voice is open to demo visitors. Do not add an access code, private user accounts, or a sign-in requirement in this feature.
- Configure a 15-minute live-session limit, a 2-minute idle timeout, and a 2-minute recording limit. Warn before the live limit, end the session at the limit, and allow a user to start another session subject to normal admission limits. Do not automatically resume.
- Count idle time while waiting for the user's next speech, not while an assistant reply or application tool request is active. Use bounded processing timeouts separately; a stalled tool must not make a session immortal.
- Default admission limits are 3 concurrent live sessions globally, 10 voice API requests per minute per browser session, and 60 per minute globally. Keep these server-configurable. Apply request admission to session creation, transcription, and generated-playback requests; do not count each realtime media packet as an application API request.
- Enforce concurrency and request-rate admission using shared server-side state across application instances, with bounded expiration and resource release. Browser counters or process-local counters alone do not meet this contract. Browser-session identifiers are not strong user authentication and do not eliminate abuse.
- Do not add an app-enforced daily allowance, daily live-minute quota, daily transcription/playback quota, or hard dollar cap. The user explicitly selected rate/concurrency limits without a daily allowance. Session admission, browser cleanup, and rate controls do not guarantee a hard provider billing ceiling; document this risk accurately.
- Bound recording bytes, synthesis text, tool payloads, fetched context, and history windows. Retain existing message limits. Use explicit validation errors instead of silent truncation that changes a requested ID, date, or time.
- Persist useful conversation and lifecycle boundaries, not partial audio frames or every transcript token. Avoid high-frequency database heartbeats, full-fleet polling, unbounded history fetches, and new audio-storage traffic. Any design expected to consume substantial Supabase quota requires confirmation before that use.
- Introduce only additive, narrowly scoped persistence needed for participant information exchanges, confirmation/session metadata, and shared admission enforcement where existing facilities cannot represent them. Preserve existing conversations and fleet state. Do not reset hosted data to enable voice.
- Disclose that OpenAI processes audio and that the app retains submitted transcripts in shared history. App-level no-audio-storage does not establish zero provider retention. Do not claim disabled provider retention without verifying the actual account and API policy.

## Testing Decisions

### Approved seam and evidence standard

- The user confirmed the application boundary as the primary seam: visible browser controls and public application requests, followed by checks of saved conversation, request, and operational outcomes. Prefer extending that seam over exposing private audio helpers or adding new solver seams.
- A good test catches a consumer-visible failure: wrong request or identity, a false saved receipt, an unauthorized operational change, duplicate submission, missing history, leaked microphone use, unexpected playback, or a misleading limit/failure state. Do not test internal wiring, source text, incidental component structure, or exact generated prose.
- Cover shared voice session admission, transcription, playback, Tower integration, participant information/recovery behavior, and history through application-level contracts. Use the same contracts from browser acceptance.
- Reuse existing Tower chat/history integration patterns for streamed results, verified context, stale action cards, durable history, and failed-save recovery. Reuse recovery integration patterns for participant scope, clarification, original-message preservation, idempotent submission, and the separation of requests from approved commitments. Existing record-reference integration coverage provides prior art for ambiguous, missing, or changed references.
- Existing deterministic tests use isolated database state and controlled external-provider boundaries. Extend that approach for failures, retries, and concurrency. Fixtures can prove validation and error behavior but cannot prove real transcription, speech synthesis, language understanding, browser capture, or interruption quality.
- Final voice acceptance uses real OpenAI audio and the configured POC application, with actual saved records and observed browser states. Do not substitute mocked model results or scripted page-state changes for a working voice flow. Use small, identified POC interactions and do not wipe shared data.

### Acceptance coverage

1. Exercise both recorded dictation and live voice from AI Tower, Driver simulator, and Customer simulator. Verify controls are available only in valid context, text remains usable, and transcript history is attached to the correct conversation.
2. In each screen, record, stop, edit a transcript, and Send. Verify no submission before Send and the exact reviewed text after Send. Cancel another recording and verify no new submission. Preserve an existing typed draft throughout recording and failure.
3. Exercise silence, unintelligible audio, denied microphone permission, unavailable device, unsupported capture/format, oversized upload, empty transcript, and transcription-provider failure. Verify clear errors, no invented request, and intact existing text.
4. In live mode, ask read-only questions and observe an answer without submission read-back. In participant screens, verify both typed and spoken information questions return correct saved context without creating a recovery request or changing state.
5. Submit a live driver report, customer date/window request, and Tower action request. Verify exact read-back, no submission before confirmation, one saved submission after yes, and no final operational change.
6. Reject a read-back, correct a detail, interrupt a read-back, deliver a duplicate yes, and reconnect while awaiting confirmation. Verify no wrong or duplicate submission, no reuse of old authorization, and fresh confirmation for changed details.
7. Continue a participant clarification in the same request. Verify original simulation-time anchoring and that a missing duration/date is clarified rather than invented. Unsupported intents remain unsupported and visible for review.
8. Resolve a unique spoken entity, an ambiguous name, a nonexistent record, and a record whose assignment or status changes before submission. Verify visible selection, clarification or rejection where required, and current-data revalidation.
9. Attempt final policy activation, simulation confirmation, route approval, driver acknowledgement, and custody confirmation by voice, including prompt-injection phrasing. Verify the voice interface cannot execute them. Use the existing valid buttons afterward and verify their normal behavior remains available.
10. Ask Driver and Customer assistants for another participant's information and fleet-wide tools. Verify bounded selected-participant scope. Explain an old driver instruction and a parcel with no confirmed ETA; verify no old-route execution claim or invented commitment.
11. Exercise English, Bahasa Malaysia, Mandarin, and mixed-language speech across the supported surfaces and modes. Verify meaningful transcripts and replies, preserved IDs, and correct request semantics. Exercise automatic language switching and manual override. Keep a clear distinction between deterministic fixtures and real-model language acceptance.
12. Ask a question that yields a long route or structured Tower response. Verify a concise, fact-consistent spoken summary, the complete visible result, accurate confirmation detail when needed, and the ability to ask for more information.
13. Verify manual Play/Stop on text and dictation replies, no automatic nonlive playback, one playback at a time, and playback failure without losing the text answer. Verify live replies play automatically only in an explicitly active session.
14. Speak while the assistant is talking. Verify playback stops and the new turn is handled without replaying the interrupted response or corrupting a pending request. Verify Mute prevents microphone transmission and End releases capture and playback.
15. Hide the tab, navigate away, switch driver identity, switch parcel identity, and start a new Tower chat during capture, processing, playback, and pending confirmation. Verify release of capture, canceled pending authorization, ignored late responses, no cross-context history write, and no automatic restart on return.
16. Break the connection or voice provider before and after submission. Verify explicit Reconnect, no automatic replay, receipt reconciliation for an uncertain outcome, one durable request per operation, and retained available transcript. Verify the UI does not promise recovery of untranscribed audio.
17. Reload conversations after spoken exchanges and switch between typing and voice. Verify persistent ordering, current context, complete saved answers, truthful interrupted/unsent status, shared-demo visibility, and no separate voice archive or persisted audio.
18. Exercise session duration, idle, and recording limits using short configurable test values. Verify warnings, stopping behavior, exclusion of active reply/tool processing from idle accounting, bounded stalled-tool behavior, and a fresh Start requirement. Do not spend 15 minutes waiting in a normal automated test.
19. Reach per-session and global request-rate thresholds, and compete for the final concurrent-session slot from separate clients and application instances. Verify admission is enforced once against shared state, failed or ended sessions release capacity, stale leases expire, and denied admission leaves text usable. Verify no daily quota is introduced.
20. Verify permanent OpenAI credentials are absent from browser-visible configuration and provider-facing session creation cannot broaden scope or expose final-action authority. Verify expired or mismatched session material is rejected through application requests.
21. Observe a short normal session's requests and persistence. Verify bounded history/context loads, no per-frame/per-token database writes, no durable audio objects, no high-frequency full-fleet polling, and no reset of existing shared data.
22. Verify keyboard access, control names, focus visibility, state announcements, and readable light/dark presentation on the actual desktop interface. Ensure audio controls do not hide routes or final action buttons.
23. Preserve existing typed Tower conversation, policy proposal, simulation preview, participant request, recovery approval, notices, and current driver instructions. Run only the directly affected regression cases and callers, not an unrelated full suite.

### Execution and reporting

- After implementation's final edit, run the project's static check and the focused tests covering changed behavior and affected callers. Keep deterministic cases isolated, small, and repeatable. Use accelerated test configuration for timers and thresholds.
- Verify the actual browser surface with real audio/API interactions. Include desktop Chrome and Edge in required acceptance. If the available environment cannot exercise a browser, microphone path, interruption behavior, language case, or provider service, report that exact gap as unverified rather than claiming full release proof.
- Keep live-model checks short and bounded. Record the actual provider/model configuration, observed result, saved outcome, and known limits without storing raw sensitive audio or credentials.
- A successful specification publication is not evidence that the voice feature works. No implementation checks or browser acceptance are part of writing this document.

## Out of Scope

- Direct driver-to-customer calling, human voice calls, PSTN, real SMS, WhatsApp, or other external messaging delivery.
- Original voice-message attachments, replay of a user's stored recording, audio archives, voice cloning, or permanent generated-audio storage.
- Automatic final operational actions by voice, including policy activation, simulation confirmation, route approval, driver acknowledgement, or physical custody confirmation.
- New supported participant mutation types such as cancellation, address changes, refunds, or compensation.
- Fleet-wide customer/driver information access, private accounts, verified driver/customer identity, tenant isolation, or new authentication/access-code requirements.
- Mobile-browser release support, native mobile applications, always-on background listening, background-tab continuation, or automatic microphone startup.
- Per-user voice selection, multiple assistant personas, languages beyond the agreed set, or guarantees for Chinese dialects other than Mandarin.
- Automatic reconnect, automatic request replay, automatic nonlive speech playback, or claims that lost untranscribed audio can be restored.
- Daily usage allowances, daily live-minute or request quotas, and an app-enforced hard dollar spending cap.
- Replacing the existing text-model provider, rewriting Tower reasoning, changing routing objectives or solvers, or redesigning approval workflows.
- Large shared-data resets, heavy hosted load tests, unbounded transcript/context fetching, high-frequency audio persistence, or quota-heavy Supabase infrastructure without confirmation.
- Application implementation, deployment, database migrations, paid acceptance runs, or claims of completion merely from publishing this specification.

## Further Notes

- The requirements interview is complete. The user approved the complete scope and initially authorized implementation. The latest instruction changes the immediate deliverable to this specification, not application code.
- The application-boundary testing seams were separately presented and explicitly approved before publication.
- Both requested voice modes remain in scope. Transcript-only recorded dictation is deliberate; do not silently replace it with stored voice-message attachments or remove live conversation.
- Participant read-only information answers in both text and voice are an explicit part of the agreement, not an optional voice-only enhancement.
- Longer per-interaction limits and open demo access without a daily allowance were explicit choices. Keep the billing and weak-identity risks visible; do not silently add an access code or daily quota.
- Session cleanup and server admission controls must be described according to what they actually enforce. A browser timer alone is not a guaranteed provider-side spending cutoff. Keep provider session cancellation and expiration aligned with the supported API and report remaining billing limits honestly.
- Implementation may need additive persistence for participant information exchanges and shared admission state, but no particular schema, provider model ID, or transport-internal type is prescribed here. Keep those choices consistent with the existing services and current official provider contracts.
- This spec is published to the local Markdown issue tracker with ready-for-agent status. Publication does not mark the feature implemented and does not create GitHub Issues or implementation tickets.
