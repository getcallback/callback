import type { TrustVerdict } from "@/components/ui/fit";
import type { News } from "@/lib/new-there.mjs";
import type { VisaNeed } from "@/lib/you/types";

type JobRead = {
  summary: string; employer_type: string; open_to_them: "yes" | "no" | "unclear"; /** What the post says about a work permit. A job read before I looked for it has none. */ permit?: string | null; /** Whether that sentence helps them, refuses them or only asks. */ permit_says?: "helps" | "refuses" | "asks" | null; /** The full name in the post, when it is another one. */ legal_name?: string | null; workplace: "remote" | "hybrid" | "office" | "unstated";
  office_days: number | null; city: string | null; min_years: number | null; /** The most it asks for, when it says "2 to 4 years". */ max_years?: number; pay: string | null; pay_below_floor: boolean; /** When it ends, for a job that ends within a year and somebody who has not said that this is fine: "after 26 weeks". */ ends?: string | null; closes_on: string | null;
  must_have: string[]; missing: string[]; ask_first: string[]; dealbreakers: { what: string; quote: string | null }[];
  /** Null when the post says nothing by which to judge the company. */
  fit: Record<"work" | "skills" | "level" | "place", number> & { company: number | null }; top_reason: string; top_worry: string;
  // A job read before I looked for these three has none of them.
  /** What kind of contract it is, and for how many months, in the words of the post. */
  contract?: { kind: "permanent" | "fixed_term" | "contract" | "internship" | "part_time"; quote: string; months: number | null } | null;
  /** Work outside the ordinary working day, in the words of the post. */
  hours?: { kind: "shifts" | "on_call" | "weekends" | "other_time_zone"; quote: string } | null;
  /** What a close study found on each part of the score. */
  fit_why?: Partial<Record<"work" | "skills" | "level" | "place" | "company", string | null>> | null;
  /** What a close study found that the work is for. */
  close_to?: Evaluation["close_to"];
  /** The skill the post names first as a must, and whether their history shows it. */
  first_must?: { skill: string; shown: boolean } | null;
};

/** What speaks for a job and against it, each said once. `why`: why it stands where it does among the best ones. */
export type Reasons = { why: string | null; fits: string | null; worry: string | null };
/** Where a score comes from: its parts, and what took something off it. */
export type ScoreParts = { parts: { name: string; word: string; says: string | null }[]; off: string[] };

/** A study gave another score than the one before it: what moved it, by name, and both scores in a sentence. */
type Rescored = { why: string | null; words: string } | null;

type Tracked = { n: string; report: string | null; status: string; score: number | null; date: string; url: string };

export type JobView = "best" | "stretch" | "weak" | "unread" | "closed" | "fake" | "passed" | "applied" | /** Only on the Jobs screen and Today, in place of the view of a job they keep for later. */ "later";

export type AgentJob = {
  /** `ids` also holds the other listings of the same opening. */
  id: string; ids: string[]; /** Its employer would have to sponsor them. */ visa: VisaNeed | null; url: string; company: string; title: string; place: string; city: string | null; posted: string | null; ageDays: number | null; foundAt: string;
  /** When I last opened its page. */
  opened: string | null;
  /** "Closes tomorrow", when the last day to apply is within a week. */
  closing: string | null;
  state: "read" | "unread" | "closed"; score: number | null; words: string | null; trust: { verdict: TrustVerdict; reasons: string[] };
  /** Its link is on the employer's own page. */
  own: boolean;
  /** What to tell the site when they pass on it: the link it was first listed under. */
  listing: string;
  /** The same for every copy of this opening. */
  listings: string[];
  /** The post's own name for the job, when it is not the title. */
  called: string | null;
  /** The post is so long that I read only its first part. */
  cut: boolean;
  /** Openings behind one ad. */
  seats: number;
  quality: { order: number; aside: boolean; note: string | null };
  /** The names of the people they know there. */
  known: string[];
  /** The years they worked there, null when their CV does not say them, or null when they never did. */
  worked: { from: number | null; to: number | null } | null;
  read: JobRead | null; stretch: boolean; passed: boolean; avoided: boolean; /** Their own limit that rules it out. */ ruled: string | null; tracked: Tracked | null; copies: number; view: JobView;
  /** What the study found it pays. The post may not say, and this is never its word. */
  estimate: string | null;
  /** How much of what the post demands their history proves, counted in the study. `lacks`: what it does not, the most important first. */
  musts: { proven: number; partly: number; of: number; lacks: string[] } | null;
  /** Its place among the best jobs when I last compared them, and in one sentence what sets it apart. The list is in this order already. */
  rank: number | null; why_here: string | null;
  /** The one thing that would make a job just under the line worth applying to, when they do have it. */
  would_lift: { part: "skills"; what: string } | null;
  /** Just under the line, and they know somebody there or worked there, so they can hear more than the post says. */
  ask_first_person: boolean;
  rescored: Rescored;
  /** What I read of its employer, where a page asks for one job: what changed there lately, and how many people work there. */
  new_there?: News[]; size?: string | null;
  /** The list it goes back to when the user wants it after all. */
  home: JobView;
  /** They keep it for later. "back": its post is about to close. */
  later: "aside" | "back" | null;
};

