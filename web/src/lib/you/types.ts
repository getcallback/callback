export type Notes = { roles: string[]; places: string; goal: string; floor: string; happy: string; rules: string[]; strengths: string[]; years: number | null; /** How many of them were a doctorate. Null without one. */ doctorate: number | null; notice: string } & Details;
/** How employers reach them, as their CV says it. */
type Details = Record<"name" | "email" | "phone" | "location" | "linkedin" | "github" | "portfolio", string>;
export type NoteKey = Exclude<keyof Notes, "doctorate">;
export type DetailKey = keyof Details;

type GapJob = { id: string; company: string; title: string; score: number | null; words: string };
export type Gap = { skill: string; jobs: GapJob[] };
export type Gaps = { gaps: Gap[]; jobs: number };
/** Free, and its page opened when I looked. */
type Course = { title: string; by: string; url: string; after: string };
/** `course` is missing from a plan made before I looked for courses. */
export type LearningPlan = { at: string; plan: { skill: string; worth_it: boolean; why: string; first_step: string; project: string; proof: string; /** Not in a plan made before I asked for them. */ at_work?: string | null; line?: string | null; course?: Course | null }[] };

type Tally = { sent: number; interviews: number };
/** `steps`: how many came to each one and how many got past it: sent, a first call or a test, the later rounds. `at`: where most stop. `early`: too few to say, and how many I wait for. */
export type Stops = { sent: number; steps: { came: number; passed: number }[]; at: "sent" | "call" | "rounds" | null; early: number | null };
/** `scores`: the engine's verdict on whether a higher score led to more interviews. */
export type Outcomes = { stops: Stops; scores: "separating" | "flat" | "inverted" | "insufficient"; bands: (Tally & { band: string })[]; kinds: (Tally & { name: string })[]; all?: Tally };

export type Entry = { section: string; role: string | null; title: string; entry: string; /** The line of the CV it takes the place of. */ instead?: string | null; facts: { fact: string; quote: string }[] };
/** `problem`: why their GitHub could not be read, when I looked there. `page`: the project page an employer should not open yet. */
export type Proposal = { entries: Entry[]; questions: string[]; problem?: string | null; page?: { name: string; url: string; lacks: string; first: string } | null };

/** A message to someone they know. `how` is how they know each other, "" when they do not really. `sent`: the day they sent it. */
/** `step`: which message it is. `last`: the one that went out before it. `follows`: what can come after the last one that went out, and whether it is time for a reminder. */
export type Ask = {
  step: "view" | "hello" | "talk" | "ask" | "thanks"; reminder?: boolean; message: string; forward: string | null; doubts?: string[]; how: string; said?: string; n?: string | null; at: string; sent: string | null;
  last: { sent: string } | null; follows: { then: string; remind: boolean } | null;
};
/** `can`: "refer" does the same kind of work, "hire" works in hiring. `old`: they may not have been in touch for years. */
export type Known = { name: string; title: string; link: string; since: string | null; old: boolean; can: "refer" | "hire" | null; draft: Ask | null };
/** `more`: how many companies I do not check yet, where they know several people. */
export type Network = { at: string; total: number; companies: { name: string; people: string[] }[]; more: number };

export type Watched = { name: string; enabled: boolean; host: string };
export type Search = { titles: string[]; places: string[]; companies: Watched[]; boards: Watched[] };
/** The lists of the search as they were. `block`: the words that leave a title out. */
export type SearchWas = { titles?: string[]; block?: string[]; places?: string[] };
/** What the search does after a change to the titles or the places they want: what it looks for from then on, and what it stopped looking for. */
export type Searched = { looks: string[]; stopped: string[]; was: SearchWas };

/** One copy of everything: when it was last saved, how many files it has, how many that run could not copy, and whether it was made from here. */
export type Copy = { folder: string; at: string; files: number; missed: number; mine: boolean };

/** How they may work in one country, by the name in their profile, as `can` and `needs` of RIGHTS in start.mjs. Both are false until they say. */
export type VisaAnswer = { name: string; where: string; can: boolean; needs: boolean; /** They live there. */ home?: boolean; /** The last day of their permit there, or "". */ ends?: string };
/** One job is in a country where its employer would have to sponsor them. `country` is null where there is no public list to look in. */
export type VisaNeed = { country: "UK" | "US" | null; name: string; where: string; can: boolean };
/** What the public list says about an employer. Null when I could not get the list. */
export type Sponsor = { good: boolean; says: string; next: string; at: string | null } | null;
/** A job at this company is in this country. */
export type Visa = VisaAnswer & { country: "UK" | "US"; answer: Sponsor };
