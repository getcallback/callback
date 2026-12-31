/**
 * What Claude does in the first meeting. Runs beside the app, one process for each move:
 * node agent/first-ai.mjs copy|introduce|plan|answer:<question>...
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateFlags } from '../engine/lib/cli-flags.mjs';
import { isMainModule } from '../engine/lib/is-main-module.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { guardPosting, unmarked } from '../engine/posting-guard.mjs';
import { homeCurrency, inDigits, moneyIn, moneyOf, namesPay, readPay } from '../web/src/lib/money.mjs';
import { noFigure, payGuess } from '../web/src/lib/you/asked-pay.mjs';
import { namedNotice, noSuchDay, noticeDays, startInFull, startWhen } from '../web/src/lib/you/notes.mjs';
import { isDay, RIGHTS, rulesFor, TOLD, TRACKS, yearsWords } from '../web/src/lib/you/start.mjs';
import { askClaude } from './claude.mjs';
import { publicWork } from './find-work.mjs';
import { askedEnough, change, CHOSEN, factsOf, guessesFor, LEAD_FOR, loadMeeting, openDoor, questionsOf, roomFor, startLooking, wishOf } from './first-meeting.mjs';
import { flat, foreignLines, historyLines, inventedNumber, inventedQuote, nameIn, plainDigits, plainPauses, problems, start } from './grounding.mjs';
import { firstCv, fullYears, importCv, leftOff, nearYears, notToldYet } from './grow.mjs';
import { codesOf, yearsWorked } from './person.mjs';
import { list, shape } from './schema.mjs';
import { withUsed } from './used.mjs';
import { problemOf } from './work.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

const text = { type: 'string' };
const maybe = { type: ['string', 'null'] };
const orNull = (schema) => ({ anyOf: [{ type: 'null' }, schema] });
const track = { enum: TRACKS.map(({ id }) => id) };
const OWN = orNull(shape({ role: text, titles: list(6) }));

const DAY = shape({ on: { type: 'string', description: 'YYYY-MM-DD' }, quote: text });
const PERMIT = { ...orNull(shape({
  right: { enum: RIGHTS.map(({ id }) => id), description: 'free: a citizen or a permanent resident of `country`. open: a permit for any employer. tied: a permit that goes with the employer, such as an H-1B or a Skilled Worker visa. An EU Blue Card is `open` in Germany and `tied` elsewhere. need: they need one' },
  quote: { type: 'string', description: 'The words of the CV that say so, copied exactly and kept short, such as "EU Blue Card"' },
  ends: { ...orNull(DAY), description: 'The last day of that permit or of their stay, only when the CV or <their_words> names the day, with those words in `quote`. Never worked out from a month, a year or a length of time: then null' },
})), description: 'What the CV says about their right to work in `country`. Null when it says nothing: studies and jobs there prove nothing' };

const RIGHTS_ELSEWHERE = { ...list(3, shape({ country: { type: 'string', description: 'Its usual English name' }, right: { enum: RIGHTS.map(({ id }) => id), description: 'As in `permit`' }, quote: text })), description: 'What the CV says about their right to work in any other country than `country`, such as "need visa sponsorship" for each country they want to go to, with the words that say so copied exactly in `quote`. Empty when it says nothing' };

const JOBS = { ...list(30, shape({
  what: { enum: ['job', 'doctorate'], description: 'doctorate: the time of a PhD or another doctorate, finished or not, also when it stands under education. A paid post held during it is a job of its own' },
  dates: { type: 'string', description: 'The dates of one job, copied exactly' },
  from: { type: ['string', 'null'], description: 'Its first month as YYYY-MM, or YYYY when the CV names no month. Null when the CV gives only a length, such as "2 months"' },
  to: { type: ['string', 'null'], description: 'Its last month, the same way. Null for the job they still have, and for a doctorate they still work on' },
  share: { type: ['number', 'null'], exclusiveMinimum: 0, maximum: 1, description: 'Only when the CV says that it was part-time: its share of a full week, such as 0.5 for 20 hours, or 0.5 when it gives no hours. Otherwise null' },
})), description: 'Their paid work in software, in data or in research, and a doctorate. Without internships, bachelor and master studies and time away. Code counts the years of experience from them' };

const INTRO_SCHEMA = shape({
  text, proof: text, unsure: list(2, shape({ what: text, quote: maybe })),
  tracks: list(3, track), own: OWN, country: maybe, city: maybe, lives_there: { type: 'boolean' }, cities: list(4), abroad: orNull(shape({ country: text, cities: list(3), quote: text })), permit: PERMIT, rights: RIGHTS_ELSEWHERE, jobs: JOBS, employer: maybe, start: maybe, notice: { type: ['integer', 'null'], minimum: 0, maximum: 365 },
  pay_in: maybe, pay: list(3, { type: 'integer', minimum: 1 }),
});
const LEADS_SCHEMA = shape({ leads: list(8, shape({ n: { type: 'integer', minimum: 1, maximum: 3 }, about: { enum: ['done', ...Object.keys(LEAD_FOR)] }, says: text, quote: text, guess: { type: 'boolean' } })) });
const PLAN_SCHEMA = shape({ questions: list(2, shape({ kind: { enum: CHOSEN }, ask: text, why: text, options: list(4, text, 2) })), limits: list(3) });
/** What makes a second question worth a page of their evening, each with the questions it can come after. Without the answer the search would go wrong. */
const BECAUSE = { no_place: ['where'], two_professions: ['work'], part_time: ['work', 'where'], unnamed_limit: ['never'], asked_back: ['work', 'where', 'pay', 'lowest'] };
const ANSWER_SCHEMA = shape({
  work: list(8, track), titles: list(6), own: OWN, remote: { type: ['boolean', 'null'] }, remote_from: list(3), places: list(8, shape({ name: text, quote: text, country: { type: 'string', description: 'The country it is in, by its usual English name' } })), office_days: { type: ['integer', 'null'], minimum: 1, maximum: 4 }, country: maybe,
  goal: maybe, floor: maybe, current: maybe, rules: list(8, shape({ rule: text, quote: text })), avoid: list(8), notice: { type: ['integer', 'null'], minimum: 0, maximum: 365 }, start: maybe, permit_ends: orNull(DAY),
  note: text, follow_up: orNull(shape({ because: { enum: Object.keys(BECAUSE) }, ask: text, options: list(4) })),
});

