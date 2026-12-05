import { createServer, type Server, type ServerResponse } from "node:http";
import type { AgentPlan, AgentToolArgs, PolicyInterpretation } from "../../src/modules/agents/chatTypes";

const agentFixturePort = Number(process.env.DEMO_TEST_PROVIDER_PORT ?? 55442);
export const agentFixtureUrl = `http://127.0.0.1:${agentFixturePort}`;
export const agentFixtureModes = ["policy", "clarify", "unsupported", "overview", "entities", "list", "explain", "what-if", "resolve", "narration-error", "narration-ungrounded", "malformed", "refusal", "native-unsupported", "timeout"] as const;
export type AgentFixtureMode = typeof agentFixtureModes[number];
export interface AgentFixtureRequest {
  sequence: number;
  mode: AgentFixtureMode;
  stage: "plan" | "narrate" | "heading" | "invalid";
  receivedAt: number;
  completedAt: number | null;
  status: number | null;
  nativeStrict: boolean;
  body: unknown;
}
export interface AgentFixture {
  server: Server;
  setMode(mode: AgentFixtureMode): void;
  readonly requests: AgentFixtureRequest[];
  /** Hold the next provider response until released, with a 1.5-second safety deadline. */
  deferNextResponse(): () => void;
  releasePending(): void;
  close(): Promise<void>;
}
interface NativeSchema {
  properties?: { [name: string]: unknown };
  $ref?: string;
  $defs?: { [name: string]: NativeSchema };
}
interface CompletionRequest {
  model?: unknown;
  response_format?: { type?: unknown; json_schema?: { strict?: unknown; schema?: NativeSchema } };
  messages?: { role?: unknown; content?: unknown }[];
}
interface FixtureControl {
  mode?: AgentFixtureMode;
  delayMs?: number;
  deferNext?: boolean;
  release?: boolean;
  clearRequests?: boolean;
}
interface PromptContext { clarification?: { answers?: unknown[] }; results?: unknown[] }
interface ResponseGate { promise: Promise<void>; release: () => void }

function policyIntent(clarify: boolean): PolicyInterpretation {
  return {
    clauses: [{ kind: "preserve_assignment", source: "Keep priority-3 parcels with their original driver unless the original vehicle is down.",
      priority: 3, deliveryIds: [], vehicleIds: [], term: null, value: null, unit: null,
      driverReference: clarify ? "unspecified" : "original", releaseCondition: "original_vehicle_down", changeScope: null, conditions: [] }],
    clarifications: clarify ? ["Should priority-3 parcels stay with their original driver or their currently assigned driver?"] : [],
    unresolved: [],
  };
}
function plannedResponse(mode: AgentFixtureMode, context: PromptContext): AgentPlan {
  const base: AgentPlan = { version: 1, route: "policy", policy: null, tools: [], question: null, message: null };
  if (mode === "policy" || mode === "clarify") {
    base.policy = policyIntent(mode === "clarify" && !(context.clarification?.answers?.length));
    return base;
  }
  if (mode === "unsupported") return { ...base, route: "unsupported", message: "The requested condition is not supported. No policy was created." };
  const args: AgentToolArgs = { deliveryId: null, targets: null, status: null, priority: null, vehicleId: null, hubId: null, limit: null, preset: null, category: null, templateId: null, extraPolicy: null };
  let name: AgentPlan["tools"][number]["name"] = "state_summary";
  if (mode === "entities") name = "entity_summary";
  if (mode === "list") { name = "list_deliveries"; args.limit = 10; }
  if (mode === "explain") { name = "explain_delivery"; args.deliveryId = "D1"; }
  if (mode === "what-if") { name = "what_if"; args.category = "breakdown"; args.vehicleId = "V1"; }
  if (mode === "resolve") { name = "resolve"; args.targets = "all_affected"; args.preset = "balanced"; }
  return { ...base, route: "fleet", tools: [{ name, args }] };
}
function promptContext(body: CompletionRequest): PromptContext {
  if (!Array.isArray(body.messages)) return {};
  for (let i = body.messages.length - 1; i >= 0; i--) {
    const message = body.messages[i];
    if (message?.role !== "user" || typeof message.content !== "string") continue;
    try {
      const context: unknown = JSON.parse(message.content);
      if (context !== null && typeof context === "object" && !Array.isArray(context)) {
        const candidate = context as PromptContext;
        if ("clarification" in candidate || "results" in candidate) return candidate;
      }
    } catch { /* A schema-repair instruction is not the original JSON prompt. */ }
  }
  return {};
}
function sendJson(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(value));
}
function responseDelay(res: ServerResponse, milliseconds: number): Promise<void> {
  const ready = Promise.withResolvers<void>();
  const finish = () => { clearTimeout(timer); res.off("close", finish); ready.resolve(); };
  const timer = setTimeout(finish, milliseconds);
  res.once("close", finish);
  return ready.promise;
}

