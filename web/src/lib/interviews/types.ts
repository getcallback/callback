export type RoundId = "full" | "recruiter" | "recorded" | "test" | "dsa" | "coding" | "sql" | "build" | "debug" | "lld" | "withai" | "depth" | "design" | "projects" | "manager" | "people" | "behaviour" | "pay";
/** `code`: they get an editor, in one of `languages`, and `language` is my pick. `tested`: what they write is run on tests. `starts`: it opens with the code on the screen, ready to fix. */
export type Round = { id: RoundId; name: string; minutes: number; questions: number; about: string; listens: string[]; code?: boolean; tested?: boolean; starts?: boolean; language?: string; languages?: string[]; /** The jobs of the people who will be there, when their message said so and this is the round it is about. */ panel?: string[]; turned_down?: TurnedDown[] };
/** Why someone else was turned down: one person's account, `by` whom and where. */
type TurnedDown = { why: string; company: string | null; by: string; url: string };
/** What a question comes from, and the page that says so: what people said of interviews at this company, or, with a `source`, a question that somebody was asked, which it is or is `built` on. */
export type Reported = { question: string; url: string; company?: string | null; source?: string; built?: boolean };
/** A round this job is likely to hold: where I learned it, in whose words, and the day they had the real one. */
export type LikelyRound = Round & { from: "you" | "post" | "reports" | "study" | "typical"; said: string | null; link: string | null; held: string | null };
/** `start` is the one they need most. */
export type RoundSet = { track: string; level: string; likely: LikelyRound[]; others: Round[]; start: { id: RoundId; why: string }; /** The practice of that round they stopped partway, for a job. */ carry_on: string | null };
export type Tracks = Record<string, { name: string }>;

export type Feedback = {
  score: number; verdict: string; fix: string; wrong: string | null; unbacked: string | null;
  /** Null when they were asked about work they have never done. Then `fix` is what to build or measure. */
  stronger: string | null;
  quote: string | null; quote_helped: boolean; quote_why: string | null;
};
/** `traces` is what I followed by hand where I could not run it. `ok`: what the code gives is what it should. */
export type CodeFeedback = {
  score: number; works: "yes" | "no" | "unfinished" | "no_code"; traces: { input: string; gives: string; should: string; ok: boolean }[];
  breaks_at: number | null; breaks: string | null; cost: string | null; wrong: string | null; verdict: string; fix: string; adds: string; pattern: string | null; practise: string; solution: string | null;
};
export type Code = { language: string; text: string };
/** One test, run. `shown`: it was an example on the screen. `stopped`: the seconds it had before I stopped it. `skipped`: the ones before it took too much time or memory. */
export type Ran = { what: string; input: string; shown: boolean; ok: boolean; /** Not right, and only because the same values come in another order. */ mixed?: boolean; got?: string; should?: string; error?: string; line?: number; printed?: string; stopped?: number; skipped?: boolean };
/** `shown` is what the interviewer put on the screen. `seconds` they spoke for, `spent` on the question in all. The optional ones are missing from older rounds. */
export type Turn = {
  question: string; tests: string; follow_up: boolean; again: boolean; answer: string | null; seconds: number | null; feedback: Feedback | CodeFeedback | null;
  /** The job of the person who would ask it, when their message said who will be there. */
  by?: string | null; real?: Reported | null; shown?: string | null; code?: Code | null; spent?: number | null;
  /** The language I can run an answer in, if any. What came out of the code they sent, or why it could not be run. */
  runs?: string | null; ran?: Ran[] | null; cannot?: string | null;
};

export type NewStory = { theme: string; title: string; situation: string; task: string; action: string; result: string; reflection: string; good_for: string };
export type Verdict = "yes" | "close" | "no";
export type PracticeDebrief = {
  move_on: Verdict; headline: string; ready: string[]; not_ready: string[];
  /** `better` is only for what was told badly. It and `kind` are missing from older rounds. */
  work_on: { what: string; how: string; kind?: "told_badly" | "never_done" | "habit"; better?: string | null }[];
  stories: { story: string; use_for: string; add: string | null }[]; new_story: NewStory | null; improved?: string[];
  /** After the call about an offer: their words, and what to say in their place. */
  say_better?: { said: string; better: string }[];
};
export type RealDebrief = {
  headline: string;
  /** `build` is what to build or measure, in place of `better`, where the gap is work they have never done. */
  questions: { question: string; said: string | null; went: "strong" | "fair" | "gap"; missing: string | null; better: string | null; build?: string | null }[];
  they_care_about: { what: string; quote: string | null; use: string }[]; about_them: { sign: string; quote: string; ask: string }[];
  next_round: string[]; do_next: string[]; thank_you?: string[]; hear_by?: string | null; new_story: NewStory | null;
};
export type Plan = {
  days: { date: string; focus: string; tasks: { do: string; minutes: number; round: RoundId | null }[] }[];
  anchor: string; remember: string[]; likely: { question: string; open_with: string }[]; ask_them: string[];
};

