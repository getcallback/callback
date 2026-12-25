import { NextResponse } from "next/server";
import { readJsonObject } from "@/lib/json-body";
import { movedOn } from "@/lib/kept-words.mjs";
import { tooLoose } from "@/lib/you/search.mjs";
import { listBusy, readPortals, savePortals } from "@/lib/you/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LISTS = { companies: "tracked_companies", boards: "job_boards" } as const;
const words = (value: unknown) => (Array.isArray(value) ? [...new Set(value.filter((v) => typeof v === "string").map((v: string) => v.replace(/\s+/g, " ").trim().slice(0, 80)).filter(Boolean))].slice(0, 200) : null);

/** Change what the search looks for (`titles`, `places`, and `from`: what their window showed when they began), or stop and start watching one name (`list`, `name`, `on`). */
export async function POST(req: Request) {
  const body = await readJsonObject<{ titles?: unknown; places?: unknown; list?: unknown; name?: unknown; on?: unknown; from?: unknown }>(req);
  const now = await readPortals();
  if (!now || "error" in now) return NextResponse.json({ error: now?.error ?? "There is no search to change yet. Set it up on the start page." }, { status: 409 });
  const [titles, places] = [words(body?.titles), words(body?.places)];
  const other = (titles && movedOn(body?.from, now.titles, titles)) ?? (places && movedOn(body?.from, now.places, places));
  if (other) return NextResponse.json(other, { status: 409 });
  const loose = tooLoose(titles ?? places ?? []);
  if (loose) return NextResponse.json({ error: `I cannot search for “${loose}”. ${titles ? "Write a whole word, and put one on each side of a +." : "Write the whole name of the place."}` }, { status: 400 });
  const list = LISTS[body?.list as keyof typeof LISTS];
  let saved: boolean;
  try {
    if (list && typeof body?.name === "string" && typeof body.on === "boolean") saved = await savePortals({ list, name: body.name, on: body.on });
    else if (titles?.length) saved = await savePortals({ titles });
    else if (places?.length) saved = await savePortals({ places });
    else return NextResponse.json({ error: "Keep at least one, or the search would let everything through." }, { status: 400 });
  } catch (err) {
    if (listBusy(err)) return NextResponse.json({ error: listBusy(err) }, { status: 503 });
    throw err;
  }
  if (!saved) return NextResponse.json({ error: "That one is not on the list any more. Open this page again." }, { status: 404 });
  return NextResponse.json(await readPortals());
}
