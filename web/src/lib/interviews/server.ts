import "server-only";
import { cache as oncePerPage } from "react";
import { callbackRoot } from "@/lib/callback";
import { agent, readApplications } from "@/lib/agent/server";
import type { Application } from "@/lib/agent/types";
import { byQuestion, thanksOf } from "./words.mjs";
import type { Code, Exercise, JobRow, NewStory, OtherDate, PastRow, Ran, Round, RoundId, RoundSet, Session, Story, Target, Tracks } from "./types";

type StepName = "question" | "feedback" | "debrief";
type InterviewModule = {
  ROUNDS: Record<RoundId, unknown>;
  TRACKS: Tracks;
  LANGUAGES: Record<string, string>;
  roundFor(id: RoundId, who: { track?: string; level?: string }): Round & { ask: string; who: string };
  languagesFor(round: Round): string[];
  roundsFor(about: { target?: Target | null; track?: string | null }, root: string): RoundSet;
  roundsIn(text: string, track: string): { id: RoundId }[];
  loadSession(id: string, root: string): Session | null;
  listSessions(root: string): Session[];
  viewSession(session: Session, root: string): Session;
  removeSession(id: string, root: string): boolean;
  loadTarget(n: string, root: string): (Target & { post: string; cv: string; letter: string; doubts: string[]; ask_first: string[] }) | null;
  loadStories(root: string): Story[];
  practicePlan(root: string): string;
  exerciseNow(applications: Application[], root: string): Exercise | null;
  comesBack(session: Session, root: string): string | null;
  planAhead(n: string, root: string): Session | null;
  otherDates(n: string, until: string, root: string): OtherDate[];
  startPractice(input: { round: string | null; after: string | null; n: string | null; story: string | null; short: boolean; spot: string | null; track: string | null; write: string | null }, root: string): Session;
  startReal(input: { n: string | null; company: string; round: string | null; date: string; told: string }, root: string): Session;
  startPlan(input: { n: string; date: string; round: string; hours: number; notes: string; auto: boolean }, root: string): Session;
  choosePace(id: string, straight: boolean, root: string): Promise<Session>;
  saveAnswer(id: string, input: { text: string; seconds: number | null; spent: number | null; code: Code | null }, root: string): Promise<Session>;
  runExamples(id: string, code: Code, root: string): Promise<Ran[] | null>;
  getReady(language: string): Promise<void>;
  nextQuestion(id: string, root: string): Promise<Session>;
  answerAgain(id: string, root: string): Promise<Session>;
  finish(id: string, root: string): Promise<Session>;
  startSteps(id: string, names: StepName[], root: string): Promise<Session>;
  resumeSession(id: string, root: string): Promise<unknown>;
  editStory(input: { title: string; part: string; text: string }, root: string): boolean;
  addStory(story: NewStory, source: string, root: string): string | null;
  renameStory(title: string, to: string, root: string): string | null;
  removeStory(title: string, root: string): boolean;
};

export const interviews = () => agent<InterviewModule>("interview");

/** A session as it is now. What a stop cut off, or Claude was away for, goes on when they look at it. */
export async function openSession(id: string): Promise<Session | null> {
  const [module, root] = [await interviews(), callbackRoot()];
  await module.resumeSession(id, root).catch((err) => console.error("The interview did not resume:", err)); // it can still be read
  const session = module.loadSession(id, root);
  if (!session) return null;
  const view = module.viewSession(session, root);
  return view.kind === "practice" && view.spot && view.debrief ? { ...view, back: module.comesBack(view, root) } : view;
}

/** The round of a session, as the person in it meets it, with the languages they can write it in. */
export async function roundOf(session: Session): Promise<{ round: Round; languages: Record<string, string> } | null> {
  if (!session.round) return null;
  const { roundFor, languagesFor, LANGUAGES } = await interviews();
  const { ask: _ask, who: _who, ...round } = roundFor(session.round, session);
  if (session.kind === "practice" && session.spot) round.name = "Short exercise";
  return { round, languages: Object.fromEntries(languagesFor(round).map((name) => [name, LANGUAGES[name]])) };
}