/** The last look for new jobs. `left`: posts it found and did not read. A whole morning also counts the ones it read, and the good ones. */
export type Looked = { at: string; left: number; found?: number; good?: number };

/** A company with a job that fits, which no search checks yet. `score` is its best job's. */
export type NewCompany = { name: string; url: string; score: number; jobs: number };
/** One where they know this many people. Without `entries` I have not found its job page yet. */
export type KnownCompany = { name: string; people: number; entries: object[] | null };

/** Why no search showed them a job they brought. `why` follows "because", and `says` stands alone. `fix`: the one change that helps, made when they press it. `way`: where they can do something about it themselves. */
export type Missed = { says?: string; why?: string; fix?: { kind: string; label: string }; way?: { href: string; label: string } };

type SavedEmail = { id: string; name: string; says: string; n?: string; alert?: true };
/** The folder where they save emails for me. `left`: files that were there before they chose it. `lost`: I cannot open it. `tomorrow`: more than I read in a day. `asks`: every one that waits for them to say what it is. `read`: what I read there last. */
export type MailFolder = { folder: string | null; left: number; lost: boolean; tomorrow: number; asks: SavedEmail[]; read: SavedEmail[] };

/** What is wrong with a page I check. `owner`: whose it is instead. */
export type BrokenBoard = { name: string; kind: "moved" | "gone" | "unreadable" | "other"; owner?: string };

/** Searches on the sites only the person can open. */
export type ReadySearches = { site: string; searches: { title: string; url: string }[] }[];

/** Jobs I left out by their title or by the years they ask for: the newest of them, and how many there are. */
export type LeftOut = { total: number; jobs: { id: string; title: string; company: string; place: string | null; why: string }[] };

/** A job on a site that keeps software out (`site`), which only the open index told me of. `seen`: the day it was last there, when that is a while ago. */
export type JobLink = { id: string; url: string; site: string; title: string; company: string; place: string; posted: string; seen: string | null };
/** `passed`: the ones they said no to. `none`: why there is no link, as `linksPage` in links.mjs has it. */
export type JobLinks = { links: JobLink[]; passed: JobLink[]; none: "titles" | "off" | "yet" | null };

/** Their Gmail, without a word of an email. `connect`: Claude's page where they connect it. `away`: the connection is gone. `more`: how many wait for my next look. `asks`: each waits for them to say which application it is about. */
export type Gmail = { connect: string; on: boolean; away: boolean; looked: string | null; more: number; asks: { id: string; says: string; at: string; link: string | null; choices: { n: string; title: string }[] }[]; read: { id: string; n: string; says: string; at: string }[] };
/** A job that an alert email names. `state`: what came of it, or null before I looked. `why`: why I left it or could not find it. `now`: the job on their list. `careers`: the page of an employer that I may not read. */
export type AlertJob = {
  key: string; title: string; company: string | null; place: string | null; pay: string | null; link: string | null;
  state: "known" | "left" | "added" | "closed" | "missing" | null; why?: string | null; careers?: string; /** The name of the site its link is on, when it is one that keeps software out. */ site: string | null;
  now: { id: string; view: JobView; score: number | null; words: string | null; application: string | null } | null;
};
/** One alert they gave me. `from`: the sites it links to. `unread`: how many of its emails I have still to read. */
export type JobAlert = { id: string; at: string; from: string[]; unread: number; jobs: AlertJob[]; /** My reading of it, as it stood when the page was read. */ work?: Work };

export type Person = { name: string; company: string; type: string; title: string; email: string; link: string; notes: string };

/** What in a text of mine they should check: words their history does not have, or a sentence that says more than `line`, their own words for that work. */
export type Doubt = string | { claim: string; line: string };

/** What they did before they wrote to a company, in their own words. `what`: the small thing that I had proposed. */
export type DidFirst = { at: string; words: string; link: string | null; what: string | null };

