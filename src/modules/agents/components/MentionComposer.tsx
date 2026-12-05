"use client";

import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type ForwardedRef, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { PlainTextPlugin } from "@lexical/react/LexicalPlainTextPlugin";
import { HistoryPlugin, createEmptyHistoryState } from "@lexical/react/LexicalHistoryPlugin";
import { $generateJSONFromSelectedNodes, type BaseSerializedNode } from "@lexical/clipboard";
import {
  $addUpdateTag, $createParagraphNode, $createRangeSelection, $generateNodesFromRawText, $getNodeByKey, $getRoot, $getSelection,
  $insertNodes, $isElementNode, $isLineBreakNode, $isNodeSelection, $isRangeSelection, $isTextNode, $setSelection,
  CAN_REDO_COMMAND, CAN_UNDO_COMMAND, CLEAR_HISTORY_COMMAND, COMMAND_PRIORITY_HIGH, COMPOSITION_START_COMMAND, CONTROLLED_TEXT_INSERTION_COMMAND,
  COPY_COMMAND, CUT_COMMAND, CUT_TAG, DROP_COMMAND, HISTORY_PUSH_TAG, HISTORIC_TAG, KEY_ARROW_DOWN_COMMAND,
  KEY_ARROW_UP_COMMAND, KEY_BACKSPACE_COMMAND, KEY_DELETE_COMMAND, KEY_DOWN_COMMAND, KEY_ENTER_COMMAND, KEY_ESCAPE_COMMAND,
  PASTE_COMMAND, PASTE_TAG, SKIP_SELECTION_FOCUS_TAG,
  type EditorState, type LexicalNode, type NodeKey,
} from "lexical";
import { MAX_MENTIONS, MENTION_LABELS, parseMessageParts, partsText, type EntityReference, type MentionIssue, type MessagePart, type MentionSearchPage } from "../mentions";
import { searchMentions, type MentionCategory } from "../mentionsClient";
import { $createMentionNode, MentionIssuesContext, MentionNode } from "./MentionNode";
import "./mentions.css";

