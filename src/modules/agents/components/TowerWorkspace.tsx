"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import InfoButton from "@/shared/components/InfoButton";
import { useCT } from "@/shared/store/ControlTower";
import { AgentsInfo } from "@/modules/routing/components/infoContent";
import type { ChatAction, ChatEvent, ChatMessage, ChatResult, ChatToolName } from "../chatTypes";
import { ChatRequestError, chatRequestMessages, executeChatAction, isChatToolResult, MAX_MESSAGE, runChat } from "../chatClient";
import { invalidateChatActions, loadChatSession, newChatSession, saveChatSession, type ChatSession } from "../chatSession";
import ChatResults from "./ChatResults";
import { HistoryClientError, importConversation, interruptConversation, loadConversation, participantId, restoreMessages, retryConversationSave } from "../historyClient";
import HistoryDrawer from "./HistoryDrawer";
import { progressForEvent, toolLabels as TOOL_LABELS } from "../chatProgress";
import MentionComposer, { type MentionComposerHandle } from "./MentionComposer";
import MessageParts from "./MessageParts";
import { parseMessageParts, type MessagePart, type MentionIssue } from "../mentions";
import VoiceControls from "@/modules/voice/VoiceControls";
import VoicePlayback from "@/modules/voice/VoicePlayback";
import type { VoiceTurnResult } from "@/modules/voice/types";

type Draft = Pick<ChatSession, "draft" | "draftParts">;
const draftOf = (session: Draft): Draft => ({ draft: session.draft, draftParts: session.draftParts });
const keepDraft = (session: ChatSession | null, draft: string, draftParts?: MessagePart[]): Draft => session?.draft ? draftOf(session) : { draft, draftParts };

const EXAMPLES = [
  { label: "Keep priority-3 driver", text: "Keep priority-3 parcels with their original driver unless that vehicle is down" },
  { label: "At-risk parcels", text: "Which priority-3 parcels are at risk right now?" },
  { label: "Truck breakdown", text: "What if truck V-PNG-1 breaks down?" },
  { label: "Resolve deliveries", text: "Resolve affected deliveries without V-KLG-3" },
];

function lastClarification(messages: readonly ChatMessage[]) {
  for (let index = messages.length - 1; index >= 0; index--) {
    if (messages[index].role === "assistant") return messages[index].result?.clarification;
  }
}