/** Somebody to write to about one job. `quote`: the words of a page that prove it. `sent`: the day they wrote to them. `did`: the `at` of what they did first, when the message knew of it. `paid_week`: it offers one. */
export type Found = { name: string; title: string; role: string | null; why: string; quote?: string; source: string; profile: string | null; /** They took over this team in the last half year. */ new_there?: true; message?: { subject: string | null; note?: string; body: string; doubts?: Doubt[]; at: string; sent: string | null; did?: string; paid_week?: true } };

export type Company = {
  key: string; name: string; url: string; what: string; india: string; stage: string; segment: string; fit: number | null; why: string; watch: string;
  jobs: string[]; people: Person[];
};

export type Work = {
  id: string; kind: string; subject: string; label: string; status: "queued" | "running" | "waiting" | "done" | "failed"; step: string | null;
  addedAt: string; startedAt?: string; endedAt?: string; /** Why it failed, or what it waits for. */ error?: string | null; /** How often it failed, one time after the other. */ failed?: number; /** They stopped it themselves. */ stopped?: boolean; /** It failed, and trying again cannot help. */ final?: boolean; /** They have opened what came of it. */ seen?: boolean; resets?: string | null; result?: Record<string, unknown> | null;
  /** What was asked for, as it was sent. */ input?: { text?: string; wish?: string; said?: string; remind?: boolean; name?: string; auto?: boolean; /** What I read is their notes of a phone call. */ call?: boolean } | null;
};

/** Another company is still deciding: the day this one wants an answer, the day to ask for, and who the others are. */
export type MoreTime = { by: string; until: string; others: string[]; /** Who else made them an offer that still stands. */ offers: string[] };

export type Stage = "offer" | "interview" | "applied" | "ready" | "looked" | "closed";

