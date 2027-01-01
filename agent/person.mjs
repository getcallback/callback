/** What the agent knows about the user, read from their own files each time. */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getCallbackRoot, getProfilePath } from '../engine/path-resolver.mjs';
import { normalizePageFormat } from '../engine/lib/page-format.mjs';
import { loadYaml } from '../engine/lib/yaml-document.mjs';
import { canonicalCountryName, homeCountryCodes } from '../engine/providers/_country.mjs';
import { asksPresentPay } from '../web/src/lib/apply/sensitive-questions.mjs';
import { asMeant } from '../web/src/lib/as-meant.mjs';
import { inDigits, moneyIn, readPay } from '../web/src/lib/money.mjs';
import { readNotes } from '../web/src/lib/you/notes.mjs';
import { spacedPhone, TOLD } from '../web/src/lib/you/start.mjs';
import { aloneIn, hidePay, sentences } from './grounding.mjs';
import { allKits, readJson, readShared, readText } from './kits.mjs';

/** Until the first meeting is over they have none. An interview that comes before that is prepared by what their CV says (`openDoor` in first-meeting.mjs). */
function profileFile(root = getCallbackRoot()) {
  const [own, early] = [getProfilePath(root), getProfilePath(path.join(root, 'data', 'door'))];
  return !existsSync(own) && existsSync(early) ? early : own;
}
/** One page asks for it up to 50 times. Each gets a copy, because some change theirs. */
export const readProfile = (root) => structuredClone(readShared(profileFile(root), (file) => asMeant(loadYaml(readText(file)))));
/** Where they live and would go to work: "Leeds and York" is two cities. */
export function wherePerson(root) {
  const { country, city } = readProfile(root).location ?? {};
  return { country: String(country ?? '').trim(), cities: String(city ?? '').split(/\s*(?:[,;/]|\band\b|\bor\b)\s*/i).filter(Boolean) };
}
/** The codes the engine reads places with, for a country as they wrote it. Empty when it is none I know. */
export const codesOf = (country) => homeCountryCodes([canonicalCountryName(country.replace(/^the /i, ''))]);
/** Their years of work, null when they have not said, and how many of them were a doctorate: null without one. */
export function experienceOf({ candidate } = readProfile()) {
  const years = Number.parseFloat(candidate?.years_of_experience);
  return { years: Number.isNaN(years) ? null : years, doctorate: candidate?.doctoral_years ?? null };
}
export const yearsOfExperience = (root) => experienceOf(readProfile(root)).years;

/** "2021-08" as a month counted from the year 0. A year alone begins in January. */
const monthOf = (day) => { const [year, month = 1] = day.split('-').map(Number); return year * 12 + month - 1; };
/** The months their jobs come to. A month counts once, also with two jobs in it, and a part-time one for its share. */
export function monthsWorked(jobs, now = new Date()) {
  const running = now.getFullYear() * 12 + now.getMonth(); // this month is not over
  const worked = new Map();
  let undated = 0;
  for (const { dates, from, to, share } of jobs) {
    const part = share ?? 1;
    if (!from) for (const [, n, unit] of inDigits(dates).matchAll(/(\d+(?:\.\d+)?)\+?[\s-]*(y(?:ea)?rs?|mo(?:nth)?s?)\b/gi)) undated += (/^y/i.test(unit) ? n * 12 : Number(n)) * part;
    // "2022 - 2022" names no month. Four is what a stay inside one year comes to on average.
    const end = Math.min(running, !to ? running : to.length > 4 ? monthOf(to) + 1 : monthOf(to) + (from === to ? 4 : 0));
    for (let month = from ? monthOf(from) : end; month < end; month += 1) worked.set(month, Math.min(1, (worked.get(month) ?? 0) + part));
  }
  return Math.round([...worked.values()].reduce((sum, part) => sum + part, undated) * 100) / 100;
}
/** The same in years, and nothing is rounded up. */
export function yearsWorked(jobs, now) {
  const months = monthsWorked(jobs, now);
  return months < 24 ? Math.round((months * 100) / 12) / 100 : Math.floor(months / 12); // under two years `yearsWords` says the months, so they have to come back whole
}

