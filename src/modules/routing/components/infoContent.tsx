import type { Weights } from "@/shared/types";
import { P, PRESETS } from "../engine/model";

const Sw = ({ c }: { c: string }) => <i className="swatch" style={{ background: c }} />;

export function FormulaInfo({ w }: { w: Weights & { label: string } }) {
  return <>
    <p><code>J = w1·D + w2·C + w3·G + w4·R</code></p>
    <p>J is the priority score for a plan. A lower score is better. J is not a bill.</p>
    <p>The cost estimate uses D + C + G + R without the priority multipliers.</p>
    <h4>Score terms</h4>
    <table><tbody>
      <tr><td><Sw c="var(--warning)" /><b>D</b></td><td>Delay penalty. For each parcel: minutes late × RM {P.latePerMin}/min × priority. The limit is RM {P.failureCap} × priority. A parcel with no service uses this limit. Arrival times include traffic, floods and driver speed.</td></tr>
      <tr><td><Sw c="var(--info)" /><b>C</b></td><td>Transport cost. Estimated road distance × RM {P.perKm}/km. The model uses straight-line distance × 1.3. Transfers between hubs use half this rate.</td></tr>
      <tr><td><Sw c="var(--danger)" /><b>G</b></td><td>Hub congestion penalty. This applies to parcels still at a hub. The cost is RM {P.gPerParcel} × the congestion factor for each parcel. The factor is 0 below 70% load, 1 at 100%, and 3 when the hub is closed. Load uses the parcel count after transfers divided by usable capacity. Floods reduce usable capacity.</td></tr>
      <tr><td><Sw c="var(--text-muted)" /><b>R</b></td><td>Plan change cost. A driver change costs RM {P.reassign} for each parcel. A hub change costs RM {P.reassign * 2} for each parcel. This cost limits unnecessary changes.</td></tr>
      <tr><td><b>w1–w4</b></td><td>Priority multipliers. Current setting: <b>{w.label}</b>. w1 = {w.w1}, w2 = {w.w2}, w3 = {w.w3}, w4 = {w.w4}.</td></tr>
    </tbody></table>
    <h4>Plan comparison</h4>
    <p>The system compares each plan with Do nothing. OR-Tools calculates routes using D, C and R. The system adds G to calculate J.</p>
    <p>All plans must obey the hard rules. Ordinary recovery needs a score reduction of at least 1. A required request can change which plans are allowed.</p>
    <p>Compare J only under the same priority setting. Compare estimated costs across priority settings.</p>
    <p>Driver capacity limits each route. Large parcels use 2 units. Hub load compares parcel units with usable capacity.</p>
  </>;
}

export function PresetsInfo() {
  return <>
    <p>The priority setting changes how the system compares costs. It can change the recommended plan.</p>
    <table><thead><tr><th>Priority</th><th>w1 D</th><th>w2 C</th><th>w3 G</th><th>w4 R</th></tr></thead><tbody>
      {Object.values(PRESETS).map(r => <tr key={r.label}><td>{r.label}</td><td>{r.w1}</td><td>{r.w2}</td><td>{r.w3}</td><td>{r.w4}</td></tr>)}
    </tbody></table>
    <ul>
      <li><b>Balanced:</b> All multipliers are 1.</li>
      <li><b>Speed-first:</b> Delay costs use 2.5×. Change costs use 0.5×. The system can accept more changes to prevent delays.</li>
      <li><b>Cost-saver:</b> Distance costs use 2×. Change costs use 1.5×. Delay costs use 0.7×.</li>
    </ul>
    <p>J is a score. The cost estimate does not use these multipliers.</p>
  </>;
}

export function ColorsInfo() {
  return <>
    <p>The bar shows the four parts of J. A wider part contributes more to the score.</p>
    <table><tbody>
      <tr><td><Sw c="var(--warning)" />D · Delay</td><td>Penalty for late parcels and parcels with no service.</td></tr>
      <tr><td><Sw c="var(--info)" />C · Transport</td><td>Cost of driving and transfers between hubs.</td></tr>
      <tr><td><Sw c="var(--danger)" />G · Hub congestion</td><td>Penalty for parcels at a busy or closed hub.</td></tr>
      <tr><td><Sw c="var(--text-muted)" />R · Plan changes</td><td>Cost of driver and hub changes.</td></tr>
    </tbody></table>
    <p>These values include the priority multipliers. The estimated cost does not include the multipliers.</p>
    <p>On time counts deliveries within the promised time. Not served counts deliveries with no service. Changes counts driver and hub assignments.</p>
  </>;
}

