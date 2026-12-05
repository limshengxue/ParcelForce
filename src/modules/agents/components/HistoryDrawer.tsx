"use client";
import { useEffect, useRef, useState } from "react";
import { listConversations, refreshConversationHeads, removeConversation } from "../historyClient";
import type { HistoryThread } from "../historyTypes";

interface Props {
  open: boolean;
  selectedId?: string;
  refreshKey: number;
  disabled: boolean;
  onClose: () => void;
  onSelect: (id: string) => Promise<void>;
  onDeleted: (id: string) => void;
}

export default function HistoryDrawer({ open, selectedId, refreshKey, disabled, onClose, onSelect, onDeleted }: Props) {
  const [query, setQuery] = useState("");
  const [threads, setThreads] = useState<HistoryThread[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [pendingDelete, setPendingDelete] = useState<HistoryThread | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const deleteTrigger = useRef<HTMLButtonElement | null>(null);
  const request = useRef<AbortController | null>(null);
  const requestVersion = useRef(0);
  const previousQuery = useRef(query);
  const currentThreads = useRef(threads);
  currentThreads.current = threads;

  useEffect(() => {
    if (!open) return;
    search.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    request.current?.abort(); request.current = controller;
    const version = ++requestVersion.current;
    setLoading(true); setError("");
    if (previousQuery.current !== query) { setThreads([]); setCursor(null); previousQuery.current = query; }
    const timer = setTimeout(() => {
      void listConversations(query, undefined, controller.signal).then((page) => {
        if (version !== requestVersion.current || controller.signal.aborted) return;
        setThreads(page.threads); setCursor(page.nextCursor);
      }).catch((cause) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "History could not be loaded.");
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, query ? 300 : 0);
    return () => { clearTimeout(timer); request.current?.abort(); };
  }, [open, query, refreshKey, reload]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController(), deadline = Date.now() + 120000;
    let pending = false;
    const refresh = async () => {
      if (pending || document.hidden || Date.now() > deadline) return;
      const ids = currentThreads.current.filter(thread => thread.headingStatus === "queued" || thread.headingStatus === "running").slice(0, 100).map(thread => thread.id);
      if (!ids.length) return;
      pending = true;
      try {
        const updated = await refreshConversationHeads(ids, controller.signal);
        if (controller.signal.aborted) return;
        const byId = new Map(updated.map(thread => [thread.id, thread])), tracked = new Set(ids), needle = query.toLowerCase();
        setThreads(current => current.flatMap(thread => {
          if (!tracked.has(thread.id)) return [thread];
          const fresh = byId.get(thread.id);
          return fresh && (fresh.heading ?? fresh.preview).toLowerCase().includes(needle) ? [fresh] : [];
        }).sort((a, b) => Date.parse(b.lastMessageAt) - Date.parse(a.lastMessageAt) || b.id.localeCompare(a.id)));
        for (const id of ids) if (!byId.has(id)) onDeleted(id);
      } catch { /* Keep the last loaded evidence; explicit list refresh remains available. */ }
      finally { pending = false; }
    };
    const first = setTimeout(() => void refresh(), 1500), timer = setInterval(() => void refresh(), 5000);
    window.addEventListener("focus", refresh);
    return () => { controller.abort(); clearTimeout(first); clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [open, refreshKey, query]);

  useEffect(() => {
    if (!pendingDelete) return;
    dialog.current?.showModal(); cancel.current?.focus();
    const node = dialog.current;
    return () => node?.close();
  }, [pendingDelete]);

  const closeDelete = () => {
    if (deleting) return;
    setPendingDelete(null); setDeleteError("");
    dialog.current?.close();
    if (deleteTrigger.current?.isConnected) deleteTrigger.current.focus();
    else search.current?.focus();
  };
  const more = async () => {
    if (!cursor || loading) return;
    const controller = new AbortController();
    request.current?.abort(); request.current = controller;
    const version = requestVersion.current;
    setLoading(true); setError("");
    try {
      const page = await listConversations(query, cursor, controller.signal);
      if (version !== requestVersion.current || controller.signal.aborted) return;
      setThreads((current) => {
        const ids = new Set(current.map((thread) => thread.id));
        return [...current, ...page.threads.filter((thread) => !ids.has(thread.id))];
      });
      setCursor(page.nextCursor);
    } catch (cause) { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "More history could not be loaded."); }
    finally { if (!controller.signal.aborted) setLoading(false); }
  };
  const confirmDelete = async () => {
    if (!pendingDelete || deleting) return;
    setDeleting(true); setDeleteError("");
    try {
      await removeConversation(pendingDelete.id);
      onDeleted(pendingDelete.id);
      setThreads((current) => current.filter((thread) => thread.id !== pendingDelete.id));
      setPendingDelete(null); setReload((value) => value + 1);
      search.current?.focus();
    } catch (cause) { setDeleteError(cause instanceof Error ? cause.message : "Deletion failed. The conversation has not been removed."); }
    finally { setDeleting(false); }
  };

  return <>
    <aside id="tower-history" className="panel tower-history" aria-labelledby="tower-history-title" hidden={!open} onKeyDown={(event) => { if (event.key === "Escape" && !pendingDelete) { event.stopPropagation(); onClose(); } }}>
      <div className="tower-history-heading">
        <h3 id="tower-history-title">Shared chat history</h3>
        <button type="button" className="tower-history-icon" onClick={onClose} aria-label="Close chat history" title="Close chat history">
          <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24"><path d="m6 6 12 12M6 18 18 6" /></svg>
        </button>
      </div>
      <input id="tower-history-search" ref={search} type="search" className="tarea" value={query} maxLength={200} onChange={(event) => setQuery(event.target.value)} placeholder="Find a conversation…" aria-label="Search headings" />
      <div className="tower-history-list" aria-busy={loading}>
        {error && <div className="tower-error" role="alert"><p>{error}</p><button type="button" onClick={() => setReload((value) => value + 1)}>Reload history</button></div>}
        {!loading && !error && !threads.length && <p role="status" className="tower-muted">{query ? "No conversations match this heading search." : "No saved conversations yet. Send a message to start one."}</p>}
        <ul>{threads.map((thread) => <li key={thread.id} className={thread.id === selectedId ? "tower-history-entry selected" : "tower-history-entry"}>
          <button type="button" className="tower-history-select" disabled={disabled} aria-current={thread.id === selectedId ? "page" : undefined} onClick={() => { void onSelect(thread.id); }}>
            <b>{thread.heading || thread.preview}</b>
            <small>{thread.id === selectedId && "Selected · "}{!thread.heading && "First-message preview · "}<time dateTime={thread.lastMessageAt}>{new Date(thread.lastMessageAt).toLocaleString()}</time></small>
          </button>
          <button type="button" className="tower-history-delete" disabled={disabled} aria-label={`Delete ${thread.heading || thread.preview}`} onClick={(event) => { deleteTrigger.current = event.currentTarget; setDeleteError(""); setPendingDelete(thread); }}>Delete</button>
        </li>)}</ul>
        {loading && <p role="status">Loading history…</p>}
        {cursor && <button type="button" disabled={loading} onClick={() => void more()}>Load more conversations</button>}
      </div>
      <button type="button" className="tower-history-icon tower-history-refresh" disabled={loading} onClick={() => setReload((value) => value + 1)} aria-label="Refresh list" title="Refresh list">
        <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16M8 16H3v5" /></svg>
      </button>
    </aside>
    {pendingDelete && <dialog className="tower-delete-dialog" ref={dialog} aria-labelledby="tower-delete-title" aria-describedby="tower-delete-description" onCancel={(event) => { event.preventDefault(); closeDelete(); }}>
      <h3 id="tower-delete-title">Permanently delete this conversation?</h3><p className="tower-delete-name">{pendingDelete.heading || pendingDelete.preview}</p>
      <p id="tower-delete-description">This permanently removes its transcript and heading jobs. It cannot be undone. Activated policies, applied recoveries and other operational changes are not undone.</p>
      {deleteError && <p className="tower-error" role="alert">{deleteError}</p>}
      <div className="tower-controls"><button type="button" ref={cancel} disabled={deleting} onClick={closeDelete}>Cancel</button><button type="button" className="tower-delete-confirm" disabled={deleting} onClick={() => void confirmDelete()}>{deleting ? "Deleting…" : "Delete permanently"}</button></div>
    </dialog>}
  </>;
}
