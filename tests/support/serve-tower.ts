import { spawn, type ChildProcess } from "node:child_process";
import { cp, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { Server } from "node:http";
import { connectTestDatabase, prepareTestDatabase, resetTestFleet, startFixtureGateway, testEnvironment, testRestUrl, testOptimizerPort, type FixtureGateway } from "./demo-stack";
import { atRiskFleet, incident } from "./demo-fixtures";
import { agentFixtureUrl, startAgentFixture, type AgentFixture } from "./agent-fixture";

const agentEnvironment = {
  LLM_API_KEY: "test-provider-key",
  AGENT_SERVICE_SECRET: "test-agent-secret",
  LLM_BASE_URL: `${agentFixtureUrl}/v1`,
  LLM_MODEL: "test-structured",
  LLM_TIMEOUT_MS: "2000",
  OPTIMIZER_URL: testEnvironment.OPTIMIZER_URL,
  OPENROUTER_API_KEY: "",
  PYTHONDONTWRITEBYTECODE: "1",
};

async function stopChild(child: ChildProcess): Promise<void> {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  const closed = Promise.withResolvers<void>();
  child.once("exit", () => closed.resolve());
  if (process.platform === "win32") {
    // Next owns worker processes: stop only the tree started by this launcher.
    const killer = spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    const killed = Promise.withResolvers<void>();
    killer.once("error", () => { child.kill(); killed.resolve(); });
    killer.once("exit", () => killed.resolve());
    await Promise.race([killed.promise, delay(3000)]);
  } else {
    try { process.kill(-child.pid, "SIGTERM"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; }
  }
  await Promise.race([closed.promise, delay(3000)]);
  if (child.exitCode === null && child.signalCode === null) {
    if (process.platform === "win32") child.kill("SIGKILL");
    else {
      try { process.kill(-child.pid, "SIGKILL"); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error; }
    }
  }
}
async function closeServer(server: Server): Promise<void> {
  const closed = Promise.withResolvers<void>();
  server.close(() => closed.resolve()); server.closeAllConnections();
  await closed.promise;
}
async function waitForService(url: string, child: ChildProcess, label: string, signal: AbortSignal): Promise<void> {
  const deadline = Date.now() + 150_000;
  while (Date.now() < deadline) {
    if (signal.aborted) return;
    if (child.exitCode !== null || child.signalCode !== null) throw new Error(`${label} exited before becoming ready.`);
    try {
      const response = await fetch(url, { signal: AbortSignal.any([AbortSignal.timeout(1000), signal]) });
      if (response.ok) return;
    } catch { /* The supervised child may still be binding its loopback port. */ }
    await delay(100);
  }
  throw new Error(`${label} did not become ready on its loopback test port.`);
}

async function main(): Promise<void> {
  if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(testRestUrl).hostname)) throw new Error("The tower launcher requires loopback PostgREST.");
  const port = Number(process.env.TOWER_TEST_APP_PORT ?? "3307");
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("TOWER_TEST_APP_PORT must be an unprivileged TCP port.");
  const children: ChildProcess[] = [];
  let gateway: FixtureGateway | undefined;
  let fixture: AgentFixture | undefined;
  let appRoot: string | undefined;
  let closing: Promise<void> | undefined;
  const startup = Promise.withResolvers<void>();
  const shutdown = new AbortController();
  const close = (): Promise<void> => {
    if (closing) return closing;
    shutdown.abort();
    closing = (async () => {
      await startup.promise;
      const results = await Promise.allSettled([...children.map(stopChild), fixture?.close(), gateway ? closeServer(gateway.server) : undefined]);
      if (results.some((result) => result.status === "rejected")) process.exitCode = 1;
      if (appRoot) await rm(appRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    })();
    return closing;
  };
  const onSignal = () => { void close().catch((error: unknown) => { console.error(error instanceof Error ? error.message : "Tower test cleanup failed."); process.exitCode = 1; }); };
  process.once("SIGINT", onSignal); process.once("SIGTERM", onSignal);
  const launch = (command: string, args: string[], cwd: string): ChildProcess => {
    const child = spawn(command, args, { cwd, stdio: "inherit", detached: process.platform !== "win32",
      env: { ...process.env, ...testEnvironment, ...agentEnvironment, NEXT_TELEMETRY_DISABLED: "1" } });
    children.push(child);
    child.once("error", (error) => { console.error(error.message); process.exitCode = 1; onSignal(); });
    child.once("exit", (code) => {
      if (!closing) { if (code !== 0) process.exitCode = 1; onSignal(); }
    });
    return child;
  };
  try {
    const client = await connectTestDatabase();
    try {
      await prepareTestDatabase(client);
      const state = atRiskFleet();
      state.deliveries[0].priority = 3;
      state.incidents = [incident("tower-delay", 12)];
      await resetTestFleet(client, state);
    } finally { await client.end(); }
    if (closing) return;
    gateway = await startFixtureGateway();
    if (closing) return;
    fixture = await startAgentFixture();
    if (closing) return;
    const optimizerRoot = resolve("services/optimizer");
    const python = join(optimizerRoot, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
    const optimizer = launch(python, ["-B", "-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", String(testOptimizerPort)], optimizerRoot);
    await waitForService(`${agentEnvironment.OPTIMIZER_URL}/health`, optimizer, "Real optimizer and agent service", shutdown.signal);
    if (closing) return;
    appRoot = await mkdtemp(join(tmpdir(), "rforce-tower-ui-"));
    if (closing) return;
    // Keep route discovery and build output isolated; never copy the user's .env files.
    await cp(resolve("src"), join(appRoot, "src"), { recursive: true });
    await symlink(resolve("node_modules"), join(appRoot, "node_modules"), process.platform === "win32" ? "junction" : "dir");
    for (const file of ["package.json", "tsconfig.json", "next.config.js", "next-env.d.ts"]) await cp(resolve(file), join(appRoot, file));
    if (closing) return;
    const app = launch(process.execPath, [resolve("node_modules/next/dist/bin/next"), "dev", "-H", "127.0.0.1", "-p", String(port)], appRoot);
    await waitForService(`http://127.0.0.1:${port}/api/db-status`, app, "Isolated tower app", shutdown.signal);
    if (closing) return;
    console.log(`Isolated tower app: http://127.0.0.1:${port}`);
    console.log(`Provider fixture controls: ${agentFixtureUrl}/__fixture`);
    console.log(`Temporary app: ${appRoot}`);
  } catch (error) {
    void close();
    throw error;
  } finally {
    startup.resolve();
    if (closing) await closing;
  }
}
void main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : "The isolated tower app could not start."); process.exitCode = 1; });