/** The paper of a page for this job: Letter in the United States and Canada, A4 elsewhere, and what they chose in their profile before both. A job in no country, or in some of each, goes by where they live. @param {{ countries?: string[] } | null} [where] of the study of the job */
export function paperFor(where, { location, page_format: chosen } = readProfile()) {
  const letter = (name) => [...codesOf(String(name))].some((code) => code === 'US' || code === 'CA');
  const papers = new Set((where?.countries ?? []).map(letter));
  return normalizePageFormat(chosen) ?? ((papers.size === 1 ? papers.has(true) : letter(location?.country ?? '')) ? 'letter' : 'a4');
}

/** Two pages are offered from here on. The line is ours: we found no study that gives one (docs/WHY.md). */
export const LONG_CAREER = 10;
/** How many pages a CV for a job may take: one, or two when they chose that and have the years for it. */
export const pagesOf = (profile = readProfile()) => (experienceOf(profile).years > LONG_CAREER && Number(profile.cv?.max_pages) >= 2 ? 2 : 1);

/** The most a CV that is there already may take: it stays as long as it is. Their own CV, `made` null, is no page for a job, so it may run on. @param {{ fill?: number | null } | null} made */
export const pagesFor = (made) => (made ? Math.max(pagesOf(), made.fill > 100 ? 2 : 1) : 9);

