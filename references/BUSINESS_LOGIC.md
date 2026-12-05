# Business logic, formula and scenario results

The scenario and preset tables preserve historical measurements on the seeded demo data (60 deliveries, 15 drivers, 10 hubs) with the OR-Tools service running and the **Balanced** preset unless stated. The solver is a heuristic with a 2-second limit, so a re-run can differ slightly. Every constant lives in `src/config/simulation.ts`.

## 1. The decision in one sentence

Rank eligible options by J. When **Do nothing** is eligible, a change needs at least one J point of savings. When the baseline is ineligible, recommend the lowest-J eligible option without applying the savings threshold. If all options are ineligible, there is no recommendation. See [option generation and ranking](../src/modules/routing/engine/options.ts).

## 2. The formula

```
J = w1·D + w2·C + w3·G + w4·R          (lower is better)
```

| Term | Meaning | Calculation (RM) | Intuition |
|---|---|---|---|
| **D** | Expected SLA delay penalty | `min(minutes_late × 2, 60) × priority` per parcel. A stranded or unserved parcel counts as the cap, `60 × priority`. Priority is 1 (standard) to 3 (premium). | Lateness only matters against the promised time, and premium parcels hurt more. |
| **C** | Transportation cost | `road_km × 0.8`. Hub-to-hub transfer km are charged at half rate. Road km = straight-line km × 1.3. | Fuel and driver time. |
| **G** | Hub congestion penalty | `10 × congestion` per parcel still waiting at a hub. Congestion = 0 below 70% load, 1 at 100%, capped at 2; 3 if the hub is down. | Busy or offline hubs delay and risk parcels. |
| **R** | Operational change cost | `8` per parcel moved to another driver, `16` per parcel moved to another hub. | Disruption has a price; it stops the solver reshuffling everything for tiny gains. |
| **w1..w4** | Weights | Set by the dispatcher preset (and policies) | Priorities, not money. |

**"Expected" delay.** ETAs already include slowdowns from traffic and flood zones and each driver's speed, so D is the delay we expect given what is happening now.

### J is a score, not money

The weights scale each term, so **J cannot be compared across presets**. The unweighted sum `D + C + G + R` is shown on each card as **Real cost RM** and *is* comparable. "Saves" is always measured against "Do nothing" under the same preset.

### Presets

| Preset | w1 (D) | w2 (C) | w3 (G) | w4 (R) | Dispatcher's intent |
|---|---|---|---|---|---|
| Balanced | 1 | 1 | 1 | 1 | Everything counts at face value |
| Speed-first | 2.5 | 1 | 1 | 0.5 | Protect SLAs; reshuffling is acceptable |
| Cost-saver | 0.7 | 2 | 1 | 1.5 | Avoid detours and reshuffling unless clearly worth it |

A preset does not change reality. It changes what the optimizer searches for, how options are ranked, and the scale of J. If no parcel is late, the extra weight on D multiplies zero and has no effect.

## 3. The four options

| Option | What it does | Strength | Cannot do |
|---|---|---|---|
| **Do nothing** | Keeps the plan; the incident plays out. It is the baseline for every comparison. | None | Rescue stranded parcels |
| **Re-sequence** | Working drivers keep their own parcels. Only the broken truck's parcels are redistributed. Stop order is optimized. | Lowest disruption (smallest R) | Beat a jam or a flood; use spare capacity of other drivers |
| **Re-assign** | OR-Tools may also move parcels between working drivers (for example to a faster driver) when the saving is larger than the change cost R. | Best for jams, floods and breakdowns | Help parcels stuck at an offline hub |
| **Hub redirect** | Moves parcels waiting at a down or congested hub to a nearby healthy hub (adds transfer time and cost), then re-plans drivers. | The only fix for a hub outage | Free: moving parcels between hubs costs RM 16 each plus transfer |

A hub redirect is only offered when a target's hub is down or at 75% load or more, a backup hub is within 80 km, below 85% load, and would stay at or below 100% load after receiving the parcels.

## 4. Constraints and time model

- **Driver capacity (hard):** 6 parcel units for a Ford Transit, 8 for an Isuzu NPR. Every 7th parcel is bulky (2 units). Policies can lower the usable share.
- **Hub capacity:** 12 to 30 parcels per hub. **Hub load = parcels on hand + parcels redirected in − out, divided by usable capacity.** Redirecting parcels fills the backup hub, so its G rises. A flood cuts usable capacity (to 50% to 58%), so the same parcels give a higher load.
- **Travel time:** 30 km/h × driver speed factor (fast drivers 1.3×), multiplied by the zone factor of any traffic (2.0 to 2.5×) or flood (3.0 to 3.5×) zone the leg touches.
- **Promise times:** free-flow ETA plus 45 minutes (20 minutes for priority-3 parcels). The shared simulation starts at 10:00 Malaysia time and can advance from Demo Tools.
- **Statuses:** *delayed* = projected ETA after the promise; *critical* = stranded, more than 30 minutes late, or a priority-3 parcel that is late. Hubs: amber at 75% load, red at 90% or when down.

