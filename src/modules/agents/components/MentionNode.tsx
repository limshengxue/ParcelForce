"use client";

import { createContext, useContext, type ReactNode } from "react";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { useLexicalEditable } from "@lexical/react/useLexicalEditable";
import { useLexicalNodeSelection } from "@lexical/react/useLexicalNodeSelection";
import { $applyNodeReplacement, $getNodeByKey, DecoratorNode, HISTORY_PUSH_TAG, type NodeKey, type SerializedLexicalNode, type Spread } from "lexical";
import { isEntityReference, mentionText, MENTION_LABELS, type EntityReference, type MentionIssue } from "../mentions";

export const MentionIssuesContext = createContext<readonly MentionIssue[]>([]);
type SerializedMentionNode = Spread<{ type: "tower-mention"; ref: EntityReference }, SerializedLexicalNode>;

function MentionChip({ nodeKey, reference }: { nodeKey: NodeKey; reference: EntityReference }) {
  const [editor] = useLexicalComposerContext();
  const editable = useLexicalEditable();
  const [selected] = useLexicalNodeSelection(nodeKey);
  const issues = useContext(MentionIssuesContext);
  const issue = issues.find(item => item.kind === reference.kind && item.id === reference.id);
  return <span className={`tower-mention-chip${selected ? " is-selected" : ""}${issue ? " is-invalid" : ""}`}
    title={issue ? issue.reason : `${MENTION_LABELS[reference.kind]} · ${reference.id}`}
    aria-invalid={issue ? true : undefined}
    onClick={() => {
      if (!editable) return;
      editor.update(() => { $getNodeByKey(nodeKey)?.selectNext(); });
      editor.focus();
    }}>
    <span className="tower-mention-chip-copy"><span className="tower-mention-chip-kind">{MENTION_LABELS[reference.kind]}</span> {reference.label} <span className="tower-mention-chip-id">{reference.id}</span>{issue && <span className="tower-mention-chip-warning"> — {issue.reason}</span>}</span>
    <button type="button" className="tower-mention-remove" disabled={!editable} aria-label={`Remove ${MENTION_LABELS[reference.kind]} ${reference.label}, ${reference.id}`}
      onPointerDown={event => event.preventDefault()}
      onClick={event => {
        event.stopPropagation();
        editor.update(() => {
          const node = $getNodeByKey(nodeKey);
          if (node) { node.selectNext(); node.remove(); }
        }, { tag: HISTORY_PUSH_TAG });
        editor.focus();
      }}>×</button>
  </span>;
}

export class MentionNode extends DecoratorNode<ReactNode> {
  __reference: EntityReference;
  static getType(): string { return "tower-mention"; }
  static clone(node: MentionNode): MentionNode { return new MentionNode(node.__reference, node.__key); }
  constructor(reference: EntityReference, key?: NodeKey) { super(key); this.__reference = reference; }
  static importJSON(serialized: SerializedMentionNode): MentionNode {
    if (!isEntityReference(serialized.ref)) throw new Error("The entity tag is invalid.");
    return $createMentionNode(serialized.ref);
  }
  exportJSON(): SerializedMentionNode { return { ...super.exportJSON(), type: "tower-mention", version: 1, ref: { ...this.getReference() } }; }
  getReference(): EntityReference { return this.getLatest().__reference; }
  getTextContent(): string { return mentionText(this.getReference()); }
  createDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = "tower-mention-node";
    span.contentEditable = "false";
    return span;
  }
  updateDOM(): false { return false; }
  exportDOM() {
    const span = document.createElement("span");
    span.textContent = this.getTextContent();
    return { element: span };
  }
  isInline(): true { return true; }
  isKeyboardSelectable(): true { return true; }
  decorate(): ReactNode { return <MentionChip nodeKey={this.getKey()} reference={this.getReference()} />; }
}

export function $createMentionNode(reference: EntityReference): MentionNode {
  const { kind, id, label, assignment } = reference;
  return $applyNodeReplacement(new MentionNode({ kind, id, label, ...(assignment === undefined ? {} : { assignment }) }));
}
