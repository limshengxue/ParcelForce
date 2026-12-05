import type { Weights } from "@/shared/types";
import { P, PRESETS } from "../engine/model";

const Sw = ({ c }: { c: string }) => <i className="swatch" style={{ background: c }} />;

export function FormulaInfo({ w }: { w: Weights & { label: string } }) {
  return (<>
    <p><code>J = w1·D + w2·C + w3·G + w4·R</code></p>
    <p>J is a <b>priority-weighted penalty score</b> for a plan. <b>Lower is better.</b> It is <i>not</i> money: the weights change how much each kind of cost hurts. The unweighted money amount is shown as <b>Real cost RM</b>.</p>
    <h4>What each symbol means</h4>
    <table><tbody>
      <tr><td><Sw c="var(--warning)" /><b>D</b></td><td><b>Expected SLA delay penalty.</b> For each parcel: minutes late versus its promised time × RM {P.latePerMin}/min × parcel priority (1–3), capped at RM {P.failureCap} × priority. A parcel that cannot be delivered (truck down, hub down, left unassigned) counts as the cap. ETAs already include traffic/flood slowdowns and driver speed.</td></tr>
      <tr><td><Sw c="var(--info)" /><b>C</b></td><td><b>Transportation cost.</b> Road km × RM {P.perKm}/km (road km = straight line × 1.3). Hub-to-hub transfer km is charged at half rate.</td></tr>
      <tr><td><Sw c="var(--danger)" /><b>G</b></td><td><b>Hub congestion penalty.</b> Only for parcels still waiting at a hub. RM {P.gPerParcel} per parcel × congestion, where hub load = (parcels on hand + redirected in − out) ÷ usable capacity: 0 below 70% load, 1 at 100%, and 3 if the hub is down (RM {P.gPerParcel * 3}). A flood cuts usable capacity, so load rises; redirecting parcels fills the backup hub, so its load and G rise too.</td></tr>
      <tr><td><Sw c="var(--text-muted)" /><b>R</b></td><td><b>Operational change cost.</b> The price of disrupting the plan: RM {P.reassign} per parcel moved to a different driver, RM {P.reassign * 2} per parcel moved to a different hub. It stops the solver reshuffling everything for tiny gains.</td></tr>
      <tr><td><b>w1–w4</b></td><td>Weights set by the priority preset. Active preset <b>{w.label}</b>: w1 = {w.w1}, w2 = {w.w2}, w3 = {w.w3}, w4 = {w.w4}.</td></tr>
    </tbody></table>
    <h4>How J is used to find the best fix</h4>
    <ol>
      <li><b>Baseline:</b> the agent scores “Do nothing” with the same formula.</li>
      <li><b>OR-Tools</b> builds driver assignments and stop orders that minimise the weighted D, C and R parts (late parcels, distance, driver changes).</li>
      <li>The <b>agent</b> adds G, which depends on which hub a parcel goes through, and scores every option with the full J.</li>
      <li>The option with the lowest J is recommended, but only if it beats “Do nothing” by at least RM 1.</li>
    </ol>
    <h4>Reading the numbers</h4>
    <ul>
      <li>Compare options <b>within one preset</b>. Switching preset re-scores the same reality with different weights, so J (and “saves”) change even though nothing in the real world did.</li>
      <li><b>Capacity:</b> every driver has a parcel capacity per route (a hard limit in the solver; bulky parcels take 2 units) and every hub has a parcel capacity that defines its load. Cards show the peak driver and hub load of each plan.</li>
      <li>For actual money, use <b>Real cost RM</b> (D + C + G + R with all weights = 1).</li>
    </ul>
  </>);
}

