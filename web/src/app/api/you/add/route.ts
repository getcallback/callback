import { NextResponse } from "next/server";
import { work } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { readJsonObject } from "@/lib/json-body";
import { readGiven } from "@/lib/you/document";
import { grow, inRoot, readOwn, saveOwn, talk } from "@/lib/you/server";
import { contactFrom } from "@/lib/you/start.mjs";
import type { Proposal } from "@/lib/you/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 600;

const no = (error: string, status = 400) => NextResponse.json({ error }, { status });

const text = (value: unknown) => (typeof value === "string" ? value.trim().slice(0, 4000) : "");

/** Propose the exact lines for the CV: from what the user gave, or from their public GitHub. Writes nothing on it. What only they know is asked in the talk about their work. */
export async function POST(req: Request) {
  const cv = readOwn(inRoot("cv.md"));
  if (cv === null) return no("There is no CV to add to yet. Start with your CV on the start page.", 409);
  const from = new URL(req.url).searchParams.get("from");
  try {
    const { proposeEntries, findMissing } = await grow();
    const show = async (found: Proposal) => {
      // "How many people use it?" needs the line it is about beside it.
      const line = found.entries.length === 1 ? found.entries[0].entry : null;
      if (found.questions.length) (await talk()).askInTalk(found.questions.map((ask) => ({ ask, line, kind: "changed" })), callbackRoot(), { next: true });
      return NextResponse.json(found);
    };
    if (from === "missing") return await show(await findMissing(contactFrom(cv).github, callbackRoot()));
    const read = await readGiven(req);
    if ("error" in read) return no(read.error);
    if (read.given.length < 8) return no("Tell me a little more, so that I know what it is.");
    return await show(await proposeEntries(read, callbackRoot()));
  } catch (err) {
    return no((await work()).reasonFor(err), 502);
  }
}

/** Write the lines the user confirmed into cv.md, and on the CV they approved. `kept`: what that page has no place for. `talk`: these are the lines from the talk, which wait no longer. */
export async function PUT(req: Request) {
  const body = await readJsonObject<{ talk?: unknown; entries?: { section?: unknown; role?: unknown; title?: unknown; entry?: unknown; instead?: unknown }[] }>(req);
  const entries = (Array.isArray(body?.entries) ? body.entries : []).map((e) => ({ section: text(e?.section), role: text(e?.role) || null, title: text(e?.title), entry: text(e?.entry), instead: text(e?.instead) || null }));
  if (!entries.length || entries.some((e) => !e.section || !e.title || !e.entry)) return no("Nothing was picked to add.");
  const before = readOwn(inRoot("cv.md"));
  if (before === null) return no("Your CV is not there any more, so I added nothing.", 409);
  const { placeEntry, onPage } = await grow();
  const approved = readOwn(inRoot("data/cv-approved.json"));
  let cv = before;
  let page = approved === null ? null : (JSON.parse(approved) as object);
  const [added, kept]: string[][] = [[], []];
  try {
    for (const entry of entries) {
      const next = placeEntry(cv, entry);
      if (next === null) continue;
      const with_it = page && onPage(page, cv, next);
      // `onPage` also fills in parts an old page lacks, and those are not this line.
      (JSON.stringify(with_it) === JSON.stringify(page && onPage(page, cv, cv)) ? kept : added).push(entry.title);
      [cv, page] = [next, with_it];
    }
  } catch (err) {
    return no((err as Error).message, 409);
  }
  if (cv !== before) saveOwn(inRoot("cv.md"), cv);
  if (added.length) saveOwn(inRoot("data/cv-approved.json"), JSON.stringify(page, null, 1));
  if (body?.talk === true) (await talk()).settleLines(callbackRoot());
  return NextResponse.json({ added, kept });
}