export type Application = {
  n: string; row: string; report_link: string; job_id: string | null; url: string; company: string; title: string; date: string; /** The day they applied. */ applied: string; /** Nobody told me that it went out, as after a call about a job I only studied: `applied` is then the day of the study. */ unsent: boolean; status: string;
  score: number | null; words: string | null; rescored: Rescored; stage: Stage; next: string; has_cv: boolean; unanswered: number;
  /** The next move is the user's. */
  yours: boolean;
  /** What they promised the company and have not done yet. */
  promised: NonNullable<Kit["promised"]>;
  /** The study said to wait or to skip it. */
  doubt: boolean;
  /** The full study said to leave this one. */
  skip?: boolean;
  /** They took the interview off, or did not come, and named no new day. */
  off?: boolean;
  /** The interview should have begun, today or yesterday, so they can say that nobody came. */
  may_be_no_show?: boolean;
  /** An interview is still to come. */
  ahead: boolean;
  /** The interview they had before the one that is planned now. */
  met: { on: string; round: string | null } | null;
  /** It fits, and `question` is worth asking before they spend time on it. */
  check: boolean;
  /** It scores well and I see a real chance of a no: what I think of it, in a sentence or two. */
  maybe?: string | null;
  /** Written although it only comes close. */
  near?: boolean;
  /** A line on its CV is not true: I am writing it again, or I could not. */
  untrue: "writing" | "stopped" | null;
  /** What the study found against the employer or the opening. */
  found: string | null;
  /** A message from them reads like a scam, so everything waits. */
  scam: string | null;
  /** Someone there they wrote to in the last days. `when` and `until` are in words. `back`: they answered, and what I wrote back has not gone out. `wait`: hold the application back until then. */
  asked: { name: string | null; back: boolean; when?: string; until?: string; wait: boolean } | null;
  /** Its closing date has passed, or I have not opened its page for two months. */
  late: boolean; /** Why it may have closed, as a sentence. */ late_why: string | null;
  /** The next message to them and its day, or why there is none. `due` is that day, once it has come. */
  message: NextMessage | { stop: string; out?: true; } | null; due: string | null; interview_on: string | null; /** "15:30" in their own time zone. */ interview_at: string | null; /** "14:30 in Lisbon", when the clock where the time was set says another one then. */ interview_there: string | null; interview_round: string | null;
  /** The interview overlaps with this one. `asked`: I wrote to one of them for another time. */
  clash: { n: string; company: string; asked: boolean; /** "You asked for another time", once it has gone out. */ sent: string | null; say: string } | null;
  /** Who there to write to now, once they applied. */
  person: { name: string; title: string; written: boolean; after: boolean } | null;
  /** Closed because nobody there ever answered. `put_aside`: the moment I moved it there by myself. */
  no_answer: boolean; put_aside: string | null;
  /** Who there to write to before this one goes, once they asked me to say so. */
  /** Who to write to before this one goes. `known`: somebody they know there. */
  write_first: { name: string; /** The step, as the button and the lists say it. */ say: string; written: boolean; known?: boolean } | null;
  /** I read its CV as the hiring manager, and as it is now they would say no. */
  weak: boolean;
  /** The times they offer, while none is picked. `theirs`: in the company's own words. `there`: as `interview_there`. `taken`: who has the user then. */
  times: { on: string; at: string; theirs: string; there?: string | null; taken: string | null }[] | null;
  /** That message is written and waits to be sent. */
  drafted: boolean;
  /** A test not sent in yet. `due` is in words. */
  test: { what: string | null; due: string | null; hours_left: number | null; on: string | null; soon: boolean; /** They meet this company first. */ later?: boolean } | null;
  /** They wrote, I read it, and the user has not saved it. */
  wrote: boolean; /** They signed somewhere else, so what this company wrote stands under the goodbye. */ aside?: boolean; /** The company they signed with still checks their past. */ checking?: boolean;
  /** The day a message they have not saved asked for, once it is behind them. `times`: the last one they could pick. */ passed: { on: string; what: "talk" | "times" | "test" } | null;
  /** What waits to be saved or answered is a phone call, from the user's own notes. */
  called?: boolean;
  /** My answer to what they wrote is still to be sent. */
  owes: boolean;
  /** They signed with this company, and this application never went out. `staying`: it is where they work already. */
  signed_with: string | null; staying: boolean;
  /** They work at this company now, so its offer is for staying. */
  keeps: boolean;
  /** Who waits for whom, and since when. `line` says it whole, `since` only the last thing that happened. */
  waits: { on: "you" | "them" | null; since: string | null; line: string; /** The day of the last thing that happened. */ last?: string; /** What went out last asks for more time. */ time?: boolean } | null;
  /** `at` of my newest message, while it has not gone out. */
  draft: string | null;
  /** Beside an offer: my reply about their test, by its time, while it has not gone out. */
  test_reply: string | null;
  /** Messages the user sent. */
  sent: { num: number | null; date: string; /** My reply about a test beside an offer. */ test?: boolean; /** A thank-you after a talk. */ thanks?: boolean }[];
  /** The post they applied to, when it has closed or is not as I saved it. `on`: the day I looked. `was` is null for pay it did not name. */
  post_now?: { on: string; closed: string | null; changes: { what: "title" | "pay" | "place"; was: string; is: string }[] } | null;
  /** The one question that would settle my doubt. */
  question: string | null;
  /** How many applications this company has now, and the one that goes before this one. */
  here: number; after: { n: string; title: string; sent: boolean; chosen: boolean } | null;
  /** "Closes tomorrow", when the last day to apply is within a week. */
  closing: string | null;
  /** An offer I have read: its pay, how many promises it does not repeat, and what changed since the version before. */
  offer: { figures: OfferFigures; /** What they have now, when it is from where they work. */ now?: { role: string | null; pay: string | null }; /** What they were promised and the offer has differently or not at all, each in a few words. */ not_written: string[]; /** Their first answer to it has gone out, whatever came back since. */ answered: boolean; /** They asked something about it that has no answer yet. */ asked: boolean; changes: { what: string; why: string; state: string }[] | null; /** What I work out myself for them to settle: their permit, and a project of their own. */ points: { what: string; why: string; link?: { name: string; url: string } }[]; /** What they said on the phone since, that their letter does not have. */ phone?: OnPhone } | null;
  /** They made the offer on the phone, and nothing in writing has come. */
  spoken: boolean; ask_letter: boolean; /** The message that waits is a no from an address I do not know. */ stranger: string | null;
  /** I am going through their offer. */
  reading: boolean;
  /** The day of the last message from them that says something. */
  heard: string | null;
  /** The day they said yes to the offer as it is now. Then `answer_by` is null, because nobody waits for an answer. */
  agreed: string | null;
  /** The day they want an answer to the offer, from it or from the message that came with it. */
  answer_by: string | null; /** The hour of that day, when they named one. */ answer_at: string | null;
};