/** Everything the Interviews screen lists. `track`: the kind of work to list rounds for, when they picked one. */
export const readInterviews = oncePerPage(async (track: string | null = null): Promise<{ rounds: RoundSet; tracks: Tracks; jobs: JobRow[]; past: PastRow[]; stories: Story[]; plan: string; exercise: Exercise | null; applications: Pick<Application, "n" | "company" | "title" | "stage">[] }> => {
  const root = callbackRoot();
  const module = await interviews();
  const applications = await readApplications();
  const sessions = module.listSessions(root).filter(({ kind }) => kind !== "plan").map((session) => module.viewSession(session, root));
  const today = new Date().toLocaleDateString("en-CA");
  const ahead = (day: string | null) => (day && day >= today ? day : null);
  const nameOf = (session: Session) => (session.kind === "practice" && session.spot) || session.round && module.roundFor(session.round, session).name;
  return {
    rounds: module.roundsFor({ track }, root), tracks: module.TRACKS, stories: module.loadStories(root), plan: module.practicePlan(root), exercise: module.exerciseNow(applications, root), applications: applications.map(({ n, company, title, stage }) => ({ n, company, title, stage })),
    jobs: applications.filter((entry) => entry.stage !== "closed" || entry.status === "Rejected").map(({ n, company, title, status, stage, off, signed_with, test, waits, ahead: open, message, sent, interview_on: day, interview_at: time, interview_there: there, interview_round: next, met, clash }) => {
      const hired = status === "Hired"; // once they signed there, no talk is ahead and nothing is left to practise
      const told = sessions.some((s) => s.kind === "real" && s.job?.n === n && s.date === day && (!open || [next, null, "full"].includes(s.round))); // it is ahead until they tell me how it went, even on its own day
      const date = hired || told ? null : ahead(day);
      const toldBefore = Boolean(date && met) && sessions.some((s) => s.kind === "real" && s.job?.n === n && s.date === met!.on); // so what they tell me next is about the one ahead
      const testOver = status === "Assessment" && (test ? (test.hours_left ?? 0) < 0 : waits?.on === "them"); // sent in, or past its day
      return { n, company, title, status, booked: !signed_with && (Boolean(date) || (stage === "interview" && !day && !off && !testOver)), date, time, there, clash: date && clash ? clash.sent ?? `Overlaps with ${clash.company}` : null, ...(day && day <= today ? { met: day, round: next as RoundId | null } : toldBefore ? { met: null, round: next as RoundId | null } : { met: met?.on ?? null, round: (met ? met.round : next) as RoundId | null }), closed: hired || stage === "closed", thanks: thanksOf({ message, sent }) };
    })
      .sort((a, b) => Number(b.booked) - Number(a.booked) || (a.date ?? "9").localeCompare(b.date ?? "9") || (a.time ?? "").localeCompare(b.time ?? "")),
    past: sessions.flatMap((s): PastRow[] => {
      // A practice that never got its first question holds nothing to read or carry on with.
      if (s.kind === "plan" || (s.kind === "practice" && !s.turns.length)) return [];
      const base = { id: s.id, n: s.job?.n ?? null, company: s.job?.company ?? null, score: s.score, verdict: s.kind === "practice" ? s.debrief?.move_on ?? null : null, round: s.round };
      if (s.kind === "real") return [{ ...base, kind: "real", title: nameOf(s) ?? "Interview", at: s.date, answers: s.debrief?.questions.length ?? 0, ended: s.date, done: Boolean(s.debrief) }];
      return [{ ...base, kind: "practice", title: nameOf(s) ?? "Practice", at: new Date(s.at).toLocaleDateString("en-CA"), answers: byQuestion(s.turns.filter((t) => t.answer !== null)).length, ended: s.ended && new Date(s.ended).toLocaleDateString("en-CA"), done: Boolean(s.ended) && s.score !== null }];
    }),
  };
});
