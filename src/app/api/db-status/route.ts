import { NextResponse } from "next/server";
import { serverDb } from "@/lib/supabase/server";
export const dynamic = "force-dynamic";

/** Open /api/db-status to see why the app is (not) using Supabase. Never returns key values. */
export async function GET() {
  const env = {
    url: !!process.env.NEXT_PUBLIC_SUPABASE_URL,
    publishableKey: !!(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY),
    secretKey: !!(process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY),
  };
  const missing = [!env.url && "NEXT_PUBLIC_SUPABASE_URL", !env.publishableKey && "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", !env.secretKey && "SUPABASE_SECRET_KEY"].filter(Boolean);
  const sb = serverDb();
  if (!sb || missing.length) return NextResponse.json({ ok: false, env, problem: `Missing in .env.local: ${missing.join(", ")}. Put the file in the project root (next to package.json) and restart npm run dev.` });
  const tables: Record<string, number | string> = {};  // row count per table, or the error text
  for (const t of ["hubs", "lanes", "vehicles", "deliveries", "incident_types", "incident_log", "delivery_issues", "solutions", "solution_actions", "route_plans"]) {
    const { count, error } = await sb.from(t).select("*", { count: "exact", head: true });
    tables[t] = error ? `ERROR: ${error.message}` : (count ?? 0);
  }
  const errs = Object.values(tables).filter((v) => typeof v === "string") as string[];
  let problem: string | null = null;
  if (errs.some((e) => /does not exist|schema cache/i.test(e))) problem = "Some tables are missing. Run supabase/schema.sql in the SQL Editor.";
  else if (errs.some((e) => /api key|jwt|apikey|unauthorized/i.test(e))) problem = "Supabase rejected the key. Check the secret key, or run: npm install @supabase/supabase-js@latest";
  else if (errs.length) problem = errs[0];
  else {
    const empty = ["hubs", "lanes", "vehicles", "deliveries", "incident_types"].filter((t) => !tables[t]);
    if (empty.length) problem = `Empty tables: ${empty.join(", ")}. Seed once: run supabase/seed.sql in the SQL Editor, or POST /api/admin/seed`;
  }
  return NextResponse.json({ ok: !problem, env, tables, problem });
}
