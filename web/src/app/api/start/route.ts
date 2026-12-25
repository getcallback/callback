import { NextResponse } from "next/server";
import { meeting, readMeeting } from "@/app/start/meeting";
import type { Meeting } from "@/components/start/types";
import { callbackRoot } from "@/lib/callback";
import { readJsonObject } from "@/lib/json-body";
import { movedOn } from "@/lib/kept-words.mjs";
import { readGiven } from "@/lib/you/document";
import { startWhen } from "@/lib/you/notes.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const no = (error: string, status = 400) => NextResponse.json({ error }, { status });
const show = async () => NextResponse.json(await readMeeting());
const text = (value: unknown, max = 4000) => (typeof value === "string" ? value.trim().slice(0, max) : "");
/** Shorter than this there is nothing to work from. A few plain lines are longer. */
const SHORTEST = 120;

export const GET = show;

/** One move in the first meeting. It is on disk before Claude is asked about it, and nothing here waits for Claude. */
export async function POST(req: Request) {
  const root = callbackRoot();
  const m = await meeting();
  try {
    if (req.headers.get("content-type")?.startsWith("multipart/")) {
      const read = await readGiven(req);
      if ("error" in read) return no(read.error);
      if (read.given.length < SHORTEST) return no("That is too little to work from. Tell me what you studied or where you worked, one thing you made or did there, and what you used.");
      await m.begin({ text: read.given, file: read.from === "what they typed" ? null : read.from }, root);
      return show();
    }
    const body = await readJsonObject<Record<string, unknown>>(req);
    if (body?.do === "existing") {
      await m.beginAgain(root);
      return show();
    }
    const saved = m.loadMeeting(root);
    if (!saved) return no("Give me your CV first.", 409);
    if (saved.done) return show();
    switch (body?.do) {
      case "retry": {
        const failed = Object.entries((saved.problems ?? {}) as Record<string, unknown>).filter(([, problem]) => problem).map(([name]) => name);
        if (failed.length) await m.startSteps(failed, root);
        break;
      }
      case "fix": {
        const words = text(body.words);
        if (!words) return no("Tell me what is not right.");
        await m.change((now) => ({ fixes: [...now!.fixes, { words }] }), root);
        await m.startSteps(["copy", "introduce"], root);
        break;
      }
      case "cv": {
        const markdown = text(body.text, 60_000);
        if (markdown.length < SHORTEST) return no("That is too short to be a whole CV.");
        const other = movedOn(body.from, saved.cv?.markdown, markdown);
        if (other) return NextResponse.json(other, { status: 409 });
        await m.change((now) => ({ cv: { ...now!.cv, markdown, check: [] } }), root);
        break;
      }
      case "agree":
        await m.change(() => ({ agreed: new Date().toISOString() }), root);
        break;
      case "answer": {
        const picked = Array.isArray(body.picked) ? body.picked.map((value) => text(value, 200)).filter(Boolean).slice(0, 20) : [];
        const steps = await m.saveAnswer({ id: text(body.id, 80), picked, said: text(body.said), skipped: body.skipped === true, ...((typeof body.from === "string" || body.from === null) && { from: body.from }) }, root);
        // Words have to be understood before I know where to look. That step starts the search itself.
        if (steps.length) await m.startSteps(steps, root);
        else m.startLooking(m.loadMeeting(root), root);
        break;
      }
      case "details": {
        const { contact, country, years, current } = body as { contact?: Record<string, unknown>; country?: unknown; years?: unknown; current?: unknown };
        const when = typeof body.start === "string" ? startWhen(text(body.start, 100)) : null;
        if (typeof body.start === "string" && when === null) return no("Write a month or a day, such as June 2027, or what it depends on, such as after my exams.");
        const notice = when ?? body.notice;
        const named = Object.fromEntries(["full_name", "email", "phone"].flatMap((key) => (typeof contact?.[key] === "string" ? [[key, text(contact[key], 200)]] : [])));
        if (named.full_name === "") return no("I need your name for your CV.");
        if (named.email === "") return no("I need your email address for your CV.");
        if ("email" in named && !/^\S+@\S+\.\S+$/.test(named.email)) return no("That email address does not look right.");
        if (years !== undefined && !(typeof years === "number" && years >= 0 && years <= 60)) return no("Give your years of experience as a number.");
        const { facts } = m.viewMeeting(root) as Meeting;
        const [[name, typed]] = Object.entries({ ...named, country, years, current }).filter(([, value]) => value !== undefined).concat([["", ""]]);
        const other = name && movedOn(body.from, ({ ...facts.contact, country: facts.country, years: facts.years, current: facts.current } as Record<string, unknown>)[name], typed);
        if (other) return NextResponse.json({ ...other, error: `This was changed somewhere else too. It says “${other.now}” there, and I kept that. To have yours instead, save it once more.` }, { status: 409 });
        await m.change((now) => ({ details: {
          ...now!.details, contact: { ...now!.details.contact, ...named },
          ...(typeof country === "string" && { country: text(country, 60) }), ...(typeof years === "number" && { years }), ...(typeof current === "string" && { current: text(current, 100) }),
          ...(typeof notice === "number" && notice >= 0 && notice <= 365 ? { notice, start: "" } : typeof notice === "string" && { notice: null, start: notice }),
        } }), root);
        m.startLooking(m.loadMeeting(root), root);
        break;
      }
      case "go":
        await m.settle({ timezone: text(body.timezone, 60) || "UTC" }, root);
        break;
      default:
        return no("I cannot do that right now.");
    }
    return show();
  } catch (err) {
    if (err instanceof Error && "now" in err) return NextResponse.json({ error: err.message, now: err.now }, { status: 409 });
    console.error("/api/start:", err);
    return no((err as Error).message || "That did not save. Try again.", 409);
  }
}
