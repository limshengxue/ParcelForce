import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import { readFile, readdir } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "pg";
import type { FleetState } from "../../src/shared/types";
import { fleet } from "./demo-fixtures";

export const testDatabaseUrl = process.env.DEMO_TEST_DATABASE_URL ?? "postgresql://postgres@127.0.0.1:55438/demo_tools_test";
export const testRestUrl = process.env.DEMO_TEST_REST_URL ?? "http://127.0.0.1:55439";
export const testGatewayPort = Number(process.env.DEMO_TEST_GATEWAY_PORT ?? 55440);
export const testGatewayUrl = `http://127.0.0.1:${testGatewayPort}`;
export const testOptimizerPort = Number(process.env.DEMO_TEST_OPTIMIZER_PORT ?? 55441);
export const jwtSecret = "rforce-isolated-tests-only-not-a-production-secret";
function jwt(role: string): string {
  const head = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify({ role, exp: Math.floor(Date.now() / 1000) + 86400 })).toString("base64url");
  return `${head}.${body}.${createHmac("sha256", jwtSecret).update(`${head}.${body}`).digest("base64url")}`;
}
export const testEnvironment = {
  NEXT_PUBLIC_SUPABASE_URL: testGatewayUrl,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: jwt("anon"),
  SUPABASE_URL: testGatewayUrl,
  SUPABASE_SECRET_KEY: jwt("service_role"),
  SUPABASE_SERVICE_ROLE_KEY: jwt("service_role"),
  DEMO_TOOLS_SCAN_SECRET: "",
  TOMTOMAPI_KEY: "test-provider-key",
  TOMTOM_API_URL: `${testGatewayUrl}/traffic/services/5/incidentDetails`,
  OPTIMIZER_URL: `http://127.0.0.1:${testOptimizerPort}`,
  LLM_API_KEY: "",
  ADMIN_KEY: "test-admin",
};

export async function connectTestDatabase(): Promise<Client> {
  const url = new URL(testDatabaseUrl);
  if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || !url.pathname.endsWith("_test")) {
    throw new Error("Refusing test writes: DEMO_TEST_DATABASE_URL must name a loopback database ending in _test.");
  }
  const client = new Client({ connectionString: testDatabaseUrl });
  await client.connect();
  return client;
}

export async function prepareTestDatabase(client: Client): Promise<void> {
  await client.query(await readFile("supabase/schema.sql", "utf8"));
  await client.query(await readFile("supabase/migration_tomtom.sql", "utf8"));
  await client.query("grant usage on schema public to anon, authenticated, service_role; grant select on all tables in schema public to anon, authenticated; grant all on all tables in schema public to service_role; grant all on all sequences in schema public to service_role;");
  for (const migration of (await readdir("supabase/migrations")).filter(name => name.endsWith(".sql")).sort()) {
    await client.query(await readFile(`supabase/migrations/${migration}`, "utf8"));
  }
  await client.query("notify pgrst, 'reload schema';");
  // PostgREST reloads its schema cache asynchronously after the migration notification.
  for (let attempt = 0; attempt < 40; attempt++) {
    const response = await fetch(`${testRestUrl}/rpc/chat_history_list`, { method: "POST", headers: { authorization: `Bearer ${testEnvironment.SUPABASE_SECRET_KEY}`, "content-type": "application/json" }, body: "{}" });
    const recoveryReady = await fetch(`${testRestUrl}/rpc/recovery_requests_page`, { method: "POST", headers: { authorization: `Bearer ${testEnvironment.SUPABASE_SECRET_KEY}`, "content-type": "application/json" }, body: "{}" });
    if (response.ok && recoveryReady.ok) return;
    if (attempt === 39) throw new Error("The isolated PostgREST schema cache did not become ready.");
    await delay(50);
  }
}

export async function resetTestFleet(client: Client, state: FleetState = fleet()): Promise<void> {
  await client.query("truncate recovery_state,recovery_requests,recovery_messages,recovery_operations,recovery_outbox,recovery_task_history cascade; update recovery_updates set revision=0");
  await client.query("truncate chat_history_threads, chat_history_tombstones cascade");
  await client.query("truncate solution_actions, solution_incidents, delivery_issues, route_plans, solutions, incident_log, incident_types, deliveries, vehicles, lanes, hubs, policies, agent_runs cascade");
  for (const h of state.hubs) await client.query("insert into hubs (id,name,type,lat,lng,load,capacity_parcels) values ($1,$2,$3,$4,$5,$6,$7)", [h.id,h.name,h.type,h.lat,h.lng,h.load,h.capacity]);
  for (const v of state.vehicles) await client.query("insert into vehicles (id,plate,driver,model,hub_id,lat,lng,speed_factor,capacity_parcels) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)", [v.id,v.plate,v.driver,v.model,v.hubId,v.lat,v.lng,v.speedFactor,v.capacity]);
  for (const d of state.deliveries) await client.query("insert into deliveries (id,label,lat,lng,window_start,promise_end,service_min,priority,vehicle_id,hub_id,at_hub,orig_vehicle_id,orig_hub_id,parcel_units,ready_min) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)", [d.id,d.label,d.lat,d.lng,d.windowStart,d.promiseEnd,d.serviceMin,d.priority,d.vehicleId,d.hubId,d.atHub,d.origVehicleId,d.origHubId,d.units,d.readyMin ?? null]);
  await client.query("insert into route_plans (kind,plan) values ('initial',$1)", [JSON.stringify(state.plan)]);
  await client.query("insert into incident_types (id,category,label,zone) values ('TRF-TEST','traffic','Manual test traffic',$1)", [JSON.stringify({ kind: "traffic", lat: 0, lng: 0, radiusKm: 15, factor: 2 })]);
  for (const i of state.incidents) await client.query("insert into incident_log (id,category,label,params,triggered_by) values (coalesce($1::uuid,gen_random_uuid()),$2,$3,$4,$5)", [i.logId ?? null,i.type,i.label,JSON.stringify({ ...i, logId: undefined }),i.source === "tomtom" ? "api" : "manual"]);
}

