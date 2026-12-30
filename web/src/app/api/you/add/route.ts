import { NextResponse } from "next/server";
import { questions, work } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { tooLong } from "@/lib/cv/upload.mjs";
import { readJsonObject } from "@/lib/json-body";
import { readGiven } from "@/lib/you/document";
import { UNREADABLE, unreadable } from "@/lib/you/history.mjs";
import { finder, grow, inRoot, moreOnCvs, readOwn, saveHistory, talk, waiting } from "@/lib/you/server";
import type { Proposal } from "@/lib/you/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 600;

const no = (error: string, status = 400) => NextResponse.json({ error }, { status });

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** Propose the exact lines for the CV, and a story for interviews, from what they typed, the links in it, and a file. Writes nothing on the CV. What only they know is asked in the talk about their work. */
export async function POST(req: Request) {
  if (readOwn(inRoot("cv.md")) === null) return no("There is no CV to add to yet. Start with your CV on the start page.", 409);
  const root = callbackRoot();
  try {
    const read = await readGiven(req);
    if ("error" in read) return no(read.error);
    if (read.given.length < 8) return no("Tell me a little more, so that I know what it is.");
    const { words, shut } = await (await finder()).withLinks(read.typed, root);
    const closed = shut.join(" and ");
    if (shut.length && shut.reduce((rest, link) => rest.replace(link, ""), words).length + read.given.length - read.typed.length < 40) return no(`I could not open ${closed}. It may be private, or its site keeps other programs out. Tell me what it is in your own words, or choose its file.`);
    const { stories = [], ...found } = await (await grow()).proposeEntries({ given: words + read.given.slice(read.typed.length), from: read.from, did: read.did }, root);
    if (stories.length) (await waiting()).addFound({ stories }, root);
    // "How many people use it?" needs the line it is about beside it.
    const line = found.entries.length === 1 ? found.entries[0].entry : null;
    if (found.questions.length) (await talk()).askInTalk(found.questions.map((ask) => ({ ask, line, kind: "changed" })), root, { next: true });
    return NextResponse.json({ ...found, stories: stories.length, problem: shut.length ? `I could not open ${closed}, so this is only from the rest of what you gave me.` : null } satisfies Proposal);
  } catch (err) {
    return no((await work()).reasonFor(err), 502);
  }
}

/**
 * Write the lines the user confirmed into cv.md, and on the CV they approved. `kept`: what that page has no place for. `talk`: these are the lines from the talk, which wait no longer.
 * `left`: the lines they left out, as I had proposed them. That is a no, and no employer reads one. `found`: the lines as I had found them, which wait no longer either. There can be many, so a new one goes into their history alone, and that one page stays one page.
 */
export async function PUT(req: Request) {
  const body = await readJsonObject<{ talk?: unknown; found?: unknown; left?: unknown; entries?: { section?: unknown; role?: unknown; title?: unknown; entry?: unknown; instead?: unknown }[] }>(req);
  const entries = (Array.isArray(body?.entries) ? body.entries : []).map((e) => ({ section: text(e?.section), role: text(e?.role) || null, title: text(e?.title), entry: text(e?.entry), instead: text(e?.instead) || null }));
  const left = Array.isArray(body?.left) ? body.left.map(text).filter(Boolean) : [];
  if (!(entries.length || left.length) || entries.some((e) => !e.section || !e.title || !e.entry)) return no("Nothing was picked to add.");
  const long = entries.map(({ entry }) => tooLong(entry)).find(Boolean);
  if (long) return no(long);
  const { placeEntry, onPage } = await grow(); // before the file is read, so that two changes at once do not read the same one
  const before = readOwn(inRoot("cv.md"));
  if (before === null) return no("Your CV is not there any more, so I added nothing.", 409);
  if (unreadable(before)) return no(UNREADABLE, 409);
  const approved = readOwn(inRoot("data/cv-approved.json"));
  let cv = before;
  let page = approved === null ? null : (JSON.parse(approved) as object);
  const [added, kept, lines]: string[][] = [[], [], []];
  const found = Array.isArray(body?.found) ? body.found.map(text) : null;
  try {
    for (const entry of entries) {
      const next = placeEntry(cv, entry);
      if (next === null) continue;
      lines.push(entry.entry);
      const with_it = page && (found && !entry.instead ? page : onPage(page, cv, next));
      // `onPage` also fills in parts an old page lacks, and those are not this line.
      ([page, page && onPage(page, cv, cv)].some((same) => JSON.stringify(with_it) === JSON.stringify(same)) ? kept : added).push(entry.title);
      [cv, page] = [next, with_it];
    }
  } catch (err) {
    return no((err as Error).message, 409);
  }
  if (cv !== before) await saveHistory(cv, added.length ? page : null); // before anything else is waited for, or it writes over what another window saves meanwhile
  await (await questions()).leaveOut(left, callbackRoot());
  if (!entries.length) return NextResponse.json({ added, kept, cvs: 0 });
  if (body?.talk === true) (await talk()).settleLines(callbackRoot());
  if (found) (await waiting()).settleFound({ entries: found }, callbackRoot());
  const { noteAdded, cvsToUpdate } = await moreOnCvs();
  noteAdded(lines, callbackRoot());
  return NextResponse.json({ added, kept, cvs: cvsToUpdate(callbackRoot()).length });
}