export interface MentionComposerHandle { focus: () => void }
export interface MentionComposerProps {
  value: string;
  parts?: MessagePart[];
  onChange: (text: string, parts: MessagePart[]) => void;
  onSend: () => void;
  disabled: boolean;
  issues?: MentionIssue[];
  label: string;
}
interface Bookmark { key: NodeKey; start: number; end: number; query: string }
const CATEGORIES: { kind: MentionCategory; label: string }[] = [
  { kind: "all", label: "All" }, { kind: "incident", label: "Incidents" },
  { kind: "delivery", label: "Deliveries / parcels" }, { kind: "driver", label: "Drivers" }, { kind: "hub", label: "Hubs / centres" },
];
const CLIPBOARD_TYPE = "application/x-tower-message-parts";
let clipboardToken: string | undefined;
function signature(parts: MessagePart[]): string { return JSON.stringify(parts); }
function errorMessage(error: unknown): string { return error instanceof Error ? error.message : "Entity search is unavailable. Please retry."; }
function appendText(parts: MessagePart[], text: string) {
  if (!text) return;
  const last = parts[parts.length - 1];
  if (last?.type === "text") last.text += text;
  else parts.push({ type: "text", text });
}
function $readParts(): MessagePart[] {
  const parts: MessagePart[] = [];
  function visit(node: LexicalNode) {
    if (node instanceof MentionNode) parts.push({ type: "mention", ref: { ...node.getReference() } });
    else if ($isElementNode(node)) node.getChildren().forEach(visit);
    else appendText(parts, $isLineBreakNode(node) ? "\n" : node.getTextContent());
  }
  $getRoot().getChildren().forEach((node, index) => { if (index) appendText(parts, "\n"); visit(node); });
  return parts;
}
function $partsNodes(parts: MessagePart[]): LexicalNode[] {
  return parts.flatMap<LexicalNode>(part => part.type === "mention" ? [$createMentionNode(part.ref)] : $generateNodesFromRawText(part.text));
}
function selectedParts(editor: Parameters<typeof $generateJSONFromSelectedNodes>[0]): MessagePart[] {
  const { nodes } = $generateJSONFromSelectedNodes<BaseSerializedNode & { text?: string; ref?: EntityReference }>(editor, $getSelection());
  const parts: MessagePart[] = [];
  function visit(node: BaseSerializedNode & { text?: string; ref?: EntityReference }) {
    if (node.type === "tower-mention" && node.ref) parts.push({ type: "mention", ref: node.ref });
    else if (node.children) node.children.forEach(visit);
    else if (node.type === "linebreak") appendText(parts, "\n");
    else if (typeof node.text === "string") appendText(parts, node.text);
  }
  nodes.forEach((node, index) => { if (index && node.type === "paragraph") appendText(parts, "\n"); visit(node); });
  return parseMessageParts(parts);
}
function $bookmark(): Bookmark | null {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed() || selection.anchor.type !== "text") return null;
  const node = selection.anchor.getNode();
  if (!$isTextNode(node)) return null;
  const before = node.getTextContent().slice(0, selection.anchor.offset);
  // A boundary before @ excludes both email addresses and URL path/user-info tokens.
  const match = /(?:^|[\s([{])@([^\n@]{0,200})$/.exec(before);
  if (!match) return null;
  const start = before.length - match[1].length - 1;
  const tokenPrefix = before.slice(0, start).split(/\s/).pop() ?? "";
  if (/(?:[a-z][a-z0-9+.-]*:\/\/|www\.|mailto:)/i.test(tokenPrefix)) return null;
  return { key: node.getKey(), start, end: before.length, query: match[1] };
}

function ComposerEditor({ composerRef, ...props }: MentionComposerProps & { composerRef: ForwardedRef<MentionComposerHandle> }) {
  const [editor] = useLexicalComposerContext();
  const latest = useRef(props);
  latest.current = props;
  const wrapper = useRef<HTMLDivElement>(null);
  const [history] = useState(createEmptyHistoryState);
  const [picker, setPicker] = useState<Bookmark | null>(null);
  const pickerRef = useRef<Bookmark | null>(null);
  const dismissed = useRef<string | null>(null);
  const [category, setCategory] = useState<MentionCategory>("all");
  const [page, setPage] = useState<MentionSearchPage>({ items: [], nextCursor: null });
  const [pageCursor, setPageCursor] = useState<string | null>(null);
  const [priorCursors, setPriorCursors] = useState<(string | null)[]>([]);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [editError, setEditError] = useState("");
  const [retry, setRetry] = useState(0);
  const request = useRef<{ version: number; controller?: AbortController }>({ version: 0 });
  const cache = useRef(new Map<string, MentionSearchPage>());
  const lastEmitted = useRef("[]");
  const pendingExternal = useRef<string | null>(null);
  const listId = useId();
  const helpId = useId();
  const errorId = useId();
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const resultRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const pickerView = useRef({ page, active, loading, searchError });
  pickerView.current = { page, active, loading, searchError };
  const invalidateSearch = useCallback(() => {
    request.current.version++;
    request.current.controller?.abort();
    pickerView.current.loading = true;
    setLoading(true);
  }, []);

  useImperativeHandle(composerRef, () => ({ focus: () => editor.focus() }), [editor]);
  const closePicker = useCallback(() => {
    pickerRef.current = null;
    setPicker(null);
    request.current.version++;
    request.current.controller?.abort();
    cache.current.clear();
  }, []);
  const updateBookmark = useCallback((next: Bookmark | null) => {
    if (!next) {
      // Focusable picker controls retain the editor's insertion bookmark.
      if (wrapper.current?.contains(document.activeElement) && !editor.getRootElement()?.contains(document.activeElement)) return;
      dismissed.current = null;
      if (pickerRef.current) closePicker();
      return;
    }
    if (dismissed.current === `${next.key}:${next.start}`) return;
    const previous = pickerRef.current;
    if (!previous) { setCategory("all"); cache.current.clear(); }
    if (!previous || previous.key !== next.key || previous.start !== next.start || previous.end !== next.end || previous.query !== next.query) {
      invalidateSearch();
      pickerRef.current = next;
      setPicker(next);
      setPageCursor(null);
      setPriorCursors([]);
    }
  }, [closePicker, editor, invalidateSearch]);

  useEffect(() => {
    editor.setEditable(!props.disabled);
    if (props.disabled) closePicker();
  }, [editor, props.disabled, closePicker]);

  useEffect(() => editor.registerUpdateListener(({ editorState, prevEditorState, tags, dirtyElements, dirtyLeaves }) => {
    if (tags.has("tower-rejected")) return;
    let parts: MessagePart[];
    try { parts = editorState.read(() => parseMessageParts($readParts())); }
    catch (error) {
      setEditError(errorMessage(error));
      closePicker();
      // Native text and composition can bypass insertion commands. Revert after
      // Lexical's current commit so it cannot clear the rollback's dirty flags.
      queueMicrotask(() => {
        editor.setEditorState(prevEditorState, { tag: "tower-rejected" });
        const valid = (state: EditorState) => { try { state.read(() => parseMessageParts($readParts())); return true; } catch { return false; } };
        history.undoStack = history.undoStack.filter(entry => valid(entry.editorState));
        history.redoStack = history.redoStack.filter(entry => valid(entry.editorState));
        // A rejected native insert can also push the accepted state as an undo step.
        // Remove that no-op checkpoint without removing earlier meaningful edits.
        const accepted = prevEditorState.read(() => signature($readParts()));
        while (history.undoStack.at(-1)?.editorState.read(() => signature($readParts())) === accepted)
          history.undoStack.pop();
        history.current = { editor, editorState: prevEditorState };
        editor.dispatchCommand(CAN_UNDO_COMMAND, history.undoStack.length > 0);
        editor.dispatchCommand(CAN_REDO_COMMAND, history.redoStack.length > 0);
      });
      return;
    }
    const key = signature(parts);
    if (tags.has("tower-external")) { lastEmitted.current = key; pendingExternal.current = null; return; }
    if (dirtyElements.size || dirtyLeaves.size) {
      if (key !== lastEmitted.current) {
        lastEmitted.current = key;
        setEditError("");
        latest.current.onChange(partsText(parts), parts);
      }
    }
    if (!editor.isComposing()) editorState.read(() => updateBookmark($bookmark()));
  }), [editor, history, closePicker, updateBookmark]);

  useEffect(() => {
    let parts: MessagePart[];
    try { parts = parseMessageParts(props.parts ?? (props.value ? [{ type: "text", text: props.value }] : []), props.value); }
    catch (error) { setEditError(errorMessage(error)); closePicker(); return; }
    const key = signature(parts);
    const current = editor.getEditorState().read(() => signature($readParts()));
    if (key === current || key === pendingExternal.current) return;
    pendingExternal.current = key;
    closePicker();
    dismissed.current = null;
    setEditError("");
    const focused = editor.getRootElement()?.contains(document.activeElement);
    editor.update(() => {
      const paragraph = $createParagraphNode();
      paragraph.append(...$partsNodes(parts));
      $getRoot().clear().append(paragraph);
      if (focused) paragraph.selectEnd(); else $setSelection(null);
    }, { tag: ["tower-external", HISTORIC_TAG, SKIP_SELECTION_FOCUS_TAG], discrete: true });
    editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined);
  }, [editor, props.value, props.parts, closePicker]);

  // Each interaction keeps only bounded, successful live pages. No browser-fleet fallback.
  useEffect(() => {
    if (!picker || props.disabled) return;
    const state = request.current;
    const version = ++state.version;
    state.controller?.abort();
    const controller = new AbortController();
    state.controller = controller;
    setPage({ items: [], nextCursor: null });
    setActive(0);
    setSearchError("");
    setLoading(true);
    const key = JSON.stringify([category, picker.query.trim(), pageCursor]);
    const cached = cache.current.get(key);
    const timer = window.setTimeout(async () => {
      try {
        const result = cached ?? await searchMentions(picker.query, category, pageCursor, controller.signal);
        if (controller.signal.aborted || state.version !== version || !pickerRef.current) return;
        if (!cached) {
          if (cache.current.size >= 32) cache.current.delete(cache.current.keys().next().value!);
          cache.current.set(key, result);
        }
        setPage(result);
      } catch (error) {
        if (!controller.signal.aborted && state.version === version) setSearchError(errorMessage(error));
      } finally {
        if (!controller.signal.aborted && state.version === version) setLoading(false);
      }
    }, cached ? 0 : 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [picker, category, pageCursor, retry, props.disabled]);

  useEffect(() => { if (picker) resultRefs.current[active]?.scrollIntoView({ block: "nearest" }); }, [active, picker, page]);

  const insertMention = useCallback((reference: EntityReference) => {
    const bookmark = pickerRef.current;
    if (!bookmark || latest.current.disabled || pickerView.current.loading || pickerView.current.searchError) return;
    editor.update(() => {
      const node = $getNodeByKey(bookmark.key);
      if (!$isTextNode(node) || node.getTextContent().slice(bookmark.start, bookmark.end) !== `@${bookmark.query}`) {
        closePicker();
        setEditError("The insertion position changed. Type @ again to choose an entity.");
        return;
      }
      const currentParts = $readParts();
      if (currentParts.filter(part => part.type === "mention").length >= MAX_MENTIONS) {
        setEditError(`Use at most ${MAX_MENTIONS} tags per message. Remove a tag before adding another.`);
        return;
      }
      const addedLength = partsText([{ type: "mention", ref: reference }]).length + 1 - (bookmark.end - bookmark.start);
      if (partsText(currentParts).length + addedLength > 4000) {
        setEditError("Your message must be at most 4000 characters. Your draft has been kept.");
        return;
      }
      const selection = $createRangeSelection();
      selection.setTextNodeRange(node, bookmark.start, node, bookmark.end);
      $setSelection(selection);
      selection.insertNodes([$createMentionNode(reference), ...$generateNodesFromRawText(" ")]);
      $addUpdateTag(HISTORY_PUSH_TAG);
      closePicker();
      setEditError("");
    });
    editor.focus();
  }, [editor, closePicker]);

  useEffect(() => {
    function canInsert(parts: MessagePart[]): boolean {
      try {
        const selection = $getSelection();
        const existing = $readParts();
        const selected = selection && !selection.isCollapsed() ? selectedParts(editor) : [];
        const mentions = existing.filter(part => part.type === "mention").length - selected.filter(part => part.type === "mention").length + parts.filter(part => part.type === "mention").length;
        if (mentions > MAX_MENTIONS) throw new Error(`Use at most ${MAX_MENTIONS} tags per message. Remove a tag before adding another.`);
        if (partsText(existing).length - partsText(selected).length + partsText(parts).length > 4000) throw new Error("Your message must be at most 4000 characters. Your draft has been kept.");
        return true;
      } catch (error) { setEditError(errorMessage(error)); return false; }
    }
    function copy(event: ClipboardEvent | KeyboardEvent | null, cut: boolean): boolean {
      const selection = $getSelection();
      if (!event || !("clipboardData" in event) || !event.clipboardData || !selection || selection.isCollapsed()) return false;
      try {
        const parts = selectedParts(editor);
        clipboardToken ??= crypto.randomUUID();
        event.clipboardData.setData("text/plain", partsText(parts));
        event.clipboardData.setData(CLIPBOARD_TYPE, JSON.stringify({ version: 1, token: clipboardToken, parts }));
        event.preventDefault();
        if (cut) {
          if ($isRangeSelection(selection)) selection.removeText();
          else if ($isNodeSelection(selection)) selection.getNodes().forEach(node => node.remove());
          $addUpdateTag(CUT_TAG);
        }
        return true;
      } catch (error) { event.preventDefault(); setEditError(errorMessage(error)); return true; }
    }
    const removeSelected = (event: KeyboardEvent) => {
      const selection = $getSelection();
      if (!$isNodeSelection(selection) || !selection.getNodes().some(node => node instanceof MentionNode)) return false;
      event.preventDefault();
      selection.getNodes().forEach(node => node.remove());
      $addUpdateTag(HISTORY_PUSH_TAG);
      return true;
    };
    const cleanup = [
      editor.registerCommand(KEY_DOWN_COMMAND, event => {
        const selection = $getSelection();
        if (editor.isComposing() || event.isComposing || event.shiftKey || !$isNodeSelection(selection)) return false;
        const nodes = selection.getNodes();
        if (nodes.length !== 1 || !(nodes[0] instanceof MentionNode)) return false;
        const node = nodes[0];
        if (event.key === "ArrowLeft") node.selectPrevious();
        else if (event.key === "ArrowRight") node.selectNext();
        else if (event.key === "Home" || event.key === "End") {
          const boundary = event.ctrlKey || event.metaKey ? $getRoot() : node.getTopLevelElementOrThrow();
          if (event.key === "Home") boundary.selectStart(); else boundary.selectEnd();
        } else return false;
        event.preventDefault();
        return true;
      }, COMMAND_PRIORITY_HIGH),
      editor.registerCommand(COMPOSITION_START_COMMAND, () => { closePicker(); return false; }, COMMAND_PRIORITY_HIGH),
      editor.registerCommand(KEY_ENTER_COMMAND, event => {
        if (editor.isComposing() || event?.isComposing || event?.keyCode === 229) return false;
        if (event?.shiftKey) return false;
        event?.preventDefault();
        if (pickerRef.current) {
          const view = pickerView.current;
          const result = view.page.items[view.active];
          if (!view.loading && !view.searchError && result) insertMention(result.ref);
        } else if (!latest.current.disabled) latest.current.onSend();
        return true;
      }, COMMAND_PRIORITY_HIGH),
      ...([KEY_ARROW_DOWN_COMMAND, KEY_ARROW_UP_COMMAND] as const).map((command, index) => editor.registerCommand(command, event => {
        if (!pickerRef.current || editor.isComposing() || event.isComposing) return false;
        if (index === 1 && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
          event.preventDefault();
          const categoryIndex = CATEGORIES.findIndex(item => item.kind === category);
          tabRefs.current[categoryIndex]?.focus();
          return true;
        }
        if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false;
        event.preventDefault();
        const count = pickerView.current.page.items.length;
        if (count) setActive(current => (current + (index === 0 ? 1 : -1) + count) % count);
        return true;
      }, COMMAND_PRIORITY_HIGH)),
      editor.registerCommand(KEY_ESCAPE_COMMAND, event => {
        const bookmark = pickerRef.current;
        if (!bookmark || editor.isComposing() || event.isComposing) return false;
        event.preventDefault();
        dismissed.current = `${bookmark.key}:${bookmark.start}`;
        closePicker();
        return true;
      }, COMMAND_PRIORITY_HIGH),
      editor.registerCommand(KEY_BACKSPACE_COMMAND, removeSelected, COMMAND_PRIORITY_HIGH),
      editor.registerCommand(KEY_DELETE_COMMAND, removeSelected, COMMAND_PRIORITY_HIGH),
      editor.registerCommand(COPY_COMMAND, event => copy(event, false), COMMAND_PRIORITY_HIGH),
      editor.registerCommand(CUT_COMMAND, event => latest.current.disabled ? true : copy(event, true), COMMAND_PRIORITY_HIGH),
      editor.registerCommand(PASTE_COMMAND, event => {
        if (!("clipboardData" in event) || !event.clipboardData) return false;
        event.preventDefault();
        if (latest.current.disabled) return true;
        const selection = $getSelection();
        if (!$isRangeSelection(selection) && !$isNodeSelection(selection)) return true;
        const plain = event.clipboardData.getData("text/plain");
        const internal = event.clipboardData.getData(CLIPBOARD_TYPE);
        let parts: MessagePart[] = [{ type: "text", text: plain }];
        if (internal && internal.length <= 32768) {
          let value: unknown;
          try { value = JSON.parse(internal); } catch { value = null; } // Unrecognized external clipboard data stays plain text.
          if (value && typeof value === "object" && "token" in value && "version" in value && "parts" in value && clipboardToken && value.token === clipboardToken && value.version === 1) {
            try { parts = parseMessageParts(value.parts, plain); }
            catch (error) { setEditError(errorMessage(error)); return true; }
          }
        }
        if (!canInsert(parts)) return true;
        $insertNodes($partsNodes(parts));
        $addUpdateTag(PASTE_TAG);
        return true;
      }, COMMAND_PRIORITY_HIGH),
      editor.registerCommand(CONTROLLED_TEXT_INSERTION_COMMAND, event => {
        if (editor.isComposing()) return false;
        const text = typeof event === "string" ? event : event.dataTransfer?.getData("text/plain") ?? event.data ?? "";
        if (!canInsert([{ type: "text", text }])) { if (typeof event !== "string") event.preventDefault(); return true; }
        if (text && $isNodeSelection($getSelection())) {
          if (typeof event !== "string") event.preventDefault();
          $insertNodes($generateNodesFromRawText(text));
          return true;
        }
        return false;
      }, COMMAND_PRIORITY_HIGH),
      // Plain-text drop is safe, but is rejected atomically by the update guard if oversized.
      editor.registerCommand(DROP_COMMAND, () => { closePicker(); return false; }, COMMAND_PRIORITY_HIGH),
    ];
    return () => cleanup.forEach(remove => remove());
  }, [editor, insertMention, closePicker, category]);

  function chooseCategory(kind: MentionCategory) {
    if (kind === category) return;
    invalidateSearch();
    setCategory(kind);
    setPageCursor(null);
    setPriorCursors([]);
  }
  function categoryKey(event: ReactKeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    if (event.key === "ArrowRight") next = (index + 1) % CATEGORIES.length;
    else if (event.key === "ArrowLeft") next = (index + CATEGORIES.length - 1) % CATEGORIES.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = CATEGORIES.length - 1;
    else return;
    event.preventDefault();
    chooseCategory(CATEGORIES[next].kind);
    tabRefs.current[next]?.focus();
  }
  const invalid = !!editError || !!props.issues?.length;
  const status = loading ? "Searching current records…" : searchError ? "Entity search failed. Your query and draft are kept." : page.items.length ? `${page.items.length} results on this page. Use Up and Down, then Enter to choose.` : picker?.query.trim() ? "No matching records. Try another query or category." : "No available records in this category.";
  return <MentionIssuesContext.Provider value={props.issues ?? []}>
    <div className="tower-mention-composer" ref={wrapper} data-disabled={props.disabled || undefined}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) closePicker();
      }}
      onKeyDown={event => {
        if (event.key === "Escape" && pickerRef.current && !event.nativeEvent.isComposing) {
          const bookmark = pickerRef.current;
          dismissed.current = `${bookmark.key}:${bookmark.start}`;
          closePicker();
          editor.focus();
          event.preventDefault();
        }
      }}>
      {picker && !props.disabled && <section className="tower-mention-picker" aria-label="Choose a current entity">
        <div className="tower-mention-tabs" role="tablist" aria-label="Entity categories">
          {CATEGORIES.map((item, index) => <button key={item.kind} type="button" role="tab" id={`${listId}-tab-${item.kind}`}
            aria-selected={category === item.kind} aria-controls={listId} tabIndex={category === item.kind ? 0 : -1}
            ref={node => { tabRefs.current[index] = node; }}
            onPointerDown={event => event.preventDefault()} onClick={() => chooseCategory(item.kind)} onKeyDown={event => categoryKey(event, index)}>{item.label}</button>)}
        </div>
        <div className="tower-mention-query">{picker.query.trim() ? `Searching “${picker.query.trim()}”` : "Current entities"}</div>
        <div className="tower-mention-results" id={listId} role="listbox" aria-label={`${CATEGORIES.find(item => item.kind === category)?.label} entity results`} aria-busy={loading}>
          {!loading && !searchError && page.items.map((item, index) => <button type="button" role="option" tabIndex={-1}
            id={`${listId}-option-${index}`} key={`${item.ref.kind}:${item.ref.id}`} aria-selected={index === active}
            ref={node => { resultRefs.current[index] = node; }}
            className="tower-mention-result" onPointerDown={event => event.preventDefault()} onMouseEnter={() => setActive(index)} onClick={() => insertMention(item.ref)}>
            <span className="tower-mention-result-title"><span className="tower-mention-result-kind">{MENTION_LABELS[item.ref.kind]}</span> {item.ref.label}</span>
            <span className="tower-mention-result-detail">{item.detail || item.ref.id}</span>
          </button>)}
          {(loading || searchError || !page.items.length) && <p className="tower-mention-state">{loading ? "Searching current records…" : searchError || status}</p>}
        </div>
        <div className="tower-mention-picker-footer">
          <span role="status" aria-live="polite">{status}</span>
          {searchError && <button type="button" onPointerDown={event => event.preventDefault()} onClick={() => { invalidateSearch(); setRetry(value => value + 1); }}>Retry search</button>}
          {!!priorCursors.length && <button type="button" disabled={loading} onPointerDown={event => event.preventDefault()} onClick={() => {
            invalidateSearch();
            setPageCursor(priorCursors[priorCursors.length - 1]); setPriorCursors(current => current.slice(0, -1));
          }}>Previous page</button>}
          {page.nextCursor && <button type="button" disabled={loading} onPointerDown={event => event.preventDefault()} onClick={() => {
            invalidateSearch();
            setPriorCursors(current => [...current, pageCursor]); setPageCursor(page.nextCursor);
          }}>Next page</button>}
        </div>
      </section>}
      <PlainTextPlugin contentEditable={<ContentEditable id="tower-message" className="tower-mention-editor" role="combobox"
        aria-label={props.label} aria-multiline="true" aria-autocomplete="list" aria-haspopup="listbox"
        aria-expanded={!!picker} aria-controls={picker ? listId : undefined}
        aria-activedescendant={picker && !loading && !searchError && page.items[active] ? `${listId}-option-${active}` : undefined}
        aria-invalid={invalid || undefined} aria-describedby={`${helpId}${invalid ? ` ${errorId}` : ""}`} aria-disabled={props.disabled}
        spellCheck={true} />} placeholder={<span className="tower-mention-placeholder">Ask Flow Bot… Type @ to select a record</span>} ErrorBoundary={LexicalErrorBoundary} />
      <HistoryPlugin externalHistoryState={history} />
      <span className="tower-mention-sr-only" id={helpId}>Type @ to search records. Press Alt+Up to select a category. Use arrow keys to change the category. Use Tab and Shift+Tab to move between controls. Press Enter to send when the list is closed. Press Shift+Enter for a new line. The limit is 10 tags and 4000 characters.</span>
      {invalid && <div className="tower-mention-error" id={errorId} role="alert">{editError || "Some selected records need review. Remove or replace the marked tags."}</div>}
    </div>
  </MentionIssuesContext.Provider>;
}

const MentionComposer = forwardRef<MentionComposerHandle, MentionComposerProps>(function MentionComposer(props, ref) {
  const [editorError, setEditorError] = useState("");
  const config = useMemo(() => ({ namespace: "tower-entity-composer", nodes: [MentionNode], onError: (error: Error) => setEditorError(error.message), theme: { paragraph: "tower-mention-paragraph" } }), []);
  return <LexicalComposer initialConfig={config}>
    <ComposerEditor {...props} composerRef={ref} />
    {editorError && <span className="tower-mention-error" role="alert">Editor error: {editorError}</span>}
  </LexicalComposer>;
});
export default MentionComposer;
