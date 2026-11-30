import { NextResponse } from "next/server";

import { getPublicPlayBySlug } from "@/lib/plays";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ slug: string }>;
};

/** Full public play (script, cast, assignments, version) for the phone's local copy. */
export async function GET(_request: Request, { params }: RouteContext) {
  const { slug } = await params;
  const play = await getPublicPlayBySlug(slug);

  if (!play) {
    return NextResponse.json({ ok: false, error: "La obra no está disponible." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  return NextResponse.json({ ok: true, play }, { headers: { "Cache-Control": "no-store" } });
}
