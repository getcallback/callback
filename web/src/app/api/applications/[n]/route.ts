import { NextResponse } from "next/server";
import { callbackRoot } from "@/lib/callback";
import { agent, didOf, givesAway, habits, kits, lookNow, questions, readApplications, readPost } from "@/lib/agent/server";
import type { Doubt, Kit } from "@/lib/agent/types";
import { stillStand } from "@/lib/applications.mjs";
import { isDay } from "@/lib/you/start.mjs";
import { readJsonObject } from "@/lib/json-body";
import { movedOn } from "@/lib/kept-words.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Claims in the user's own words that their history does not hold. `before`: what the last check found. When this one fails, the words are saved all the same, and what was found in those that still stand stays. `question`: the one on the form that this answers. */
async function doubts(text: string, kit: Kit, before: Doubt[] = [], question = ""): Promise<Doubt[]> {
  try {
    const post = kit.job_id ? await readPost(kit.job_id) : null;
    const { asksTerms, claimsWithoutProof } = await agent<{ asksTerms(question: string): boolean; claimsWithoutProof(text: string, about: { kit: Kit; post: string; said: string }, root: string): Promise<Doubt[]> }>("letter");
    return await claimsWithoutProof(text, { kit, post: post ?? "", said: asksTerms(question) ? text : "" }, callbackRoot());
  } catch (err) {
    // Its message can quote their words, so only its name goes in the log.
    console.error("The check of what they typed failed:", (err as Error).name, (err as NodeJS.ErrnoException).code ?? "");
    return stillStand(before, text);
  }
}