export default function TowerWorkspace() {
  const { base, policies, oneOff, refreshPolicies, replaceFleet, setOneOff } = useCT();
  const router = useRouter();
  const [session, setSession] = useState<ChatSession | null>(null);
  const [storageError, setStorageError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [actionMessages, setActionMessages] = useState<Record<string, string>>({});
  const [announcement, setAnnouncement] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [olderCursor, setOlderCursor] = useState<number | null>(null);
  const [olderLoading, setOlderLoading] = useState(false);
  const [savePaused, setSavePaused] = useState(false);
  const [forkNotice, setForkNotice] = useState("");
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [mentionIssues, setMentionIssues] = useState<MentionIssue[]>([]);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceLive, setVoiceLive] = useState(false);
  const [voiceGeneration, setVoiceGeneration] = useState(0);
  const historyToggle = useRef<HTMLButtonElement>(null);
  const activeIdentity = useRef<{ threadId: string; runId: string; participantId: string } | null>(null);
  const drafts = useRef(new Map<string, Draft>());
  const dictatedDrafts = useRef(new Set<string>());
  const activeRun = useRef<AbortController | null>(null);
  const activeAction = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const running = useRef(false);
  const confirming = useRef(false);
  const composer = useRef<MentionComposerHandle>(null);
  const log = useRef<HTMLDivElement>(null);
  const followLog = useRef(true);
  const storageReady = useRef(false);
  const context = useRef({ base, policies, oneOff });
  const latestSession = useRef<ChatSession | null>(null);
  const [autoReply, setAutoReply] = useState<{ threadId: string; messageId: string; key: string; generation: number; context: typeof context.current } | null>(null);
  latestSession.current = session;

  useEffect(() => {
    const controller = new AbortController();
    participantId();
    let retained: ChatSession;
    try { retained = loadChatSession(window.sessionStorage); }
    catch (cause) { setStorageError(`${cause instanceof Error ? cause.message : "Session storage is unavailable."} Local recovery cannot currently be retained.`); retained = newChatSession(); }
    setSession(retained);
    const boot = async () => {
      try {
        if (retained.unsaved) {
          setSavePaused(true);
          if (retained.recovery) {
            const snapshot = restoreMessages([retained.recovery.message])[0];
            setSession({ ...retained, messages: retained.messages.some((message) => message.id === snapshot.id) ? retained.messages.map((message) => message.id === snapshot.id ? snapshot : message) : [...retained.messages, snapshot] });
          }
          setError("This tab contains unsaved recovery content. It has not been replaced by the shared archive. New submissions are paused.");
          return;
        }
        if (!retained.messages.length && !retained.persisted) return;
        const page = retained.persisted
          ? await loadConversation(retained.threadId, undefined, controller.signal)
          : await importConversation(retained.threadId, retained.messages);
        if (controller.signal.aborted) return;
        const messages = restoreMessages(page.messages);
        setSession({ ...retained, threadId: page.thread.id, revision: page.thread.revision, persisted: true, messages, clarification: lastClarification(messages), invalidatedActions: [] });
        setOlderCursor(page.olderCursor); setHistoryRefresh((value) => value + 1);
      } catch (cause) {
        if (!controller.signal.aborted) {
          if (cause instanceof HistoryClientError && cause.status === 404 && retained.persisted) {
            setSession({ ...newChatSession(), ...draftOf(retained) });
            setAnnouncement("The saved conversation was deleted. Your draft has been retained in a blank chat.");
          } else {
            setSavePaused(true);
            setError(`Shared history could not be restored. Local content and your draft are retained; submissions are paused. ${cause instanceof Error ? cause.message : ""}`);
          }
        }
      } finally {
        if (!controller.signal.aborted) { storageReady.current = true; setHistoryLoading(false); }
      }
    };
    void boot();
    const retain = () => {
      if (!latestSession.current || !storageReady.current) return;
      try { saveChatSession(window.sessionStorage, latestSession.current); }
      catch { /* The mounted persistence effect reports local storage failures. */ }
    };
    window.addEventListener("pagehide", retain);
    return () => {
      controller.abort(); activeRun.current?.abort(); activeAction.current?.abort();
      window.removeEventListener("pagehide", retain); retain();
    };
  }, []);

  useEffect(() => {
    if (!session || !storageReady.current) return;
    const timer = setTimeout(() => {
      try { saveChatSession(window.sessionStorage, session); setStorageError(""); }
      catch (cause) { setStorageError(`Local recovery and drafts cannot be retained in this tab: ${cause instanceof Error ? cause.message : "session storage is unavailable"}`); }
    }, 200);
    return () => clearTimeout(timer);
  }, [session]);

  useEffect(() => {
    if (followLog.current && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [session?.messages]);

  useEffect(() => {
    const old = context.current;
    context.current = { base, policies, oneOff };
    if (old.base === base && old.policies === policies && old.oneOff === oneOff) return;
    setAutoReply(null);
    setVoiceGeneration((value) => value + 1);
    setSession((current) => current ? { ...current, messages: current.messages.map((message) => message.result ? { ...message, result: { ...message.result, actions: message.result.actions.map((action) => action.status === "done" ? action : { ...action, status: "stale" as const }) } } : message) } : current);
  }, [base, policies, oneOff]);

  const interruptVoice = () => {
    if (voiceBusy) setVoiceGeneration((value) => value + 1);
  };
  const editDraft = (draft: string, parts?: MessagePart[]) => {
    if (voiceLive) interruptVoice();
    const current = latestSession.current;
    if (!current) return;
    if (!draft.trim()) dictatedDrafts.current.delete(current.threadId);
    const draftParts = parts?.some(part => part.type === "mention") ? parts : undefined;
    latestSession.current = { ...current, draft, draftParts };
    setSession((current) => current ? { ...invalidateChatActions(current), draft, draftParts } : current);
    setError(""); setMentionIssues([]);
  };
  const acceptDictation = (text: string) => {
    const current = latestSession.current;
    if (!current) throw new Error("Open a tower conversation before inserting dictation. Your transcript has not been inserted.");
    const suffix = `${current.draft && !/\s$/.test(current.draft) ? " " : ""}${text}`;
    const draft = current.draft + suffix;
    if (draft.length > MAX_MESSAGE) throw new Error(`Dictation would exceed the ${MAX_MESSAGE}-character message limit. Shorten your draft, then retry inserting the transcript. Nothing has been truncated.`);
    const parts = current.draftParts?.slice();
    if (parts) {
      const last = parts[parts.length - 1];
      if (last?.type === "text") parts[parts.length - 1] = { type: "text", text: last.text + suffix };
      else parts.push({ type: "text", text: suffix });
      parseMessageParts(parts, draft);
    }
    latestSession.current = { ...current, draft, draftParts: parts };
    dictatedDrafts.current.add(current.threadId);
    setSession((session) => session?.threadId === current.threadId ? { ...invalidateChatActions(session), draft, draftParts: parts } : session);
    setError(""); setMentionIssues([]);
    composer.current?.focus();
  };
  const acceptVoiceResult = (result: VoiceTurnResult) => {
    const tower = result.tower;
    const sourceThreadId = session?.threadId;
    if (!tower || !sourceThreadId) return;
    setSession((current) => {
      if (!current || current.threadId !== sourceThreadId) return current;
      if (tower.threadId === current.threadId && tower.revision <= current.revision) return current;
      const previous = invalidateChatActions(current);
      const incoming = new Map(tower.messages.map(message => [message.id, message]));
      const messages = tower.threadId === current.threadId
        ? [...previous.messages.map(message => incoming.get(message.id) ?? message), ...tower.messages.filter(message => !previous.messages.some(old => old.id === message.id))]
        : tower.messages;
      const next = { ...previous, threadId: tower.threadId, revision: tower.revision, persisted: true, unsaved: false, recovery: undefined, messages, clarification: lastClarification(messages) };
      return next;
    });
    if (tower.threadId !== sourceThreadId) {
      setOlderCursor(null);
      setForkNotice("Another participant was responding. Voice continued in a separate saved conversation; your draft was kept. Start voice again in this conversation.");
    }
    setHistoryRefresh(value => value + 1);
    setAnnouncement("Voice exchange saved to this conversation. Review any action cards and approve separately.");
  };
  const interrupt = async () => {
    const identity = activeIdentity.current;
    activeRun.current?.abort();
    if (!identity) return;
    try {
      const result = await interruptConversation(identity.threadId, identity.runId, participantId());
      setSession((current) => current && (current.threadId === identity.threadId || current.threadId === result.id) ? { ...invalidateChatActions(current), threadId: result.id, revision: result.revision, persisted: true, unsaved: false, messages: current.messages.map((message) => message.status === "running" ? { ...message, status: "interrupted" as const } : message) } : current);
      setHistoryRefresh((value) => value + 1);
    } catch (cause) {
      if (cause instanceof HistoryClientError && cause.status === 404) return;
      setSavePaused(true);
      setSession((current) => current ? { ...current, unsaved: true, messages: current.messages.map((message) => message.status === "running" ? { ...message, status: "interrupted" as const } : message) } : current);
      throw cause;
    }
  };
  const reset = async () => {
    if (confirming.current || savePaused || historyLoading) return;
    setAutoReply(null);
    generation.current++; setHistoryLoading(true);
    try { await interrupt(); }
    catch (cause) {
      setSavePaused(true);
      setSession((current) => current ? { ...current, unsaved: true } : current);
      setError(`The interrupted response could not be saved. Local recovery is retained. ${cause instanceof Error ? cause.message : ""}`);
      running.current = false; setBusy(false); setHistoryLoading(false); return;
    }
    activeIdentity.current = null; activeRun.current = null; running.current = false;
    setBusy(false); setHistoryLoading(false); setError(""); setMentionIssues([]); setActionMessages({}); setOlderCursor(null); setForkNotice("");
    if (session) drafts.current.set(session.threadId, draftOf(session));
    followLog.current = true; setSession(newChatSession());
    setAnnouncement("New chat started. Submitted history, fleet and saved policies are unchanged.");
    composer.current?.focus();
  };
  const openConversation = async (threadId: string) => {
    if (threadId === latestSession.current?.threadId || confirming.current || savePaused || historyLoading) return;
    setAutoReply(null);
    generation.current++;
    setHistoryLoading(true); setError(""); setMentionIssues([]);
    try {
      await interrupt();
      const page = await loadConversation(threadId);
      const previous = latestSession.current;
      if (previous) drafts.current.set(previous.threadId, draftOf(previous));
      activeIdentity.current = null; activeRun.current = null; running.current = false; setBusy(false);
      followLog.current = true;
      const messages = restoreMessages(page.messages);
      setSession({ ...newChatSession(), threadId: page.thread.id, revision: page.thread.revision, persisted: true, messages, clarification: lastClarification(messages), ...(drafts.current.get(threadId) ?? { draft: "" }) });
      setOlderCursor(page.olderCursor); setActionMessages({}); setForkNotice("");
      setAnnouncement("Saved conversation opened. Historical results and action outcomes are read-only.");
      if (window.matchMedia("(max-width: 800px)").matches) { setHistoryOpen(false); requestAnimationFrame(() => composer.current?.focus()); }
    } catch (cause) {
      activeIdentity.current = null; activeRun.current = null; running.current = false; setBusy(false);
      setError(cause instanceof Error ? cause.message : "The conversation could not be opened.");
    }
    finally { setHistoryLoading(false); }
  };
  const loadOlder = async () => {
    if (!session || olderCursor === null || olderLoading) return;
    const threadId = session.threadId, node = log.current;
    interruptVoice();
    const oldHeight = node?.scrollHeight ?? 0, oldTop = node?.scrollTop ?? 0;
    setOlderLoading(true); followLog.current = false;
    try {
      const page = await loadConversation(threadId, olderCursor);
      if (latestSession.current?.threadId !== threadId) return;
      setSession((current) => {
        if (!current || current.threadId !== threadId) return current;
        const ids = new Set(current.messages.map((message) => message.id));
        return { ...current, messages: [...restoreMessages(page.messages).filter((message) => !ids.has(message.id)), ...current.messages] };
      });
      setOlderCursor(page.olderCursor);
      requestAnimationFrame(() => { if (node && latestSession.current?.threadId === threadId) node.scrollTop = oldTop + node.scrollHeight - oldHeight; });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Older messages could not be loaded."); }
    finally { setOlderLoading(false); }
  };
  const retrySave = async (discard = false) => {
    const current = latestSession.current;
    if (!current || recoveryBusy || (!current.recovery && current.unsaved && !discard)) return;
    setAutoReply(null);
    if (discard && !window.confirm("Discard the unsaved local response and reload only the saved conversation? This cannot restore unsaved output. Your draft will be kept.")) return;
    setRecoveryBusy(true); setError("");
    try {
      const page = current.recovery && !discard
        ? await retryConversationSave(current.recovery)
        : !current.persisted && !discard
          ? await importConversation(current.threadId, current.messages)
          : await loadConversation(current.threadId);
      if (latestSession.current?.threadId !== current.threadId) return;
      const messages = restoreMessages(page.messages);
      setSession({ ...current, ...draftOf(latestSession.current ?? current), threadId: page.thread.id, revision: page.thread.revision, persisted: true, unsaved: false, recovery: undefined, messages, clarification: lastClarification(messages) });
      setOlderCursor(page.olderCursor); setSavePaused(false); setHistoryRefresh((value) => value + 1);
      setAnnouncement(current.recovery && !discard ? "The retained response is now saved. No new AI request was made." : "Saved conversation restored. Your local draft has been kept.");
    } catch (cause) {
      if (discard && cause instanceof HistoryClientError && cause.status === 404) {
        setSession({ ...newChatSession(), ...draftOf(latestSession.current ?? current) }); setOlderCursor(null); setSavePaused(false);
        setAnnouncement("Unsaved response discarded. The deleted conversation was not recreated. Your draft is kept.");
      } else setError(`Local recovery is retained. ${cause instanceof Error ? cause.message : "Save recovery failed."}`);
    } finally { setRecoveryBusy(false); }
  };
  const startNewRequest = () => {
    setSession((current) => current ? { ...invalidateChatActions(current), clarification: undefined } : current);
    interruptVoice();
    setAnnouncement("Clarification closed. Your next message starts a new request.");
    composer.current?.focus();
  };

  const send = async () => {
    const session = latestSession.current;
    if (!base || !session || !session.draft.trim() || running.current || confirming.current || voiceBusy || historyLoading || savePaused) return;
    const requestParts = session.draftParts;
    const request = requestParts ? session.draft : session.draft.trim();
    if (requestParts) {
      try { parseMessageParts(requestParts, request); }
      catch (cause) { setError(cause instanceof Error ? cause.message : "Your tags are invalid. Your draft has been kept."); return; }
    }
    if (request.length > MAX_MESSAGE) { setError(`Your message must be at most ${MAX_MESSAGE} characters. Your draft has been kept.`); return; }
    const currentGeneration = ++generation.current;
    const controller = new AbortController();
    activeRun.current = controller;
    running.current = true;
    setBusy(true); setError(""); setMentionIssues([]); followLog.current = true;
    const runId = crypto.randomUUID();
    let assistantId = crypto.randomUUID(), admittedThreadId = session.threadId, admitted = false, saved = false, duplicate = false, recoveryReceived = false;
    const participant = participantId();
    activeIdentity.current = { threadId: session.threadId, runId, participantId: participant };
    const userMessage: ChatMessage = { id: crypto.randomUUID(), role: "user", content: request, parts: requestParts, status: "complete" };
    const messages = chatRequestMessages(session.messages, userMessage);
    const clarification = session.clarification ? { ...session.clarification, answers: [...session.clarification.answers, request] } : undefined;
    if (clarification && clarification.answers.length > 8) {
      activeRun.current = null; activeIdentity.current = null; running.current = false; setBusy(false); setError("This request has reached the clarification limit. Start a new request with the complete instruction."); return;
    }
    const speakReply = dictatedDrafts.current.delete(session.threadId);
    const requestContext = context.current;
    const keepRequestDraft = (current: ChatSession | null) => {
      if (!current?.draft && speakReply) dictatedDrafts.current.add(current?.threadId ?? session.threadId);
      return keepDraft(current, request, requestParts);
    };
    setAutoReply(null);
    const retired = invalidateChatActions(session);
    const visibleActions = new Set(retired.messages.slice(-22).flatMap((message) => message.result?.actions.map((action) => action.id) ?? []));
    setActionMessages((notes) => Object.fromEntries(Object.entries(notes).filter(([id]) => visibleActions.has(id))));
    const pendingMessages: ChatMessage[] = [...retired.messages, userMessage, { id: assistantId, role: "assistant", content: "", progress: [], status: "running" }];
    setSession({ ...retired, draft: "", draftParts: undefined, messages: pendingMessages, unsaved: false });
    const update = (change: (message: ChatMessage) => ChatMessage) => {
      if (generation.current !== currentGeneration) return;
      setSession((current) => current ? { ...current, messages: current.messages.map((message) => message.id === assistantId ? change(message) : message) } : current);
    };
    const tools = new Map<string, ChatToolName>();
    let receivedResult = false, terminalError = false, finished = false;
    const onEvent = (event: ChatEvent) => {
      if (generation.current !== currentGeneration) return;
      if ((event.type === "RUN_STARTED" || event.type === "RUN_FINISHED") && (event.runId !== runId || event.threadId !== admittedThreadId)) throw new Error("The tower returned a result for a different request.");
      if (event.type === "STEP_STARTED" || event.type === "STEP_FINISHED") {
        const label = progressForEvent(event)!;
        update((message) => ({ ...message, progress: [...(message.progress ?? []), label].slice(-64) }));
        setAnnouncement(label);
      } else if (event.type === "TOOL_CALL_START") {
        if (event.toolCallName in TOOL_LABELS) tools.set(event.toolCallId, event.toolCallName as ChatToolName);
        const label = progressForEvent(event)!;
        update((message) => ({ ...message, progress: [...(message.progress ?? []), label].slice(-64) }));
        setAnnouncement(label);
      } else if (event.type === "TOOL_CALL_RESULT") {
        const tool = tools.get(event.toolCallId);
        if (!tool) throw new Error("The tower returned an unknown tool result.");
        let result: unknown;
        try { result = JSON.parse(event.content); } catch { throw new Error("A tool result could not be read."); }
        const verified = { id: event.toolCallId, tool, result };
        if (!isChatToolResult(verified)) throw new Error("The tower returned an invalid tool result.");
        update((message) => {
          const previous: ChatResult = message.result ?? { status: "complete", answer: "", results: [], actions: [], details: [] };
          return { ...message, result: { ...previous, results: [...previous.results.filter((r) => r.id !== event.toolCallId), verified].slice(-8) } };
        });
        setAnnouncement(`${TOOL_LABELS[tool]} — result received`);
      } else if (event.type === "TEXT_MESSAGE_CONTENT") {
        update((message) => ({ ...message, content: (message.content + event.delta).slice(0, 24000) }));
      } else if (event.type === "CUSTOM" && event.name === "history.admitted") {
        admitted = true; duplicate = event.value.duplicate;
        assistantId = event.value.assistantId; admittedThreadId = event.value.thread.id;
        activeIdentity.current = { threadId: admittedThreadId, runId, participantId: participant };
        const restored = restoreMessages(event.value.messages ?? []);
        const live = duplicate ? restored : restored.map((message) => message.id === assistantId ? { ...message, historical: false, status: "running" as const } : message.id === userMessage.id ? { ...message, historical: false } : message);
        if (!duplicate && !live.some((message) => message.id === assistantId)) live.push({ id: assistantId, role: "assistant", content: "", status: "running", progress: [] });
        setSession((current) => current ? { ...current, threadId: admittedThreadId, revision: event.value.thread.revision, persisted: true, unsaved: false, clarification: undefined, messages: live } : current);
        setOlderCursor(event.value.olderCursor ?? null); setHistoryRefresh((value) => value + 1);
        if (event.value.forked) {
          const notice = "Another participant was responding in that chat. Your question continues in a separate saved conversation from the last completed exchange.";
          setForkNotice(notice); setAnnouncement(notice);
        }
      } else if (event.type === "CUSTOM" && event.name === "history.saved") {
        saved = true;
        setSession((current) => current ? { ...current, revision: event.value.thread.revision, persisted: true, unsaved: false, recovery: undefined } : current);
        setHistoryRefresh((value) => value + 1);
      } else if (event.type === "CUSTOM" && event.name === "history.unsaved") {
        recoveryReceived = true; setSavePaused(true);
        const snapshot = restoreMessages([event.value.message])[0];
        setSession((current) => current ? { ...current, threadId: event.value.threadId, unsaved: true, recovery: event.value, messages: current.messages.some((message) => message.id === snapshot.id) ? current.messages.map((message) => message.id === snapshot.id ? snapshot : message) : [...current.messages, snapshot] } : current);
      } else if (event.type === "CUSTOM" && event.name === "tower.result") {
        receivedResult = true;
        setSession((current) => {
          if (!current) return current;
          const next = { ...current, clarification: event.value.clarification, messages: current.messages.map((message) => message.id === assistantId ? { ...message, content: event.value.answer, result: { ...event.value, actions: event.value.actions.map((action) => ({ ...action, status: "pending" as const })) } } : message) };
          return current.draft ? invalidateChatActions(next) : next;
        });
      } else if (event.type === "RUN_ERROR") {
        terminalError = true;
        if (event.code === "SAVE_FAILED" || !saved) {
          setSavePaused(true);
          setSession((current) => current ? { ...current, unsaved: true, ...(recoveryReceived ? draftOf(current) : keepRequestDraft(current)) } : current);
        }
        if (!recoveryReceived) update((message) => ({ ...message, status: "failed", progress: [...(message.progress ?? []), event.message.slice(0, 900)].slice(-64) }));
        setError(event.message); setAnnouncement(`Request failed: ${event.message}`);
      } else if (event.type === "RUN_FINISHED") {
        if (!receivedResult && !duplicate) throw new Error("The tower ended without a validated result. Completed tool results are retained.");
        finished = true;
        if (!duplicate) update((message) => ({ ...message, status: message.result?.status === "failed" ? "failed" : "complete" }));
        setAnnouncement("Tower response complete.");
      }
    };
    const timeout = setTimeout(() => controller.abort(), 120000);
    try {
      await runChat({
        threadId: session.threadId, runId, participantId: participant, expectedRevision: session.revision,
        messages,
        state: { fleet: base, policies, oneOff, ...(clarification ? { clarification } : {}) },
        tools: [], context: [], forwardedProps: { version: 1 },
      }, onEvent, controller.signal);
      if (generation.current !== currentGeneration) return;
      if (terminalError && !recoveryReceived) setSession((current) => current ? { ...current, ...keepRequestDraft(current) } : current);
      if (speakReply && admitted && saved && finished && receivedResult && !duplicate && !terminalError && !recoveryReceived && context.current === requestContext) {
        setAutoReply({ threadId: admittedThreadId, messageId: assistantId, key: `tower:${admittedThreadId}:${assistantId}:${runId}`, generation: currentGeneration, context: requestContext });
      }
    } catch (cause) {
      if (generation.current !== currentGeneration) return;
      if (!admitted && cause instanceof ChatRequestError) {
        const kept = keepRequestDraft(latestSession.current);
        setSession({ ...retired, ...kept, unsaved: false });
        setError(cause.message); setAnnouncement(cause.message); setMentionIssues(cause.mentionIssues ?? []);
        if (cause.status === 409) {
          try {
            const page = await loadConversation(session.threadId);
            if (generation.current !== currentGeneration) return;
            const restored = restoreMessages(page.messages);
            setSession({ ...retired, threadId: page.thread.id, revision: page.thread.revision, persisted: true, messages: restored, ...keepRequestDraft(latestSession.current), unsaved: false, clarification: lastClarification(restored) });
            setOlderCursor(page.olderCursor);
            setAnnouncement("The saved conversation has newer messages. It was refreshed and your draft was kept. Review before sending again.");
          } catch (refreshError) { setSavePaused(true); setError(`Your draft is retained, but the latest conversation could not be loaded. ${refreshError instanceof Error ? refreshError.message : ""}`); }
        } else if (cause.status === 404) {
          const replacement = { ...newChatSession(), ...kept };
          if (speakReply && kept.draft === request) dictatedDrafts.current.add(replacement.threadId);
          setSession(replacement); setOlderCursor(null);
          setAnnouncement("That saved conversation no longer exists. Your draft is retained in a new blank chat.");
        }
        return;
      }
      const message = controller.signal.aborted ? "Request interrupted or timed out. Completed results are retained; no action was automatically confirmed." : cause instanceof Error ? cause.message : "The tower could not complete this request.";
      if (!recoveryReceived) update((reply) => ({ ...reply, status: controller.signal.aborted ? "interrupted" : "failed", progress: [...(reply.progress ?? []), message].slice(-64) }));
      setError(message); setAnnouncement(message);
      if (!recoveryReceived) setSession((current) => current ? { ...current, ...keepRequestDraft(current) } : current);
      if (!saved) {
        let persistedInterruption = false;
        if (!recoveryReceived) {
          try {
            const interrupted = await interruptConversation(admittedThreadId, runId, participantId());
            if (generation.current !== currentGeneration) return;
            persistedInterruption = true;
            setSession((current) => current ? { ...invalidateChatActions(current), threadId: interrupted.id, revision: interrupted.revision, persisted: true, unsaved: false, messages: current.messages.map((message) => message.id === assistantId ? { ...message, status: "interrupted" as const } : message) } : current);
            setHistoryRefresh((value) => value + 1);
          } catch (cause) {
            if (!admitted && cause instanceof HistoryClientError && cause.status === 404) {
              persistedInterruption = true;
              setSession({ ...retired, ...keepRequestDraft(latestSession.current), unsaved: false });
            }
            // Otherwise keep recovery explicitly unsaved when interruption persistence fails.
          }
        }
        if (!persistedInterruption) {
          setSavePaused(true);
          setSession((current) => current ? { ...current, unsaved: true } : current);
        }
      }
    } finally {
      clearTimeout(timeout);
      if (generation.current === currentGeneration) {
        activeRun.current = null; activeIdentity.current = null; running.current = false; setBusy(false);
        composer.current?.focus();
      }
    }
  };

  const confirmAction = async (action: ChatAction) => {
    if (!base || !session || running.current || confirming.current || voiceBusy || savePaused || historyLoading || action.status === "done" || session.invalidatedActions.includes(action.id)) return;
    confirming.current = true; setActionBusy(action.id); setError("");
    const controller = new AbortController(); activeAction.current = controller;
    const timeout = setTimeout(() => controller.abort(), 30000);
    const mark = (status: "pending" | "done" | "stale", invalid = false) => setSession((current) => current ? {
      ...current, invalidatedActions: invalid ? [...new Set([...current.invalidatedActions, action.id])].slice(-192) : current.invalidatedActions,
      messages: current.messages.map((message) => message.result ? { ...message, result: { ...message.result, actions: message.result.actions.map((item) => item.id === action.id ? { ...item, status } : item) } } : message),
    } : current);
    try {
      const response = await executeChatAction({ token: action.token, threadId: session.threadId, state: { fleet: base, policies, oneOff }, ...(action.status === "stale" ? { checkOnly: true } : {}) }, controller.signal);
      if (response.persisted === true || (action.kind === "open_resolve" && action.status !== "stale")) {
        try {
          const page = await loadConversation(session.threadId);
          setSession((current) => current?.threadId === session.threadId ? { ...current, revision: page.thread.revision, messages: current.messages.map((message) => {
            const archived = page.messages.find((item) => item.id === message.id);
            return archived ? { ...message, historicalActions: archived.actions } : message;
          }) } : current);
          setHistoryRefresh((value) => value + 1);
        } catch {
          setSavePaused(true);
          setSession((current) => current ? { ...current, unsaved: true } : current);
          setError("The action was acknowledged, but the saved conversation revision could not be refreshed. Further submissions are paused; do not repeat the action.");
        }
      }
      if (action.status === "stale") {
        if (response.persisted === true) {
          mark("done");
          if (response.fleet) replaceFleet(response.fleet);
          setActionMessages((notes) => ({ ...notes, [action.id]: response.message }));
          setAnnouncement(response.message);
          if (action.kind === "activate_policy") {
            try { await refreshPolicies(); }
            catch { setError("This policy was already saved, but the policy list could not be refreshed. Reload before making another change."); }
          }
          return;
        }
        if (response.valid !== true) throw new Error(response.message || "This preview is no longer valid. Send a new request.");
        mark("pending");
        setActionMessages((notes) => ({ ...notes, [action.id]: "Checked against current context. Review the preview, then confirm separately." }));
        setAnnouncement("Action checked. A separate confirmation is required.");
        return;
      }
      if (action.kind !== "open_resolve" && response.persisted !== true) throw new Error(response.message || "The change was not saved. Send a new request.");
      if (action.kind === "open_resolve" && (!Array.isArray(response.targets) || !Array.isArray(response.rules))) throw new Error("Resolve targets or constraints are missing. Send a new request.");
      mark("done");
      if (response.fleet) replaceFleet(response.fleet);
      setActionMessages((notes) => ({ ...notes, [action.id]: response.message }));
      setAnnouncement(response.message);
      if (action.kind === "activate_policy") {
        try { await refreshPolicies(); }
        catch { setError("Policy was saved, but the saved-policy list could not be refreshed. Reload before making another policy change."); }
      }
      if (action.kind === "open_resolve") {
        setOneOff(response.rules!);
        router.push(`/routes?d=${response.targets!.length ? response.targets!.map(encodeURIComponent).join(",") : "all"}`);
      }
    } catch (cause) {
      mark("stale", true);
      const message = controller.signal.aborted ? "Action confirmation timed out. Its outcome is uncertain; refresh operational data and request a new preview. Do not repeat this confirmation." : cause instanceof Error ? cause.message : "The action could not be confirmed. Request a new preview.";
      setActionMessages((notes) => ({ ...notes, [action.id]: message })); setError(message); setAnnouncement(message);
    } finally {
      clearTimeout(timeout); activeAction.current = null; confirming.current = false; setActionBusy(null);
    }
  };

  return <>
    <h2>AI tower <InfoButton title="The agent crew"><AgentsInfo /></InfoButton></h2>
    <div className={`tower-workspace${historyOpen ? " history-open" : ""}`}>
      <section className={`panel tower-chat${voiceLive ? " voice-mode-active" : ""}`} aria-label="Tower conversation">
        <div className="tower-chat-heading"><div><h3>One conversation. Explicit decisions.</h3><p className="tower-muted">Create policies, inspect the fleet, or compare a what-if. Nothing changes without confirmation.</p></div><div className="tower-controls">
          <button type="button" disabled={!session || !!actionBusy || historyLoading || savePaused} onClick={() => void reset()}>New chat</button>
          <button type="button" ref={historyToggle} aria-expanded={historyOpen} aria-controls="tower-history" onClick={() => { if (!historyOpen) interruptVoice(); setHistoryOpen((open) => !open); }}>History</button>
        </div></div>
        {storageError && <p className="tower-error" role="alert">{storageError}</p>}
        {historyLoading && <p className="tower-muted" role="status">Loading saved conversation…</p>}
        {forkNotice && <p className="tower-clarification" role="status">{forkNotice}</p>}
        {savePaused && <div className="tower-error" role="status"><b>{session?.unsaved ? "Unsaved recovery" : "Shared history unavailable"} · submissions paused</b><p>Local content will not be replaced silently. Keep this tab open or download a recovery copy.</p>{(session?.recovery || !session?.unsaved) && <button type="button" disabled={recoveryBusy || busy} onClick={() => void retrySave()}>{recoveryBusy ? "Recovering…" : session?.recovery ? "Retry save" : "Retry loading saved history"}</button>}{session?.unsaved && <button type="button" disabled={recoveryBusy || busy} onClick={() => void retrySave(true)}>Discard unsaved response…</button>}<button type="button" onClick={() => {
          if (!session) return;
          const safe = session.messages.map(({ result, ...message }) => ({ ...message, ...(result ? { result: { ...result, actions: result.actions.map(({ token: _token, ...action }) => action) } } : {}) }));
          const url = URL.createObjectURL(new Blob([JSON.stringify({ messages: safe, ...draftOf(session) }, null, 2)], { type: "application/json" }));
          const link = document.createElement("a"); link.href = url; link.download = "tower-unsaved-recovery.json"; link.click(); URL.revokeObjectURL(url);
        }}>Download local recovery</button></div>}
        <div data-voice-text hidden={voiceLive} className="tower-log" role="log" aria-label="Chat messages" aria-live="polite" aria-relevant="additions" tabIndex={0} ref={log}
          onPointerDown={() => { followLog.current = false; }}
          onWheel={(event) => { if (event.deltaY < 0) followLog.current = false; }}
          onKeyDown={(event) => { if (event.key === "ArrowUp" || event.key === "PageUp" || event.key === "Home") followLog.current = false; }}
          onScroll={() => { const node = log.current; if (node && node.scrollHeight - node.scrollTop - node.clientHeight < 80) followLog.current = true; }}>
          {olderCursor !== null && <button type="button" disabled={olderLoading || historyLoading} onClick={() => void loadOlder()}>{olderLoading ? "Loading older messages…" : "Load older messages"}</button>}
          {!session?.messages.length && <div className="tower-welcome"><b>What would you like to understand or change?</b><p>Ask a fleet question or describe a business rule. Review verified results and approve any operational action separately.</p></div>}
          {session?.messages.map((message) => <article className={`tower-message tower-message-${message.role}`} key={message.id} aria-label={message.role === "user" ? "User message" : "Tower reply"}>
            <div className="tower-message-meta"><b>{message.role === "user" ? "User" : "AI tower"}</b>{message.historical && <span>Historical · read-only</span>}{message.status === "running" && <span>Working…</span>}{message.status === "interrupted" && <span>Interrupted — not resumed</span>}{message.status === "failed" && <span>{message.result?.results.length ? "Summary failed · verified results retained" : "Request failed"}</span>}</div>
            {message.result?.policy?.status !== "ready" && !!(message.result?.answer || message.content) && <p className="tower-message-text">{message.parts ? <MessageParts parts={message.parts} /> : message.result?.answer || message.content}</p>}
            {!voiceLive && message.role === "assistant" && message.status !== "running" && <VoicePlayback text={message.result?.answer || message.content} contextKey={session.threadId} autoPlayKey={autoReply?.threadId === session.threadId && autoReply.messageId === message.id && autoReply.generation === generation.current && autoReply.context.base === base && autoReply.context.policies === policies && autoReply.context.oneOff === oneOff && message.status === "complete" && message.result?.status !== "failed" && !message.historical && !session.unsaved ? autoReply.key : undefined} />}
            {message.status === "interrupted" && <p className="tower-muted">The run did not finish. Completed results below are retained; request a new preview before acting.</p>}
            {message.result?.policy && <section className="tower-result" aria-label="Policy interpretation"><h4>{message.result.policy.status === "ready" ? "Policy preview · not activated" : "No policy created"}</h4>{!!message.result.policy.descriptions.length && <ul>{message.result.policy.descriptions.map((description, i) => <li key={i}>{description}</li>)}</ul>}{message.result.policy.status !== "ready" && <p>Existing saved policies are unchanged.</p>}</section>}
            {!!message.result?.results.length && <ChatResults results={message.result.results} />}
            {!!message.historicalActions?.length && <div className="tower-actions">{message.historicalActions.filter((action) => message.historical || action.outcome).map((action) => <div className="tower-action" key={action.id}><b>{action.label}</b><p>{action.outcome?.message || (action.status === "done" ? "Completed action recorded in this conversation." : "Historical preview only — not an executable approval.")}</p><small>{action.status === "done" ? "Recorded outcome" : "Request a fresh verified preview before acting."}</small></div>)}</div>}
            {!message.historical && !!message.result?.actions.length && <div className="tower-actions">{message.result.actions.map((action) => {
              const invalid = session?.invalidatedActions.includes(action.id) ?? true;
              const blocked = invalid || action.status === "done" || busy || voiceBusy || !!actionBusy || message.status === "running" || savePaused || historyLoading;
              return <div className="tower-action" key={action.id}><b>{action.label}</b><p>{action.kind === "activate_policy" ? "Activation saves a policy for future Resolve decisions." : action.kind === "simulate_incident" ? "Confirmation changes the live simulated fleet." : "Open Resolve to review and approve a route plan there."}</p>
                <button type="button" className={action.status === "stale" ? "chip" : "btn"} disabled={blocked} onClick={() => void confirmAction(action)}>{actionBusy === action.id ? "Checking…" : action.status === "done" ? "Completed" : invalid ? "Superseded — request a new preview" : action.status === "stale" ? "Check action" : action.kind === "activate_policy" ? "Activate policy" : action.kind === "simulate_incident" ? "Confirm simulation" : "Open in Resolve"}</button>
                {action.status === "stale" && !invalid && <small>Historical or changed context. Check first, then confirm separately.</small>}
                {actionMessages[action.id] && <p>{actionMessages[action.id]}</p>}
              </div>;
            })}</div>}
            {!!message.progress?.length && (message.status === "running" ? <p className="tower-progress">{message.progress[message.progress.length - 1]}</p> : <details className="tower-details"><summary>Execution progress</summary><ul>{message.progress.map((step, i) => <li key={i}>{step}</li>)}</ul></details>)}
            {!!message.result?.details.length && <details className="tower-details"><summary>Details</summary><ul>{message.result.details.map((detail, i) => <li key={i}>{detail}</li>)}</ul>{message.result.policy && <pre className="raw">{JSON.stringify(message.result.policy, null, 2).slice(0, 24000)}</pre>}</details>}
          </article>)}
        </div>
        <div data-voice-text hidden={voiceLive} role="status" aria-atomic="true" className="tower-sr-only">{announcement}</div>
        {error && <p data-voice-text hidden={voiceLive} className="tower-error" role="alert">{error}</p>}
        {session?.clarification && <div data-voice-text hidden={voiceLive} className="tower-clarification"><b>One clarification before we continue</b><p>{session.clarification.question}</p><small>Answering continues your original request: “{session.clarification.request}”</small><button type="button" disabled={busy || !!actionBusy || historyLoading || savePaused} onClick={startNewRequest}>Start new request</button></div>}
        <form className="tower-composer" onSubmit={(event) => { event.preventDefault(); void send(); }}>
          <div data-voice-text hidden={voiceLive} className="tower-composer-heading">
            <label htmlFor="tower-message">{session?.clarification ? "Your clarification answer" : "Message the tower"}</label>
            {!session?.clarification && <div className="tower-examples" aria-label="Suggested questions">{EXAMPLES.map((example) => <button type="button" key={example.text} title={example.text} aria-label={example.text} disabled={busy || !!actionBusy || historyLoading} onClick={() => { editDraft(example.text); composer.current?.focus(); }}>{example.label}</button>)}</div>}
          </div>
          <div className="tower-composer-row">
            <div className="tower-composer-input" data-voice-text hidden={voiceLive}><MentionComposer key={session?.threadId} ref={composer} value={session?.draft ?? ""} parts={session?.draftParts} onChange={editDraft} onSend={() => void send()} disabled={!base || !session || !!actionBusy || historyLoading} issues={mentionIssues} label={session?.clarification ? "Your clarification answer" : "Message the tower"} /></div>
            <div className="voice-composer-actions">
              {session && <VoiceControls key={voiceGeneration} context={{ screen: "tower", threadId: session.threadId, oneOff }} disabled={!base || busy || !!actionBusy || historyLoading || savePaused} onDictation={acceptDictation} onResult={acceptVoiceResult} onBusyChange={setVoiceBusy} onLiveChange={(live) => { if (live) setAutoReply(null); setVoiceLive(live); }} />}
              {busy && <button type="button" onClick={() => activeRun.current?.abort()}>Stop</button>}
              <button data-voice-text hidden={voiceLive} className="btn tower-send" type="submit" aria-label={session?.clarification ? "Send answer" : "Send"} aria-busy={busy} title={busy ? "Working…" : session?.clarification ? "Send answer" : "Send"} disabled={!base || !session?.draft.trim() || busy || voiceBusy || !!actionBusy || historyLoading || savePaused}>
                <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24"><path d="m5 12 7-7 7 7M12 5v14" /></svg>
              </button>
            </div>
          </div>
        </form>
      </section>
      <HistoryDrawer open={historyOpen} selectedId={session?.persisted ? session.threadId : undefined} refreshKey={historyRefresh} disabled={!!actionBusy || historyLoading || savePaused} onClose={() => { setHistoryOpen(false); requestAnimationFrame(() => historyToggle.current?.focus()); }} onSelect={openConversation} onDeleted={(threadId) => {
        drafts.current.delete(threadId);
        dictatedDrafts.current.delete(threadId);
        if (latestSession.current?.threadId === threadId) {
          generation.current++; activeRun.current?.abort(); activeIdentity.current = null; activeRun.current = null; running.current = false;
          setBusy(false); setSession(newChatSession()); setOlderCursor(null); setActionMessages({}); setError(""); setMentionIssues([]); setForkNotice("");
          setAnnouncement("Conversation permanently deleted. Operational changes are unchanged.");
        }
      }} />
    </div>
  </>;
}
