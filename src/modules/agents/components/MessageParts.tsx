import { MENTION_LABELS, type MessagePart } from "../mentions";

export default function MessageParts({ parts }: { parts: readonly MessagePart[] }) {
  return <>{parts.map((part, index) => part.type === "text" ? part.text : <span className="tower-reference" key={index} title={`${MENTION_LABELS[part.ref.kind]}: ${part.ref.label} (${part.ref.id})`}>
    <strong>{MENTION_LABELS[part.ref.kind]}</strong><span>{part.ref.label}</span><code>{part.ref.id}</code>
  </span>)}</>;
}