/** Save what the user changed in the letter, one answer, a message not sent yet, or the day of the interview, or say that they wrote to `person`. `no_show`: nobody came to it, and `false` takes that back. `goodbye`: they signed somewhere else and tell this company no, and `false` takes that back. `from`: the words their window started from. `swap`: bring back what was there before I wrote it again. `lever`: leave their other offer out of the reply. `did_first`: what came of the small thing they did before they wrote to somebody there, and null takes it back. */
export async function PATCH(req: Request, { params }: { params: Promise<{ n: string }> }) {
  const { n } = await params;
  const body = await readJsonObject<{ letter?: unknown; question?: unknown; answer?: unknown; interview_on?: unknown; interview_at?: unknown; no_show?: unknown; goodbye?: unknown; swap?: unknown; lever?: unknown; message?: unknown; body?: unknown; from?: unknown; person?: unknown; sent?: unknown; did_first?: unknown; promised?: unknown; done?: unknown }>(req);
  // All of it is here before the kit is read, so two windows that save at once are looked at one after the other.
  const [{ loadKit, saveKit, shareAnswer }, { keepEdit }, { markAgain }] = await Promise.all([kits(), habits(), agent<{ markAgain(n: string, root: string): unknown }>("untrue")]);
  if (/^\d{1,6}$/.test(n) && body?.interview_on !== undefined) {
    const day = body.interview_on || null;
    // An application made before Callback has no kit yet, so this can start one.
    const time = body.interview_at || null;
    if ((day !== null && (typeof day !== "string" || !isDay(day))) || (time !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(time))) || !(await readApplications()).some((entry) => entry.n === n)) return NextResponse.json({ error: "Give the day of the interview." }, { status: 400 });
    (await agent<{ setInterview(n: string, when: { date: string | null; time: string | null }, root: string): unknown }>("reply")).setInterview(n, { date: day, time: time as string | null }, callbackRoot());
    return NextResponse.json({ ok: true });
  }
  if (/^\d{1,6}$/.test(n) && typeof body?.goodbye === "boolean") {
    if (!(await readApplications()).some((entry) => entry.n === n)) return NextResponse.json({ error: "I do not have this application any more." }, { status: 404 });
    saveKit(n, { out_since: body.goodbye ? new Date().toLocaleDateString("en-CA") : undefined }, callbackRoot());
    return NextResponse.json({ ok: true });
  }
  const kit = /^\d{1,6}$/.test(n) ? loadKit(n, callbackRoot()) : null;
  if (!kit) return NextResponse.json({ error: "There is nothing prepared for this job yet." }, { status: 404 });
  if (typeof body?.no_show === "boolean") {
    const { noShowAt, undoNoShow } = await agent<{ noShowAt(n: string, root: string): Promise<void>; undoNoShow(n: string, root: string): Promise<unknown> }>("reply");
    try {
      await (body.no_show ? noShowAt : undoNoShow)(n, callbackRoot());
    } catch (err) {
      return NextResponse.json({ error: err instanceof Error ? err.message : "That did not save. Try again." }, { status: 409 });
    }
  } else if (body?.swap === true) (await agent<{ swapRewrite(n: string, root: string): unknown }>("application")).swapRewrite(n, callbackRoot());
  else if (typeof body?.person === "string") {
    try {
      (await agent<{ wroteTo(n: string, name: string, sent: boolean, root: string): void }>("people")).wroteTo(n, body.person, body.sent === true, callbackRoot());
    } catch (err) {
      return NextResponse.json({ error: (err as Error).message }, { status: 404 });
    }
  } else if (body?.did_first !== undefined) {
    const { did, error } = await didOf(body.did_first, kit.evaluation?.try_first?.what);
    if (error) return NextResponse.json({ error }, { status: 400 });
    const now = saveKit(n, { did_first: did }, callbackRoot());
    // A letter that says so is true from now on, or not any more. What an answer said with it before they took it back is a doubt again.
    const [letter, ...answers] = await Promise.all([now.letter ? doubts(now.letter, now, now.letter_doubts) : undefined, ...(did ? [] : now.answers ?? []).map((a) => (a.answer ? doubts(a.answer, now, a.doubts, a.question) : []))]);
    const added = (before: Doubt[] = [], found: Doubt[] = []) => [...before, ...found.filter((one) => !before.some((old) => JSON.stringify(old) === JSON.stringify(one)))];
    saveKit(n, (kept) => ({ ...(kept.letter === now.letter && { letter_doubts: letter }), ...(!did && { answers: kept.answers?.map((a, i) => (a.answer === now.answers?.[i]?.answer ? { ...a, doubts: added(a.doubts, answers[i]) } : a)) }) }), callbackRoot());
  } else if (typeof body?.promised === "string") (await agent<{ keptPromise(n: string, what: string, done: boolean, root: string): unknown }>("reply")).keptPromise(n, body.promised, body.done === true, callbackRoot());
  else if (body?.lever === null) saveKit(n, ({ offer }) => ({ offer: offer && { ...offer, lever: undefined } }), callbackRoot());
  else if (typeof body?.message === "string" && typeof body.body === "string") {
    const { message: at, body: words } = body as { message: string; body: string };
    const saved = kit.messages?.find((message) => message.at === at);
    if (!saved) return NextResponse.json({ error: "I have written a new message since, so this one is gone. Copy what you typed before you leave this page." }, { status: 404 });
    const other = movedOn(body.from, saved.body, words);
    if (other) return NextResponse.json(other, { status: 409 });
    saveKit(n, ({ messages = [] }) => ({ messages: messages.map((message) => (message.at === at ? { ...message, body: words } : message)) }), callbackRoot());
    await lookNow(); // the draft in their Gmail is this one
  } else if (typeof body?.letter === "string") {
    const other = movedOn(body.from, kit.letter, body.letter);
    if (other) return NextResponse.json(other, { status: 409 });
    // Their words are saved first. What the check finds in them is a warning beside them.
    if (kit.letter) keepEdit({ key: `${kit.n}:letter`, what: "a cover letter", company: kit.company, before: kit.letter, after: body.letter }, callbackRoot());
    saveKit(n, { letter: body.letter }, callbackRoot());
    markAgain(n, callbackRoot());
    saveKit(n, { letter_doubts: await doubts(body.letter, kit, kit.letter_doubts) }, callbackRoot());
  } else if (typeof body?.question === "string" && typeof body.answer === "string" && kit.answers?.some((a) => a.question === body.question)) {
    const { question, answer } = body as { question: string; answer: string };
    const asked = kit.answers.find((a) => a.question === question)!;
    const other = movedOn(body.from, asked.answer, answer);
    if (other) return NextResponse.json(other, { status: 409 });
    if (!asked.needs_you) keepEdit({ key: `${kit.n}:${question}`, what: "an answer on a form", company: kit.company, before: asked.answer, after: answer }, callbackRoot());
    saveKit(n, ({ answers = [] }) => ({ answers: answers.map((a) => (a.question === question ? { ...a, answer, from_you: true, from_last: undefined } : a)) }), callbackRoot());
    markAgain(n, callbackRoot());
    const [found, caution] = await Promise.all([doubts(answer, kit, asked.doubts, question), givesAway(question, answer)]);
    saveKit(n, ({ answers = [] }) => ({ answers: answers.map((a) => (a.question === question && a.answer === answer ? { ...a, doubts: found, caution } : a)) }), callbackRoot());
    if (answer && asked.needs_you) {
      shareAnswer(n, question, answer, callbackRoot());
      (await questions()).toldOnForm({ ...asked, company: kit.company, answer }, callbackRoot());
    }
  } else {
    return NextResponse.json({ error: "That did not save: the question is no longer on the form." }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
