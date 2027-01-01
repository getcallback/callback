import type { Evaluation, Question as Asked } from "@/lib/agent/types";

export type Option = { value: string; name: string; about: string };
/** One question of the talk, with what was answered. `words` is what I understood from it. */
export type Question = {
  id: string; name: string; ask: string; why: string; box: string; options: Option[]; hint?: string; /** The last day of their permit, asked with it. `value`: the day I know of, or "". */ day?: { value: string; hint: string }; suggested: string[]; needed: boolean; many?: boolean; /** So many of them at most. */ most?: number; /** Nothing is an answer too. */ optional?: boolean;
  /** The page it shares with other small questions, and what stands above it there when that is not the question. */
  page?: { id: string; title: string; why: string }; row?: string;
  /** It asks more about the answer before it. */
  follows?: boolean;
  /** The question it is asked on one page with. */
  within?: string;
  /** Of the pay: my guesses, and the country they are for. */
  guessed?: number[]; base?: string;
  /** I know it from an earlier answer or their CV, so I do not ask it. */
  known: boolean;
  answered: boolean; /** When. */ at: string | null; picked: string[]; said: string; words: string; /** They went past it, so there is nothing of theirs to check. */ open: boolean; pending: boolean; problem: string | null; /** Claude is away, and I read it by myself when it is back. */ limit: boolean; /** Trying again cannot help. */ final: boolean;
};
/** `more`: what they gave me is too little to work from, so trying again would not help. */
export type Stopped = { limit: boolean; more?: boolean; /** Neither would it for another reason. */ final?: boolean; message: string };
/** How far the search for the first job is, in true numbers. */
export type Look = { stage: string | null; found: number; /** The biggest list of jobs did not answer. */ missed: boolean; chosen: number; read: number; /** Posts I could not read. */ unread: number; good: number;
  /** The boards I have checked, how many jobs they list, and how much of the biggest one is here. */ boards: { done: number; all: number; seen: number; mb: number } | null;
  /** The job I am on at this moment. */ now: { company: string; title: string } | null; /** The seconds since anything of this moved. */ quiet: number;
  /** Posts I have read already, for them to say what they think of. */ posts: Post[];
  best: { company: string; title: string }[]; preparing: { company: string; step: string | null }[]; stopped: Stopped | null };
/** A real job on the last page. `want`: null until they say. `reasons`: what may put them off, to tap. */
export type Post = { id: string; url: string; company: string; title: string; about: string; reasons: string[]; want: boolean | null; why: string };
/** Neither `ready` nor `unfinished`: nothing was good enough, and this is only the closest one. */
export type First = { id: string; /** They have applied for it, so nothing here is left to do. */ sent: boolean; /** It took the place of one they said no to. */ next: boolean; /** They said "I want this" when I showed it to them. */ wanted: boolean; /** What their reason may be when they say no to this one too. */ whyNot: string[]; ready: boolean; /** Ready, though I have no clear yes: it only comes closest. */ close: boolean; /** The next thing to do is their form. */ form: boolean; /** Good, but its CV is not finished. */ unfinished: boolean; n: string | null; company: string; title: string; place: string; pay: string; /** What the post says of a permit, when they need a sponsor there. */ permit: string | null; why: string | null; worry: string | null; cv: string | null; url: string; /** The best list with other jobs on it, and how many it has. */ others: { view: "best" | "close"; count: number };
  /** What is written for it, what I am on now, and what stopped me. `yours`: the answers only they can give. */
  letter: boolean; /** Their form has no place for one: there is none, or they can send it by email. */ letter_unasked: "none" | "kept" | null; answers: number; yours: number; /** I read the CV as they would, and they would say no. */ weak: boolean; doing: string | null; stopped: Stopped | null; study: Pick<Evaluation, "checked" | "legitimacy"> | null };

/** What they came with, asked before their CV. `n`: the application it became. `name`: the job, once I have read its post. */
export type Door = { kind: "interview" | "job"; company: string; title: string; on: string | null; time: string | null; round: string | null; post: string; n: string | null; name: string | null; problem: string | null };

export type Meeting = {
  door: Door | null; moment: "reading" | "introduction" | "talk" | "plan" | "job"; file: string | null; /** They have no CV, and said what they did. */ told: boolean; count: number; copied: boolean; introduced: boolean; reading: boolean; problem: Stopped | null; /** Something they corrected is not in the CV yet, with what stopped it. */ behind: { working: boolean; problem: Stopped | null } | null;
  cv: { markdown: string; /** What I say when I leave their street out. */ street: string | null } | null; intro: { text: string; proof: string; /** What I could not work out. */ unsure: string[]; /** They have answered such questions before. */ again: boolean } | null;
  /** I am still thinking about what else to ask. */
  planning: boolean;
  /** What I tell them once, above the buttons. */
  aside: string | null;
  /** What else they gave me beside their CV. */
  more: { read: boolean; /** What I could not read of it. */ problem: string | null } | null;
  /** How many pages of this meeting are not on the list of questions yet. */
  pages: { waiting: number } | null;
  questions: Question[]; facts: { contact: { full_name: string; email: string; phone: string }; country: string; years: number | null; /** How many of them were a doctorate. Null without one. */ doctorate: number | null; current: string };
  /** The jobs on their CV. `missing` calls one without dates "dates-" and its place in this list. */ jobs: { company: string; role: string; dates: string }[];
  missing: string[]; /** The lines of their jobs that do not say what they did. */ unsaid: Asked | null; look: Look; first: First | null; nothing: boolean; /** The change to where they will work that brings most jobs, when none fits. `was` and `places`: their words before it and with it. */ wider: { say: string; was: string; places: string; jobs: number } | null;
  /** Their last job has ended, and their CV does not say so yet. */
  left: Asked | null;
};
/** `found`: there is a CV here from before. */
export type View = Meeting | { moment: "settled" | "cv"; found: boolean; door: Door | null; /** Their LinkedIn page, by the name of its file. */ more: string | null };