type Quoted = { quote: string };
/** An offer taken apart by `offerFigures` in agent/ctc.mjs: yearly sums, the month, and the dates. */
export type OfferFigures = {
  currency: string | null; total: ({ amount: number } & Quoted) | null; paid: number | null; /** The fixed pay as the offer counts it, with what is never paid as salary. */ fixed: number | null; variable: number | null; stock: number | null; /** All they may pay. `sure` is without the part they may decide not to pay, which is `unsure`. */ whole: number | null; sure: number | null; unsure: number; missing: number;
  kept: ({ kind: string; name: string; counted: string; yearly: number | null; /** The offer gives no figure, so I worked one out. */ guess: boolean } & Quoted)[];
  month: { low: number; high: number; more: number | null; assumed: string[] } | null;
  variable_terms: { promised: boolean; paid: string | null; depends_on: string | null } | null;
  once: ({ name: string; amount: number | null; currency: string | null; in_total: boolean; back: string | null } & Quoted)[];
  stock_terms: { what: string; in_total: boolean; years: number | null; first_months: number | null; leaving: string | null; /** The whole grant, in the currency the offer states it in. */ value: { amount: number; currency: string } | null; /** These five are not on an offer read before I looked for them. The last three are the words of the offer, or null when it does not say. */ options?: boolean; listed?: boolean; of_all?: string | null; price?: string | null; last_price?: string | null } | null;
  start_on: string | null; answer_by: string | null; notice: ({ days: number } & Quoted) | null; probation: ({ months: number; says: string } & Quoted) | null; bond: ({ says: string } & Quoted) | null; place: string | null;
  leaving: { mine: number | null; last_day: string; resign_by: string | null; short_by: number; /** They have, for another job, so the last day is settled. */ resigned?: boolean } | null;
  /** What it ties them to, in the words of my reading. Null when I found no clause on it. */ terms: Record<"compete" | "on_call" | "own_work", string | null>;
};

/** `figures`: the offer with that in it. `terms`: what stands against the letter, `letter` null where that says nothing. `also`: the rest, in words. `asked`: they asked for it in writing. */
export type OnPhone = { at: string; on: string; with: string | null; text: string; fixed: number | null; figures: OfferFigures; terms: { id: "pay" | "start" | "office"; what: string; says: string; letter: string | null }[]; also: string[]; asked: boolean };

/** Warning signs across the interviews with one company. */
export type Signs = { level: "none" | "caution" | "warning"; rounds: number; signs: { kind: string; round: string; what: string; quote: string }[]; means: string; ask: string[] };

/** `by`: only for `sooner`, the day they have to answer the offer they have, when somebody named one. */
type NextMessage = { purpose: "reply" | "follow_up" | "thank_you" | "new_time" | "chase" | "withdraw" | "sooner"; on: string; why: string; by?: string };

export type Message = { subject: string | null; body: string; doubts?: Doubt[]; purpose: string; /** It says that they stay in their job. */ stays?: boolean; channel: string; to: string | null; /** `to` is a name from the web, and they have never been in touch. */ found?: boolean; /** It says that the CV is attached. */ cv?: boolean; by?: string; at: string; /** How many messages had gone out when I wrote it. Missing on older ones. */ logged?: number; /** What they promised, and the place in the words where I left a gap for it. */ keeps?: { what: string; before: string; after: string }[]; /** What they asked for that this reply does not answer. */ left_out?: string[]; /** Worked out for their page while it waits: the pay in it is outside what I know. */ pay_aside?: string | null; /** Only while Gmail is on: it is in their drafts, on its way there, or a press opens Gmail with it. */ in_gmail?: "there" | "coming" | "open"; gmail?: { link: string | null } };

/** What a company wrote, as I read it. `kept` once the user saved what it sets. */
export type Reply = {
  /** It is no message, but the user's own notes of a phone call. The rest of this line is only on one of those. */ call?: boolean; /** They told the company no on it. */ declined?: boolean; /** The company it was about, when that is not this one. */ elsewhere?: string; facts?: { about: "pay" | "rounds" | "job"; says: string; quote: string }[]; /** The pay they named on it. */ told_pay?: string;
  at: string; /** The day the message itself names as its own. */ dated?: string | null; text: string; from: string | null; /** A no in their folder of emails, from an address I do not know. */ unsure?: true; /** The name under it. Not on one read before I looked for it. */ signed?: string | null; kind: "interview" | "test" | "offer" | "rejection" | "question" | "receipt" | "other"; /** Not on one read before I looked for it. */ scam?: boolean; /** Somebody else wrote it in their name. */ posed?: boolean; status: string | null; meaning: string; quote: string;
  interview: Interview | null; test: { what: string; hand_in: string | null; on: string | null; at: string | null; /** As `interview_there` of an application. */ there?: string | null } | null;
  /** The first day at work they say is settled, when it is not the one I have. */ start_on?: { on: string; quote: string }; hear_by: string | null; answer_by?: string | null; /** The days it can be, when their notes of a call do not settle it. */ answer_days?: string[]; answer_at?: string | null; asks: string[]; /** What in it goes against their limits, in sentences. */ against?: string[]; answer: boolean; clash: string | null; kept: string | null; /** A clear no, saved as it came. */ by_itself?: true; /** What a no says about how it ended. Not on one read before I asked. */ ended?: { talked: boolean; reason: string | null; quote: string | null };
};
export type Interview = { /** When they told me the day themselves. */ told_at?: string; /** The day of the talk, once they told me how it went. */ told?: string; on: string | null; at: string | null; starts: string | null; /** The time zone it was set in. Not on one saved before I kept it. */ zone?: string; /** As `interview_there` of an application. */ there?: string | null; minutes: number | null; link: string | null; round: string | null; round_name: string | null; with: string[]; /** What the people who will be there do at the company. Not on one read before I looked for it. */ roles?: string[]; /** What each of them does, by name. Not on one read before I looked for it. */ does?: { who: string; what: string }[]; /** What they have to know to get ready and the message leaves open. The answer asks it. */ to_ask?: string[]; /** Their sentences about what happens in it. Not on one read before I kept them. */ says?: string[]; notes: string[]; /** They took it off and named no new day. */ off?: boolean; /** None of the times they offered works. */ none?: boolean };
type TestPlan = { win: string; steps: { do: string; minutes: number }[]; leave_out: string[]; ask_first: string[]; explain: string[] };

