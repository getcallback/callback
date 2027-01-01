/** What the list of applications and the top of one say: one thing to do at a time, the most pressing first. */
import { isGerman } from "./apply/around-letter.mjs";
import { dayWords, lastDay, midSentence, onDay } from "./interviews/words.mjs";
import { oneStop } from "./typeset.mjs";
import { whenBack } from "./when-back.mjs";

/** @typedef {import("./agent/types").Application} Application */
/** @typedef {import("./agent/types").Kit} Kit */
/** @typedef {import("./agent/types").Reply} Reply */

/** Below this I say to skip it. */
export const WORTH_APPLYING = 4;
/** A little under it I say that it comes close (`NEAR_MISS` in agent/score.mjs). */
export const COMES_CLOSE = 3.5;
/** @param {number} n @param {string} one */
const plural = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** What the log says about my reply to a test that stands beside an offer. It answers nothing about the offer. */
export const TEST_REPLY = "Your reply about the test";
/** What the log calls each message that went out. @type {Record<string, string>} */
export const MESSAGE_NAMES = { reply: "Your reply", follow_up: "Your follow-up", thank_you: "Your thank-you", new_time: "Asking for a new time", chase: "Asking for news", withdraw: "Withdrawing your application", more_time: "Asking for more time", sooner: "Asking them to answer faster", after_no: "Your closing note" };
/** What it says about the message that says yes to an offer. */
export const YES_REPLY = "Your yes to the offer";

/** What they earn now, among the things a reply leaves out. */
export const PAY_NOW = "what you earn now";
/** Above a reply that does not answer all they asked: what it leaves out, and what the person can do. @param {string[]} left */
export const leftUnsaid = (left) => `They also asked for ${new Intl.ListFormat("en").format(left)}, and this reply does not say it. ${left.includes(PAY_NOW) ? "You keep your pay private. " : ""}Add it yourself if you want them to know, or they may ask again.`;

