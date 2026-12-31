import { NextResponse } from "next/server";
import { callbackRoot } from "@/lib/callback";
import { tooLong } from "@/lib/cv/upload.mjs";
import { countWords } from "@/lib/dictation.mjs";
import { agent as agentModule, kits, notToday, readApplications, work } from "@/lib/agent/server";
import type { Application } from "@/lib/agent/types";
import { interviews } from "@/lib/interviews/server";
import type { Meeting, PayWords } from "@/lib/interviews/types";
import { readJsonObject } from "@/lib/json-body";
import { movedOn } from "@/lib/kept-words.mjs";
import { isDay } from "@/lib/you/start.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const refuse = (error: string, status = 400) => NextResponse.json({ error }, { status });
/** What they remember of a whole interview, or the text of its recording. */
const LONGEST_TOLD = 120_000;

/** Everything known about one application's interviews, and the plan made for it. */
export async function GET(req: Request) {
  const root = callbackRoot();
  const agent = await interviews();
  const found = agent.loadTarget(new URL(req.url).searchParams.get("job") ?? "", root);
  if (!found) return refuse("This application is no longer on your list.", 404);
  // What only the coach reads stays here.
  const { post: _post, cv: _cv, letter: _letter, doubts: _doubts, ask_first: _ask, ...target } = found;
  const plan = await planFor(target.n);
  return NextResponse.json({ target, plan, others: plan?.kind === "plan" ? agent.otherDates(target.n, plan.date, root) : [], rounds: agent.roundsFor({ target: found }, root), ...await dayFor(target.n) });
}

/** What they need on the day besides the questions: the talk itself, what to say about pay, and what to ask when no plan has that. */
async function dayFor(n: string): Promise<{ meeting: Meeting | null; pay: PayWords | null; asks: string[] }> {
  const root = callbackRoot();
  const held = (await kits()).loadKit(n, root)?.interview;
  const meeting = held && !held.off ? { starts: held.starts, there: held.there, minutes: held.minutes, link: held.link, round_name: held.round_name, with: held.with, does: held.does, roles: held.roles, notes: held.notes } : null;
  const [applications, { onTheCall }] = await Promise.all([readApplications(), agentModule<{ onTheCall(applications: Application[], root: string): { applications: { pay: PayWords; asks: string[] }[] } }>("call")]);
  const [call] = onTheCall(applications.filter((one) => one.n === n), root).applications;
  return { meeting, pay: call ? { say: call.pay.say, now: call.pay.now } : null, asks: call?.asks ?? [] };
}

/** The plan for the day they meet. When there is none yet, it makes itself. The page is worth reading without it. */
async function planFor(n: string) {
  try {
    const [agent, root] = [await interviews(), callbackRoot()];
    const saved = agent.planAhead(n, root);
    const plan = saved && agent.viewSession(saved, root);
    if (plan?.working.plan) (await work()).startWorker(root);
    return plan;
  } catch (err) {
    console.error("The practice was not planned:", err);
    return null;
  }
}

/** Start a practice round, a plan, or the debrief of a real interview. Or put right what I believe about a job's rounds. */
export async function POST(req: Request) {
  const body = await readJsonObject<Record<string, unknown>>(req);
  if (!body) return refuse("Only part of it arrived. Try again.");
  const long = tooLong(body.told_rounds) ?? tooLong(body.notes) ?? tooLong(body.told, LONGEST_TOLD);
  if (long) return refuse(long);
  const root = callbackRoot();
  const agent = await interviews();
  const n = typeof body.n === "string" && /^\d{1,6}$/.test(body.n) ? body.n : null;
  const round = typeof body.round === "string" && Object.hasOwn(agent.ROUNDS, body.round) ? body.round : null;
  const track = typeof body.track === "string" && Object.hasOwn(agent.TRACKS, body.track) ? body.track : null;
  const date = typeof body.date === "string" && isDay(body.date) ? body.date : null;
  try {
    if (body.do === "not_today") {
      await notToday();
      return NextResponse.json({ ok: true });
    }
    if (body.do === "practice") {
      const after = typeof body.after === "string" && agent.loadSession(body.after, root)?.kind === "real" ? body.after : null;
      if (!round && !after) return refuse("Pick a round to practise.");
      const story = typeof body.story === "string" && agent.loadStories(root).some((s) => s.title === body.story) ? body.story : null;
      const spot = typeof body.spot === "string" && body.spot.trim() && !tooLong(body.spot) ? body.spot : null;
      const { id } = agent.startPractice({ round, after, n, story, short: body.short === true, spot, track, write: typeof body.write === "string" ? body.write : null }, root);
      if (body.straight === true) await agent.choosePace(id, true, root);
      await agent.startSteps(id, ["question"], root);
      return NextResponse.json({ id }, { status: 201 });
    }
    if (body.do === "correct") {
      const target = n && agent.loadTarget(n, root);
      if (!target) return refuse("This application is no longer on your list.", 404);
      const told = typeof body.told_rounds === "string" ? body.told_rounds.trim() : null;
      const other = told !== null && movedOn(body.from, target.told_rounds, told);
      if (other) return NextResponse.json(other, { status: 409 });
      if (told && !agent.roundsIn(told, target.track).length) return refuse("I could not find a round I know in that. Name them, such as online test, coding, system design.");
      (await kits()).saveKit(target.n, { ...(track && { track }), ...(told !== null && { told_rounds: told }) }, root);
      return NextResponse.json({ ok: true });
    }
    if (body.do === "plan") {
      const hours = Number(body.hours);
      if (!n || !round) return refuse("Pick the application and the round.");
      if (!date || date < new Date().toLocaleDateString("en-CA")) return refuse("Give the day of the interview, today or later.");
      if (!(hours >= 0.5 && hours <= 12)) return refuse("Give the hours a day you have, from half an hour to 12.");
      const planned = agent.startPlan({ n, date, round, hours, notes: typeof body.notes === "string" ? body.notes.trim() : "", auto: body.auto === true }, root);
      if ((await kits()).loadKit(n, root)?.interview_on !== date) (await agentModule<{ setInterview(n: string, when: { date: string }, root: string): unknown }>("reply")).setInterview(n, { date }, root);
      (await work()).startWorker(root);
      return NextResponse.json({ plan: agent.viewSession(planned, root) }, { status: 201 });
    }
    if (body.do === "real") {
      const told = typeof body.told === "string" ? body.told.trim() : "";
      if (countWords(told) < 15) return refuse("Tell me a bit more: what they asked, and what you said.");
      if (!date) return refuse("Give the day it happened.");
      const { id } = agent.startReal({ n, company: typeof body.company === "string" ? body.company.slice(0, 120) : "", round, date, told }, root);
      // They said it is the talk I had a day for, so nothing announces that one any more.
      if (n && body.same === true) (await agentModule<{ tookPlace(n: string, date: string, root: string): void }>("reply")).tookPlace(n, date, root);
      await agent.startSteps(id, ["debrief"], root);
      return NextResponse.json({ id }, { status: 201 });
    }
    return refuse("I do not know how to do that.");
  } catch (err) {
    return refuse((err as Error).message);
  }
}