/** Their finished test against the task. `where`: the folder or address I read, `left`: what I did not read, `skipped`: lines of the task nothing here stands on. */
export type TestCheck = {
  at: string; where: string | null; read: number; left: { name: string; why: string }[]; skipped: string[];
  requirements: { quote: string; what: string; state: "met" | "missing" | "cannot tell"; proof: string | null; why: string }[]; questions: { question: string; about: string; why: string }[];
};

export type Fact = { fact: string; source: string };

export type Evaluation = {
  score: number; verdict: string; decision: string; archetype: string; fit: JobRead["fit"];
  role: Record<"domain" | "function" | "seniority" | "team" | "place", string>;
  where?: { quote: string | null; countries: string[]; permission: "offered" | "refused" | null; permission_quote: string | null }; work_auth?: "sponsors" | "not_needed" | "unstated" | "no_sponsorship"; /** What a public list says about the employer. */ visa_record?: string | null;
  /** Whether the job works on what the company sells, or on what it needs for itself. Neither of these two is on a study from before I looked for them. */ close_to?: { what: "sells" | "runs"; quote: string } | null; /** One small thing to do in an evening with what they published. */ try_first?: { what: string; where: string } | null;
  needs: { need: string; quote: string; importance: "must" | "should" | "nice"; match: "strong" | "partial" | "none"; proof: string | null }[];
  gaps: { gap: string; answer: string }[]; strengths: string[]; level_plan: string; pay: { stated: string | null; market: string; /** What it pays, when that is above what they plan to ask for. */ more?: string | null }; cv_plan: string[];
  interview: { rounds: string[]; questions: { question: string; why: string; use: string }[] };
  legitimacy: { tier: string; signals: string[]; doubt?: { about: "employer" | "closed"; what: string } | null };
  /** What I looked at myself on the day of the study. */
  checked?: { on: string; open_on: string | null; own_page: boolean }; risks: string[]; /** For the employer. */ ask_first: string[]; /** For them, answered through `studyQuestion`. */ ask_you?: string | null; /** What the post itself asks applicants to answer. */ to_answer?: string[]; keywords: string[];
};

/** The CV read by someone who did not write it. */
export type Review = {
  /** I wrote the page again for its doubts, the new one did not read better, and this one stayed. */ kept?: boolean;
  at: string; advance: "yes" | "maybe" | "no"; because: string; first_question: string;
  doubts: { quote: string | null; doubt: string; fix: string; /** Only something new about them settles it. Not on one read before I asked. */ needs_fact?: boolean }[];
};

