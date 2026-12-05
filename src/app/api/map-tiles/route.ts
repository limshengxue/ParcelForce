import { NextResponse } from "next/server";

export const runtime = "nodejs";

/** Keep the Maps API credential on the server and cache successful street tiles. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const theme = params.get("theme");
  const coordinates = ["z", "x", "y"].map((name) => params.get(name) ?? "");
  const [z, x, y] = coordinates.map(Number);
  if (!coordinates.every((value) => /^\d{1,8}$/.test(value)) ||
    z > 22 || x >= 2 ** z || y >= 2 ** z || (theme !== "light" && theme !== "dark")) {
    return NextResponse.json({ error: "Invalid map tile." }, { status: 400 });
  }

  const key = process.env.TOMTOM_MAPS_API_KEY || process.env.TOMTOMAPI_KEY;
  if (!key) return unavailable();

  const style = theme === "dark" ? "night" : "main";
  const url = new URL(`https://api.tomtom.com/map/1/tile/basic/${style}/${z}/${x}/${y}.png`);
  url.searchParams.set("key", key);
  url.searchParams.set("tileSize", "512");
  url.searchParams.set("language", "en-GB");
  try {
    const response = await fetch(url, { next: { revalidate: 86_400 }, signal: AbortSignal.timeout(8_000) });
    if (!response.ok || !response.headers.get("content-type")?.startsWith("image/png")) return unavailable();
    return new Response(await response.arrayBuffer(), {
      headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400, stale-while-revalidate=3600" },
    });
  } catch {
    // Never return upstream errors or URLs, which can contain the API credential.
    return unavailable();
  }
}

function unavailable() {
  return NextResponse.json({ error: "Street map unavailable." }, { status: 503, headers: { "Cache-Control": "no-store" } });
}