const GENDERED = /\b(?:he|she|him|her|his|hers|himself|herself)\b/gi;
/** The word they chose for themselves: "he" in quotes, or he/him. "Do not write 'he'" chooses none. */
const chosen = (said) => said.match(/(?<!\b(?:not|never|no|without|instead of|leave out|don['’]?t)\b[^.;\n]{0,25})(?:["'“‘](he|she)["'”’]|\b(he|she)\/(?:him|her)\b)(?![^.;\n]{0,20}\b(?:not|wrong|never|no)\b)/i)?.slice(1).find(Boolean)?.toLowerCase();
const WORDS_FOR = { he: /^(?:he|him|his|himself)$/i, she: /^(?:she|her|hers|herself)$/i };

/** What to say to a text that calls them "he" or "she" when they never said so, or null. */
const genderedIn = (words, theirs = '') => { const found = words.match(GENDERED)?.find((word) => !WORDS_FOR[chosen(theirs)]?.test(word)); return found && `you wrote "${found}". Say "they", or repeat the name.`; };

/** Every number of years a text names: "nine years", "10+ years". */
const yearsIn = (words) => (inDigits(words).match(/\b\d+(?:\.\d+)?\+?(?= years?\b)/g) ?? []).map((n) => Number.parseFloat(n));

/** How many of those years were a doctorate, or null without one. */
export const doctorateIn = (jobs) => { const own = jobs.filter(({ what }) => what === 'doctorate'); return own.length ? yearsWorked(own) : null; };

/** The years of experience, or null when a job says nothing of when it was: counted as none, somebody with years of work would be searched a first job. */
export const yearsFrom = (jobs) => (jobs.some(({ dates, from }) => !from && !dates.trim()) ? null : yearsWorked(jobs));

/** Is it a day they named, still ahead, with their own words for it? */
const namedDay = ({ on, quote }, said, today) => flat(said).includes(flat(quote)) && isDay(on) && on >= today && new RegExp(`(?<!\\d)0?${Number(on.slice(8))}(?!\\d)`).test(quote);
const noDay = (key) => `\`${key}\` needs a day they named, still ahead, written YYYY-MM-DD, and their own words for it. Use null when they named no day.`;

/** What is wrong with an introduction, in words the model can act on, or null. `theirs`: what they said about their CV, which can put a date on it right. */
export function checkIntro(intro, cv, theirs = '', today = localToday()) {
  const source = `${cv}\n${theirs}`;
  const unsaid = yearsIn(`${intro.text} ${intro.proof}`).find((years) => !yearsIn(source).includes(years));
  const thai = /\p{Script=Thai}/u.test(source);
  const off = intro.jobs.flatMap(({ dates, from, to }) => [from, to].filter(Boolean).map((day) => [day, dates])).find(([day, dates]) => !/^\d{4}(?:-\d\d)?$/.test(day) || !`${fullYears(`${dates}\n${theirs}`, thai)} ${nearYears(source, today)}`.includes(day.slice(2, 4)));
  const open = !theirs && intro.jobs.find(({ dates, from, to }) => from && !to && dates.match(/\b(?:19|20)\d\d\b/g)?.length > 1);
  const gendered = genderedIn([intro.text, intro.proof, ...intro.unsure.map((u) => u.what)].join(' '), theirs);
  return problems(
    inventedNumber({ text: intro.text, proof: intro.proof }, `${source}\n${fullYears(source)}`),
    inventedQuote([...intro.jobs.map((job) => job.dates), ...intro.unsure.map((u) => u.quote), intro.permit?.quote ?? null, intro.abroad?.quote ?? null, ...(intro.rights ?? []).map(({ quote }) => quote)], source)?.replace('the post', 'the CV'),
    intro.permit?.ends && !namedDay(intro.permit.ends, source, today) && noDay('permit.ends'),
    gendered,
    typeof intro.notice === 'number' && namedNotice(source) !== intro.notice && `\`notice\` is ${intro.notice}, and no sentence with the word "notice" says so. Use null.`,
    off && `${off[0]} is not in "${off[1]}". Give the month as YYYY-MM, or the year alone.`,
    open && `\`to\` is null, and "${open.dates}" names an end.`,
    unsaid !== undefined && `the introduction says "${unsaid} years", and the CV does not. Leave the number out, because code counts the years.`,
    intro.employer && !flat(source).includes(flat(intro.employer)) && `"${intro.employer}" is not on the CV. Copy the employer's name, or use null.`,
    intro.start && (!isStart(intro.start, source) || Number(intro.start.match(/\b20\d\d\b/)?.[0] ?? Infinity) < new Date().getFullYear()) && `\`start\` is "${intro.start}". Copy a month or a day still ahead from the CV, or use null.`,
    !intro.tracks.length && !intro.own && 'give at least one kind of work, or `own`.',
  );
}

/** Is this when they can start, in their own words? Each part of it is copied, so what an employer need not read can be left out between two. A length of time alone is a notice. */
const isStart = (start, said) => !noSuchDay(start) && start.split(/[,.;]\s+/).every((part) => flat(said).includes(flat(part.replace(/\.$/, '')))) && (typeof startWhen(start) === 'string' || startInFull(start) !== '');

/** The month with the day that stands before it on their CV: "4 January 2027". */
export const withDay = (month, source) => source.match(new RegExp(`(?<![\\d/.-])[0-3]?\\d(?:st|nd|rd|th)?\\.? (?:of )?${month.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i'))?.[0] ?? month;

/** The languages whose words for a country and for a length of time I know. */
const LANGUAGES = 'ar bn cs da de el en es fa fi fr gu he hi hu id it ja kn ko ml mr ms nb nl pa pl pt ro ru sv ta te th tr uk ur vi zh'.split(' ');
/** A word that stands in what they said. Not every script puts a space between two words, and one sign of those is too little to go by. */
const says = (said, word) => (/^\p{Script=Latin}/u.test(word) ? word.length > 2 && nameIn(word).test(said) : word.length > 1 && said.includes(word));
const COMMON_NAMES = { GB: /\b(?:UK|U\.K|Britain|England|Scotland|Wales|Northern Ireland)\b/i, US: /\bUS\b|\b(?:[Tt]he|[Ii]n) us\b|\b[Uu]\.[Ss]\b|\b[Uu][Ss][Aa]\b|(?<!(?:[Nn]orth|[Ss]outh|[Ll]atin|[Cc]entral) )\b[Aa]merica\b/, AE: /\b(?:UAE|U\.A\.E|Emirates)\b/i, NL: /\bHolland\b/i };
const namesCountry = (said, country) => [...codesOf(country)].some((code) => COMMON_NAMES[code]?.test(said) || LANGUAGES.some((language) => says(said, new Intl.DisplayNames(language, { type: 'region' }).of(code))));
const namesLength = (said) => LANGUAGES.some((language) => ['day', 'week', 'month'].some((unit) => [1, 2, 3, 5].some((n) => says(said, new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay: 'long' }).formatToParts(n).find(({ type }) => type === 'unit')?.value ?? ''))));
const COUNTS = { 2: 'zwei deux dos dois duas twee dwa दो 二日 两天 兩天', 3: 'drei trois tres três drie trzy तीन 三日 三天', 4: 'vier quatre cuatro quatro quattro cztery चार 四日 四天' };

/** Did they name this job title? "Platform or infra" is a Platform Engineer and an Infrastructure Engineer, and "data analyst" is no Data Engineer. @param {string} title @param {string} said */
export const namesTitle = (title, said) => flat(title).split(/[\s/-]+/).every((word) => (word === 'engineer' && !/analyst|scientist|developer/i.test(said)) || flat(said).split(/[^\p{L}\p{N}+#.]+|\.(?!\p{L})/u).some((theirs) => theirs === word || (theirs.length > 3 && word.startsWith(theirs))));

/** Is every place, day and figure in the notes one they really gave? */
export function checkAnswer(read, said, country, { today = localToday(), known = '' } = {}) {
  const words = flat(said);
  const loose = read.places.filter(({ quote }) => !quote || !words.includes(flat(quote)));
  const pays = ['goal', 'floor', 'current'].filter((key) => read[key]);
  const copied = pays.filter((key) => !words.includes(flat(read[key])));
  const unread = pays.filter((key) => words.includes(flat(read[key])) && !readPay(read[key], { home: homeCurrency(country), own: true })?.low);
  const farOff = read.remote_from.filter((name) => !namesCountry(said, name) && !read.places.some((place) => place.country === name));
  const unnamed = read.avoid.filter((name) => !words.includes(flat(name)));
  const notTheirs = read.rules.filter(({ quote }) => !quote || !words.includes(flat(quote)));
  return problems(
    ...loose.map(({ quote, name }) => `they never said "${quote}". Copy the words they used for ${name}, or leave the place out.`),
    read.office_days && !/\b(?:[1-5]|one|two|three|four|five|once|twice|couple|half)\b/i.test(plainDigits(said)) && !COUNTS[read.office_days]?.split(' ').some((word) => says(said, word)) && 'they gave no number of days in an office. Use null for `office_days`.',
    read.country && !words.includes(flat(read.country).slice(0, 4)) && !namesCountry(said, read.country) && `they did not say they live in ${read.country}. Use null.`,
    ...farOff.map((name) => `they did not say that they would work from ${name}. Leave it out of \`remote_from\`.`),
    ...copied.map((key) => `\`${key}\` is not in their answer. Copy their words for it exactly, or use null.`),
    ...unread.map((key) => `\`${key}\` is "${read[key]}", and that does not say what it comes to for a year before tax. Use null, and ask them for that figure in \`follow_up\`.`),
    ...unnamed.map((name) => `they never named "${name}". Leave it out.`),
    ...notTheirs.map(({ rule }) => `they did not say "${rule}" in this answer. Copy the words they used for it into \`quote\`, or leave the rule out. What only their CV suggests is no limit of theirs.`),
    typeof read.notice === 'number' && read.notice > 0 && !/[1-9]|week|month|day|half|one|two|three|six|fortnight/i.test(plainDigits(inDigits(said))) && !namesLength(said) && 'they gave no notice period. Use null for `notice`.',
    read.start && !isStart(read.start, said) && '`start` needs their own words, copied, for the month, the day, the event or the condition they named. A length of time by itself is `notice`. A day that no calendar has is null.',
    read.permit_ends && !namedDay(read.permit_ends, said, today) && noDay('permit_ends'),
    inventedNumber({ note: read.note }, said),
    known && read.follow_up && inventedNumber({ follow_up: [read.follow_up.ask, ...read.follow_up.options].join(' ') }, `${said} ${known}`),
  );
}

/** They ask for the reason they leave, or judge what somebody did with their own life. */
const WHY_LEFT = /\b(?:leav(?:e|ing)(?! (?:out|it out|that out|them out|behind))|left (?:your|the|a|that)|quit|resign(?:ed)?|laid off|layoff|fired|why did you|what made you (?:go|move|stop))\b/i;
const JUDGES = /\b(?:mistakes?|regret(?:ted)?|wrong|fail(?:ed|ure)?|worst|bad (?:choice|move|decision))\b/i;
/** "Do you want more of that, and where?" An example after "such as" is no second question. */
const TWO_IN_ONE = /,? (?:(?:and|or) (?:who|what|which|where|when|why|how)\b|and (?:do|did|does|would|could|are|is|was|were) (?:you|your|it|that|the)\b)/i;
/** A pay without a sign or a unit: "30 less pay". */
const BARE_PAY = /\b(?:pay|salary|ctc|earn)\b[^.?]*\d|\d[^.?]*\b(?:pay|salary|ctc)\b/i;
/** What is wrong with the personal questions, in words the model can act on, or null. `known`: all that is known of them. `cv`: where the work they may not want again has to stand. `room`: how many there is room for. */
export function checkQuestions({ questions, limits }, known, { cv = known, room = 2 } = {}) {
  const kinds = questions.map(({ kind }) => kind);
  const twice = kinds.find((kind, i) => kinds.indexOf(kind) < i);
  const pays = [...questions.flatMap(({ ask, why, options }) => [ask, why, ...options]), ...limits].find((words) => moneyIn(words).some((one) => one.sign || one.unit) || BARE_PAY.test(words));
  const [stems, lines] = [new Set(flat(cv).split(/[^\p{L}\p{N}]+/u).map(start)), historyLines(cv)];
  const abroad = foreignLines(lines).length > lines.length / 2; // their work is named in English, and stands there in another language
  const elsewhere = questions.filter(({ kind }) => kind === 'drains').flatMap(({ options }) => options).find((option) => {
    const own = option.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 3);
    const has = (word) => stems.has(start(word.toLowerCase()));
    return (!abroad && !own.some(has)) || own.slice(1).some((word) => /^\p{Lu}/u.test(word) && !has(word)); // work of theirs, and no company or product they never named
  });
  return problems(
    questions.length > room && `there is room for ${room === 1 ? 'one question' : `${room} questions`}. Keep the one that changes most.`,
    twice && `there are two questions of the kind "${twice}". Keep the one that changes more.`,
    ...questions.map(({ ask, options }) => ((ask.match(/\?/g) ?? []).length !== 1 || TWO_IN_ONE.test(ask) ? `"${ask}" is not one question.` : new Set(options.map(flat)).size < options.length ? `"${ask}" has the same answer twice.` : null)),
    ...questions.map(({ ask, why }) => (WHY_LEFT.test(`${ask} ${why}`) ? `"${ask}" is about leaving a job. That is theirs to tell. Ask what the next job should have, or leave it out.` : JUDGES.test(`${ask} ${why}`) ? `"${ask}" judges them. Ask which of the two suited them more.` : null)),
    ...limits.map((limit) => !/^No \S/.test(limit) && `the limit "${limit}" has to start with "No".`),
    pays && `"${pays}" names a figure of pay. They answer what they want to be paid elsewhere, so leave every figure of it out.`,
    elsewhere && `"${elsewhere}" is not on their CV. The options of a "drains" question are work that stands there.`,
    genderedIn(questions.flatMap(({ ask, why }) => [ask, why]).join(' '), known),
    // Their answers are kept as something they said, and that can prove a line on a CV.
    inventedNumber(Object.fromEntries(questions.map(({ ask, why, options }) => [`"${ask}"`, [ask, why, ...options].join(' ')])), known),
  );
}

/** The personal questions and limits that hold up. One weak question is no reason to ask none. */
function rightOnes({ questions, limits }, known, about) {
  const kept = [];
  for (const question of questions) if (!checkQuestions({ questions: [...kept, question], limits: [] }, known, about)) kept.push(question);
  return { questions: kept, limits: limits.filter((limit) => !checkQuestions({ questions: [], limits: [limit] }, known, about)) };
}

/** What they said about the introduction, with the questions of mine that stood beside the box: "seven" says nothing without them. */
const theirWords = (fixes) => fixes.map(({ asked = [], words, earlier }) => `${earlier ? 'About the CV they gave before this one: ' : ''}${asked.length ? `You asked: ${asked.join(' ')}\nThey said: ${words}` : words}`).join('\n');

export async function copy(root, ask = askClaude) {
  const { source, file, fixes, cv: before } = loadMeeting(root);
  // What they put right since the last copy. It goes into that copy, which may hold changes they made by hand. With another CV it is all they put right in the one before.
  const theirs = theirWords(fixes.slice(before?.fixed ?? 0));
  if (before && !theirs) return; // they put it in by hand meanwhile, and a new copy would undo that
  // A cv.md in our own layout is a copy already.
  const made = theirs ? await importCv(before?.markdown ?? source, ask, theirs) : /^# CV -- \S/.test(source) && firstCv(source) ? { markdown: source, check: [] } : await importCv(source, ask);
  const cv = { ...made, fixed: fixes.length, check: [...(askedEnough(fixes) ? [] : made.check), ...leftOff(theirs && before ? made.markdown : source, made.markdown, made.check)] };
  // The first application is written from a job or a project, so without one I would only get stuck later.
  if (!firstCv(cv.markdown)) throw Object.assign(new Error('I need one job, project or piece of coursework to write your CV from. Tell me one, and what you used for it.'), { more: true });
  if (file === TOLD && !before && !theirs) cv.check.push(...notToldYet(cv.markdown)); // once, and never again when they leave it out
  // What they ticked meanwhile under "Which of these have you used?" is in the CV they have now, and goes into this one.
  const now = await change((m) => (m.source === source && [before?.markdown, before && withUsed(before.markdown, m.answers?.used)].includes(m.cv?.markdown) ? { cv: { ...cv, markdown: withUsed(cv.markdown, m.answers?.used) }, fixes: m.fixes.map((fix, i) => (i < fixes.length ? { on: localToday(), ...fix } : fix)) } : null), root);
  // What they ticked or put right while I wrote goes in next. Another CV has a copy of its own.
  if (now.source === source && now.cv && now.fixes.length > (now.cv.fixed ?? 0)) await copy(root, ask);
}

async function introduce(root) {
  const { source, fixes } = loadMeeting(root);
  const theirs = theirWords(fixes);
  const intro = await askClaude({
    task: 'first_meeting', system: readFileSync(path.join(HERE, 'prompts', 'first-introduce.md'), 'utf8'), schema: INTRO_SCHEMA,
    prompt: `Today is ${new Date().toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}. ${KINDS_OF_WORK}\n\n<cv>\n${source}\n</cv>${theirs ? `\n\n<their_words>\n${theirs}\n</their_words>` : ''}`,
    check: (made) => checkIntro(made, source, theirs),
  });
  await change((m) => (m.source === source ? { intro: { ...intro, start: intro.start && withDay(intro.start, `${source}\n${theirs}`), text: plainPauses(intro.text), proof: plainPauses(intro.proof), years: yearsFrom(intro.jobs), doctorate: doctorateIn(intro.jobs) } } : null), root);
}

const NAMES = { profile: 'Their LinkedIn page', github: 'Their public work on GitHub', ai: 'What another AI wrote about them' };
/** Without the lines that speak to an AI, and without a tag that would end it early. */
export const onlyText = (words) => { const { clean, findings } = guardPosting(words); return unmarked('given', unmarked('cv', clean.split(/\n+/).filter((line) => !findings.instruction_shaped.some(({ excerpt }) => excerpt === line.trim().slice(0, 200))).join('\n'))); };
const ONCE = /^(?:pay|lowest|start|level|size)$/;
/** What is wrong with one lead, or null. `given`: the texts by their number. */
export function wrongLead({ n, about, says, quote }, given, cv) {
  const words = given[n - 1]?.words;
  if (!words) return `there is no text ${n} between the <given> tags.`;
  if (!flat(words).includes(flat(quote)) || !flat(quote)) return `"${quote}" is not in text ${n}. Copy its words exactly, or leave the lead out.`;
  if (about === 'done' && flat(cv).includes(flat(says))) return `"${says}" is on the CV already. Leave it out.`;
  if (about === 'done' && namesPay(says) && /\b(?:salar\w*|ctc|lpa|compensation|earn(?:s|ed|ing)?|paid|offer|bonus|gehalt|verdien\w*)\b|\b(?:makes?|making|gets?|getting|work(?:s|ing)? (?:at|for|with) [^,.;]{1,50}? (?:for|on|at)) (?:only )?(?:\p{Sc}|[A-Z]{3}\b)?\s?\d/iu.test(says)) return `"${says}" says what they earn, and that is private. Leave it out.`;
  if (!/^(?:done|pay|lowest)$/.test(about) && namesPay(says)) return `"${says}" names a figure of pay, and these notes are read by whoever writes for them. Say it without the figure, or leave it out.`;
  if (/^(?:pay|lowest)$/.test(about) && noFigure(says)) return `"${says}" names no figure of pay. Leave it out.`;
  return genderedIn(says, words) || inventedNumber({ [`"${says}"`]: says }, words);
}

/** Read what else they gave me beside their CV. The rest of the meeting never waits for it. */
export async function readLeads(root, ask = askClaude, look = publicWork) {
  const { source, more } = loadMeeting(root);
  const work = more.github ? await look(more.github).catch((err) => { console.error(new Date().toISOString(), 'GitHub', err); return null; }) : '';
  const given = Object.entries({ profile: more.profile?.text, github: work, ai: more.ai }).filter(([, words]) => words).map(([from, words]) => ({ from, words: onlyText(words) }));
  const once = (leads) => leads.filter(({ about }, i) => !ONCE.test(about) || leads.findIndex((one) => one.about === about) === i);
  const { leads } = !given.length ? { leads: [] } : await ask({
    task: 'first_leads', system: readFileSync(path.join(HERE, 'prompts', 'first-leads.md'), 'utf8'), schema: LEADS_SCHEMA, exact: ['quote'],
    prompt: `Today is ${localToday()}.\n\n<cv>\n${source}\n</cv>\n\n<given>\n${given.map(({ from, words }, i) => `# ${i + 1}. ${NAMES[from]}\n${words}`).join('\n\n')}\n</given>`,
    // One bad line is no reason to lose the good ones: after a second try it is left out.
    check: (made, attempt) => (attempt ? null : problems(...made.leads.map((lead) => wrongLead(lead, given, source)))),
  });
  const right = once(leads.filter((lead) => !wrongLead(lead, given, source)));
  await change((m) => (m.source === source ? { leads: right.map(({ n, about, says, guess }, i) => ({ id: `lead${i + 1}`, from: given[n - 1].from, about, says: plainPauses(says), guess })), more: { ...m.more, shut: work === null } } : null), root);
}

const named = (q, picked) => picked.map((value) => q.options.find((o) => o.value === value)?.name ?? value);
/** What they said in this talk, but for one answer, as one line for each question. */
const earlierIn = (m, id) => questionsOf(m).filter((q) => q.id !== id && m.answers[q.id] && !m.answers[q.id].skipped).map((q) => [q.ask, [...named(q, m.answers[q.id].picked), m.answers[q.id].said].filter(Boolean).join('; ')]).filter(([, words]) => words).map(([ask, words]) => `- ${ask} They answered: ${words}`).join('\n');
const KINDS_OF_WORK = `The kinds of work:\n${TRACKS.map(({ id, name, about }) => `- ${id}: ${name}. ${about}`).join('\n')}`;

/** Choose the personal questions, with all they said so far. When they change the work or the place meanwhile, choose again. Once one of them has an answer they stay. */
export async function choose(root = getCallbackRoot(), ask = askClaude) {
  const begun = ({ answers }) => Object.keys(answers).some((id) => id.startsWith('you:'));
  for (;;) {
    const m = loadMeeting(root);
    if (!m.intro || m.done) return;
    const { country, years, doctorate, rules } = factsOf(m);
    const room = roomFor(m);
    const [source, answers, wish] = [[m.cv?.markdown ?? m.source, theirWords(m.fixes)].filter(Boolean).join('\n'), earlierIn(m), wishOf(m)];
    const [known, about] = [`${source}\n${answers}\n${m.intro.text}`, { cv: source, room }];
    const made = rightOnes(await ask({
      task: 'first_questions', system: readFileSync(path.join(HERE, 'prompts', 'first-questions.md'), 'utf8'), schema: PLAN_SCHEMA,
      prompt: `Today is ${localToday()}. They live in ${country || 'a country they have not named'}${years === null ? '' : `, and have ${yearsWords({ years, doctorate })}`}.\n\n<cv>\n${source}\n</cv>\n\n<introduction>\n${m.intro.text}\n${m.intro.proof}\n</introduction>\n\n<answers>\n${answers}\n</answers>\n\n<limits>\n${[...rulesFor(country), ...rules].map((rule) => `- ${rule}`).join('\n')}\n</limits>\n\nThere is room for ${room === 1 ? 'one question' : `${room} questions`}.`,
      // After a second try, a weak one is left out when another holds up.
      check: (plan, attempt) => (attempt && rightOnes(plan, known, about).questions.length ? null : checkQuestions(plan, known, about)),
    }), known, about);
    const saved = await change((now) => (!now.done && now.source === m.source && !begun(now) && wishOf(now) === wish ? { plan: { ...made, for: wish } } : null), root);
    if (saved.done || saved.source !== m.source || begun(saved) || wishOf(saved) === wish) return;
  }
}

/** The notice they named. "I have no job to leave", in an answer about something else, counts only when they say it there: their CV has a break in it, and may name the day they are free. */
const noticeIn = (id, { notice }, said) => (notice === 0 ? (id === 'start' || noticeDays(said) === 0 ? 0 : null) : notice && (namedNotice(said) ?? notice));

/** Is a second question worth it here? One about a place is not when they named one, however loosely they spoke of the rest. */
export const mayAskMore = (id, { follow_up: more, remote, places }) => Boolean(more && BECAUSE[more.because]?.includes(id) && !(more.because === 'no_place' && (remote || places.length)));

async function understand(id, root) {
  const m = loadMeeting(root);
  const question = questionsOf(m).find((q) => q.id === id);
  const answer = m.answers[id];
  const { country, base, years, doctorate } = factsOf(m);
  const pay = moneyOf(base) ? guessesFor(m.intro, base).map((amount) => payGuess(amount, base)) : [];
  // What they said to the other questions, so that a second question never asks for it again.
  const earlier = earlierIn(m, id);
  const known = [m.intro.text, m.intro.proof, years !== null && `They have ${yearsWords({ years, doctorate })}.`,
    pay.length > 0 && `Pay: my own rough estimate of what good employers in ${base} pay for work and years like theirs is ${pay.join(', ')} a year.`,
    earlier && `Earlier in this talk:\n${earlier}`].filter(Boolean).join('\n');
  const ticked = named(question, answer.picked);
  const read = await askClaude({
    task: 'first_answer', system: readFileSync(path.join(HERE, 'prompts', 'first-answer.md'), 'utf8'), schema: ANSWER_SCHEMA,
    prompt: `Today is ${localToday()}. ${KINDS_OF_WORK}\n\n<cv>\n${m.cv?.markdown ?? m.source}\n</cv>\n\nThey live in ${country || 'a country they have not named'}.\n\n<question>\n${question.ask}\n</question>${ticked.length ? `\n\nThey also tapped: ${ticked.join('; ')}. That is noted already.` : ''}\n\n<answer>\n${answer.said}\n</answer>\n\n<known>\n${known}\n</known>`,
    check: (made) => checkAnswer(made, answer.said, base, { known: `${known}\n${m.cv?.markdown ?? m.source}` }),
  });
  const { places, rules, ...rest } = read;
  const saved = await change((now) => (now.answers[id]?.at === answer.at
    // A second question is asked once, and a personal one has none: the answer to it is taken as it is.
    ? { answers: { ...now.answers, [id]: { ...now.answers[id], read: { ...rest, rules: rules.map(({ rule }) => rule), titles: rest.titles.filter((title) => namesTitle(title, answer.said)), notice: noticeIn(id, rest, answer.said), cities: places.map(({ name }) => name), countries: [...new Set(places.map((place) => place.country))], follow_up: !question.follows && mayAskMore(id, read) ? rest.follow_up : null } } } } : null), root);
  startLooking(saved, root);
}

const stepFor = (name) => (name.startsWith('answer:') ? (root) => understand(name.slice(7), root) : { copy, introduce, leads: readLeads, door: openDoor, plan: choose }[name]);

/** Take one step, and leave the reason in the file when it fails. */
export async function take(name, root = getCallbackRoot()) {
  let wrong = null;
  try {
    await stepFor(name)(root);
  } catch (err) {
    console.error(new Date().toISOString(), name, err);
    wrong = err;
  }
  // They may have given another CV meanwhile. The step is then someone else's, and this end of it says nothing.
  await change((m) => (m.working[name]?.pid === process.pid ? { working: { ...m.working, [name]: null }, problems: { ...m.problems, [name]: wrong && problemOf(wrong, m.working[name].held) } } : null), root);
}

if (isMainModule(import.meta.url)) {
  const names = process.argv.slice(2);
  validateFlags(names, ['--help'], 'Usage: node agent/first-ai.mjs copy|introduce|leads|door|plan|answer:<question>...');
  // An answer is understood beside what their CV says, and so are the personal questions chosen. So that comes first. Nothing waits for what else they gave me.
  const [first, then] = [true, false].map((early) => names.filter((name) => name !== 'leads' && /^(?:copy|introduce)$/.test(name) === early));
  await Promise.all([names.includes('leads') && take('leads'), Promise.all(first.map((name) => take(name))).then(() => Promise.all(then.map((name) => take(name))))]);
}
