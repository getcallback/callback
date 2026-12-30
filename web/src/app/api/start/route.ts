import { NextResponse } from "next/server";
import { firstLook, meeting, readMeeting } from "@/app/start/meeting";
import type { Meeting } from "@/components/start/types";
import { callbackRoot } from "@/lib/callback";
import { MAX_CV_SOURCE_CHARS, tooLong } from "@/lib/cv/upload.mjs";
import { readJsonObject } from "@/lib/json-body";
import { movedOn } from "@/lib/kept-words.mjs";
import { typeset } from "@/lib/typeset.mjs";
import { plain, readGiven } from "@/lib/you/document";
import { sponsor } from "@/lib/you/server";
import { isEmail, tidyLink } from "@/lib/you/start.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const no = (error: string, status = 400) => NextResponse.json({ error }, { status });
const show = async () => NextResponse.json(await readMeeting());
const text = (value: unknown, max = Infinity) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const picks = (value: unknown) => (Array.isArray(value) ? value.map((one) => text(one, 200)).filter(Boolean).slice(0, 20) : []);
/** When the answer their window began from was given, for as long as it says so. */
const began = (from: unknown) => (typeof from === "string" || from === null ? { from } : {});
/** One answer of theirs, as the page sends it. `asked`: the question as it stood there. */
const readAnswer = (one: Record<string, unknown>) => ({ id: text(one.id, 80), picked: picks(one.picked), said: text(one.said), skipped: one.skipped === true, ...(typeof one.asked === "string" && { asked: text(one.asked, 1000) }), ...(typeof one.ends === "string" && { ends: text(one.ends, 10) }), ...began(one.from) });
/** Shorter than this there is nothing to work from. A few plain lines are longer. */
const SHORTEST = 120;

export const GET = show;

/** One move in the first meeting. It is on disk before Claude is asked about it, and nothing here waits for Claude. */
export async function POST(req: Request) {
  const root = callbackRoot();
  const m = await meeting();
  /** What they typed beside their CV, or what stops me. */
  const giveMore = async (github: unknown, ai: unknown) => {
    const tooMuch = tooLong(ai);
    if (!tooMuch) await m.setMore({ github: text(github, 200), ai: plain(text(ai)) }, root);
    return tooMuch;
  };
  try {
    if (req.headers.get("content-type")?.startsWith("multipart/")) {
      const read = await readGiven(req);
      if ("error" in read) return no(read.error);
      if (read.form.get("more")) {
        if (read.given.length < SHORTEST) return no("I found almost no text in that file. Save your page as a PDF once more.");
        await m.setMore({ profile: { file: read.from, text: read.given } }, root);
        return show();
      }
      if (read.given.length < SHORTEST) return no("That is too little to work from. Tell me what you studied or where you worked, one thing you made or did there, and what you used.");
      const tooMuch = await giveMore(read.form.get("github"), read.form.get("ai"));
      if (tooMuch) return no(tooMuch);
      await m.begin({ text: read.given, file: read.from === "what they typed" ? null : read.from }, root);
      return show();
    }
    const body = await readJsonObject<Record<string, unknown>>(req);
    if (body?.do === "existing") {
      const tooMuch = await giveMore(body.github, body.ai);
      if (tooMuch) return no(tooMuch);
      await m.beginAgain(root);
      return show();
    }
    const tooMuchPost = body?.do === "door" ? tooLong(body.post, MAX_CV_SOURCE_CHARS) : null;
    if (tooMuchPost) return no(tooMuchPost);
    if (body?.do === "more") {
      await m.setMore({ profile: null }, root);
      return show();
    }
    if (body?.do === "door") {
      await m.setDoor(body, root);
      return show();
    }
    const saved = m.loadMeeting(root);
    if (!saved?.source) return no("Give me your CV first.", 409);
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
        // What I asked is kept as I wrote it, and not as the page shows it.
        const asks = m.doubtsOf(saved);
        const answers = (Array.isArray(body.answers) ? (body.answers as Record<string, unknown>[]) : [body]).slice(0, 20).map((one) => ({ words: text(one?.words), asked: asks.find((ask) => typeset(ask) === one?.asked) ?? text(one?.asked, 1000) })).filter(({ words }) => words);
        if (!answers.length) return no("Tell me what is not right.");
        const tooMuch = answers.map(({ words }) => tooLong(words)).find(Boolean);
        if (tooMuch) return no(tooMuch);
        const steps = await m.putRight(answers, root);
        if (steps.length) await m.startSteps(steps, root);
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
        const lowest = body.lowest as Record<string, unknown> | undefined;
        const rows = Array.isArray(body.rows) ? (body.rows as Record<string, unknown>[]).slice(0, 20) : undefined;
        const tooMuch = [lowest, ...(rows ?? [])].map((one) => tooLong(one?.said)).find(Boolean);
        if (tooMuch) return no(tooMuch);
        const steps = await m.saveAnswer(rows ? { rows: rows.map(readAnswer) } : { ...readAnswer(body), ...(lowest && { lowest: { ...readAnswer(lowest), id: "lowest", skipped: !text(lowest.said) && !picks(lowest.picked).length } }) }, root);
        if (steps.length) await m.startSteps(steps, root);
        // Words have to be understood before I know where to look. That step starts the search itself.
        if (!steps.some((name) => name.startsWith("answer:"))) m.startLooking(m.loadMeeting(root), root);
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
      case "post":
        await (await firstLook()).sayPost({ id: text(body.id, 200), want: typeof body.want === "boolean" ? body.want : null, why: text(body.why) }, root);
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