export type FixtureMode = "normal" | "empty" | "error" | "rate-limit" | "changed" | "partial";
export interface FixtureGateway { server: Server; setMode: (mode: FixtureMode) => void; setDatabaseAvailable: (available: boolean) => void }
export async function startFixtureGateway(): Promise<FixtureGateway> {
  let mode: FixtureMode = "normal";
  let databaseAvailable = true;
  const server = createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "authorization, apikey, content-type, x-client-info, prefer, range, accept, accept-profile, content-profile, x-supabase-api-version");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
    if (req.method === "OPTIONS") { res.writeHead(204).end(); return; }
    const url = new URL(req.url!, testGatewayUrl);
    try {
      if (url.pathname === "/__fixture") {
        if (req.method === "POST") {
          const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(chunk);
          mode = JSON.parse(Buffer.concat(chunks).toString()).mode;
        }
        res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ mode })); return;
      }
      if (url.pathname === "/health") { res.end("ready"); return; }
      if (url.pathname.startsWith("/rest/v1")) {
        if (!databaseAvailable) { res.statusCode = 503; res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ message: "Controlled database outage" })); return; }
        const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(chunk);
        const headers = new Headers();
        for (const [key, value] of Object.entries(req.headers)) if (value && !["host", "connection", "content-length"].includes(key)) headers.set(key, Array.isArray(value) ? value.join(",") : value);
        const response = await fetch(`${testRestUrl}${url.pathname.slice(8)}${url.search}`, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined });
        res.statusCode = response.status;
        response.headers.forEach((value, key) => { if (!["transfer-encoding", "content-encoding", "content-length", "connection"].includes(key)) res.setHeader(key, value); });
        res.end(Buffer.from(await response.arrayBuffer())); return;
      }
      if (url.pathname.endsWith("incidentDetails")) {
        res.setHeader("content-type", "application/json");
        const bbox = (url.searchParams.get("bbox") ?? "-180,-90,180,90").split(",").map(Number);
        if (mode === "error" || mode === "rate-limit" || (mode === "partial" && bbox[0] > 1)) { res.statusCode = mode === "rate-limit" ? 429 : 503; res.end(JSON.stringify({ error: "Controlled provider failure" })); return; }
        const report = (id: string, lng: number, delay: unknown, category = 6) => ({ type: "Feature", geometry: { type: "Point", coordinates: [lng, 0] }, properties: { id, iconCategory: category, delay, from: "Test Road", to: "Next Road", roadNumbers: ["T1"], timeValidity: "present", magnitudeOfDelay: 2, events: [{ description: `Reported ${id}`, iconCategory: category, code: 1 }] } });
        const reports = mode === "empty" ? [] : mode === "changed" ? [report("jam-first", 0, 1200)] : [report("jam-first", 0, 600), report("jam-later", 0.04, 900), report("overlap", 0, 900), report("minor", 0, 300), report("just-below", 0, 599), report("no-impact", 0.01, 60), report("closure", 0, 0, 8), report("missing", 0, undefined), report("negative", 0, -60), report("bad-number", 0, "not-a-number"), report("infinite", 0, "Infinity"), report("fraction", 0, 7.5), report("flood", 0, 180, 11), report("third-party-breakdown", 0, 120, 14)];
        if (!["empty", "changed"].includes(mode)) {
          const future = report("future", 0, 60); future.properties.timeValidity = "future"; reports.push(future);
          const indefinite = report("indefinite", 0, 60); indefinite.properties.magnitudeOfDelay = 4; reports.push(indefinite);
        }
        const incidents = reports.filter((r) => r.geometry.coordinates[0] >= bbox[0] && r.geometry.coordinates[0] <= bbox[2] && 0 >= bbox[1] && 0 <= bbox[3]);
        const line = !["empty", "changed"].includes(mode) && bbox[0] <= 0 && bbox[2] >= 0.001 && bbox[1] <= 0 && bbox[3] >= 0
          ? [{ ...report("line", 0, 30), geometry: { type: "LineString", coordinates: [[0, 0], [0.001, 0]] } }] : [];
        res.end(JSON.stringify({ incidents: [...incidents, ...line] })); return;
      }
      res.statusCode = 404; res.end("Not found");
    } catch { res.statusCode = 502; res.end(JSON.stringify({ error: "Isolated test gateway failed" })); }
  });
  const ready = Promise.withResolvers<void>();
  server.once("error", ready.reject);
  server.listen(testGatewayPort, "127.0.0.1", ready.resolve);
  await ready.promise;
  return { server, setMode: (next) => { mode = next; }, setDatabaseAvailable: (available) => { databaseAvailable = available; } };
}
