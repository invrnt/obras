import { NextResponse } from "next/server";

import { getPublishedPlayList } from "@/lib/plays";

export const dynamic = "force-dynamic";

/** Published plays with their content version, for the offline library. */
export async function GET() {
  const plays = await getPublishedPlayList();

  return NextResponse.json({ ok: true, plays }, { headers: { "Cache-Control": "no-store" } });
}
