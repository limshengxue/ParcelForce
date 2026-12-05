import assert from "node:assert/strict";
import { test } from "node:test";
import { buildProblem, greedy } from "../src/modules/routing/engine/solver";
import type { SolverOut } from "../src/modules/routing/engine/solver";
import { effective, evaluate, PRESETS } from "../src/modules/routing/engine/model";
import { fleet, incident } from "./support/demo-fixtures";

function routeChoices(ids: string[]): string[][] {
  return [[], ...ids.flatMap((id, i) => routeChoices(ids.filter((_, j) => i !== j)).map((tail) => [id, ...tail]))];
}

for (const offset of [10, 0]) test(`OR-Tools exact encounter objective with ${offset ? "feasible delivery margins" : "economic delivery drops"}`, async () => {
  const base = fleet();
  base.vehicles = base.vehicles.slice(0, 1); base.deliveries = base.deliveries.slice(0, 3); base.plan = { V1: ["D1", "D2", "D3"] };
  base.deliveries.forEach((d, i) => { d.promiseEnd = (i === 2 ? 628 : 625) + offset; });
  base.incidents = [incident("start", 20), incident("later", 15, 0.04)];
  const eff = effective(base), problem = buildProblem(base, eff, eff.vehicles, base.deliveries, PRESETS.balanced, true);
  // Exercise the real optimizer HTTP boundary without including Python process startup in the test deadline.
  const url = process.env.DEMO_TEST_OPTIMIZER_URL ?? "http://127.0.0.1:55441";
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname), "Optimizer tests must stay on loopback");
  const response = await fetch(`${url}/optimize`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(problem), signal: AbortSignal.timeout(8000) });
  assert.equal(response.status, 200);
  const solved: SolverOut & { solver?: string } = await response.json();
  assert.notEqual(solved.solver, "fallback", "Tiny CP-SAT case must produce an actual incumbent");
  if (offset) assert.equal(solved.dropped.length, 0);
  const plan = { V1: solved.routes[0].map((i) => base.deliveries[i].id) };
  const actual = evaluate(base, eff, plan, PRESETS.balanced).total;
  const optimum = Math.min(...routeChoices(base.plan.V1).map((route) => evaluate(base, eff, { V1: route }, PRESETS.balanced).total));
  assert.ok(actual <= optimum + 1, `Returned route cost ${actual} disagrees with exact full/partial-route optimum ${optimum}`);
  if (offset) assert.equal(plan.V1[0], "D2", "The two reports must combine on the first trip rather than add on separate trips");
  const fallback = greedy(problem);
  const fallbackPlan = { V1: fallback.routes[0].map((i) => base.deliveries[i].id) };
  if (offset) {
    assert.equal(fallback.dropped.length, 0);
    assert.ok(evaluate(base, eff, fallbackPlan, PRESETS.balanced).perDelivery.D3.eta !== null);
  }
});
