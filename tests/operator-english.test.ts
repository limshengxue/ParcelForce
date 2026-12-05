import assert from "node:assert/strict";
import { test } from "node:test";
import { explain } from "../src/modules/routing/engine/explain";
import type { Option } from "../src/shared/types";

test("operator fallback separates estimated money from the weighted priority score", async () => {
  const key = process.env.LLM_API_KEY, routerKey = process.env.OPENROUTER_API_KEY;
  delete process.env.LLM_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  try {
    const current: Option = {
      id: "none", title: "Do nothing", note: "", deliveries: [], plan: {}, changes: [], savings: 0,
      score: { D: 300, C: 0, G: 0, R: 0, total: 300, raw: 200, onTime: 1, failed: 3, n: 4, peakDriver: 0, peakHub: 0, perDelivery: {} },
    };
    const next: Option = { ...current, id: "reassign", title: "Re-assign drivers", savings: -600,
      changes: [{ id: "DLV-1", text: "driver V1 → V2" }],
      score: { ...current.score, total: 900, raw: 150, onTime: 3, failed: 1 },
    };
    const result = await explain([current, next], next.id, []);
    assert.equal(result.source, "template");
    assert.match(result.text, /Estimated cost: RM 150\./);
    assert.match(result.text, /Current plan cost: RM 200\./);
    assert.doesNotMatch(result.text, /RM 900|RM 600|saves RM|adds RM/);
    assert.match(result.text, /Deliveries not served: 1\./);
    assert.match(result.text, /before approval/);
    for (const sentence of result.text.split(/[.!?]/).filter(s => s.trim())) {
      assert.ok(sentence.trim().split(/\s+/).length <= 20, sentence);
    }
    const unavailable = await explain([current], "missing", []);
    assert.match(unavailable.text, /No plan is approved/);
    assert.match(unavailable.text, /Check the requests/);
  } finally {
    if (key === undefined) delete process.env.LLM_API_KEY; else process.env.LLM_API_KEY = key;
    if (routerKey === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = routerKey;
  }
});
