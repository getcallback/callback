import { NextResponse } from "next/server";
import { meeting, readMeeting } from "@/app/start/meeting";
import type { Meeting } from "@/components/start/types";
import { callbackRoot } from "@/lib/callback";
import { MAX_CV_SOURCE_CHARS, tooLong } from "@/lib/cv/upload.mjs";
import { readJsonObject } from "@/lib/json-body";
import { movedOn } from "@/lib/kept-words.mjs";
import { readGiven } from "@/lib/you/document";
import { sponsor } from "@/lib/you/server";
import { isEmail, tidyLink } from "@/lib/you/start.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const no = (error: string, status = 400) => NextResponse.json({ error }, { status });
const show = async () => NextResponse.json(await readMeeting());
const text = (value: unknown, max = Infinity) => (typeof value === "string" ? value.trim().slice(0, max) : "");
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
    const long = tooLong(body?.words) ?? tooLong(body?.said) ?? tooLong(body?.text, MAX_CV_SOURCE_CHARS);
    if (long) return no(long);
    switch (body?.do) {
      case "retry": {
        const failed = m.stopped(saved);
        if (failed.length) await m.startSteps(failed, root);
        break;
      }
      case "fix": {
        const words = text(body.words);
        if (!words) return no("Tell me what is not right.");
        // The same words from another window, while the first ones are not in their CV yet, are said once.
        let twice = false;
        await m.change((now) => {
          const last = now!.fixes.at(-1);
          twice = last?.words === words && !last.on;
          return twice ? null : { fixes: [...now!.fixes, { words, asked: m.doubtsOf(now!) }] };
        }, root);
        if (!twice || (m.viewMeeting(root) as Meeting).problem) await m.startSteps(["copy", "introduce"], root);
        break;
      }
      case "cv": {
        const markdown = text(body.text);
        if (markdown.length < SHORTEST) return no("That is too short to be a whole CV.");
        const other = movedOn(body.from, saved.cv?.markdown, markdown);
        if (other) return NextResponse.json(other, { status: 409 });
        await m.writeCv(markdown, root);
        break;
      }
      case "agree":
        await m.change(() => ({ agreed: new Date().toISOString() }), root);
        break;
      case "answer": {
        const picked = Array.isArray(body.picked) ? body.picked.map((value) => text(value, 200)).filter(Boolean).slice(0, 20) : [];
        const steps = await m.saveAnswer({ id: text(body.id, 80), picked, said: text(body.said), skipped: body.skipped === true, ...(typeof body.ends === "string" && { ends: text(body.ends, 10) }), ...((typeof body.from === "string" || body.from === null) && { from: body.from }) }, root);
        // Words have to be understood before I know where to look. That step starts the search itself.
        if (steps.length) await m.startSteps(steps, root);
        else m.startLooking(m.loadMeeting(root), root);
        break;
      }
      case "details": {
        const { contact, country, years, current } = body as { contact?: Record<string, unknown>; country?: unknown; years?: unknown; current?: unknown };
        const named = Object.fromEntries(["full_name", "email", "phone"].flatMap((key) => (typeof contact?.[key] === "string" ? [[key, tidyLink(text(contact[key], 200), key)]] : [])));
        if (named.full_name === "") return no("I need your name for your CV.");
        if (named.email === "") return no("I need your email address for your CV.");
        if ("email" in named && !isEmail(named.email)) return no("That email address does not look right.");
        if (years !== undefined && !(typeof years === "number" && years >= 0 && years <= 60)) return no("Give your years of experience as a number.");
        const typedCountry = typeof country === "string" ? text(country, 60) : "";
        const known = typedCountry && (await sponsor()).countryTyped(typedCountry);
        if (known === null) return no("I do not know a country by that name. Write its usual name in English.");
        const { facts } = m.viewMeeting(root) as Meeting;
        const [[name, typed]] = Object.entries({ ...named, country, years, current }).filter(([, value]) => value !== undefined).concat([["", ""]]);
        const other = name && movedOn(body.from, ({ ...facts.contact, country: facts.country, years: facts.years, current: facts.current } as Record<string, unknown>)[name], typed);
        if (other) return NextResponse.json({ ...other, error: `This was changed somewhere else too. It says “${other.now}” there, and I kept that. To have yours instead, save it once more.` }, { status: 409 });
        await m.change((now) => ({ details: {
          ...now!.details, contact: { ...now!.details.contact, ...named },
          ...(typeof country === "string" && { country: known }), ...(typeof years === "number" && { years }), ...(typeof current === "string" && { current: text(current, 100) }),
        } }), root);
        m.startLooking(m.loadMeeting(root), root);
        break;
      }
      case "dates":
        await m.dateJob({ company: text(body.company), role: text(body.role), was: text(body.was) }, text(body.dates, 80), root);
        break;
      case "line":
        await m.sayLine({ id: text(body.id, 200), value: typeof body.value === "string" ? body.value : null, words: text(body.said) }, root);
        break;
      case "go":
        await m.settle({ without: body.without === true }, root);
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