### Dated recovery and custody

Approved receiving windows constrain the plan. Future parcels enter the dated dispatch queue without an ETA. Driver acknowledgement records receipt of instructions. Physical return, collection and handover tasks require separate confirmation before custody changes. Collection travel contributes to route timing. An approved repair estimate can make a driver available as the clock advances. Route changes still require approval. See [recovery planning](../src/modules/recovery/planning.ts).

Live TomTom reports contribute numeric delay estimates where simulated trip endpoints intersect the buffered report area. Provider geometry and directions are map previews. Scoring uses simulated distance and time. See [incident impact](../src/modules/incidents/impact.ts).

## 5. Historical scenario results (12 incident rows)

Each category has three variants; clicking an incident rolls one at random.

| ID | Incident | Affected (critical / delayed) | Do nothing | Re-sequence | Re-assign | Hub redirect | Recommended | J saved | On time before → after | Still failed |
|---|---|---|---|---|---|---|---|---|---|---|
| BRK-1 | Truck V-KLG-1 broke down on the Federal Highway (Shah Alam) | 4 (4 / 0) | 446 | 209 | 192 | 299 | **Re-assign drivers** | 253 | 16/20 → 20/20 | 0 |
| BRK-2 | Truck V-PNG-1 engine failure near the Penang Bridge | 4 (4 / 0) | 399 | 224 | 224 | – | **Re-sequence only** | 176 | 4/8 → 5/8 | 3 |
| BRK-3 | Truck V-JHB-1 broke down on the Skudai Highway (Johor Bahru) | 4 (4 / 0) | 462 | 234 | 234 | – | **Re-sequence only** | 228 | 4/8 → 5/8 | 3 |
| TRF-1 | Heavy traffic on the Federal Highway around Shah Alam | 9 (5 / 4) | 928 | 717 | 202 | 322 | **Re-assign drivers** | 726 | 11/20 → 20/20 | 0 |
| TRF-2 | Rush-hour jam around the Penang Bridge | 3 (3 / 0) | 303 | 210 | 109 | – | **Re-assign drivers** | 195 | 5/8 → 7/8 | 0 |
| TRF-3 | Causeway and Tebrau Highway congestion in Johor Bahru | 6 (4 / 2) | 532 | 192 | 167 | – | **Re-assign drivers** | 365 | 2/8 → 6/8 | 2 |
| FLD-1 | Flash flood in Klang, hub access road under water | 16 (9 / 7) | 1445 | 1190 | 612 | 924 | **Re-assign drivers** | 833 | 8/24 → 15/24 | 3 |
| FLD-2 | Flash flood around Bayan Lepas (Penang) | 6 (5 / 1) | 753 | 472 | 431 | – | **Re-assign drivers** | 322 | 2/8 → 3/8 | 4 |
| FLD-3 | Flash flood around Kuantan, hub backing up | 4 (4 / 0) | 295 | 207 | 207 | – | **Re-sequence only** | 88 | 0/4 → 3/4 | 1 |
| HUB-1 | SPX Shah Alam Mega Hub offline (power failure) | 6 (6 / 0) | 750 | 753 | 753 | 283 | **Redirect via SPX Klang Hub** | 467 | 14/20 → 20/20 | 0 |
| HUB-2 | SPX Klang Hub offline (sorting system outage) | 4 (4 / 0) | 499 | 499 | 499 | 314 | **Redirect via SPX Shah Alam Mega Hub** | 185 | 16/20 → 20/20 | 0 |
| HUB-3 | SPX Seremban Hub offline (evacuation) | 2 (2 / 0) | 314 | 314 | 314 | 268 | **Redirect via SPX Shah Alam Mega Hub** | 46 | 14/16 → 16/16 | 0 |

"–" means a hub redirect was not offered (no stuck hub, or no suitable backup hub). Values are J on the Balanced scale (equal to Real cost RM under Balanced).

### What the results teach