export type Kit = {
  n: string; at: string; job_id: string; url: string; company: string; title: string; evaluation?: Evaluation; research?: Record<string, Fact[]>;
  cv?: { json: string; html: string; pdf: string; fill: number | null; polish: string | null; asks: { need: string; line: string | null }[]; left_out: { what: string; why: string; link?: boolean }[]; /** What the CV does not say about a work permit, for them alone. Added when the page is shown. */ permit_note?: string | null; /** What it does say. */ permit_line?: string | null; new_wording?: string[]; /** Lines they said are not true of them. The application waits for a CV without them. */ untrue?: { line: string; instead: string | null }[]; /** What they told me about a gap or a doubt. `done`: this CV was written with it. */ told?: { about: string; words: string; done?: boolean; gone?: boolean }[]; review?: Review };
  interview_on?: string | null; track?: string; told_rounds?: string; letter?: string; /** The first name of the person who reads it, when the post names them. */ letter_to?: string | null; /** Claims in it that their history does not hold. */ letter_doubts?: Doubt[]; /** What I added to it about where they may work, as the CV says it. */ letter_permit?: string | null; /** Their form had no place for it. */ letter_unasked?: boolean; answers?: { question: string; answer: string; needs_you: boolean; note?: string; doubts?: Doubt[]; /** It gives away pay they keep to themselves. */ caution?: string; from_you?: boolean; from_last?: boolean; options: string[] }[]; real_questions?: boolean; /** I have had their form open since. */ form_read?: boolean; /** Their form, filled in, was in front of them from `at` on, and they closed its window at `closed`. No `closed`: it is open, or the app ended before it. */ form?: { at: string; closed?: string };
  settle?: { plan?: FirstDays }; /** They took another job, and this company hears a no from them. */ out_since?: string;
  /** What they did of `evaluation.try_first`. Null once they took it back. */ did_first?: DidFirst | null;
  /** Who to write to there. `at`: when I looked, or null when they only named somebody themselves. */ people?: { at: string | null; found: Found[] };
  /** What was there before I wrote the letter and answers again. `back`: they went back to the older ones, so these are the new ones. */ letter_before?: { letter: string; answers?: { question: string; answer?: string }[]; on: string; back: boolean; /** What they asked for that nothing about them shows is true. */ left_out?: string[] };
  messages?: Message[]; replies?: Reply[]; interview?: Interview | null; /** The interview they had before that one. */ met?: { on: string; round: string | null; round_name: string | null; with: string[] } | null; hear_by?: string | null; /** What going over the interview of that day showed. */ review?: { on: string; thank_you: string[]; /** The pay they named in it, in their own words. */ pay?: string }; /** What they told a company they would send or do. It stays until `done`, the day they did. */ promised?: { what: string; by: string | null; on: string; done: string | null; /** The line in the log of the message that kept it. */ with?: number }[]; outcome?: { stage: string | null; reason: string; said: string | null; at: string; /** I moved it there after a month without a word. */ by_itself?: true };
  /** The day they said that they will not do the test. */
  no_test?: string | null;
  test?: { what: string; hand_in: string | null; on: string | null; at: string | null; /** The day they send it, when they only spoke of it on the phone. */ comes?: string; plan: TestPlan | null; sent: string | null; /** All of their task, and whether they allow AI on it, as the person gave them for the check. */ brief?: string; ai?: "allowed" | "unsaid"; check?: TestCheck };
  signs?: Signs;
  offer?: {
    at?: string; text: string; /** The pay taken apart. Here only what the page itself needs of it. */ package?: { answer_by?: string | null }; promised: { promise: string; state: string; note: string }[]; summary: string;
    clauses: { about: string; says: string; quote: string }[]; questions_for_them: string[]; lawyer_questions: string[]; reply: string; /** Days in the office and days at home that make no week of five together, and who says each. */ week?: { office: number; home: number; from: string; home_from: string }; /** Where it says one thing and the post, or another part of it, says another: `other` stands there. Not on one read before I looked. */ disagree?: { about: string; says: string; quote: string; against: "post" | "offer"; other: string }[]; /** What else the reply asks for. Not on one read before I listed it. */ settle?: { what: string; why: string }[];
    /** The reply with their other offer as a reason, once they agreed to it. */ lever?: Reason & { reply: string; doubts?: Doubt[] };
    /** The reason that an earlier reply gave them. */ heard?: { n: string; better: string | null };
    /** Claims in the reply that their history does not hold. */ doubts?: Doubt[];
  };
};

/** Which offer I would take, and why. `said` is null while I have not weighed them as they are now. */
export type Weighed = { said: { n: string; company: string; close: boolean; why: string; change: string } | null };

/** The other offer they could give as a reason. `better`: what in it is more than here. */
export type Reason = { n: string; company: string; better: string | null; cannot_compare?: boolean };