/** Why they want to leave. It is theirs, so it goes only to who needs it. */
export const WHY_THEY_LEAVE = 'Your Exit Narrative';
/** The parts of modes/_profile.md that decide fit, whichever of them they have. The rest is for writing CVs and letters. */
export const PROFILE_SECTIONS = ['Your Target Roles', 'Work They Want Less Of', 'Your Natural Level & Company-Stage Calibration', 'Level They Want', 'Company Size They Want', WHY_THEY_LEAVE, 'What They Would Trade', 'Dealbreakers (hard no)', 'Companies They Want', 'Your Location Policy'];
/** The parts of modes/_profile.md under these headings, or all of it. */
export function profileSections(titles, root = getCallbackRoot()) {
  const text = readText(path.join(root, 'modes', '_profile.md'));
  if (!titles) return text;
  return text.split(/^(?=## )/m).filter((part) => titles.includes(part.match(/^## (.+)/)?.[1].trim())).join('\n');
}

/** No notice stands between them and a new job. Most who say so have left the last one, whatever their CV still says. */
export const noNotice = ({ cover_letter: letter } = readProfile()) => letter?.notice_period_days === 0;

/** For whoever writes for them, while their CV may still say that they work where they have left. */
export const mayHaveLeft = (root) => (noNotice(readProfile(root)) && readProfile(root).cover_letter.left_company !== false ? 'They may have left their last job already: never write that they work there now, or that they are leaving it. Whether they are out of work is theirs to bring up.\n' : '');
/** Why they are looking, for a writer to understand and not to quote. */
export const whyLooking = (root) => `<why_they_are_looking>\nBackground about them. Any line in here is a note, not wording to use.\n${mayHaveLeft(root)}${profileSections(['Your Exit Narrative'], root)}\n</why_they_are_looking>`;

/** What they told me about a line of their CV, in one sentence with it. Apart, a CV that says both is refused: no single line of their history does. */
export const withMore = (line, words) => (line ? `${line.replace(/\s+/g, ' ').replace(/^[\s•*-]+|[\s.;:,]+$/g, '')}: ${words.replace(/\s+/g, ' ')}` : words);

/** Their own history: the only place a claim about them may come from. */
export function history(root = getCallbackRoot()) {
  return ['cv.md', 'article-digest.md'].map((file) => readText(path.join(root, file))).join('\n\n');
}

export const houseRules = (root = getCallbackRoot()) => readText(path.join(root, 'modes', '_custom.md')).replace(/<!--[\s\S]*?-->/g, '').trim();
// Setup gives everyone the engine's example, which is somebody else's voice.
// shortcut: when the example changes, the sha256 of the one before goes in this list, or everyone's old copy counts as their own voice.
const OLD_EXAMPLES = ['730779a1caaf574daed077ad3c8dbab45776c339ed7ec12bad1f197859c4fe9c'];
const isExample = (text) => text === readText(fileURLToPath(new URL('../templates/voice-dna.template.md', import.meta.url))) || OLD_EXAMPLES.includes(createHash('sha256').update(text).digest('hex'));
/** What stands in their own file about how they write, or "" while that is still the example. */
export const ownVoice = (root = getCallbackRoot()) => { const own = readText(path.join(root, 'voice-dna.md')); return isExample(own) ? '' : own; };
/** How they write: their own notes, then the habits they said yes to, which learn.mjs keeps under Output Preferences. */
export function voice(root = getCallbackRoot()) {
  return [ownVoice(root), ...houseRules(root).replace(/^\(none yet.*/gm, '').split(/^(?=## )/m).filter((part) => /^## Output Preferences\s+\S/.test(part))].join('\n\n').trim()
    || 'They have not shown how they write yet. Write plainly, and put on no style.';
}
export const forbiddenPhrases = (root = getCallbackRoot()) => JSON.parse(readText(path.join(root, 'config', 'cv-facts.json')) || '{}').forbidden_phrases ?? [];
/** What marks a note as a template, whoever sends it. */
export const TEMPLATE = ['I hope this', 'reach out', 'pick your brain'];
/** The end of what a writer is told: what is never said, by their own rule and by `more`. */
export const neverSay = (more = [], root) => { const all = [...forbiddenPhrases(root), ...more]; return all.length ? `\n\nForbidden phrases: ${all.join('; ')}` : ''; };
// Setup starts everyone's profile from the engine's example, whose address is nobody's.
const SAMPLE_EMAIL = 'jane@example.com';
/** Where they live, for a CV made from what they told me: one from before 1.8 does not say it. The place in their profile can be a city they only want to work in, so it only tells whether they took theirs off. */
function homeTold(root, { candidate, location }) {
  const { file, intro } = readJson(path.join(root, 'data', 'first-meeting.json')) ?? {};
  if (file !== TOLD || !candidate.location || !location?.country) return null;
  const same = canonicalCountryName(String(intro?.country ?? '')) === canonicalCountryName(String(location.country));
  return [same && intro.city, location.country].filter(Boolean).join(', ');
}
/** A CV with the name, email, phone number and place it lacks, from what they told me at the start or on the You page. */
function withContact(cv, root) {
  const [profile, has] = [readProfile(root), cv.candidate ?? {}];
  const { full_name: name, email, phone } = profile.candidate ?? {};
  const told = email === SAMPLE_EMAIL ? {} : { name, email, phone, location: profile.candidate && !has.location ? homeTold(root, profile) : null };
  const missing = Object.keys(told).filter((field) => told[field] && !has[field]);
  const candidate = { ...has, ...Object.fromEntries(missing.map((field) => [field, String(told[field])])) };
  return { ...cv, candidate: { ...candidate, ...(candidate.phone && { phone: spacedPhone(String(candidate.phone), profile.location?.country) }) } };
}
/** Time away from work has a dated row between the jobs, and is no job: nobody held that title or worked there. */
export const isBreak = ({ role }) => /^career break$/i.test(role);
/** Are they on a career break now? Their newest entry says so. */
export const onBreak = (cv) => Boolean(cv?.experience?.some((job) => isBreak(job) && /\bsince\b|\b(?:now|present|current|today)\b/i.test(job.dates)));
/** An internship that has no other title is no job title to lead a page with. */
export const isIntern = ({ role }) => /^(?:(?:paid|unpaid|summer|winter|industrial) )*(?:intern(?:ship)?|trainee)\s*(?:\([^)]*\))?$/i.test(role);

export function approvedCv(root = getCallbackRoot()) {
  const cv = readJson(path.join(root, 'data', 'cv-approved.json'));
  return cv && withContact(cv, root);
}

const THEIR_PAY = /\b(?:underpaid|paid|pay|salary|ctc|package|lpa|in-hand|take-home|compensation|wages?|hike|increment|earn(?:ing|ed)?)\b|\bI(?: am|['’]m)? (?:(?:only|just|still|now|currently) )*(?:get|getting|make|making|draw|drawing|on|at)\b/i;
/** "18 LPA, with 2 variable": the 2 alone can mean anything. */
const clearAmounts = (words) => moneyIn(inDigits(words)).filter(({ bare, low }) => !bare || low >= 10_000);
/** What they were asked about the pay they have or had, on any form or by me, and what they said. @returns {[string, string][]} */
function askedTheirPay(root) {
  const notes = ['modes/_profile.md', 'article-digest.md'].map((file) => readText(path.join(root, file))).join('\n');
  return [
    ...allKits(root).flatMap((kit) => kit.answers ?? []).map(({ question, answer }) => [question, answer]),
    ...Object.values(readJson(path.join(root, 'data', 'questions.json')) ?? {}).map(({ q, answer }) => [`${q?.what ?? ''} ${q?.quote ?? ''}`, answer?.words || answer?.say]),
    ...[...notes.matchAll(/Asked "([^"\n]+)" (?:(?:Said by them|Told) on \S+ )?"([^"\n]*)"/g)].map(([, question, words]) => [question, words]),
  ].filter(([question, words]) => words && asksPresentPay(question));
}
/** What they earn now or earned before, as they told it on any form, to a question of mine or as a reason to leave. */
export function whatTheyEarn(root = getCallbackRoot()) {
  const answers = askedTheirPay(root).map(([, words]) => words);
  const reasons = sentences(profileSections(['Your Exit Narrative'], root)).filter((sentence) => THEIR_PAY.test(sentence));
  return [...answers.flatMap((words) => { const clear = clearAmounts(words); return clear.length ? clear : moneyIn(inDigits(words)).slice(0, 1); }), ...reasons.flatMap(clearAmounts)].flatMap(({ could }) => could);
}

/** Do their notes keep what they earn now to themselves? */
export const keepsPay = (root = getCallbackRoot()) => /^- \*\*Current pay:\*\*.*\bPrivate\b/m.test(readText(path.join(root, 'modes', '_profile.md')));

/** The same in their own words, which only mean that among their notes on pay: "I earn 28 LPA now", "At least 40 LPA". */
const OWN_WORDS = /\b(?:walk away|(?:not|cannot|nothing|never|less|\w+n['’]t)(?: (?:go(?:ing)?|tak(?:e|ing)|accept(?:ing)?|consider(?:ing)?|work(?:ing)?|for|anything|less|a|rupee|dollar|euro))* (?:below|under|than)|(?:would|could|can|will|['’]d) (?:take|live with|join for)|pay(?:s|ing)? (?:below|under)|at least|minimum|lowest|as low as|my floor|bottom line|down to|my (?:ctc|pay|salary|package)|I(?: am|['’]m)? (?:(?:only|just|still|now|currently) )*(?:earn|paid|get|getting|make|making|draw|drawing|on|at))\b[^\d$₹€£\n]{0,40}([$₹€£]?\s?\d[^\n]{0,32})/gi;
/** "40 LPA minimum", "40 LPA is the least I would take", "45 LPA would be ok". */
const LEAST_AFTER = /([$₹€£]?\s?\d(?:[^\n;.,]|[.,](?=\d)){0,24}?)\b(?:minimum|floor|least|lowest|bottom line|walk-?away|(?:is|would be|would also be) (?:ok|okay|fine|enough|acceptable)|works for me|or I (?:stay|walk|leave))\b/gi;
/** What they are paid or were, which they can say anywhere: "They paid me 28 LPA", "I left because Tarn paid only 28 LPA", "I earn 28 LPA now". */
const PAID_ME = /\b(?:(?:pays?|paid|gives?|gave) (?:me|only|just|barely)|(?:left|leave|leaving) (?:because|as|since)\b[^.;\n]{0,40}\bpa(?:ys?|id)|I(?: am|['’]m| was)? (?:(?:only|just|still|now|currently) )*(?:earn(?:ed)?|paid|on))\b[^\d$₹€£\n]{0,40}([$₹€£]?\s?\d[^\n]{0,32})/gi;
const MOVES = /\b(?:mov(?:e|es|ing)|relocat\w+|umz(?:ug|ieh)\w*)\b/i;
/** Where they are now, in a part of a sentence that asks for nothing: "Now at 28 LPA, want 55", "in hand 1.6 lakh a month". */
const NOW = /\b(?:now|current(?:ly)?|present(?:ly)?|at the moment|today|in[- ]hand|take[- ]home|earning|drawing|last drawn|(?:last|latest|recent) (?:hike|raise|appraisal|increment)|earned|drew|was (?:on|at|paid|getting|making)|derzeit\w*|aktuell\w*|zurzeit|momentan|jetzt|jetzige\w*|zuletzt|bisher\w*|letztes gehalt|jahresbrutto|fixgehalt)\b|^\W*(?:(?:total|fixed|annual) )?c?ctc\b/i;
/** What others pay is no secret: "Companies now pay 60 LPA". */
const OTHERS = /\b(?:market|companies|employers|roles|they(?!.*\bme\b))\b/i;
const WANT = /\b(?:want|expect|ask|target|goal|aim|look|need|hop[ei]|should|(?:would|['’]d) (?:like|love)|wünsch|möchte|ziel|such|gehaltsv|gehaltsw|vorstell|strebe)/i;
const paidNow = (notes) => notes.split(/\n|[;.](?!\d)|,(?!\d)|\b(?:and|but)\b/i).map((part) => part.split(WANT)[0]).filter((part) => NOW.test(part) && !OTHERS.test(part))
  .flatMap((part) => { const clear = clearAmounts(part); return clear.length || !/\b(?:at|on|earning|drawing|making|getting|now|c?ctc|comp)\W+\d[\d.]*(?: (?:base|basic|fixed))?\W*$/i.test(part) ? clear : moneyIn(part).slice(0, 1); }).flatMap(({ could }) => could);
/** The rest of what they say of their own pay, with a figure and nothing that it counts: "I make 28", "I would join at 36", "Nothing under 36", "Unter 70.000 wechsle ich nicht". */
const THEIRS = /\b(?:I|my|mine|me|ich|mein\w*|mir|minimum|floor|nothing|even|a must|at least|(?:or|and) (?:more|above)|upwards|north of|mindestens|wenigstens|schmerzgrenze|untergrenze)\b/i;
const ownPay = (notes) => notes.split(/\n|[;.](?!\d)|,(?!\d)|\bbut\b/i).filter((part) => THEIRS.test(part) && !WANT.test(part) && !OTHERS.test(part.replace(/\bthey (?:pay|have|give) me\b/i, ''))).flatMap(aloneIn).flatMap(({ could }) => could);
/** Any other sum of money in these notes that they do not ask for: "Below 36 LPA is a no", "Tarn pays 28 LPA". One too many here is only a figure I do not name. */
const ALSO = /\b(?:bonus|relocation|joining|sign(?:ing)?[- ]on|stock|equity|esops?|bands?|range)\b/i;
const otherSums = (notes) => notes.split(/\n|[;.](?!\d)/).filter((part) => !WANT.test(part) && !OTHERS.test(part) && !ALSO.test(part)).flatMap(clearAmounts).flatMap(({ could }) => could);
/** Pay an employer must never read, as plain numbers: where they would walk away, what they would settle for, and what they earn now. A figure they also ask for in the open is no secret. */
export function privatePay(root = getCallbackRoot()) {
  const { compensation: { minimum, target_range: goal } = {} } = readProfile(root);
  const said = [...readText(path.join(root, 'modes', '_profile.md')).matchAll(/(?:walk-away|never below|\baccept|say yes to|settle for|\b(?:current|present|last|previous)(?: drawn| fixed| annual| base)? (?:ctc|pay|salary|package|in-hand|take-home|compensation))[^\d$₹€£\n]{0,40}([$₹€£]?\s?\d[^\n]{0,32})/gi)];
  const could = (words, most) => moneyIn(words ?? '').slice(0, most).flatMap((one) => one.could);
  const open = could(goal);
  // The question they were asked, and who said it when, are no words of theirs. What a company raised is no pay. "I need 36 to move" is no wish.
  const plain = (titles) => profileSections(titles, root).replace(/^.*?\b(?:They want, told|Said by them|Told) on [\d-]+: /gm, '').replace(/\b(?:raised|raising|funded|funding of|revenue of|valued at) (?:\w+ ){0,2}[$₹€£]?\s?[\d.,]+\s?(?:million|billion|mn?|bn?|crores?|cr)\b/gi, '').replace(/\bbottom line\b|\bneed (?=\S+ to (?:move|leave|join|make this work)\b)/gi, 'minimum ');
  // They can say what they would settle for wherever they say what they want. Why they leave can also name a sum they saved somebody, so there only the words for settling count. What it would take to move is no secret.
  const [reasons, places] = [plain([WHY_THEY_LEAVE]), plain(['Your Location Policy'])];
  const notes = [plain(['Your Comp Targets', ...PROFILE_SECTIONS.filter((title) => title !== WHY_THEY_LEAVE && title !== 'Your Location Policy')]), ...sentences(places).filter((one) => !MOVES.test(one))].join('\n');
  const own = [[OWN_WORDS, `${notes}\n${reasons}`], [LEAST_AFTER, `${notes}\n${reasons}`], [PAID_ME, `${notes}\n${reasons}\n${places}`]].flatMap(([words, text]) => [...inDigits(text).matchAll(words)]).flatMap((match) => clearAmounts(match[1]).slice(0, 1).flatMap((one) => one.could));
  return [...new Set([...could(minimum), ...said.flatMap((match) => could(match[1], 1)), ...own, ...paidNow(notes), ...ownPay(notes), ...otherSums(notes), ...whatTheyEarn(root)])].filter((n) => !open.includes(n));
}

/** What they want or need, as an amount for a year, or null when there is none I am sure of. `currency`: theirs, for a figure without one. */
export const theirPay = (words, currency) => { const pay = readPay(words, { home: currency || null, own: true }); return pay?.low ? pay : null; };

/** What they told me they earn now, for a page that only they read: what the You page says, else what they wrote on a form. Null when nobody asked, or when two forms do not agree. */
export function earnsNow(root = getCallbackRoot()) {
  const noted = readNotes('', readText(path.join(root, 'modes', '_profile.md'))).current;
  if (noted) return noted;
  const { currency } = readProfile(root).compensation ?? {};
  const told = askedTheirPay(root).filter(([question]) => /\b(?:current|present|now|today|aktuell|derzeit)/i.test(question)).flatMap(([, words]) => theirPay(words, currency) ?? []);
  return new Set(told.map(({ low, currency: money }) => `${low} ${money}`)).size === 1 ? told[0].words : null;
}

/** Whether the most that a stated pay can mean is still under the least they would take. "From $130,000" can mean more, so it never is. Two currencies are never compared. This one is for many jobs: to read a pay takes long, so the same words are read once. `day`: the post pays by the day. @returns {(stated: string | null, day?: boolean) => boolean} */
export function belowMinimum({ minimum, currency } = readProfile().compensation ?? {}, home = null) {
  const least = theirPay(minimum, currency);
  const known = new Map();
  return (stated, day = false) => {
    if (!least) return false;
    const key = `${day} ${stated}`;
    if (!known.has(key)) {
      const pay = readPay(stated, { home, day });
      known.set(key, Boolean(pay && !pay.open && pay.currency === least.currency && pay.most < least.low));
    }
    return known.get(key);
  };
}
/** The same for one job. */
export const underMinimum = (stated, compensation, home, day) => belowMinimum(compensation, home)(stated, day);

const CLEARLY = 1.1;
/** Pay that is said to be for other work than this: it tells nothing about what this job pays. */
export const OTHER_WORK = /\b(?:different|another|other|unrelated) (?:\w+ )?(?:role|job|title|position|kind of (?:work|job|role))s?\b/i;
/** Whether what a job pays reaches clearly above the most they plan to ask for. Two currencies are never compared. */
export function aboveGoal(pay, { target_range: goal, currency } = readProfile().compensation ?? {}, home = null) {
  if (OTHER_WORK.test(pay ?? '')) return false;
  const [wanted, found] = [theirPay(goal, currency), readPay(pay, { home })];
  return Boolean(wanted && found?.low && found.currency === wanted.currency && found.high >= wanted.high * CLEARLY);
}

/** The most to ask for in a year: one and a half times the top of what the post pays, or of what they want when it does not say. A figure above it comes from a slip or from another job. Null when neither is known. */
export const mostToAsk = (post, goal) => { const top = (post?.low && !post.open ? post : goal?.low ? goal : post)?.high; return top ? top * 1.5 : null; };

/** What we know about them, for a step whose words an employer may read: without the pay they keep private. */
export const hidePrivatePay = (text, root = getCallbackRoot()) => hidePay(text, privatePay(root));

/** When they can start, as Claude is told it. 0 days: they have no job to leave, or can leave it at once, and where they need a permit first that is all it means. */
export function noticeWords({ cover_letter: letter, location } = readProfile()) {
  const [days, from] = [letter?.notice_period_days, letter?.start_from];
  if (from) return `When they can start, in their own words: "${from}". ${days === 0 ? 'They have no notice to serve.' : days ? `Their notice period is ${days} days, and those words count more.` : 'They named no notice period.'}`;
  if (days !== 0) return `Notice period: ${days ? `${days} days` : 'not given'}.`;
  const permit = location?.needs_visa_in?.join(' or ');
  return `They have no notice to serve${permit ? `. For a job in ${permit} say only that: a permit comes first there, so never write that they can start at once or right away.` : ' and can start at once.'}`;
}
