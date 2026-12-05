import { spawn } from "node:child_process";
import { cp, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { connectTestDatabase, prepareTestDatabase, resetTestFleet, startFixtureGateway, testEnvironment } from "./demo-stack";

async function main() {
  const client = await connectTestDatabase();
  try { await prepareTestDatabase(client); await resetTestFleet(client); }
  finally { await client.end(); }
  const gateway = await startFixtureGateway();
  const appRoot = await mkdtemp(join(tmpdir(), "rforce-demo-ui-"));
  // Next's route discovery needs real source paths; isolate its build output from the user's running app.
  await cp(resolve("src"), join(appRoot, "src"), { recursive: true });
  await symlink(resolve("node_modules"), join(appRoot, "node_modules"), process.platform === "win32" ? "junction" : "dir");
  console.log(`Isolated demo app: ${appRoot}`);
  for (const file of ["package.json", "tsconfig.json", "next.config.js", "next-env.d.ts"]) await cp(resolve(file), join(appRoot, file));
  const child = spawn(process.execPath, [resolve("node_modules/next/dist/bin/next"), "dev", "-p", process.env.DEMO_TEST_APP_PORT ?? "3307"], {
    cwd: appRoot, stdio: "inherit", env: { ...process.env, ...testEnvironment, NEXT_TELEMETRY_DISABLED: "1" },
  });
  let closing = false;
  const close = async () => {
    if (closing) return; closing = true;
    child.kill(); gateway.server.close();
    await rm(appRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {});
  };
  process.once("SIGINT", () => { void close(); });
  process.once("SIGTERM", () => { void close(); });
  child.once("exit", () => { void close(); });
  child.once("error", (error) => { console.error(error.message); void close(); process.exitCode = 1; });
}
void main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : "The isolated demo test app could not start."); process.exitCode = 1; });
