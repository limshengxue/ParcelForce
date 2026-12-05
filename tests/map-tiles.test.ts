import assert from "node:assert/strict";
import { test } from "node:test";
import { GET } from "../src/app/api/map-tiles/route";

const request = (query: string) => new Request(`http://localhost/api/map-tiles?${query}`);
const valid = "theme=light&z=12&x=3204&y=2012";

test("tile coordinates and themes are validated before calling the provider", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", () => { throw new Error("Unexpected provider request"); });
  for (const query of ["", valid.replace("light", "satellite"), valid.replace("z=12", "z=23"), valid.replace("x=3204", "x=4096"), valid.replace("y=2012", "y=-1"), valid.replace("x=3204", "x=3.2"), valid.replace("z=12", "z=NaN")]) {
    assert.equal((await GET(request(query))).status, 400);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("both map themes proxy image bytes and keep credentials out of responses", async (t) => {
  const previous = process.env.TOMTOM_MAPS_API_KEY;
  process.env.TOMTOM_MAPS_API_KEY = "private-map-test-key";
  t.after(() => { if (previous === undefined) delete process.env.TOMTOM_MAPS_API_KEY; else process.env.TOMTOM_MAPS_API_KEY = previous; });
  const png = new Uint8Array([137, 80, 78, 71]);
  const calls: URL[] = [];
  t.mock.method(globalThis, "fetch", async (url: URL) => {
    calls.push(url);
    return new Response(png, { headers: { "content-type": "image/png", "x-private": "private-map-test-key" } });
  });
  for (const theme of ["light", "dark"]) {
    const response = await GET(request(valid.replace("light", theme)));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/png");
    assert.match(response.headers.get("cache-control")!, /max-age=86400/);
    assert.equal(response.headers.get("x-private"), null);
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), png);
  }
  assert.match(calls[0].pathname, /basic\/main\/12\/3204\/2012\.png$/);
  assert.match(calls[1].pathname, /basic\/night\/12\/3204\/2012\.png$/);
  assert.equal(calls[0].searchParams.get("tileSize"), "512");
  assert.equal(calls[0].searchParams.get("key"), "private-map-test-key");
});

test("provider failures return a safe uncached error for client fallback", async (t) => {
  const previous = process.env.TOMTOM_MAPS_API_KEY;
  process.env.TOMTOM_MAPS_API_KEY = "private-map-test-key";
  t.after(() => { if (previous === undefined) delete process.env.TOMTOM_MAPS_API_KEY; else process.env.TOMTOM_MAPS_API_KEY = previous; });
  for (const failure of [
    async () => new Response("private-map-test-key", { status: 403 }),
    async () => new Response("private-map-test-key", { headers: { "content-type": "application/json" } }),
    async () => { throw new Error("private-map-test-key"); },
  ]) {
    t.mock.method(globalThis, "fetch", failure);
    const response = await GET(request(valid));
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { error: "Street map unavailable." });
    t.mock.restoreAll();
  }
});

test("missing map keys return fallback without requesting the provider", async (t) => {
  const keys = ["TOMTOM_MAPS_API_KEY", "TOMTOMAPI_KEY"] as const;
  const previous = keys.map((key) => process.env[key]);
  keys.forEach((key) => { delete process.env[key]; });
  t.after(() => keys.forEach((key, index) => { if (previous[index] === undefined) delete process.env[key]; else process.env[key] = previous[index]; }));
  const fetch = t.mock.method(globalThis, "fetch", () => { throw new Error("Unexpected provider request"); });
  assert.equal((await GET(request(valid))).status, 503);
  assert.equal(fetch.mock.callCount(), 0);
});
