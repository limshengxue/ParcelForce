import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { parseChatInput, readChatRequest, ChatError } from "@/modules/agents/chatValidation";
import { publicChatError, runConversation } from "@/modules/agents/chatServer";
import { admitHistory, checkpointHistory, completeHistory, loadConversation, replayHistory } from "@/modules/agents/historyServer";
import { archiveMessage, restoreMessages } from "@/modules/agents/historyArchive";
import { signRecovery, wakeHeadings } from "@/modules/agents/historyRecovery";
import { chatRequestMessages } from "@/modules/agents/chatClient";
import type { ChatEvent, ChatMessage, ChatResult } from "@/modules/agents/chatTypes";
import type { HistoryStreamValue } from "@/modules/agents/historyTypes";
import { progressForEvent } from "@/modules/agents/chatProgress";
import { MentionValidationError, resolveMentions } from "@/modules/agents/mentionsServer";
import { onlyMentionParts, parseMessageParts, partsText, type MessagePart, type ResolvedMention } from "@/modules/agents/mentions";

function canonicalParts(parts: MessagePart[], resolved: readonly ResolvedMention[]): MessagePart[] {
  const refs = new Map(resolved.map(item => [`${item.ref.kind}:${item.ref.id}`, item.ref]));
  try {
    return parseMessageParts(parts.map(part => part.type === "text" ? part : { type: "mention", ref: refs.get(`${part.ref.kind}:${part.ref.id}`)! }));
  } catch (error) {
    throw new ChatError(error instanceof Error ? error.message : "Updated entity labels exceed the message limit. Your draft has been kept.");
  }
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;
export async function POST(request: Request) {
  try {
    const input = parseChatInput(await readChatRequest(request));
    const user = input.messages[input.messages.length - 1];
    const requestHash = createHash("sha256").update(JSON.stringify({ content: user.content, parts: user.parts ?? null })).digest("hex");
    const hint = user.parts?.some(part => part.type === "mention") || input.state.clarification?.requestParts?.some(part => part.type === "mention")
      || input.state.clarification?.answerParts?.some(parts => parts.some(part => part.type === "mention"));
    let admitted = hint ? await replayHistory({ ...input, user, requestHash }) : null;
    if (!admitted) {
      const previous = input.state.clarification && input.expectedRevision > 0
        ? [...(await loadConversation(input.threadId, undefined, 12)).messages].reverse().find(message => message.role === "assistant" && message.status === "complete")?.result?.clarification
        : undefined;
      input.state.clarification = previous ? { ...previous, answers: [...previous.answers, user.content],
        answerParts: [...(previous.answerParts ?? previous.answers.map(text => [{ type: "text" as const, text }])), user.parts ?? [{ type: "text", text: user.content }]] } : undefined;
      const groups = [...(previous?.requestParts ? [previous.requestParts] : []), ...(previous?.answerParts ?? []), ...(user.parts ? [user.parts] : [])];
      const selected = groups.flat();
      if (selected.some(part => part.type === "mention")) {
        if (!hint) admitted = await replayHistory({ ...input, user, requestHash });
        if (!admitted) {
          const verified = await resolveMentions(selected, input.state);
          if (Buffer.byteLength(JSON.stringify(verified.resolved), "utf8") > 24000) throw new ChatError("The selected entity context is too large. Start a shorter request; your draft has been kept.");
          input.resolvedMentions = verified.resolved;
          input.state = verified.state;
          if (user.parts) { user.parts = canonicalParts(user.parts, verified.resolved); user.content = partsText(user.parts); }
          if (input.state.clarification) {
            const clarification = input.state.clarification;
            if (clarification.requestParts) { clarification.requestParts = canonicalParts(clarification.requestParts, verified.resolved); clarification.request = partsText(clarification.requestParts); }
            clarification.answerParts = clarification.answerParts?.map(parts => canonicalParts(parts, verified.resolved));
            clarification.answers = clarification.answerParts?.map(partsText) ?? clarification.answers;
          }
          input.mentionOverview = !input.state.clarification && !!user.parts && onlyMentionParts(user.parts);
        }
      }
      admitted ??= await admitHistory({ ...input, user, requestHash });
    }
    input.threadId = admitted.thread.id;
    input.assistantId = admitted.assistantId;
    const prior = restoreMessages(admitted.messages.filter(message => message.id !== user.id && message.id !== admitted.assistantId));
    input.messages = chatRequestMessages(prior, { ...user });
    if (!admitted.duplicate) void wakeHeadings();
    const controller = new AbortController();
    const signal = AbortSignal.any([request.signal, controller.signal, AbortSignal.timeout(85000)]);
    const encoder = new TextEncoder();
    let closed = false;
    const stream = new ReadableStream<Uint8Array>({
      start(output) {
        const send = (event: ChatEvent) => {
          if (!closed) output.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        };
        const metadata: HistoryStreamValue = { thread: admitted.thread, assistantId: admitted.assistantId, forked: admitted.forked, duplicate: admitted.duplicate, messages: admitted.messages, olderCursor: admitted.olderCursor };
        const assistant: ChatMessage = { id: admitted.assistantId, role: "assistant", content: "", status: "running", progress: [] };
        let finalResult: ChatResult | undefined, terminal: Extract<ChatEvent, { type: "RUN_FINISHED" | "RUN_ERROR" }> | undefined, answerEnded = false;
        let lastCheckpoint = 0, checkpoints = Promise.resolve();
        const checkpoint = () => {
          const snapshot = archiveMessage(assistant, 0, input.runId);
          checkpoints = checkpoints.then(() => checkpointHistory({ threadId: input.threadId, runId: input.runId, assistant: snapshot })).catch(() => undefined);
        };
        const emit = (event: ChatEvent) => {
          const progress = progressForEvent(event);
          if (progress) assistant.progress = [...(assistant.progress ?? []).slice(-63), progress];
          if (progress && Date.now() - lastCheckpoint >= 2000) { lastCheckpoint = Date.now(); checkpoint(); }
          if (event.type === "TEXT_MESSAGE_CONTENT") assistant.content += event.delta;
          if (event.type === "TEXT_MESSAGE_END") answerEnded = true;
          if (event.type === "CUSTOM" && event.name === "tower.result") {
            assistant.result = event.value;
            if (answerEnded) { finalResult = event.value; return; }
            checkpoint();
          }
          if (event.type === "RUN_FINISHED" || event.type === "RUN_ERROR") { terminal = event; return; }
          send(event);
        };
        const process = async () => {
          send({ type: "CUSTOM", name: "history.admitted", value: metadata });
          if (admitted.duplicate) {
            send({ type: "CUSTOM", name: "history.saved", value: metadata });
            send({ type: "RUN_FINISHED", threadId: input.threadId, runId: input.runId });
            return;
          }
          try { finalResult = await runConversation(input, emit, signal); }
          catch (error) {
            finalResult = { status: "failed", answer: publicChatError(error), results: [], actions: [], details: [] };
            assistant.content = finalResult.answer;
            terminal = { type: "RUN_ERROR", message: finalResult.answer, code: "STREAM_FAILED" };
          }
          if (finalResult.status === "failed") finalResult = { ...finalResult, actions: [] };
          assistant.result = finalResult;
          assistant.status = signal.aborted ? "interrupted" : finalResult.status === "failed" ? "failed" : "complete";
          const snapshot = archiveMessage(assistant, 0, input.runId);
          await checkpoints;
          try {
            const thread = await completeHistory({ threadId: input.threadId, runId: input.runId, assistant: snapshot });
            void wakeHeadings();
            send({ type: "CUSTOM", name: "history.saved", value: { thread, assistantId: admitted.assistantId, forked: admitted.forked, duplicate: false } });
            if (!signal.aborted) send({ type: "CUSTOM", name: "tower.result", value: finalResult });
            send(terminal ?? { type: "RUN_FINISHED", threadId: input.threadId, runId: input.runId });
          } catch (error) {
            if (!(error instanceof ChatError && error.status === 404)) send({ type: "CUSTOM", name: "history.unsaved", value: signRecovery(input.threadId, input.runId, input.participantId, snapshot) });
            send({ type: "RUN_ERROR", message: error instanceof ChatError && error.status === 404 ? "This chat was deleted. Its response was not restored." : "The response could not be saved. It remains local; retry saving before sending another message.", code: "SAVE_FAILED" });
          }
        };
        void process().catch(error => {
          send({ type: "RUN_ERROR", message: publicChatError(error), code: "STREAM_FAILED" });
        }).finally(() => { if (!closed) { closed = true; output.close(); } });
      },
      cancel() { closed = true; controller.abort(); },
    });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-store, no-transform", "Connection": "keep-alive", "X-Accel-Buffering": "no" } });
  } catch (error) {
    return NextResponse.json({ error: publicChatError(error), ...(error instanceof MentionValidationError ? { mentionIssues: error.issues } : {}) }, { status: error instanceof ChatError ? error.status : 503, headers: { "Cache-Control": "no-store" } });
  }
}