/** `message`: why it stopped, in words for them. */
/** `limit`: Claude is away, `error` says why, and I go on by myself. `final`: trying again cannot help. */
export type Problem = { limit: boolean; error?: string; message?: string; final?: boolean };
type Step = "question" | "feedback" | "debrief" | "plan";
type Saved<Kind extends string> = {
  id: string; kind: Kind; at: string; track?: string; level?: string; job: { n: string | null; company: string; title: string } | null; score: number | null;
  /** What their stories call the one this debrief offered, once they kept it. */
  kept: string | null;
  working: Partial<Record<Step, boolean>>; problems: Partial<Record<Step, Problem | null>>;
};
/** `story`: the title of the one they practise telling. `last_time`: what the debrief said the time before. An earlier version saved a score there. `straight`: no stop after an answer, and all feedback at the end. */
export type Practice = Saved<"practice"> & { round: RoundId; turns: Turn[]; next: { question: string } | null; wants_next: boolean; ended: string | null; story?: string | null; debrief: PracticeDebrief | null; language?: string | null; last_time?: Verdict | number | null; straight?: boolean; short?: boolean; /** What a short exercise is about, and the day it comes back: null once it is over. */ spot?: string; back?: string | null };
export type Real = Saved<"real"> & { round: RoundId | null; date: string; told: string; debrief: RealDebrief | null };
/** `auto`: I chose the round and the hours. */
export type Planned = Saved<"plan"> & { round: RoundId; date: string; hours: number; notes: string; plan: Plan | null; auto?: boolean };
export type Session = Practice | Real | Planned;

export type Story = { title: string; theme: string; source: string; situation: string; task: string; action: string; result: string; reflection: string; tags: string[]; unconfirmed: string[] };

type Fact = { fact: string; source: string };
export type Target = {
  /** `day`: when they meet, until the talk has begun. `booked`: the round their message named. */
  n: string; job_id: string | null; company: string; title: string; status: string; day: string | null; booked: string | null; track: string; told_rounds: string; /** What they wrote about the interview that is ahead, in their words. */ they_wrote: string[] | null; /** The app they meet in, when a message names it. */ app?: string | null; rounds: string[]; questions: { question: string; why: string; use: string }[]; gaps: { gap: string; answer: string }[];
  research: { interviews?: Fact[]; ai_work?: Fact[] } | null; notes: string;
};

/** What they set for the talk. Null where nobody named it. */
export type Meeting = { starts: string | null; there?: string | null; minutes: number | null; link: string | null; round_name: string | null; with: string[]; /** What each of them does, and their jobs in a reading from before I kept that by name. */ does?: { who: string; what: string }[]; roles?: string[]; notes: string[] };
/** What they can say when pay comes up: what they want, and in place of what they earn. Never the least they would take. */
export type PayWords = { say: string; now: string };

/** One short exercise for a day with nothing urgent. `spot`: something that went badly before. `id`: one they stopped partway. */
export type Exercise = { id: string | null; n: string | null; round: RoundId; spot: string | null; minutes: number; title: string; why: string };

/** Start a round, for a job or for none. `story`: the title of one to practise telling. `write`: the language they picked for code. */
export type Start = (round: RoundId, n: string | null, more?: { story?: string; write?: string }) => Promise<void>;

/** What the lists need. The rest is fetched when a row is opened. */
export type JobRow = { n: string; company: string; title: string; status: string; booked: boolean; date: string | null; time: string | null; there: string | null; /** What Today says of another one at the same hour. */ clash: string | null; /** The day of the last one they had, and the kind of round. */ met: string | null; round: RoundId | null; closed: boolean; thanks: Thanks };
/** What another company has put on a day of the plan. */
export type OtherDate = { date: string; what: string };
export type Thanks = { due: string | null; sent: string | null };
export type PastRow = { id: string; kind: "practice" | "real"; round: RoundId | null; title: string; n: string | null; company: string | null; at: string; score: number | null; verdict: Verdict | null; /** The questions they have answered. */ answers: number; /** The day it was over. */ ended: string | null; /** Over, and I have read what they said. */ done: boolean };
