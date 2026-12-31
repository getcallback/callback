import type { Doubt } from "@/lib/agent/types";
import type { NewStory } from "@/lib/interviews/types";
import type { Paper, Repo } from "./found.mjs";

export type Notes = { roles: string[]; places: string; goal: string; floor: string; happy: string; /** What they earn now. No employer sees it. */ current: string; rules: string[]; strengths: string[]; years: number | null; /** How many of them were a doctorate. Null without one. */ doctorate: number | null; /** The most a CV for a job may take. */ pages: 1 | 2; notice: string } & Details & Address;
/** A form that is ready to send, and what it says since a fact changed. "" when only they can answer it now. */
export type FormChanged = { company: string; says: string };
/** Where they live beyond the city, for forms alone. */
type Address = Record<"street" | "postcode" | "state", string>;
/** How employers reach them, as their CV says it. */
type Details = Record<"name" | "email" | "phone" | "location" | "linkedin" | "github" | "portfolio", string>;
export type NoteKey = Exclude<keyof Notes, "doctorate">;
export type DetailKey = keyof Details;

type GapJob = { id: string; company: string; title: string; score: number | null; words: string };
/** `no`: a company named it when it said no. */
export type Gap = { skill: string; jobs: GapJob[]; no?: { n: number | string; company: string; words: string } };
export type Gaps = { gaps: Gap[]; jobs: number };
/** Free, and its page opened when I looked. */
type Course = { title: string; by: string; url: string; after: string };
/** `course` is missing from a plan made before I looked for courses. */
export type LearningPlan = { at: string; plan: { skill: string; worth_it: boolean; why: string; first_step: string; project: string; proof: string; /** Not in a plan made before I asked for them. */ at_work?: string | null; line?: string | null; course?: Course | null }[] };

type Tally = { sent: number; interviews: number };
/** `steps`: how many came to each one and how many got past it: sent, a first call or a test, the later rounds. `at`: where most stop. `early`: too few to say, and how many I wait for. */
export type Stops = { sent: number; steps: { came: number; passed: number }[]; at: "sent" | "call" | "rounds" | null; early: number | null };
/** `scores`: the engine's verdict on whether a higher score led to more interviews. */
export type Outcomes = { stops: Stops; scores: "separating" | "flat" | "inverted" | "insufficient"; /** They wrote to somebody there before they applied, against only applying. `better`: null when it made no clear difference. */ wrote: { first: Tally; only: Tally; better: "first" | "only" | null } | null; bands: (Tally & { band: string })[]; kinds: (Tally & { name: string })[]; all?: Tally };

export type Entry = { section: string; role: string | null; title: string; entry: string; /** The line of the CV it takes the place of. */ instead?: string | null; facts: { fact: string; quote: string }[] };
/** One I found by looking myself. `from`: what I read it in. */
type FoundEntry = Entry & { from: string };
/** What I found in their repositories and folders, and what I found out when they told me something. `left`: what I could not read. `cvs`: written, not sent, and for a job that asks for what they added. */
export type Found = {
  reading: boolean; step: string | null; problem: { limit: boolean; message: string } | null; /** How many questions the last look left me with. */ asked: number; entries: FoundEntry[]; stories: NewStory[]; left: { id: string; name: string; why: string }[]; seen: number;
  cvs: { n: string; company: string; title: string; lines: number }[];
};
/** What still says it the old way after they put their history right: what they do best (`n` is null), or an application that has not gone out. `now`: what is true, or null when nothing took its place. `job`: null when I cannot write that one again. `sure`: false when it may be about something else, so nothing happens to it until they press. */
export type Old = { n: string | null; job: string | null; company: string | null; line: string; now: string | null; sure: boolean };
/** What is there to read. `shut`: folders this computer keeps closed. `more`: there is more than I show. */
export type Listing = { repos: Repo[]; papers?: Paper[]; where?: string; shut?: string[]; more?: boolean };
/** `stories`: how many wait under Your work. `problem`: what I could not read of it. `page`: the project page an employer should not open yet. */
export type Proposal = { entries: Entry[]; questions: string[]; stories?: number; problem?: string | null; page?: { name: string; url: string; lacks: string; first: string } | null };

