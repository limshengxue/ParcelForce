import { describeRule } from "@/modules/routing/engine/policy";
import type { PolicyRule } from "@/shared/types";

/** Compiled rules shown in plain English so the dispatcher can see exactly what the system understood. */
export default function RuleChips({ rules }: { rules: PolicyRule[] }) {
  return <div className="chips" style={{ marginTop: 6 }}>{rules.map((r, i) => <span key={i} className="chip rule">{describeRule(r)}</span>)}</div>;
}