export function BaselineInfo() {
  return <><p>Do nothing keeps the current plan. Existing delays and unavailable vehicles still affect deliveries.</p>
    <p>Other plans use this plan for comparison. Ordinary recovery needs a score reduction of at least 1.</p></>;
}

export function OptionInfo({ id }: { id: string }) {
  const content: Record<string, React.ReactNode> = {
    resequence: <><p>Re-sequence only changes the stop order for working drivers. Their parcels stay with them.</p><p>Parcels on a broken vehicle can move to another driver. This plan limits other driver changes.</p></>,
    reassign: <><p>Re-assign drivers can move parcels between available drivers. The system compares the delay and distance savings with the change cost.</p><p>Faster drivers can receive more stops. Some changes balance routes rather than respond directly to the incident.</p></>,
    hub: <><p>Redirect via another hub moves waiting parcels to an available hub. The system then calculates new driver routes.</p><p>This adds transfer distance and time. Each hub change costs RM {P.reassign * 2} for each parcel. Hub congestion can decrease.</p></>,
  };
  return <>{content[id] ?? null}</>;
}

export function RecommendInfo() {
  return <>
    <ol>
      <li>Select affected deliveries or ready requests.</li>
      <li>Check the dates, receiving times and vehicle availability.</li>
      <li>Compare the plans. Each plan must obey the hard rules. Collection travel is included when another vehicle holds a parcel.</li>
      <li>Select a plan.</li>
      <li>Approve the selected plan. The server must confirm the save before the system activates it.</li>
    </ol>
    <p>Selection does not approve a request. The AI explains calculated results. It does not select the plan.</p>
    <p>Saved approvals send updates to simulator inboxes. Test approval does not save a plan or send updates. SAP updates are simulated.</p>
  </>;
}

export function SolverInfo() {
  return <>
    <p>OR-Tools calculates driver routes and stop times.</p>
    <p>The fallback solver runs when OR-Tools cannot provide a plan. It must obey capacity limits, receiving times and collection order.</p>
    <p>The status shows why the fallback solver ran. A valid plan is not proof of the best possible route.</p>
  </>;
}

export function WriteBackInfo({ changes }: { changes: { id: string; text: string }[] }) {
  const example = changes[0];
  return <>
    <p>Approval saves the selected plan and request results. The system then activates the plan and sends simulator messages.</p>
    <p>SAP updates are simulated. The system does not send data to a real SAP system.</p>
    <p>A new driver assignment does not confirm parcel handover. The driver must confirm the physical handover separately.</p>
    <h4>Change details</h4>
    {example && <p><code>{example.id}: {example.text}</code></p>}
    <ul>
      <li><b>DLV-xxxxx:</b> The delivery ID.</li>
      <li><b>driver V-KLG-1 → V-KLG-3:</b> The vehicle assignment changes from V-KLG-1 to V-KLG-3. This does not confirm a physical handover.</li>
      <li><b>hub A → B:</b> The plan sends the parcel to a different hub.</li>
      <li><b>left unassigned:</b> This plan has no assigned vehicle for the parcel. Check the constraints and arrange another plan.</li>
    </ul>
    <p>The log records driver and hub changes. A stop order change alone does not create a log entry.</p>
    <p>A simulated update uses this format: <code>PATCH /sap/ewm/outbound-deliveries/DLV-48204 {"{ … }"} → 200 OK (mock)</code>.</p>
  </>;
}