/** One question of the talk about their work. `quick`: one of those asked before their first CV. `follows`: it asks more about the answer before it. `known` is for `count`, as in the first meeting. */
export type TalkQuestion = { id: string; ask: string; quote: string | null; quick: boolean; follows: boolean; known: boolean; state: "open" | "answered" | "unknown" | "passed"; said: string };
/** Where that talk is. `lines`: what waits for their yes, null when there is nothing. */
export type TalkView = { questions: TalkQuestion[]; planning: boolean; writing: boolean; lines: Entry[] | null; /** Stories for their interviews that wait under Your work. */ stories: number; problem: { limit: boolean; /** Asking again cannot help. */ final: boolean; message: string; /** I was choosing what to ask. Without it I was writing the lines. */ plan: boolean } | null };

/**
 * A message to someone they know. `how` is how they know each other, "" when they do not really. `sent`: the day they sent it. `step`: which message it is.
 * `last`: the one that went out before it. `follows`: what can come after the last one that went out, and whether it is time for a reminder.
 */
export type Ask = {
  step: "view" | "hello" | "talk" | "ask" | "thanks"; reminder?: boolean; message: string; forward: string | null; doubts?: Doubt[]; how: string; said?: string; n?: string | null; at: string; sent: string | null;
  last: { sent: string } | null; follows: { then: string; remind: boolean } | null;
};
/** `can`: "refer" does the same kind of work, "hire" works in hiring. `old`: they may not have been in touch for years. */
export type Known = { name: string; title: string; link: string; since: string | null; /** How they know each other, when they have named them as someone who has seen their work. */ how?: string; old: boolean; can: "refer" | "hire" | null; draft: Ask | null };
/** A note to somebody who has seen their work. `jobs` and `people`: whom and what they named in the answer this note goes on from. */
export type FriendNote = {
  step: "look" | "answer"; reminder: boolean; over: boolean; subject: string; message: string; forward: string | null; doubts?: Doubt[]; said: string; at: string; sent: string | null;
  jobs: { company: string | null; title: string | null; url: string | null }[]; people: string[]; last: { sent: string } | null;
};
/** Somebody who has seen their work. `through`: who gave them this name. `colleague`: they work where the person works now. `remind`: they have had their time to answer. `job`: there is a good job for the person where they work. */
export type Friend = { name: string; how: string; company: string; through: string | null; colleague: boolean; remind: boolean; job: boolean; draft: FriendNote | null };
/** `first`: whose first note is written and has not gone out. */
export type Circle = { at: string; first: string | null; people: Friend[] };
/** `more`: how many companies I do not check yet, where they know several people. */
export type Network = { at: string; total: number; companies: { name: string; people: string[] }[]; more: number };

export type Watched = { name: string; enabled: boolean; host: string };
/** `closed`: what is on their list and I may not check, with the site whose rules keep software out. */
export type Search = { titles: string[]; places: string[]; companies: Watched[]; boards: Watched[]; closed: { name: string; site: string }[] };
/** The lists of the search as they were. `block`: the words that leave a title out. `city`, `work_in` and `taken_out`: the places in their profile, as it has them. */
export type SearchWas = { titles?: string[]; block?: string[]; places?: string[]; city?: string[]; work_in?: string[]; taken_out?: string[] };
/** What the search does after a change to the titles or the places they want: what it looks for from then on, and what it stopped looking for. */
export type Searched = { looks: string[]; stopped: string[]; was: SearchWas };

/** One copy of everything: when it was last saved, how many files it has, how many that run could not copy, and whether it was made from here. */
export type Copy = { folder: string; at: string; files: number; missed: number; mine: boolean; /** I made it by myself. */ weekly?: boolean };

/** How they may work in one country, by the name in their profile, as `can` and `needs` of RIGHTS in start.mjs. Both are false until they say. */
export type VisaAnswer = { name: string; where: string; can: boolean; needs: boolean; /** They live there. */ home?: boolean; /** I took it from where they live, and they have not said it. */ guessed?: boolean; /** The last day of their permit there, or "". */ ends?: string };
/** One job is in a country where its employer would have to sponsor them. `country` is null where there is no public list to look in. */
export type VisaNeed = { country: "UK" | "US" | null; name: string; where: string; can: boolean };
/** What the public list says about an employer. Null when I could not get the list. */
export type Sponsor = { good: boolean; says: string; next: string; at: string | null } | null;
/** A job at this company is in this country. */
export type Visa = VisaAnswer & { country: "UK" | "US"; answer: Sponsor };
