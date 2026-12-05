import assert from "node:assert/strict";
import { test } from "node:test";
import { groundCheck, numbersIn } from "../src/modules/agents/ground";

test("formatted currency, grouped counts, percentages and decimals retain their numeric values", () => {
  const facts = { cost: 1898.5, deliveries: 1234567, loadPct: 87.25, delay: 18.75 };
  const result = groundCheck("RM 1,898.50 for 1,234,567 deliveries; load 87.25%, delay 18.75 minutes.", numbersIn(facts));
  assert.equal(result.ok, true);
  assert.deepEqual(result.unsupported, []);
});

test("formatted tool strings support equivalent unformatted narration and vice versa", () => {
  const allowed = numbersIn({ cost: "RM 1,898.50", total: "1,234,567", nested: [42.25] });
  assert.equal(allowed.has(1898.5), true);
  assert.equal(allowed.has(1234567), true);
  assert.equal(allowed.has(898.5), false);
  assert.equal(groundCheck("Cost 1898.50, total 1234567, delay 42.25.", allowed).ok, true);
  assert.equal(groundCheck("Cost RM 1,898.50.", numbersIn({ cost: 1898.5 })).ok, true);
});

test("unsupported grouped values are checked as whole numbers, not supported fragments", () => {
  const result = groundCheck("RM 1,898.50 and 1,234,567 deliveries.", numbersIn([898.5, 234, 567]));
  assert.equal(result.ok, false);
  assert.deepEqual(result.unsupported, [1898.5, 1234567]);
  assert.deepEqual(result.unsupportedTokens, ["1,898.50", "1,234,567"]);
});

test("commas separating lists and numbered-list punctuation never concatenate values", () => {
  const allowed = numbersIn({ counts: [12, 34, 56] });
  assert.equal(groundCheck("1. Counts: 12, 34, 56.\n2. Review 12,34 and 56.", allowed).ok, true);
  const unsupported = groundCheck("12, 34", numbersIn([1234]));
  assert.equal(unsupported.ok, false);
  assert.deepEqual(unsupported.unsupported, [12, 34]);
  assert.equal(groundCheck("1,23,456", numbersIn([123456])).ok, false);
});

test("decimal precision and the existing one-unit rounding allowance stay intact", () => {
  const allowed = numbersIn({ delay: 18.75, cost: 1898 });
  assert.equal(groundCheck("Delay 18.75, rounded to 19; cost RM 1,899.", allowed).ok, true);
  const unsupported = groundCheck("Delay 21.5; cost RM 1,900.", allowed);
  assert.equal(unsupported.ok, false);
  assert.deepEqual(unsupported.unsupported, [21.5, 1900]);
});

test("clock punctuation remains separate numeric components rather than a fabricated decimal", () => {
  const allowed = numbersIn({ departure: "12:30", arrival: "14:45" });
  assert.equal(groundCheck("Depart 12:30; arrive 14:45.", allowed).ok, true);
  assert.equal(groundCheck("Depart 12:59.", allowed).ok, false);
  assert.equal(groundCheck("Delay 12.30 minutes.", numbersIn([1230])).ok, false);
});

test("legitimate fleet IDs stay exempt without exempting adjacent unsupported quantities", () => {
  assert.equal(groundCheck("DLV-48201 is on V-KLG-1; check in 2-3 minutes.", new Set()).ok, true);
  const result = groundCheck("DLV-48201 on V-KLG-1 costs RM 1,898.", new Set());
  assert.equal(result.ok, false);
  assert.deepEqual(result.unsupported, [1898]);
});

test("diagnostics expose only bounded unsupported numeric tokens, never surrounding text", () => {
  const values = Array.from({ length: 12 }, (_, index) => String(100 + index * 10));
  const result = groundCheck(`sensitive surrounding prose ${values.join("; ")}`, new Set());
  assert.equal(result.ok, false);
  assert.equal(result.unsupported.length, 12);
  assert.deepEqual(result.unsupportedTokens, values.slice(0, 8));
  assert.equal(result.unsupportedTokens.some(token => /[A-Za-z]/.test(token)), false);
  const long = groundCheck("9".repeat(200), new Set());
  assert.equal(long.ok, false);
  assert.equal(long.unsupportedTokens[0], `${"9".repeat(40)}…`);
});