export function FleetInfo() {
  return <>
    <h4>Delivery status</h4>
    <ul>
      <li><Sw c="var(--success)" /><b>On time:</b> The expected arrival is within the promised time.</li>
      <li><Sw c="var(--warning)" /><b>Delayed:</b> The expected arrival is after the promised time.</li>
      <li><Sw c="var(--danger)" /><b>Critical:</b> The parcel has no service, is more than 30 minutes late, or is a late priority-3 parcel.</li>
    </ul>
    <h4>Vehicle status</h4>
    <p>Active vehicles have deliveries. Idle vehicles have no deliveries. Delayed vehicles carry a delayed parcel. Down vehicles are unavailable.</p>
    <h4>Hub status</h4>
    <p>A hub is degraded at 75% load. It is critical at 90% load or when closed. Dashed orange lanes lead to a closed hub.</p>
    <h4>Capacity and map</h4>
    <p>Driver capacity limits each route. Hub load is parcel units divided by usable capacity. Floods and failures can reduce usable capacity.</p>
    <p>The hub list sorts by load. The vehicle list shows drivers, status and used capacity.</p>
    <p>Select a hub or vehicle to see map details. Lanes and Vehicles control map layers. Affected and All filter deliveries.</p>
    <h4>Test an incident</h4>
    <p>Select a breakdown, traffic or flood incident. Each category has 3 examples. Select again to use another example.</p>
    <p>Random incident also selects the category. Select Resolve on an affected delivery to compare plans.</p>
    <p>The fleet score J uses Balanced priority.</p>
  </>;
}

export function PolicyInfo() {
  return <>
    <p>A policy is a business rule. The AI converts the request into supported rules. The system checks and applies those rules.</p>
    <h4>Supported rules</h4>
    <ul>
      <li>Change the priority multipliers for delay, transport, congestion or plan changes.</li>
      <li>Increase the delay penalty for a parcel priority.</li>
      <li>Keep selected parcels with their original driver unless that vehicle is unavailable.</li>
      <li>Exclude vehicles or require a minimum driver speed for a priority.</li>
      <li>Limit driver load or the number of changes.</li>
      <li>Prevent transfers to another hub.</li>
    </ul>
    <p>Review the interpreted rule before activation. A preview does not activate it.</p>
    <p>A plan that breaks a rule cannot be approved. Temporary rules apply until you clear them.</p>
    <p>Without AI access, the offline parser supports only common requests.</p>
  </>;
}

export function TowerInfo() {
  return <>
    <p>Flow Bot answers fleet questions and prepares policy previews. Its tools read fleet data and calculate plans.</p>
    <ul>
      <li>Ask which deliveries are at risk.</li>
      <li>Ask why a delivery is late.</li>
      <li>Test an incident on a copy of the fleet.</li>
      <li>Compare plans with a temporary rule.</li>
    </ul>
    <p>A reply does not approve a route plan. Open Route optimizer to review and approve it.</p>
    <p>The system checks numbers in each reply. If a number fails the check, the system uses a standard summary.</p>
  </>;
}

export function CriticInfo() {
  return <>
    <p>The Critic agent checks the recommended plan before approval.</p>
    <p>Checks include broken rules, capacity limits, parcels with no service, many changes, small score reductions and fallback solver use.</p>
    <p>If AI is available, it explains the main risk. The system checks its numbers against the data.</p>
    <p>⛔ means blocked by policy. ⚠ means a risk needs review. ℹ means additional information.</p>
  </>;
}

export function AgentsInfo() {
  return <>
    <p>Each service has one task. The route engine calculates all scores.</p>
    <table><tbody>
      <tr><td><b>Policy agent</b></td><td>Converts a request into supported rules.</td></tr>
      <tr><td><b>Planner agent</b></td><td>Selects tools to answer a question.</td></tr>
      <tr><td><b>Solver agent</b></td><td>Calculates and compares route plans.</td></tr>
      <tr><td><b>Critic agent</b></td><td>Checks rules and explains risks.</td></tr>
      <tr><td><b>Recommender / Narrator</b></td><td>Explains checked results. Uses a standard summary if the numbers do not match.</td></tr>
      <tr><td><b>Comms agent</b></td><td>Reads customer and driver requests in English, Malay, Chinese or mixed languages. Saved approvals send updates to simulator inboxes.</td></tr>
    </tbody></table>
  </>;
}
