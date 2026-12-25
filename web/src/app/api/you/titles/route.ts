import { NextResponse } from "next/server";
import { work } from "@/lib/agent/server";
import { grow, readPortals } from "@/lib/you/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Job titles worth adding to the search. Writes nothing: the user adds the ones they like. */
export async function POST() {
  const search = await readPortals();
  if (!search || "error" in search) return NextResponse.json({ error: search?.error ?? "There is no search to change yet. Set it up on the start page." }, { status: 409 });
  try {
    return NextResponse.json({ titles: await (await grow()).suggestTitles(search.titles) });
  } catch (err) {
    return NextResponse.json({ error: (await work()).reasonFor(err) }, { status: 502 });
  }
}