| Pattern | Examples | Why |
|---|---|---|
| **Truck breakdown: drivers fix it** | BRK-1 | The broken truck's parcels are stranded, which is the maximum D. Giving them to other drivers fixes D at a small R. |
| **One backup driver: capacity binds** | BRK-2, BRK-3 | Only one other driver exists at the hub and is already near capacity, so re-sequence and re-assign tie and 3 parcels stay unserved. Outside help (extra driver or a hub redirect) would be needed. |
| **Jams need re-assignment** | TRF-1, TRF-2, TRF-3 | The same drivers on the same slow roads cannot catch up. Moving work to drivers outside the jam cuts D. |
| **Floods hurt twice** | FLD-1, FLD-2 | Roads are slower *and* hub capacity shrinks. Re-assign helps most. Redirecting is worse when the backup hub is close to the flood. |
| **Single-driver hubs** | FLD-3 | With one driver, re-sequencing is the only lever. |
| **Hub outages need a network view** | HUB-1, HUB-2, HUB-3 | Parcels waiting at an offline hub cannot move however drivers are arranged. Only redirecting them works. |

### Worked example 1: truck breakdown (BRK-1, Balanced)

Truck V-KLG-1 breaks down; its four parcels are stranded.

| Option | D | C | G | R | **J** | On time | Failed | Changes | Peak driver load |
|---|---|---|---|---|---|---|---|---|---|
| Do nothing | 300.0 | 132.4 | 13.3 | 0 | **445.8** | 16/20 | 4 | 0 | 67% |
| Re-sequence | 15.9 | 141.0 | 20.0 | 32.0 | **208.9** | 19/20 | 0 | 4 | 100% |
| Re-assign | 0.0 | 140.4 | 20.0 | 32.0 | **192.4** | 20/20 | 0 | 4 | 100% |
| Hub redirect | 0.0 | 122.7 | 16.7 | 160.0 | **299.4** | 20/20 | 0 | 9 | 100% |

- **Do nothing:** D = 300 because four stranded parcels each count at the RM 60 cap, weighted by priority.
- **Re-sequence:** the four parcels go to the other two drivers, so R = 4 × RM 8 = 32. One parcel is slightly late (D 15.9).
- **Re-assign (recommended):** the same four moves, but the solver finds an arrangement with no late parcel, so J is the lowest at 192.4. It saves 253 against doing nothing.
- **Hub redirect:** also gets everything on time, but moves nine parcels including across hubs (RM 16 each), so R = 160. Cheap driver moves are enough here.
- **The Critic's warning:** peak driver load is 100%, so the plan has no slack if another delay hits.

### Worked example 2: hub outage (HUB-1, Balanced)

Shah Alam Mega Hub goes offline. Six parcels waiting there cannot be dispatched.

| Option | D | C | G | R | **J** | On time | Failed | Changes |
|---|---|---|---|---|---|---|---|---|
| Do nothing | 660.0 | 90.4 | 0 | 0 | **750.4** | 14/20 | 6 | 0 |
| Re-sequence | 660.0 | 93.2 | 0 | 0 | **753.2** | 14/20 | 6 | 0 |
| Re-assign | 660.0 | 93.2 | 0 | 0 | **753.2** | 14/20 | 6 | 1 |
| Hub redirect | 0.0 | 130.3 | 16.7 | 136.0 | **283.0** | 20/20 | 0 | 7 |

- Re-sequencing and re-assigning cannot help: D stays at 660 because the parcels are stuck, and J is marginally *worse* than doing nothing.
- The hub redirect pays extra C (transfer), some G (the backup hub is now at 75% load) and R, but removes all of D. It saves 467, taking on-time from 14/20 to 20/20.

### Worked example 3: traffic jam (TRF-1) and a caution about re-sequence

Re-assign cuts J from 927.6 to 202.0 and gets all 20 parcels on time, with 12 changes and peak driver load 75%. Re-sequence shows J = 716.5, lower than doing nothing, but only because the solver **gave up on 8 parcels** (failed = 8), so it drives less. The model treats a parcel later than about 30 minutes the same as a failed one (the D cap), so abandoning a hopeless parcel can look cheaper than delivering it late. It is not recommended, and the Critic and the "failed" count make this visible. See the limitation in section 9.

## 6. How presets change outcomes (measured)

