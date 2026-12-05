"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import { useCT } from "@/shared/store/ControlTower";
import RuleChips from "./RuleChips";

export default function ManagePolicyWorkspace() {
  const { base, policies, togglePolicy, removePolicy } = useCT();
  const [policyBusy, setPolicyBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);

  const managePolicy = async (id: string, remove: boolean) => {
    if (policyBusy) return;
    setPolicyBusy(id); setError(""); setAnnouncement("");
    try {
      const success = await (remove ? removePolicy(id) : togglePolicy(id));
      if (!success) throw new Error("The system did not save the change. Your saved policies have not changed.");
      setAnnouncement(remove ? "Policy deleted." : "Policy status updated.");
      if (remove) heading.current?.focus();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The policy change failed."); }
    finally { setPolicyBusy(null); }
  };

  return <>
    <h2 ref={heading} tabIndex={-1}>Manage Policy</h2>
    <section className="panel policy-manager" aria-label="Saved policies">
      <div className="tower-policy-row">
        <div><b>{policies.filter((policy) => policy.active).length} active · {policies.length} saved</b><p className="tower-muted">Active policies apply to each plan calculation. A chat preview does not activate a policy.</p></div>
        <Link className="chip" href="/tower">Create policy in Flow Bot</Link>
      </div>
      {error && <p className="tower-error" role="alert">{error}</p>}
      <p role="status" className={announcement ? "tower-muted" : "tower-sr-only"}>{announcement}</p>
      {!base ? <p>Loading saved policies…</p> : !policies.length && <p>No saved policies yet.</p>}
      {policies.map((policy) => <div className="sub" key={policy.id}>
        <div className="tower-policy-row"><div><b>{policy.text}</b><small>{policy.active ? "Active" : "Disabled"} · {policy.compiledBy || "Saved policy"}</small></div><div className="tower-controls">
          <button type="button" disabled={!!policyBusy} aria-label={`${policy.active ? "Disable" : "Enable"} policy: ${policy.text}`} onClick={() => void managePolicy(policy.id, false)}>{policyBusy === policy.id ? "Saving…" : policy.active ? "Disable" : "Enable"}</button>
          <button type="button" disabled={!!policyBusy} aria-label={`Delete policy: ${policy.text}`} onClick={() => void managePolicy(policy.id, true)}>Delete</button>
        </div></div><RuleChips rules={policy.rules} />
      </div>)}
    </section>
  </>;
}
