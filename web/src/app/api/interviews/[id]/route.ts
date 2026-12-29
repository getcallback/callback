import { NextResponse } from "next/server";
import { callbackRoot } from "@/lib/callback";
import { tooLong } from "@/lib/cv/upload.mjs";
import { interviews, openSession } from "@/lib/interviews/server";
import type { Code } from "@/lib/interviews/types";
import { readJsonObject } from "@/lib/json-body";
import { whyNotSaved } from "@/lib/their-folder.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };
const refuse = (error: string, status = 400) => NextResponse.json({ error }, { status });
const GONE = "This one was deleted.";
const KEPT = "What you wrote is still in the box, so copy it if you need it. Then open this page again.";
/** The refusal when nothing can be saved now, or null. src/proxy.ts leaves it to this route. */
const locked = () => { const why = whyNotSaved(callbackRoot()); return why === null ? null : refuse(why, 507); };
const seconds = (value: unknown) => (typeof value === "number" && value > 0 ? Math.round(value) : null);

export async function GET(_req: Request, { params }: Context) {
  const session = await openSession((await params).id);
  return session ? NextResponse.json({ session }) : refuse(GONE, 404);
}

/** One move in a practice round. The answer is on disk before Claude is asked about it. */
export async function POST(req: Request, { params }: Context) {
  const { id } = await params;
  const root = callbackRoot();
  const agent = await interviews();
  const body = await readJsonObject<{ do?: string; at?: unknown; text?: unknown; seconds?: unknown; spent?: unknown; code?: Partial<Code> | null; straight?: unknown }>(req);
  const cannot = /^(?:run|ready)$/.test(body?.do ?? "") ? null : locked();
  if (cannot) return cannot;
  const found = agent.loadSession(id, root);
  if (!found) return refuse(GONE, 404);
  const session = agent.viewSession(found, root);
  const last = session.kind === "practice" ? session.turns.at(-1) : undefined;
  // In a practice without stops I read their answers while they go on.
  const straight = session.kind === "practice" && session.straight;
  const busy = Boolean((session.working.feedback && !straight) || session.working.debrief);
  // Another window can delete it at any moment.
  const show = async (saving: Promise<typeof found | null>) => { const saved = await saving; return saved ? NextResponse.json({ session: agent.viewSession(saved, root) }) : refuse(GONE, 404); };

  if (body?.do === "debrief" && session.kind !== "plan" && !busy) {
    if (session.kind === "practice") {
      if (!session.turns.some((turn) => (straight ? turn.answer !== null : turn.feedback))) return refuse("Answer at least one question first.");
      if (!session.ended) await agent.finish(id, root);
    }
    return show(agent.startSteps(id, ["debrief"], root));
  }
  // Another window is further than this one, so what they pressed shows where the practice is now.
  if (/^(?:next|again)$/.test(body?.do ?? "") && session.kind === "practice" && (session.ended || last?.answer === null)) return NextResponse.json({ session });
  if (session.kind !== "practice" || session.ended) return refuse(body?.do === "answer" ? `This practice was finished in another window. ${KEPT}` : "This one is finished.", 409);
  // `at`: the place of the question they answer. Another window can have gone on to the next one, and this is no answer to that.
  if (body?.do === "answer" && last && (last.answer !== null || (typeof body.at === "number" && body.at !== session.turns.length - 1))) return refuse(`This question was answered in another window. ${KEPT}`, 409);
  if (busy) return refuse("I am still reading your last answer.", 409);

  if (body?.do === "pace" && typeof body.straight === "boolean") return show(agent.choosePace(id, body.straight, root));

  const { language, text: written } = body?.code ?? {};
  const code = typeof written === "string" && written.trim() && language && Object.hasOwn(agent.LANGUAGES, language) ? { language, text: written.trimEnd() } : null;
  const long = tooLong(body?.text) ?? tooLong(code?.text);
  if (long) return refuse(long);

  if (body?.do === "ready" && code && last?.answer === null) {
    await agent.getReady(code.language);
    return NextResponse.json({ ok: true });
  }
  if (body?.do === "run" && code && last?.answer === null) {
    try {
      const ran = await agent.runExamples(id, code, root);
      return ran ? NextResponse.json({ ran }) : refuse(`I cannot run this one in ${code.language}.`);
    } catch (error) {
      console.error(error);
      return refuse("I could not start the browser I run code in. You can still send your answer, and I will follow it by hand.", 500);
    }
  }
  if (body?.do === "answer") {
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!last) return refuse("There is no question waiting for an answer.", 409);
    if (!text && !code) return refuse(agent.roundFor(session.round, session).code ? "Write some code or say your approach first." : "Say or type an answer first.");
    await agent.saveAnswer(id, { text, seconds: seconds(body.seconds), spent: seconds(body.spent), code }, root);
    // The last question of the round has nothing after it to think of, unless they ask for one more.
    const asked = new Set(session.turns.map((turn) => turn.question)).size;
    const more = asked < agent.roundFor(session.round, session).questions;
    if (straight && !more) {
      await agent.finish(id, root);
      return show(agent.startSteps(id, ["debrief"], root));
    }
    // One that is still reading takes this answer too when it is done.
    return show(agent.startSteps(id, [...(straight && session.working.feedback ? [] : ["feedback" as const]), ...(more ? ["question" as const] : [])], root));
  }
  if (body?.do === "feedback" && last && last.answer !== null && !last.feedback && !straight) return show(agent.startSteps(id, ["feedback"], root));
  if (body?.do === "next") {
    if (last && !straight && !last.feedback && !session.problems.feedback) return refuse("I am still reading your last answer.", 409); // one I could not read must not hold them there
    const saved = agent.nextQuestion(id, root);
    return (await saved)?.kind === "practice" && !session.next && !session.working.question ? show(agent.startSteps(id, ["question"], root)) : show(saved);
  }
  if (body?.do === "again" && last?.feedback) return show(agent.answerAgain(id, root));
  return refuse("I cannot do that right now.", 409);
}

export async function DELETE(_req: Request, { params }: Context) {
  return locked() ?? ((await interviews()).removeSession((await params).id, callbackRoot()) ? NextResponse.json({ ok: true }) : refuse(GONE, 404));
}
