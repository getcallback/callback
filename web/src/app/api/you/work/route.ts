import { NextResponse } from "next/server";
import { work } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { MAX_CV_SOURCE_CHARS, tooLong } from "@/lib/cv/upload.mjs";
import { interviews } from "@/lib/interviews/server";
import { readJsonObject } from "@/lib/json-body";
import { CHANGED } from "@/lib/kept-words.mjs";
import { aboveParts, changeThing, readHistory, signed, UNREADABLE, unreadable } from "@/lib/you/history.mjs";
import { editHistory, finder, grow, inRoot, moreOnCvs, readFound, readOwn, readUser, saveNote, talk, waiting } from "@/lib/you/server";
import { contactFrom } from "@/lib/you/start.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 600;

const show = async (more: object = {}) => NextResponse.json({ ...(await readFound()), ...more });
const no = (error: string, status = 400) => NextResponse.json({ error }, { status });
const words = (value: unknown) => (typeof value === "string" ? value : "");
const all = (value: unknown) => (Array.isArray(value) ? value.filter((one): one is string => typeof one === "string") : []);

export const GET = () => show();

/** One move under Your work. Looking only lists what is there. I read what they ticked, and nothing I find is on their CV before they say so. */
export async function POST(req: Request) {
  const root = callbackRoot();
  const body = await readJsonObject<{ do?: unknown; folder?: unknown; picks?: unknown; title?: unknown; entries?: unknown; numbers?: unknown; best?: unknown; lines?: unknown }>(req);
  const [find, wait] = await Promise.all([finder(), waiting()]);
  try {
    switch (body?.do) {
      case "github": // null: nobody is signed in to GitHub's own program
        return NextResponse.json({ list: await find.onGithub(root) });
      case "folder":
        return NextResponse.json({ list: await find.inFolder(words(body.folder), root) });
      case "public": {
        const { entries, questions, problem, page } = await (await grow()).findMissing(contactFrom(readOwn(inRoot("cv.md")) ?? "").github, root);
        wait.addFound({ entries: entries.map((entry) => ({ ...entry, gain: 3, from: "your public GitHub" })) }, root);
        if (questions.length) (await talk()).askInTalk(questions.map((ask) => ({ ask, line: null, kind: "changed" })), root, { next: true });
        return show({ looked: { lines: entries.length, questions: questions.length, problem, page } });
      }
      case "read":
        find.startFinding(all(body.picks).slice(0, 40), root);
        break;
      case "again":
        find.findAgain(root);
        break;
      case "keep": {
        const story = wait.loadFound(root).stories.find(({ title }) => title === body.title);
        if (!story) return no("That story does not wait here any more. Reload the page.", 409);
        const title = (await interviews()).addStory(story, "Your work", root);
        if (!title) return no("You already have a story with this title. Give that one another title first.", 409);
        wait.settleFound({ stories: [story.title] }, root);
        return show({ kept: title });
      }
      case "drop":
        wait.settleFound({ entries: all(body.entries), stories: typeof body.title === "string" ? [body.title] : [] }, root);
        break;
      case "seen":
        wait.settleFound({ left: true }, root);
        break;
      case "update":
        return show({ busy: (await moreOnCvs()).updateCvs(all(body.numbers), root) });
      case "right": {
        // What they do best in the new words they saw, and the CVs written again without the old ones.
        const best = new Map((Array.isArray(body.best) ? body.best : []).map(({ line, now } = {}) => [words(line), words(now).trim()]));
        if (best.size) await saveNote("strengths", [...new Set((readUser()?.strengths ?? []).map((line) => best.get(line) ?? line))].filter(Boolean));
        const { markThese, writeMarked } = await moreOnCvs();
        markThese((Array.isArray(body.lines) ? body.lines : []).map(({ n, line, now } = {}) => ({ n: words(n), line: words(line), now: words(now) || null })), root);
        writeMarked(root, all(body.numbers));
        (await work()).startWorker(root);
        break;
      }
      default:
        return no("I cannot do that right now.");
    }
    return show();
  } catch (err) {
    console.error("/api/you/work:", err);
    return no((await work()).reasonFor(err), 409);
  }
}

/** Change one thing in their history, or take it out when no words are left: see `editHistory`. `exact`: these are its lines as the file writes them, and not what somebody typed over them. `nth` and `others` are what `apart` says of it on the page. */
async function change(req: Request, taken: boolean) {
  const body = await readJsonObject<{ part?: unknown; title?: unknown; was?: unknown; text?: unknown; exact?: unknown; nth?: unknown; others?: unknown }>(req);
  const [was, typed] = [words(body?.was), taken ? "" : words(body?.text)];
  if (!was || (!taken && !typed.trim())) return no("Write something first, or press Delete to take it out.");
  const long = tooLong(typed, MAX_CV_SOURCE_CHARS);
  if (long) return no(long);
  const text = taken ? "" : body?.exact === true ? typed : signed(was, typed);
  if (text === null) return no("The first line said where you worked. Put it back, or this becomes part of the job above it.");
  const { noteAdded } = await moreOnCvs();
  const changed = await editHistory((cv) => changeThing(cv, { part: words(body?.part), was, nth: Number(body?.nth) || 0 }, text));
  if (!changed) {
    const cv = readOwn(inRoot("cv.md")) ?? "";
    if (unreadable(cv)) return no(UNREADABLE, 409);
    // One they saw beside it is another thing with the same title, and "Keep mine" would write over that.
    const [now, more] = [...aboveParts(cv), ...readHistory(cv)].filter(({ name }) => name === body?.part).flatMap(({ items }) => items).filter(({ title, text: lines }) => title === body?.title && !all(body?.others).includes(lines));
    return NextResponse.json(now && !more ? { error: CHANGED, now: now.text } : { error: "This is not in your work any more. Copy your words if you want to keep them, and add them again at the top of this page." }, { status: 409 });
  }
  const had = new Set(was.split("\n"));
  noteAdded(text.split("\n").filter((line) => /^\s*[-*+•]\s/.test(line) && !had.has(line)), callbackRoot());
  return NextResponse.json(changed);
}
export const PATCH = (req: Request) => change(req, false);
export const DELETE = (req: Request) => change(req, true);