export function PresetsInfo() {
  const rows = Object.values(PRESETS);
  return (<>
    <p>A preset is a <b>dispatcher policy</b>: it sets how much each cost type hurts. The real world (parcels, delays, distances) stays the same. The preset changes which plan the solver builds, how options are ranked, and the scale of J.</p>
    <table><thead><tr><th>Preset</th><th>w1 D</th><th>w2 C</th><th>w3 G</th><th>w4 R</th></tr></thead><tbody>
      {rows.map((r) => <tr key={r.label}><td><b>{r.label}</b></td><td>{r.w1}</td><td>{r.w2}</td><td>{r.w3}</td><td>{r.w4}</td></tr>)}
    </tbody></table>
    <ul>
      <li><b>Balanced:</b> every cost counts at face value.</li>
      <li><b>Speed-first:</b> lateness hurts 2.5× and reshuffling only half as much. The solver will accept extra driver changes or km to keep deliveries on time.</li>
      <li><b>Cost-saver:</b> distance hurts 2× and driver changes 1.5×, while lateness hurts less (0.7×). The solver avoids detours and reshuffling unless clearly worth it.</li>
    </ul>
    <p>Why a “Cost-saver” J can look <i>bigger</i> than a Speed-first J: it multiplies the remaining terms by larger weights. If nothing is late, Speed-first’s extra weight on D multiplies zero and has no effect. J is a score, not money, so compare the <b>Real cost RM</b> line across presets.</p>
  </>);
}

export function ColorsInfo() {
  return (<>
    <p>The bar splits the option’s <b>weighted J</b> into its four parts. A wider segment means that cost type contributes more to the score.</p>
    <table><tbody>
      <tr><td><Sw c="var(--warning)" /><b>D · SLA delay</b></td><td>Penalty for parcels arriving after their promised time, or not at all.</td></tr>
      <tr><td><Sw c="var(--info)" /><b>C · Transport</b></td><td>Driving distance cost (plus hub-to-hub transfer).</td></tr>
      <tr><td><Sw c="var(--danger)" /><b>G · Hub congestion</b></td><td>Penalty for parcels held at a busy or offline hub.</td></tr>
      <tr><td><Sw c="var(--text-muted)" /><b>R · Change cost</b></td><td>Price of moving parcels to other drivers or hubs.</td></tr>
    </tbody></table>
    <p>The numbers under the bar (D, C, G, R) are the weighted values from the active preset. The card also shows <b>on time</b> (parcels arriving within promise), <b>failed</b> (stranded or unassigned) and <b>changes</b> (parcels whose driver or hub changed).</p>
    <p>“Saves RM x” is the drop in J versus “Do nothing” under the same preset.</p>
  </>);
}

export function BaselineInfo() {
  return (<><p><b>Do nothing</b> is the baseline: the cost if the current plan continues while the incident plays out (stranded parcels fail, slowed routes run late).</p>
    <p>Every other option is judged against it. If nothing beats it by at least RM 1, the agent recommends holding and monitoring.</p></>);
}

export function OptionInfo({ id }: { id: string }) {
  const t: Record<string, React.ReactNode> = {
    resequence: <><p><b>Re-sequence only</b> keeps working drivers on their own parcels and only changes the stop order. If a truck is down, its parcels are the only ones that move to other drivers.</p><p>Lowest disruption (smallest R), but it cannot use spare capacity of other drivers or hubs.</p></>,
    reassign: <><p><b>Re-assign drivers</b> lets OR-Tools move parcels between available drivers, including working ones, when the saving in lateness or distance is bigger than the change cost R. Faster drivers can absorb more stops.</p><p>Moves for balance (a working driver’s parcel handed to another) are optional choices of the solver, not forced by the incident.</p></>,
    hub: <><p><b>Redirect via another hub</b> sends parcels still waiting at a down or congested hub to a nearby healthy hub (adds transfer km and a delay before pickup), then re-plans drivers.</p><p>It lowers G, but costs transfer time and a larger change cost (R = RM {P.reassign * 2} per parcel).</p></>,
  };
  return <>{t[id] ?? null}</>;
}

export function RecommendInfo() {
  return (<>
    <ol>
      <li>Select affected deliveries or ready customer and driver requests. Review their exact dates, receiving windows, and availability constraints.</li>
      <li>“Do nothing” is scored as the baseline. Selecting a request does not accept it or change the active plan.</li>
      <li>OR-Tools generates candidate fixes, including collection travel where parcels must be picked up from another truck.</li>
      <li>Every option uses the same J. Hard rules and receiving windows cannot be traded for a lower score. In ordinary incident recovery the recommendation must save at least RM 1; an approved customer reschedule can have a different cost.</li>
      <li>A dispatcher approves the exact reviewed option. Only a confirmed save activates it and delivers customer updates and driver instructions to the simulator inboxes. SAP write-back remains mocked.</li>
    </ol>
    <p>The explanation text is phrased from the numbers on the cards, by an LLM if one is configured (the label under it names the model) or by a template otherwise. The LLM never picks the option; the solver and J do.</p>
  </>);
}