/** Real loopback HTTP boundary; only the external model is controlled, never the Python agents or routing engine. */
export async function startAgentFixture(): Promise<AgentFixture> {
  let mode: AgentFixtureMode = "policy", delayMs = 0, nextGate: ResponseGate | null = null;
  let sequence = 0;
  const requests: AgentFixtureRequest[] = [], pending = new Set<ResponseGate>();
  const deferNextResponse = () => {
    nextGate?.release();
    const gate = Promise.withResolvers<void>();
    nextGate = { promise: gate.promise, release: gate.resolve };
    return gate.resolve;
  };
  const releasePending = () => {
    nextGate?.release(); nextGate = null;
    for (const gate of pending) gate.release();
  };
  const setMode = (next: AgentFixtureMode) => {
    if (!agentFixtureModes.includes(next)) throw new Error("Unknown controlled agent mode.");
    mode = next;
  };
  const server = createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", agentFixtureUrl).pathname;
    if (path === "/health" && req.method === "GET") { sendJson(res, 200, { ready: true }); return; }
    if (!(path === "/__fixture" && ["GET", "POST"].includes(req.method ?? "")) && !(path === "/v1/chat/completions" && req.method === "POST")) {
      sendJson(res, 404, { error: "Unknown fixture endpoint" }); return;
    }
    try {
      const chunks: Buffer[] = []; let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 512_000) { sendJson(res, 413, { error: "Controlled request exceeds fixture limit" }); return; }
        chunks.push(Buffer.from(chunk));
      }
      const raw: unknown = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
      if (raw === null || typeof raw !== "object" || Array.isArray(raw)) { sendJson(res, 400, { error: "Expected a JSON object" }); return; }
      if (path === "/__fixture") {
        if (req.method === "POST") {
          const control = raw as FixtureControl;
          if (control.mode !== undefined) setMode(control.mode);
          if (control.delayMs !== undefined) {
            if (!Number.isInteger(control.delayMs) || control.delayMs < 0 || control.delayMs > 1500) { sendJson(res, 400, { error: "delayMs must be an integer from 0 to 1500" }); return; }
            delayMs = control.delayMs;
          }
          if (control.release) releasePending();
          if (control.deferNext) deferNextResponse();
          if (control.clearRequests) requests.length = 0;
        }
        sendJson(res, 200, { mode, delayMs, pending: pending.size, deferred: nextGate !== null, requests }); return;
      }
      const body = raw as CompletionRequest;
      const format = body.response_format;
      const schema = format?.json_schema?.schema;
      let properties = schema?.properties;
      if (!properties && schema?.$ref?.startsWith("#/$defs/")) properties = schema.$defs?.[schema.$ref.slice(8)]?.properties;
      const stage = properties && Object.hasOwn(properties, "heading") ? "heading"
        : properties && Object.hasOwn(properties, "answer") ? "narrate"
        : properties && Object.hasOwn(properties, "route") && Object.hasOwn(properties, "policy") ? "plan" : "invalid";
      const nativeStrict = format?.type === "json_schema" && format.json_schema?.strict === true;
      const activeMode = mode;
      const record: AgentFixtureRequest = { sequence: ++sequence, mode: activeMode, stage, receivedAt: Date.now(), completedAt: null, status: null, nativeStrict, body: raw };
      requests.push(record);
      res.once("finish", () => { record.completedAt = Date.now(); record.status = res.statusCode; });
      if (!nativeStrict || stage === "invalid") { sendJson(res, 400, { error: { message: "Fixture requires strict provider-native json_schema for AgentPlan or narration", type: "invalid_request_error", param: "response_format" } }); return; }
      const gate = stage === "heading" ? null : nextGate; if (stage !== "heading") nextGate = null;
      if (gate) {
        pending.add(gate);
        const deadline = setTimeout(gate.release, 1500);
        const release = () => gate.release(); res.once("close", release);
        await gate.promise;
        clearTimeout(deadline); res.off("close", release); pending.delete(gate);
      }
      if (stage !== "heading" && (delayMs || activeMode === "timeout")) await responseDelay(res, activeMode === "timeout" ? 3000 : delayMs);
      if (res.destroyed) return;
      if (activeMode === "native-unsupported" && stage !== "heading") {
        sendJson(res, 400, { error: { message: "Strict json_schema response_format is not supported by this controlled endpoint", type: "invalid_request_error", param: "response_format", code: "unsupported_response_format" } }); return;
      }
      if (activeMode === "narration-error" && stage === "narrate") {
        sendJson(res, 503, { error: { message: "Controlled narration failure", type: "server_error" } }); return;
      }
      const context = promptContext(body);
      const entityIds = (context.results ?? []).flatMap(value => {
        if (!value || typeof value !== "object" || !("result" in value)) return [];
        const result = value.result as { entities?: { ref?: { id?: string } }[] };
        return result.entities?.flatMap(entity => entity.ref?.id ? [entity.ref.id] : []) ?? [];
      });
      const output = stage === "heading" ? { heading: "Verified fleet discussion" } : stage === "plan" ? plannedResponse(activeMode, context) : {
        ...(properties && Object.hasOwn(properties, "version") ? { version: 1 } : {}),
        answer: activeMode === "narration-ungrounded" ? "There are 987654321987654321987654321 deliveries." : entityIds.length ? `Selected records: ${entityIds.join(", ")}. Review the verified result cards for details.` : "The verified fleet results are shown below. Review the result cards for details.",
      };
      const message = activeMode === "refusal" && stage !== "heading" ? { role: "assistant", content: null, refusal: "Controlled provider refusal." }
        : { role: "assistant", content: activeMode === "malformed" && stage !== "heading" ? "{invalid-json" : JSON.stringify(output) };
      sendJson(res, 200, { id: `fixture-${record.sequence}`, object: "chat.completion", created: Math.floor(Date.now() / 1000),
        model: typeof body.model === "string" ? body.model : "test-structured", choices: [{ index: 0, message, finish_reason: "stop" }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
    } catch (error) {
      if (!res.headersSent && !res.destroyed) sendJson(res, 400, { error: error instanceof Error ? error.message : "Invalid fixture request" });
    }
  });
  const ready = Promise.withResolvers<void>();
  server.once("error", ready.reject);
  server.listen(agentFixturePort, "127.0.0.1", () => { server.off("error", ready.reject); ready.resolve(); });
  await ready.promise;
  return {
    server, setMode, get requests() { return structuredClone(requests); }, deferNextResponse, releasePending,
    async close() {
      releasePending();
      const closed = Promise.withResolvers<void>();
      server.close((error) => error ? closed.reject(error) : closed.resolve()); server.closeAllConnections();
      await closed.promise;
    },
  };
}
