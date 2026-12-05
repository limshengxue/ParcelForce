import { NextResponse } from "next/server";
import { parsePoints, roadRoute } from "@/modules/navigation/server";
import type { MapPoint } from "@/modules/navigation/types";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function POST(request: Request) {
  let points: MapPoint[];
  try {
    const text = await request.text();
    if (text.length > 16_384) return NextResponse.json({ error: "The route request is too large." }, { status: 413 });
    points = parsePoints(JSON.parse(text));
  } catch {
    return NextResponse.json({ error: "Provide 2–64 valid route locations." }, { status: 400 });
  }
  try {
    return NextResponse.json(await roadRoute(points), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "The road routing service is unavailable. Check its configuration and retry." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