| Incident | Preset | Recommended | Real cost (RM) | On time | Failed | Changes | Do nothing J (that preset's scale) |
|---|---|---|---|---|---|---|---|
| BRK-1 | Balanced | Re-assign | 192 | 20/20 | 0 | 4 | 446 |
| BRK-1 | Speed-first | Re-assign | 202 | 20/20 | 0 | 8 | 896 |
| BRK-1 | Cost-saver | Re-sequence | 192 | 20/20 | 0 | 4 | 488 |
| TRF-1 | Balanced | Re-assign | 202 | 20/20 | 0 | 12 | 928 |
| TRF-1 | Speed-first | Re-assign | 194 | 18/20 | 0 | 11 | 2048 |
| TRF-1 | Cost-saver | Re-assign | 217 | 17/20 | 1 | 8 | 864 |
| HUB-1 | Balanced | Hub redirect | 283 | 20/20 | 0 | 7 | 750 |
| HUB-1 | Speed-first | Hub redirect | 302 | 20/20 | 0 | 12 | 1740 |
| HUB-1 | Cost-saver | Hub redirect | 284 | 20/20 | 0 | 8 | 643 |
| FLD-1 | Balanced | Re-assign | 612 | 15/24 | 3 | 14 | 1445 |
| FLD-1 | Speed-first | Re-assign | 612 | 16/24 | 3 | 15 | 3253 |
| FLD-1 | Cost-saver | Re-assign | 658 | 15/24 | 4 | 13 | 1278 |

Reading this table:

- **Compare the Real cost, on-time and Changes columns**, not J. The J in the last column is on each preset's own scale (that is why Speed-first shows larger numbers).
- Presets mostly agree on *which* option wins (the type of problem decides that); they differ in how much reshuffling they accept. In BRK-1, Cost-saver prefers the lower-disruption re-sequence (4 changes) while Speed-first makes 8 changes.
- Speed-first is meant to favour on-time parcels, but the solver is a 2-second heuristic: in TRF-1 it finished with 18/20 on time while Balanced reached 20/20. Treat per-run differences between presets as indicative, not guaranteed.

## 7. Policies (plain-language rules) and their measured effect

A **policy** is a rule written in plain language. The Policy agent compiles it into one or more of these validated rule types, and the formula engine enforces them:

| Rule type | Effect |
|---|---|
| `weight` | Multiplies D, C, G or R |
| `priority_boost` | Late or failed parcels of a priority cost more |
| `forbid_move` | Parcels stay with their driver unless that driver is down |
| `exclude_vehicle` | A driver takes no parcels |
| `min_speed_for_priority` | A priority only goes to fast drivers |
| `max_driver_load` | Fills drivers to at most a share of capacity |
| `forbid_hub_redirect` | Removes the hub-redirect option |
| `max_moves` | Caps parcels that may change driver or hub |

Measured effects:

| Rule (plain English) | Incident | Result |
|---|---|---|
| "Do not use V-KLG-3 today" | BRK-1 | Re-sequence and re-assign become worse (J 510), because the excluded driver's own parcels also need homes and capacity runs out. **Hub redirect (J 383) is recommended** against 446 for doing nothing. |
| "At most 2 parcels may change driver or hub" | BRK-1 | Every fix needs 4 or more changes, so all three are **rejected by policy** and the recommendation is **Do nothing**. A hard cap can force inaction; the panel shows why. |
| "Late or failed priority-3 parcels cost ×3" | BRK-1 | No change: none of the late parcels are priority-3, so the multiplier has nothing to multiply. |
| "Fill drivers to at most 80% of capacity" | TRF-1 | No change: the recommended plan already peaks at 75%. |
| "No hub redirects" | HUB-1 | The only working fix is removed; **Do nothing** is recommended (J 692 against 694 for the alternatives). Note the baseline differs from the unconstrained 750 because the scope now excludes the backup hub's parcels. |

Policy input is interpreted with native structured output and compiled against supported capabilities. Unresolved, unsupported or malformed clauses block activation of the entire policy. Ineligible route options cannot be approved.

## 8. Reading the results: FAQ

- **Why does "Do nothing" show a different J for each preset?** Same situation, different weights. Use Real cost RM to compare.
- **Why can a fix have failed parcels?** Capacity or time makes some parcels undeliverable; they are counted at the D cap and need manual handling.
- **Why is re-assign sometimes the same as re-sequence?** When the incident forces the same moves (a broken truck) and no optional rebalancing pays off.
- **Why is a hub redirect more expensive than a driver move?** It adds transfer km (half rate), RM 16 per parcel, and fills the backup hub (G).
- **What stops the AI from doing something unsafe?** Policy validation, policy-rejected options, a read-only Ask-the-tower, number checks on LLM text, human approval and an audit trail.

## 9. Modeling limitations (known)

1. **Failure versus lateness.** A very late parcel is capped at the same D as a failed one, so the solver may abandon a parcel it cannot deliver on time. Making the failure penalty larger than the lateness cap would fix this.
2. **Heuristic solver.** OR-Tools runs for 2 seconds per option: near-optimal, not provably optimal.
3. **Simplified geography.** Straight-line distance × 1.3, one average speed, no real road network or time-dependent traffic.
4. **Static incident window.** The seeded scenarios use active incidents at the initial clock. Dated recovery also supports approved availability estimates and delivery windows.
5. **Simulation units.** Capacities and cost rates are assumptions chosen to make effects visible.
6. **Scope effects.** The set of parcels scored depends on the scope (hubs of the affected parcels, and the backup hub if one is offered), so "Do nothing" J can differ slightly between runs with different options.