/** The address in "Noor Haddad <noor@kite.example>", or null. One that nobody reads is no address to write to. @param {string | null | undefined} from */
export const addressIn = (from) => from?.match(/(?<![^\s<>,;:"'()@])[^\s<>,;:"'()@]+@[^\s<>,;:"'()@]+\.[a-z]{2,}/i)?.[0].toLowerCase().replace(/^.*(?:no-?reply|do-?not-?reply|mailer-daemon|notifications?)[^@]*@.*$/, "") || null;

/** Their message to ask about now: the oldest that waits for a yes, so that a note about parking hides no interview. One behind a message that is saved was passed over long ago. @param {Reply[] | undefined} replies newest first */
export function unsaved(replies = []) {
  const saved = replies.findIndex(({ kept }) => kept);
  return (saved < 0 ? replies : replies.slice(0, saved)).at(-1);
}

/** What a company calls a person who speaks for them. The number of an application is a reference too. */
const REFERENCES = /\breferences\b|\breferees?\b|\b(?:a|an|one)(?: [\w-]+)? reference\b(?! (?:number|code|id)\b)/i;
/**
 * The note to each person they name, once a message of the company asks for references. Null when none has, and when it is over.
 * It says nothing about the talks, because the one who reads it may pass it on. @param {Pick<Application, "title" | "company" | "status">} application @param {Partial<Kit> | null} kit @param {string} [name] their own
 */
export function referenceNote({ title, company, status }, kit, name = "") {
  if (!/^(?:Applied|Responded|Assessment|Interview|Offer)$/.test(status) || !kit?.replies?.some(({ scam, asks }) => !scam && asks?.some((ask) => REFERENCES.test(ask)))) return null;
  return unnamed(`Hi [their name],

I have applied to ${company} for the role of ${title}, and I would like to name you as somebody who knows my work. Is that all right with you?

If you say yes, somebody from ${company} may write to you or call you. I can send you the job post and my CV first, so you know what it is about.

If you would rather not, just tell me. That is fine too.

Thank you.
${name}`.trim());
}

/** The no it ended with. A no from before they invited the person after all ended nothing, and took no later talk away. @param {Partial<Kit> | null} [kit] */
export const theirNo = (kit) => {
  const word = kit?.replies?.find(({ kept, scam, kind }) => kept && !scam && /^(?:rejection|interview|test|offer)$/.test(kind));
  return word?.kind === "rejection" && !(kit?.interview?.told_at && kit.interview.told_at > word.at) ? word : null;
};

/** After a no in one of the last two of `STAGES` in agent/outcome.mjs they know each other, so a thank-you is worth a minute. @param {string} status @param {string} stage */
export const endedLate = (status, stage) => status === "Rejected" && /^The (?:later rounds|last round)$/.test(stage);

const MAILBOX = /\b(?:careers?|jobs?|teams?|hiring|recruit(?:ing|ment|ers?)|talent|hr|people|human resources|no-?reply|notifications?|support|admin|info|hello)\b/i;
/** A stranger writes the name, and it goes into the prompt, so a sentence is no name. @param {string} name @param {string} places the company and its address */
const isPerson = (name, places) => {
  const words = name.toLowerCase().split(/\s+/);
  return name.length <= 60 && words.length <= 5 && words.every((word) => /^\p{L}[\p{L}\p{M}'’.-]*$/u.test(word)) && !MAILBOX.test(name)
    && !words.some((word) => places.toLowerCase().split(/[\s.]+/).some((place) => place === word || (word.length > 3 && place.startsWith(word))));
};
/** The person in "Haddad, Noor (Kite) <noor@kite.example>". Null when a mailbox, a program or the company itself wrote, and when I cannot tell. @param {string | null | undefined} from @param {string} [company] */
export function senderIn(from, company = "") {
  const [, shown = "", address = ""] = from?.match(/^\s*"?([^"<>@]+?)"?\s*(?:<([^<>]*)>\s*)?$/)?.map((part) => part ?? "") ?? [];
  const name = shown.replace(/^([\p{L}'’-]+), ([\p{L}'’-]+)$/u, "$2 $1").replace(/\s+(?:from|at|via)\s.*$|\s*[(,|].*$/i, "");
  return isPerson(name, `${company} ${address.split("@")[1] ?? ""}`) && (/\s/.test(name) || address.toLowerCase().startsWith(name.toLowerCase())) ? name : null;
}
/** Who wrote a message: its sender, or the name under it when they pasted only the words. @param {Pick<Reply, "from" | "signed">} reply @param {string} [company] */
const writerOf = ({ from, signed }, company = "") => senderIn(from, company) ?? (signed && isPerson(signed, company) ? signed : null);

/**
 * Who a note about this application is for when they name nobody: whoever `wrote` to them about it, or else whom they have `written` to, or else the best person I `found` for it.
 * Null is the hiring team. A `name` of null: somebody there has written, and I do not know who, so a stranger is no better guess.
 * @param {Partial<Kit> | null} kit @param {string} purpose An answer and a thank-you are for whoever the talk was with, which is not decided here. @param {number} [gone] how many messages have gone out
 * @returns {{ name: string | null, title: string, how: "wrote" | "written" | "found", why?: string } | null}
 */
export function toWhom(kit, purpose, gone = 0) {
  if (!kit || !/^(?:follow_up|new_time|chase|withdraw|more_time|sooner|after_no)$/.test(purpose)) return null;
  const { messages = [], company } = kit;
  const replies = kit.replies?.filter(({ scam }) => !scam) ?? [];
  const found = kit.people?.found ?? [];
  const titleOf = (/** @type {string} */ name) => found.find((person) => person.name === name)?.title ?? "";
  const wrote = replies.map((reply) => writerOf(reply, company)).find(Boolean);
  if (wrote) return { name: wrote, title: titleOf(wrote), how: "wrote" };
  if (replies.some(({ kind, answer }) => answer || !/^(?:receipt|other)$/.test(kind))) return { name: null, title: "", how: "wrote" };
  // One went out when the count had grown by the time I wrote the next.
  const written = messages.find(({ to, logged = 0 }, i) => to && logged < (messages[i - 1]?.logged ?? gone))?.to
    ?? found.filter(({ message }) => message?.sent).sort((a, b) => String(b.message?.sent).localeCompare(String(a.message?.sent)))[0]?.name;
  if (written) return { name: written, title: titleOf(written), how: "written" };
  // Once they have met somebody there, a stranger is the wrong one to ask. Without a quote nothing shows that the person works there, and a colleague has no say in it.
  const best = !/^(?:new_time|chase|more_time|after_no)$/.test(purpose) && !kit.interview_on && !kit.test && found.find(({ quote, role }) => quote && role !== "peer");
  return best ? { name: best.name, title: best.title, how: "found", why: best.why } : null;
}

/** How a message begins in the languages I write, then the words up to the next sign. */
const GREETING = /^\s*(?:hi|hello|hey|dear|good (?:morning|afternoon|evening)|guten (?:tag|morgen|abend)|hallo|sehr geehrte[rs]?|liebe[rs]?|bonjour|bonsoir|ch[eè]re?|hola|buenos d[ií]as|buenas tardes|estimad[oa]|ol[aá]|bom dia|boa tarde|prezad[oa]|car[oa]|buongiorno|buonasera|gentile|ciao|beste|geachte|goedendag|goedemorgen|goedemiddag)(?!\p{L}),?[ \t]*([^,:!\n]{0,60})(?:[,:!\n]|$)/iu;
const NO_NAME = /^(?:frau|herrn?|mr|ms|mrs|mx|dr|prof|sir|madam|madame|monsieur|mesdames|messieurs|señor(?:a|es)?|sra?|signora?|dott|damen|herren|heer|mevrouw|hiring|manager|everyone|all|there)$/i;
/** The name that a message greets, as its words. Empty for "Hello," and "Hi Kite team,". @param {string | undefined} body */
const greetedIn = (body) => { const words = body?.match(GREETING)?.[1] ?? ""; return /\b(?:teams?|equipo|équipe|equipe|squadra)\b/i.test(words) ? [] : (words.match(/\p{Lu}[\p{L}\p{M}'’-]+/gu) ?? []).filter((word) => !NO_NAME.test(word)); };

/**
 * Where a message goes: to the person it is written to or greets, or else to whoever wrote last. Null when nobody gave me the address.
 * @param {{ to?: string | null, body?: string }} message @param {Kit["replies"]} replies newest first @param {{ name: string, email?: string | null }[]} people
 */
export function addressFor({ to, body }, replies, people) {
  const greeted = to ? [] : greetedIn(body);
  const isFor = (/** @type {string | null} */ name) => (to ? name === to : greeted.every((word) => name?.split(/\s+/).includes(word)));
  const wrote = replies?.filter((reply) => !reply.scam && isFor(writerOf(reply))).map((reply) => addressIn(reply.from)).find(Boolean);
  return wrote || ((to || greeted.length > 0) && people.find((person) => isFor(person.name))?.email) || null;
}

/** Hiring systems write for every company that uses them. */
export const HIRING_MAIL = /^(?:greenhouse|greenhouse-mail|ashbyhq|lever|workablemail|smartrecruiters|calendly|myworkday|bamboohr|zohorecruit|freshteam|keka|darwinbox|icims|jobvite|teamtailor|teamtailor-mail|recruitee|breezy|personio|successfactors|taleo|oraclecloud|eightfold|rippling|hackerrank|hackerearth|codesignal|codility|goodtime)$/;
const MAIL_ONLY = /^(?:gmail|googlemail|outlook|hotmail|live|yahoo|icloud|proton|protonmail|hire|linkedin|zoho|indeed|naukri|instahyre|wellfound)$/;
/** What the site of an address is called: "kite" for noor@mail.kite.co.uk. @param {string | null | undefined} address */
export function siteIn(address) {
  const host = address?.split("@")[1]?.toLowerCase().split(".") ?? [];
  return host.at(host.length > 2 && /^(?:com?|net|org|ac|gov)$/.test(host.at(-2) ?? "") ? -3 : -2) ?? "";
}
/** The company and the job a message names, for the user to check. Empty when I cannot tell. @param {string} text */
export function namedIn(text) {
  const title = text.match(/\b(?:(?:role|position|job|post) of|title(?: of)?) (?:an? |the )?([A-Z][\w/&+()' -]{3,70}?)(?= at | with | in |[.,;:!?\n]|$)/)?.[1] ?? text.match(/\b(?:the|our|an?) ([A-Z][\w/&+(),' -]{3,70}?) (?:role|position|opening|opportunity)\b/)?.[1] ?? "";
  const site = siteIn(addressIn(text.match(/^from:.*$/im)?.[0]));
  const company = text.match(/\b(?:at|with|from) ([A-Z][\w&'-]*(?: [A-Z][\w&'-]*){0,3})(?=[.,;:!?\n]| (?:and|as|for|is|has|on|we)\b)/)?.[1] ?? (site && !MAIL_ONLY.test(site) && !HIRING_MAIL.test(site) ? site[0].toUpperCase() + site.slice(1) : "");
  return { company: company.trim(), title: title.trim() };
}

/** What they chose, once the search rests: a new company, or to stay where they work (`keeps`). @param {{ company: string, keeps?: boolean }} job */
export const chosen = ({ company, keeps = false }) => (keeps ? `You are staying at ${company}` : `You signed with ${company}`);

/** "What ? wrote" as "What the company wrote", and "?, AI Engineer" as "AI Engineer": "?" stands for an employer that the post does not name. And "Mock Ltd.." as "Mock Ltd.". @param {string} text */
export const unnamed = (text) => oneStop(text === "?" ? "Company not named" : text).replace(/^\?, /, "").replace(/^\?(?=[ '’])/, "The company").replace(/ \?(?=[ .,?'’”]|$)/g, " the company");

/** What the page of an application is called, and the line under it: the job until it is sent, and from then on the company. @param {Pick<Application, "stage" | "status" | "company" | "title">} entry @returns {[string, string]} */
export const namesOf = ({ stage, status, company, title }) => (/^(ready|looked)$/.test(stage) || /^(skip|evaluated)$/i.test(status) || company === "?" ? [title, unnamed(company)] : [company, title]);

/** What the part of the page is called where they put what a company wrote. @param {string} company */
export const pasteName = (company) => unnamed(`Paste what ${company} wrote`);

/** What the study said, after "I would skip this one." has been said already. @param {Kit | null} kit */
const whySkip = (kit) => kit?.evaluation?.verdict?.replace(/^Skip (?:it|this(?: one)?)\.\s*/, "") || "“The job” below says why.";

/** "15:30" as "3:30 pm". @param {string} time */
export const clock = (time) => {
  const [h, m] = time.split(":").map(Number);
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`;
};

/** A time in their own time zone. When it was set in another one, both: "11:30 am your time (14:30 in Lisbon)". @param {string} time @param {string | null} [there] */
export const atWords = (time, there) => `${clock(time)}${there ? ` your time (${there})` : ""}`;

/** The time of day of a moment, the same way. @param {string | Date} at */
export const clockAt = (at) => clock(new Date(at).toTimeString().slice(0, 5));

/** A moment in a sentence: "today at 2:02 pm", "on Mon 4 Jan at 7 am". @param {string} at */
export const whenAt = (at) => `${onDay(at)} at ${clockAt(at)}`;

/** "Tomorrow at 3:30 pm", or only the day while no time is known. @param {string} day @param {string | null} time @param {string | null} [there] */
export const callWords = (day, time, there) => `${dayWords(day)}${time ? ` at ${atWords(time, there)}` : ""}`;

/** The last day for their answer to an offer, with the hour when the company named one. @param {{ answer_by: string | null, answer_at?: string | null }} entry */
export const answerWords = ({ answer_by: by, answer_at: at }, today = new Date()) => `${lastDay(by ?? "", today)}${at ? `, at ${clock(at)} their time` : ""}`;

/** What to do about a test that is past its deadline. */
export const LATE_TEST = "If you still want this job, ask them today for a little more time.";

/**
 * What I say of an offer once they have written back, the same on Today and on its page. Null while they have not.
 * A note that asks for more time stops no clock, so the last day is said all the same.
 * @param {{ waits: Application["waits"], answer_by: string | null, answer_at?: string | null }} entry
 */
export function offerWait({ waits, answer_by: by, answer_at }, today = new Date()) {
  if (waits?.on !== "them") return null;
  const day = today.toLocaleDateString("en-CA");
  if (!by) return `${waits.since}.`;
  if (by < day) return `${waits.since}, and I have seen no answer.`;
  return `${waits.since}. ${by === day ? "If they gave you no later day, make sure today that they have your yes or no." : `They want to hear by ${answerWords({ answer_by: by, answer_at }, today)}${/^tomorrow/.test(lastDay(by, today)) && !waits.time ? ", so ask today if you need longer" : ""}.`}`;
}

/**
 * Whose turn it is with an offer I have read, as the title of its page and the sentence under it. The last day comes first, because it runs out whatever they have asked.
 * @param {Pick<Application, "company" | "keeps" | "agreed" | "answer_by" | "answer_at" | "waits">} entry @returns {{ title: string, why: string }}
 */
export function offerTurn({ company, keeps, agreed, answer_by: by, answer_at: at, waits }, today = new Date()) {
  if (agreed) return { title: `You said yes to ${company}.`, why: keeps ? "Once you have it in writing, tell me, and I stop looking for jobs." : "Once you have both signed, tell me, and I stop looking for jobs. Until then, keep any job you have." };
  const asked = waits?.on === "them" ? waits.since : null;
  if (!by) return asked ? { title: `You are waiting for ${company}.`, why: `${asked}.` } : { title: `${company} waits for your answer.`, why: "I found no last day for it." };
  const [day, hour] = [today.toLocaleDateString("en-CA"), at ? `, at ${clock(at)} their time` : ""];
  if (by < day) return { title: `They wanted your answer by ${lastDay(by, today)}.`, why: `${asked ? `${asked}, and I have seen no answer. ` : ""}Ask them if the offer still stands.` };
  const near = lastDay(by, today).match(/^to(?:day|morrow)/)?.[0];
  return {
    title: `They want your answer ${near ?? `by ${lastDay(by, today)}`}${hour}.`,
    why: [asked && `${asked}, and they have not answered.`, near && (near === "today" ? "Make sure that they have your yes or no before the day is over." : !waits?.time && "If you need longer, ask today.")].filter(Boolean).join(" "),
  };
}

/** Countries as they stand after "in" in German. shortcut: any other country keeps the English sentence, until a letter in German goes to a job there. */
const IN_GERMAN = /** @type {Record<string, string>} */ ({ Germany: "Deutschland", Austria: "Österreich", Switzerland: "der Schweiz", Liechtenstein: "Liechtenstein", Luxembourg: "Luxemburg", Belgium: "Belgien", Denmark: "Dänemark", France: "Frankreich", Italy: "Italien", Poland: "Polen", "the Netherlands": "den Niederlanden", "the UK": "Großbritannien", "the US": "den USA" });

/** A line of the CV about where they may work, as the letter says it, in German in a German letter. The CVs and letters from before this version say "May work in". @param {string} line @param {string} [letter] */
export function permitSentence(line, letter = "") {
  const [, places, how] = (isGerman(letter) && line.match(/^(?:Right|Authorized) to work in (.+?)(?: (without sponsorship|for any employer))?$/)) || [];
  const lands = (places ?? "").split(/,? and |, /).map((place) => IN_GERMAN[place]);
  return lands.every(Boolean) ? `Ich darf ${how === "without sponsorship" ? "ohne Sponsoring " : ""}in ${new Intl.ListFormat("de").format(lands)}${how === "for any employer" ? " für jeden Arbeitgeber" : ""} arbeiten.` : inEnglish(line);
}
/** @param {string} line */
const inEnglish = (line) => `I ${line.replace(/^Right/, "have the right").replace(/^Authorized/, "am authorized").replace(/^May/, "may")}.`;

/** What I put in their papers about where they may work, and why. @param {string} said @param {{ permission?: string | null } | undefined} where from the study of the job */
export const permitAdded = (said, where) => `I added “${said}”. You told me so, and ${where?.permission ? "the post speaks of work permits" : "this job is not where you live"}.`;

/** The words a doubt is about, without marks or capitals. @param {string | { claim: string }} doubt */
const wordsOf = (doubt) => ` ${(typeof doubt === "string" ? doubt : doubt.claim).toLowerCase().replace(/(?:[^\p{L}\p{N}%.,]|[.,](?!\d))+/gu, " ").trim()} `;

/** The doubts whose words still stand in a text. @template {string | { claim: string }} T @param {T[]} claims @param {string} text @returns {T[]} */
export const stillStand = (claims, text) => claims.filter((doubt) => wordsOf(text).includes(wordsOf(doubt)));

/** What stands under a question on the form. A note says what is still to answer, so it goes while something is in the box. @param {Pick<NonNullable<Kit["answers"]>[number], "note" | "needs_you" | "from_last" | "answer">} item @param {string} text what is in the box now @param {boolean} sent */
export const hintUnder = ({ note, needs_you: theirs, from_last: last, answer }, text, sent) => (!text ? note || (theirs ? "Only you can answer this one." : undefined) : last && text === answer && !sent ? "From your last application. Check that it is still true." : undefined);

/** What to do with a message they have not saved, once the day in it is behind them. @param {NonNullable<Application["passed"]>} passed @param {boolean} [told] the line above it names the day */
export const passedWords = ({ on, what }, today = new Date(), told = false) => ({
  talk: `${told ? "That day has passed." : `They wanted to talk to you ${onDay(on, today)}.`} If you talked, save it. If not, ask them for a new day.`,
  times: `The last time they offered was ${onDay(on, today)}. Ask them for new ones.`,
  test: `${told ? "That day has passed." : `Their test was due ${onDay(on, today)}.`} If you did it, save this. If not, ask them today for a little more time.`,
})[what];

/**
 * The doubts to show. The same figure stands alone and in the sentence around it, and they check it once, in the sentence.
 * @template {string | { claim: string }} T @param {T[]} claims @returns {T[]}
 */
export function doubtsOnce(claims) {
  return claims.filter((doubt) => typeof doubt !== "string" || !claims.some((other) => wordsOf(other).length > wordsOf(doubt).length && wordsOf(other).includes(wordsOf(doubt))));
}

/** The CV, the letter and the answers I wrote, and what to do with them. @param {Kit | null} kit @param {number} unanswered */
function written(kit, unanswered) {
  const answers = (kit?.answers?.length ?? 0) - unanswered;
  const check = [kit?.cv?.new_wording, kit?.letter_doubts, ...(kit?.answers ?? []).map((answer) => answer.doubts)].flatMap((claims) => doubtsOnce(claims ?? [])).length;
  if (check) return `${check === 1 ? "One thing in it is" : `${check} things in it are`} not clear from Your work. I marked ${check === 1 ? "it" : "each"} below. Check ${check === 1 ? "it" : "them"}, then open their form.`;
  if (kit?.letter === "") return `${kit.letter_unasked ? "Their form has no place for a letter. " : ""}Read the CV now, then open their form.`;
  return answers > 0 ? `Read the CV and the letter now. ${answers === 1 ? "You see the answer" : `You see all ${answers} answers`} again before anything goes into their form.` : "Read the CV and the letter once, then open their form.";
}

/**
 * Before it is sent: what stands at the top, and which button calls.
 * `form` open theirs, `first` see the other application, `post` see the post, `back` read their reply to someone there, `prepare` get it ready, `again` try once more, `stuck` asking again is not likely to help, so see the post or let it go, `cv` write another CV, `choose` apply or skip, `skip` let it go, `doubt` let it go or send it all the same, `better` see what the CV still needs, `none` nothing to press.
 * @param {{ application: Application, kit: Kit | null, ready: boolean, step?: string | null, weighing?: boolean, asks?: boolean, away?: string | null, failed?: string | null, final?: boolean }} it `step`: what I am doing on it now, "" before I have begun. `weighing`: I weigh it again with what they told me. `asks`: a question for them above can change what I think of it. `away`: why it waits for Claude. `failed`: why I stopped.
 * @returns {{ title: string, why: string, act: "form" | "first" | "post" | "back" | "prepare" | "again" | "stuck" | "cv" | "add" | "choose" | "skip" | "doubt" | "better" | "none", ask?: string }} `ask`: `why` is a question for the employer
 */
export function beforeApplying({ application, kit, ready, step = null, weighing = false, asks = false, away = null, failed = null, final = false }) {
  const { company, score, late, late_why: lateWhy, after, found, doubt, check, maybe, question, asked, unanswered } = application;
  const untrue = kit?.cv?.untrue ?? [];
  if (application.signed_with && step === null) return { title: `${chosen({ company: application.signed_with, keeps: application.staying })}.`, why: `So there is nothing to do here.${kit?.cv || kit?.letter ? " What I wrote stays, if you ever want it." : ""}`, act: "none" };
  if (!ready) {
    if (step !== null) return { title: untrue.length ? `I am writing your CV for ${company} again.` : `I am getting ${company} ready.`, why: `${step ? `${step}.` : "I start in a moment."} You can leave this page.`, act: "none" };
    if (away) return { title: `${company} waits for Claude.`, why: `${away} I start on this by myself ${whenBack(away)}.`, act: "none" };
    if (failed) return { title: `I could not get ${company} ready.`, why: failed, act: final ? "stuck" : "again" };
    if (untrue.length) return { title: `${company} needs a new CV.`, why: `You told me this is not true: ${untrue.map(({ line }) => `“${line.replace(/\.$/, "")}”`).join(", ")}. I can write the CV without it, or you can take it out yourself.`, act: "cv" };
  }
  if (weighing) return { title: `I am weighing ${company} again.`, why: "What you told me can change its score. This takes about two minutes.", act: "none" };
  if (late) return { title: `${company} may have closed.`, why: `${lateWhy} Open the post before you ${ready ? "send anything" : "spend time on it"}.`, act: "post" };
  if (!ready) {
    if (found) return { title: "Check this before you spend time on it.", why: found, act: "choose" };
    if (doubt || (score !== null && score < WORTH_APPLYING)) return { title: asks ? "As it stands, I would skip this one." : "I would skip this one.", why: `${score !== null && score < WORTH_APPLYING ? `It scores ${score.toFixed(1)}. Under ${WORTH_APPLYING.toFixed(1)} I would pick one that fits better.` : "“The job” below says why."} You decide.`, act: "choose" };
    if (check && question && !kit?.cv && !kit?.letter) return { title: `${company} fits you, with one thing to ask first.`, why: question, act: "prepare", ask: question };
    if (maybe && application.job_id && !kit?.cv && !kit?.letter) return { title: `${company} is worth a try.`, why: maybe, act: "prepare" };
    if (!application.job_id) return { title: "I cannot read this post again.", why: "I have no link to it. Add the job once more with the text of its post, and I can write your CV for it.", act: "add" };
    const next = kit?.cv ? "Your CV is written. The letter and the answers come next." : kit?.letter ? "Your letter and answers are written. The CV comes next." : "I write the CV, the letter and the answers. You check all of it before you send anything.";
    return { title: score === null ? `Do you want to apply to ${company}?` : `${company} is worth applying to.`, why: next, act: "prepare" };
  }
  if (after) {
    const reason = after.sent ? "Wait for an answer, or two weeks without one. Some companies limit how many you may send." : `${after.chosen ? `That is “${after.title}”.` : `“${after.title}” fits you better.`} Some companies limit how many you may send.`;
    return { title: after.sent ? `You already applied to ${company}.` : after.chosen ? `You chose another job at ${company} first.` : `Send your best one to ${company} first.`, why: reason, act: "first" };
  }
  if (found) return { title: "Check this before you send it.", why: found, act: "doubt" };
  if (doubt && score !== null && score >= COMES_CLOSE && score < WORTH_APPLYING && kit?.evaluation && kit.evaluation.decision !== "Skip") return { title: "This one comes close. It is no clear yes.", why: kit.evaluation.verdict, act: "doubt" };
  if (doubt && (kit?.evaluation?.decision === "Skip" || (score !== null && score < WORTH_APPLYING))) return { title: asks ? "As it stands, I would skip this one." : "I would skip this one.", why: whySkip(kit), act: "skip" };
  if (doubt) return question ? { title: "I would ask this before you send it.", why: question, act: "none", ask: question } : { title: "I would not send this one yet.", why: kit?.evaluation?.verdict ?? "“The job” below says why.", act: "none" };
  if (asked?.back) return { title: `${asked.name ?? "The one you wrote to there"} answered.`, why: "Send your reply before you apply. Some companies only count a referral that comes first.", act: "back" };
  if (asked?.wait) return { title: `Give ${asked.name ?? "them"} until ${asked.until}, then apply.`, why: `You wrote to ${asked.name ?? "someone there"} ${asked.when}. Some companies only count a referral that comes first.`, act: "none" };
  if (application.weak) return { title: `Your application to ${company} needs a little more from you.`, why: "As it is now, I think they would say no. See what is missing, tell me what you can, and I write it again. Or send it as it is.", act: "better" };
  return { title: `Your application to ${company} is ready.`, why: written(kit, unanswered), act: "form" };
}

/** The days in which I still offer a first note to somebody there, as the agent counts them (`GIVE_THEM` in agent/network.mjs). @param {string} applied @param {string} today */
export const stillNew = (applied, today) => Date.parse(today) - Date.parse(applied) <= 3 * 86_400_000;

const inPlay = (/** @type {Application} */ { stage }) => /^(applied|interview|offer)$/.test(stage);
const signed = (/** @type {Application} */ { status }) => /^hired$/i.test(status);

/**
 * After it is sent, where they put what a company wrote: `top` when I need it to go on, `open` when nothing else can happen now, or `folded`.
 * @param {Pick<Application, "status" | "message" | "test" | "owes" | "person" | "interview_on">} application @param {Kit | null} kit @param {string} today
 */
export function pasteAt({ status, message, test, owes, person, interview_on: day }, kit, today) {
  const next = message && "on" in message ? message : null;
  if (status === "Interview" && (!message || (next?.purpose === "sooner" && !(day && day < today)))) return "folded";
  if ((test && !kit?.test) || (next?.purpose === "reply" && next.on <= today && !owes)) return "top";
  return test || owes || person || (next && next.on <= today) ? "folded" : "open";
}

/**
 * Another company has them at the hour of this interview, and nobody has asked for another one: what this one wrote about it, for the answer that asks. Null when there is nothing to ask, or no message to answer.
 * @param {Pick<Application, "clash" | "owes" | "interview_on">} application @param {Kit | null} kit
 */
export const toMove = ({ clash, owes, interview_on: day }, kit) => (clash && !clash.asked && !owes && kit?.replies?.find((reply) => reply.kept && reply.interview?.on === day)?.text) || null;

/** The groups of the list, in order. `rests`: nothing is left to do there, so it stays behind one button, which says it in these words. @type {{ id: string, title: string, rests?: string }[]} */
const GROUPS = [
  { id: "signed", title: "Signed" },
  { id: "yours", title: "Waiting for you" },
  { id: "ready", title: "Ready for you to send" },
  { id: "theirs", title: "Waiting for them" },
  { id: "doubt", title: "One question first" },
  { id: "behind", title: "Waiting for another one first" },
  { id: "looked", title: "Not ready yet" },
  { id: "unsent", title: "Nothing left to do", rests: "that can rest" },
  { id: "weak", title: "Studied, and I would skip", rests: "I would skip" },
  { id: "silent", title: "No answer", rests: "without an answer" },
  { id: "closed", title: "Closed", rests: "closed" },
];

/** Written although it only comes close. One above the line has a question of its own. @param {Application} entry */
const isClose = ({ near, score }) => Boolean(near) && score !== null && score < WORTH_APPLYING;
/** @param {Application} entry */
function groupOf(entry) {
  const { stage, score, doubt, found, late, after, wrote, yours } = entry;
  if (signed(entry) && !wrote && !entry.signed_with) return "signed";
  if (entry.signed_with && !yours) return "unsent";
  if (wrote || inPlay(entry)) return yours ? "yours" : "theirs";
  if (entry.no_answer) return "silent";
  if (after) return "behind";
  if (isClose(entry)) return "ready";
  if (stage === "looked" && ((doubt && !found && !late) || (score !== null && score < WORTH_APPLYING))) return "weak";
  if (doubt && !found && (entry.skip || (score !== null && score < WORTH_APPLYING))) return "weak";
  return doubt ? "doubt" : stage;
}

/** Every application in its group, in the order they came. A group with nothing in it is left out. @param {Application[]} applications */
export const grouped = (applications) => GROUPS.map((group) => ({ ...group, items: applications.filter((entry) => groupOf(entry) === group.id) })).filter(({ items }) => items.length)
  .map((group) => (group.id === "signed" && group.items.every(({ keeps }) => keeps) ? { ...group, title: "Where you stay" } : group));

/** What the list can go by. The first one has the groups. @type {[string, string][]} */
export const SORTS = [["first", "What comes first"], ["day", "The next day"], ["word", "Their last word"], ["company", "Company"]];

/** The next day on which something happens or runs out. @param {Application} entry @param {string} today */
const dayOf = ({ message, interview_on: meet, answer_by: by, test }, today) => [message && "on" in message ? message.on : null, meet && meet >= today ? meet : null, by, test?.on].filter((day) => day != null).sort()[0] ?? null;

/**
 * The list as they asked for it: in its groups, or by one thing. One that has no such day or word comes last, in the order it had.
 * `rest`: what waits behind the button, until they press it (`all`). @param {Application[]} applications @param {{ sort: string, all: boolean, today: string }} how
 * @returns {{ parts: { id: string, title?: string, items: Application[] }[], rest: ReturnType<typeof grouped> }}
 */
export function arranged(applications, { sort, all, today }) {
  const groups = grouped(applications);
  const parts = groups.filter(({ rests }) => all || !rests);
  const rest = all ? [] : groups.filter(({ rests }) => rests);
  if (sort === "first") return { parts, rest };
  const by = (/** @type {Application} */ entry) => (sort === "day" ? dayOf(entry, today) : sort === "word" ? entry.heard ?? null : unnamed(entry.company).toLowerCase());
  const items = parts.flatMap((part) => part.items).sort((a, b) => {
    const [one, other] = [by(a), by(b)];
    return one === null || other === null ? Number(one === null) - Number(other === null) : sort === "word" ? other.localeCompare(one) : one.localeCompare(other);
  });
  return { parts: items.length ? [{ id: sort, items }] : [], rest };
}

/** "Show 3 I would skip and 16 closed". @param {ReturnType<typeof grouped>} rest */
export const showRest = (rest) => `Show ${new Intl.ListFormat("en").format(rest.map(({ rests, items }) => `${items.length} ${rests}`))}`;

/** What became of the post they applied to, in words: a title, and a sentence for each thing that is not as it was. Never what that means for them, because nobody outside the company knows. @param {Application["post_now"]} post */
export function postNews(post) {
  if (!post) return null;
  if (post.closed) return { title: "Their post is closed.", lines: [`${post.closed}.`] };
  return { title: "Their post has changed.", lines: post.changes.map(({ what, was, is }) => (what === "title" ? `The title is now “${is}”. It was “${was}”.` : `The ${what} is now ${is}. It was ${was}.`)) };
}

/**
 * One row: what they do next, only when it is their turn, then the one fact that matters for it. `careful`: a day that runs out, or a clash.
 * @param {Application} entry @param {string} today @param {string | null} [work] where getting it ready stands, when I am at it or stopped halfway @returns {{ act: string | null, fact: string | null, careful: string | null }}
 */
export function rowOf(entry, today, work = null) {
  const { stage, next, interview_on: day, interview_at: time, interview_there: there, clash, due, message, test, wrote, owes, doubt, late, question, found, after, unanswered, answer_by: by, yours, closing, waits } = entry;
  const act = yours ? next : null;
  const say = (/** @type {string | null} */ fact, careful = closing) => ({ act, fact, careful });
  if (entry.signed_with && !yours) return say(null, null);
  if (after) return say(next);
  const since = waits?.since ?? null;
  if (test && !wrote && !test.later && !/^(?:Thank them|Ask for a new time)$/.test(next)) return say(test.hours_left < 0 ? "Past its deadline" : test.due && test.hours_left !== null ? `Due ${test.due}` : since);
  // Their day runs also while the company has the word.
  if (stage === "offer") return say(waits?.on === "them" && !yours ? by && by >= today && !signed(entry) ? `They want to hear by ${answerWords(entry, new Date(`${today}T12:00`))}` : waits.since : by && !signed(entry) ? by >= today ? `Answer by ${answerWords(entry, new Date(`${today}T12:00`))}` : `They wanted to hear by ${midSentence(dayWords(by, new Date(`${today}T12:00`)))}` : waits?.since ?? null);
  if (wrote) return say(since);
  if (day && stage === "interview" && (!message || ((owes || test) && day >= today))) return say([callWords(day, time, there), clash?.sent && unnamed(clash.sent)].filter(Boolean).join(". "), clash && !clash.sent ? unnamed(`Overlaps with ${clash.company}`) : closing);
  if (inPlay(entry) && !yours) return say([waits ? since : next, postNews(entry.post_now)?.title.slice(0, -1)].filter(Boolean).join(". ") || null);
  if (inPlay(entry)) return say(!owes && due && due < today && message && "purpose" in message && message.purpose !== "reply" ? `Due since ${midSentence(dayWords(due, new Date(`${today}T12:00`)))}` : since);
  if (stage === "closed") return say(entry.no_answer ? null : next); // the group says it already
  if (late) return say(null);
  if (stage === "looked" && work) return work === "failed" ? { ...say("I stopped halfway"), act: "Try again" } : say(work === "waiting" ? "It waits for Claude" : "I am getting it ready");
  if (entry.untrue === "stopped") return { ...say(null), act: next };
  if (stage === "looked") return say(found ?? next);
  if (isClose(entry)) return say("It comes close");
  if (doubt) return say(found ?? (groupOf(entry) === "weak" ? null : question));
  return say(yours ? unanswered ? `${plural(unanswered, "question")} for you` : null : next);
}

/** Who will be there, each with what they do as the company wrote it. In a reading from before I kept that beside each name, only one person with one job is sure. @param {{ with: string[], roles?: string[], does?: { who: string, what: string }[] }} interview @returns {{ name: string, does: string | null }[]} */
export const whoComes = ({ with: names, roles = [], does }) => names.map((name) => ({ name, does: does?.find(({ who }) => who === name)?.what ?? (!does && names.length === 1 && roles.length === 1 ? roles[0] : null) }));

/** Does this thing they ask for only say again which times they offer? @param {string} ask @param {{ theirs: string }[]} times each as "Tuesday 5 January at 15:00", in their words */
export function asksTime(ask, times) {
  // "Confirm it by the end of Monday 4 January" says until when, and that stands nowhere else.
  if (/\b(?:by|before|until|till|no later than|within)\b.*(?:\d|day\b|tomorrow|tonight)/i.test(ask)) return false;
  const days = times.map(({ theirs }) => theirs.match(/\d{1,2} \p{L}+/u)?.[0]);
  return days.every((day) => day && ask.includes(day)) || /^(?:choose|pick|select|confirm|say|tell|let)\b.*\b(?:which|one of|an?) (?:(?:of|the|these|those|two|three|four|offered) )*(?:times?|slots?)\b/i.test(ask);
}
