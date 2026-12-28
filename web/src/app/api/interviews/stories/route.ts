import { NextResponse } from "next/server";
import { callbackRoot } from "@/lib/callback";
import { tooLong } from "@/lib/cv/upload.mjs";
import { interviews } from "@/lib/interviews/server";
import type { NewStory } from "@/lib/interviews/types";
import { isMissing } from "@/lib/interviews/words.mjs";
import { readJsonObject } from "@/lib/json-body";
import { movedOn } from "@/lib/kept-words.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PARTS = ["theme", "title", "situation", "task", "action", "result", "reflection", "good_for"] as const;
const MAX = 2_000;

const GONE = "I could not find that story in your file. Reload and try again.";
const TAKEN = "You already have a story with this title.";

/** Runs only when the user presses Save on a story: change one part of it or its title, or keep a new one. */
export async function POST(req: Request) {
  const body = await readJsonObject<{ title?: unknown; part?: unknown; text?: unknown; from?: unknown; story?: Record<string, unknown>; session?: unknown }>(req);
  const root = callbackRoot();
  const agent = await interviews();
  if (body?.story) {
    const { story } = body;
    if (!PARTS.every((part) => typeof story[part] === "string" && story[part].trim() && story[part].length <= MAX)) return NextResponse.json({ error: "A story needs every part filled in." }, { status: 400 });
    // The round it came from stays with it, so that round knows it is kept whatever its title becomes.
    const source = [body.from, body.session].filter((part) => typeof part === "string").join(", ").slice(0, 200);
    const title = agent.addStory(story as NewStory, source || "Interview practice", root);
    return title ? NextResponse.json({ title }) : NextResponse.json({ error: `${TAKEN} Give that one another title first.` }, { status: 409 });
  }
  const long = tooLong(body?.text, MAX);
  if (long) return NextResponse.json({ error: long }, { status: 400 });
  if (typeof body?.title !== "string" || typeof body.part !== "string" || typeof body.text !== "string" || !body.text.trim()) return NextResponse.json({ error: "Write something first." }, { status: 400 });
  if (body.part === "title") {
    const title = agent.renameStory(body.title, body.text, root);
    if (title) return NextResponse.json({ title });
    return agent.loadStories(root).some((story) => story.title === body.title) ? NextResponse.json({ error: TAKEN }, { status: 409 }) : NextResponse.json({ error: GONE }, { status: 404 });
  }
  const story = agent.loadStories(root).find(({ title }) => title === body.title);
  const now = String(story?.[body.part as keyof typeof story] ?? "");
  const other = story && movedOn(body.from, isMissing(now) ? "" : now, body.text);
  if (other) return NextResponse.json(other, { status: 409 });
  const saved = agent.editStory({ title: body.title, part: body.part, text: body.text }, root);
  return saved ? NextResponse.json({ ok: true }) : NextResponse.json({ error: GONE }, { status: 404 });
}

/** Runs only when the user presses Delete and then Delete again. */
export async function DELETE(req: Request) {
  const body = await readJsonObject<{ title?: unknown }>(req);
  const agent = await interviews();
  return typeof body?.title === "string" && agent.removeStory(body.title, callbackRoot()) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: GONE }, { status: 404 });
}