export function SolverInfo() {
  return (<>
    <p><b>OR-Tools</b> means the Python optimizer service (Google OR-Tools, a vehicle routing solver with time windows) built the plans.</p>
    <p><b>Fallback solver</b> means the optimizer service or its bounded search could not provide a plan, so a simpler greedy solver was used. It must still enforce capacity, hard receiving windows, and collection-before-delivery constraints. The reason is shown in the badge; a feasible result is not a guarantee of the global best route.</p>
  </>);
}

export function WriteBackInfo({ changes }: { changes: { id: string; text: string }[] }) {
  const ex = changes[0];
  return (<>
    <p>Approval saves the reviewed plan and its request outcomes before activating the shared state and delivering simulator notices. The <b>differences</b> are also logged as SAP updates. SAP integration remains a <b>mock</b>: nothing is sent to a real SAP system. A new assignment does not confirm a physical parcel handover.</p>
    <h4>How to read a line</h4>
    {ex && <p><code>{ex.id}: {ex.text}</code></p>}
    <ul>
      <li><b>DLV-xxxxx</b> is the delivery ID (the outbound delivery in SAP EWM).</li>
      <li><b>driver V-KLG-1 → V-KLG-3</b> means the delivery is taken off the first truck/driver and assigned to the second. Typical reason: V-KLG-1 is down.</li>
      <li><b>hub A → B</b> means the parcel is redirected to another hub.</li>
      <li><b>left unassigned</b> means no driver could take it in time; it needs manual handling.</li>
    </ul>
    <p>In the log, each change becomes a call like <code>PATCH /sap/ewm/outbound-deliveries/DLV-48204 {"{ … }"} → 200 OK (mock)</code>.</p>
    <p>Only ownership changes are listed. Re-ordering stops within the same driver changes the route but is not a separate line.</p>
  </>);
}

export function FleetInfo() {
  return (<>
    <h4>Delivery colours</h4>
    <ul>
      <li><Sw c="var(--success)" /><b>On time</b>: projected ETA is within the promised time.</li>
      <li><Sw c="var(--warning)" /><b>Delayed</b>: projected ETA is after the promise.</li>
      <li><Sw c="var(--danger)" /><b>Critical</b>: stranded (truck or hub down), more than 30 minutes late, or a priority-3 parcel that is late.</li>
    </ul>
    <h4>Vehicles</h4>
    <ul><li><Sw c="var(--success)" />Active · <Sw c="var(--text-muted)" />Idle · <Sw c="var(--warning)" />Delayed (carrying a delayed parcel) · <Sw c="var(--danger)" />Down</li></ul>
    <h4>Hubs</h4>
    <ul><li><Sw c="var(--success)" />Normal · <Sw c="var(--warning)" />Degraded (75%+ load) · <Sw c="var(--danger)" />Critical (90%+ load or down). Dashed orange lanes lead to a hub that is down.</li></ul>
    <h4>Capacity</h4>
    <p>Drivers have a parcel capacity per route; hubs have a parcel capacity that defines their load (parcels on hand ÷ capacity). Hub list shows all hubs sorted by load. Vehicle list shows drivers, status and used/total parcels. Select a hub or vehicle for map details. A flood or hub failure reduces usable capacity.</p>
    <p>Lanes and Vehicles control map layers only. Hub list and Vehicle list switch the list below them. Affected and All filter only the Deliveries list.</p>
    <h4>Simulate incident</h4>
    <p>One-click demo events: truck breakdown, traffic jam, flood, hub breakdown. Each category has 3 variants in the incident table (different trucks, areas or hubs); a click picks one at random, and clicking again rolls a different one. <b>Random incident</b> also picks the category. The table lives in <code>src/config/simulation.ts</code>.</p><p>Statuses update immediately; press <b>Resolve</b> on an affected delivery to see fixes.</p>
    <p>The KPI “J” is the current plan’s score under the Balanced preset.</p>
  </>);
}