/** Something only they can say. `otherwise` is what I do until they do. */
export type Question = {
  id: string; kind: string; what: string; why: string; quote?: string; otherwise: string; company: string; href: string; link?: string;
  choices: { value: string; say: string; /** What a line of theirs says with this answer. */ makes?: string; /** This answer is a place to go. */ href?: string; /** Going there is the answer. Without it the question stays until the thing is done. */ told?: boolean; /** The one I would pick. */ best?: boolean; words?: { label: string; /** Names to tick, in place of a box. */ pick?: { name: string; on: boolean }[] } }[]; words: { label: string; type: "text" | "date"; /** What I already found, for them to confirm. */ value?: string; /** What the box starts with, once it is open. */ start?: string } | null; answer?: QuestionAnswer | null;
  /** Proposed from what they do, and the rule it becomes. */
  learned?: boolean; rule?: string;
  /** One question about several lines of their CV, with an answer for each. */
  lines?: Question[];
};
/** `done`: what the answer changed. */
export type QuestionAnswer = { value: string; say: string; words: string; at: string; done: string };
export type Told = { learned: Question[]; answers: Question[]; unanswered: Question[] };

/** Something they said was wrong. `now`: what I do differently since. */
export type Correction = { id: string; kind: string; line: string; at: string; company: string; title: string | null; now: string };

/** `apart`: the sources do not agree. */
type PayFound = { low: number; high: number; who: "company" | "similar"; apart?: boolean };
/** `job` or `open`: a post I read myself. `reports`: how many people a figure comes from. */
export type PayFigure = PayFound & { what: string; url: string; site: string; currency: string; covers: "fixed" | "total" | "unclear"; reports: number | null; as_of: string | null; job?: string; open?: boolean };
/** What to say about pay on the first call. `on`: the day I looked, null before that. `post.say`: null when I cannot tell what its words come to. `too_far`: I had a figure, and it was more than one and a half times what the post pays, or what they want. */
export type PayTalk = {
  number: number | null; say: string | null; currency: string | null; sure: "post" | "good" | "some" | "similar" | "mixed" | "none"; post: { /** They said it on the phone, and it is not in the post. */ heard?: boolean; words: string; say: string | null } | null; fixed: PayFound | null; total: PayFound | null;
  on: string | null; place: string | null; figures: PayFigure[]; links: { site: string; url: string }[]; must_tell: { law: string; says: string; url: string } | null; sentence: string; now_line: string | null; warn: "under" | "over" | null; too_far: "post" | "goal" | null;
};

/** `unread`: that page refuses software, so I read the rule somewhere else. */
type RuleLink = { name: string; url: string; unread?: boolean } | null;
export type FirstDays = { proof: string; parts: { when: string; goal: string; steps: { do: string; from: { from: string; note: string; quote: string | null } | null }[] }[]; ask: string[]; from_interviews: boolean };
/** From a signed offer to the first 90 days. `now`: the job they leave. `gap`: days between the last day and the start. */
/** The jobs on the CV a company got, as a background check reads them. */
export type JobDates = { /** From the CV this company got, not the one they have now. */ sent: boolean; papers: string; jobs: { company: string; role: string; dates: string; ask: string[] }[]; left_out: string[] };
export type Settling = {
  /** They stay where they work: with it come only `company` and `looking`. */ keeps?: boolean; /** The new job was taken back after they resigned, so what is left is leaving the old one. */ off?: boolean; /** What has to be settled before they resign. */ wait: string; /** Where they need a visa for this job, in their own words. */ visa: string | null; /** The offer holds only while a check finds nothing, and they have not told me that it is done. */ check?: boolean; /** The day they asked about it, while an answer can still be on its way. */ check_asked?: string | null; probation_ends: string | null;
  company: string; looking: boolean; now: { company: string; role: string } | null; country: string; stage: "resign" | "notice" | "start"; start_on: string | null; notice_days: number | null; last_day: string | null; resign_by: string | null; gap: number | null; /** Where the new company says that it pays for the notice they do not serve, and the most it pays. */ pays?: import("../offers.mjs").PaysNotice | null; resigned_on: string | null;
  done: string[]; letters: { id: string; to: string; name: string; subject: string | null; note: string; body: string }[]; papers: { id: string; when: "old" | "before" | "new"; what: string; why: string; link: RuleLink; /** The day the law sets for it. */ by?: string | null }[]; careful: { what: string; link: RuleLink }[]; checked: string | null; interviews: number; plan: FirstDays | null;
};

export type ProfileField = { key: string; name: string; text: string; note: string | null; count: number; doubts: Doubt[]; most?: number; state: "new" | "copied" | "changed"; on: string | null };
/** Their profiles on other sites. `behind`: the CV has changed since I wrote them. `again`: how many texts they pasted that have changed. */
export type Profiles = { at: string; checked: string; changes: string[]; behind: boolean; again: number; sites: { id: string; name: string; open: string; fields: ProfileField[]; seen: { says: string; source: string | null } | null; /** Why to open it now and then. */ active?: { says: string; source: string } }[] };