export function PolicyInfo() {
  return (<>
    <p>A <b>policy</b> is a business rule written in plain language. The <b>Policy agent</b> (an LLM) turns it into a small set of structured rules, and a validator throws away anything outside the allowed list. The formula-based optimizer then <b>enforces</b> the rules, so the LLM never routes anything itself.</p>
    <h4>What a rule can do</h4>
    <ul>
      <li><b>Change the weights</b> (D, C, G, R), for example “speed matters more”.</li>
      <li><b>Raise the delay cost of a priority</b>, for example priority-3 late penalty ×3.</li>
      <li><b>Forbid moves</b> of certain parcels to another driver (unless their driver is down).</li>
      <li><b>Exclude drivers</b>, or allow a priority only on fast drivers.</li>
      <li><b>Cap driver load</b>, cap the number of changes, or forbid hub redirects.</li>
    </ul>
    <h4>Safety</h4>
    <ul>
      <li>The panel shows <b>“Understood as”</b> in plain English; nothing applies until you activate it.</li>
      <li>Options that still break a rule are marked <b>Rejected by policy</b> and are never recommended or approvable.</li>
      <li><b>One-off requests</b> on the Route optimizer page use the same path but are temporary.</li>
      <li>Without an LLM key, an offline parser handles common phrasings only.</li>
    </ul>
  </>);
}
export function TowerInfo() {
  return (<>
    <p><b>Ask the tower</b> is a conversation with the agent crew. A <b>Planner agent</b> picks read-only tools, the tools run on your real fleet data and the OR-Tools optimizer, and a <b>Narrator agent</b> explains the results.</p>
    <ul>
      <li><b>Questions:</b> “Which priority-3 parcels are at risk?”, “Why is DLV-48203 late?”</li>
      <li><b>What-if:</b> “What if the Klang hub goes offline?” simulates the incident on a <i>copy</i> of the fleet and compares fixes. Nothing changes.</li>
      <li><b>Special requests:</b> “Resolve all affected but don't use V-KLG-3” runs the optimizer with a one-off constraint.</li>
    </ul>
    <p>The tower cannot approve or apply anything. A button can hand a result to the Route optimizer, where a human approves. The narration is rejected and replaced by a plain summary if it contains numbers that are not in the tool results.</p>
  </>);
}
export function CriticInfo() {
  return (<>
    <p>The <b>Critic agent</b> reviews the recommendation before you approve it.</p>
    <ul>
      <li><b>Rule checks (always on):</b> policy breaches, drivers or hubs near full, unserved parcels, high-disruption plans, marginal savings, fallback solver.</li>
      <li><b>LLM review (if configured):</b> one or two sentences on the biggest risk to verify. Its numbers are checked against the data.</li>
    </ul>
    <p>⛔ means an option was rejected by a policy, ⚠ is a risk worth a look, ℹ is context.</p>
  </>);
}
export function AgentsInfo() {
  return (<>
    <p>Parcel-Force uses a small crew of agents. Each has one job, and the maths stays deterministic.</p>
    <table><tbody>
      <tr><td><b><span aria-hidden="true">📜 </span>Policy agent</b></td><td>LLM compiles plain-language rules into validated constraints.</td></tr>
      <tr><td><b><span aria-hidden="true">🧭 </span>Planner agent</b></td><td>LLM chooses read-only tools to answer a question.</td></tr>
      <tr><td><b><span aria-hidden="true">🧮 </span>Solver agent</b></td><td>Formula + OR-Tools build and score the plans (no LLM).</td></tr>
      <tr><td><b><span aria-hidden="true">🛡️ </span>Critic agent</b></td><td>Rule checks plus an LLM risk review.</td></tr>
      <tr><td><b><span aria-hidden="true">💡 </span>Recommender / Narrator</b></td><td>LLM explains results; numbers must match the data or a template is used.</td></tr>
      <tr><td><b><span aria-hidden="true">✉️ </span>Comms agent</b></td><td>Interprets customer and driver replies in English, Malay, Chinese, or mixed language. Validated requests feed recovery planning; saved approvals deliver grounded customer updates and versioned driver instructions to simulator inboxes.</td></tr>
    </tbody></table>
  </>);
}
