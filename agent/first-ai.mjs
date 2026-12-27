/**
 * What Claude does in the first meeting. Runs beside the app, one process for each move:
 * node agent/first-ai.mjs copy|introduce|answer:<question>...
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateFlags } from '../engine/lib/cli-flags.mjs';
import { isMainModule } from '../engine/lib/is-main-module.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { homeCurrency, inDigits, moneyOf, readPay } from '../web/src/lib/money.mjs';
import { startWhen } from '../web/src/lib/you/notes.mjs';
import { isDay, RIGHTS, TRACKS, yearsWords } from '../web/src/lib/you/start.mjs';
import { askClaude } from './claude.mjs';
import { change, factsOf, KINDS, loadMeeting, payGuess, questionsOf, startLooking } from './first-meeting.mjs';
import { flat, inventedNumber, inventedQuote, nameIn, plainDigits, plainPauses, problems } from './grounding.mjs';
import { firstCv, fullYears, importCv, leftOff } from './grow.mjs';
import { codesOf } from './person.mjs';
import { list, shape } from './schema.mjs';
import { problemOf } from './work.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

const text = { type: 'string' };
const maybe = { type: ['string', 'null'] };
const orNull = (schema) => ({ anyOf: [{ type: 'null' }, schema] });
const track = { enum: TRACKS.map(({ id }) => id) };
const OWN = orNull(shape({ role: text, titles: list(6) }));

const PERMIT = { ...orNull(shape({
  right: { enum: RIGHTS.map(({ id }) => id), description: 'free: a citizen or a permanent resident of `country`. open: a permit for any employer. tied: a permit that goes with the employer, such as an EU Blue Card, an H-1B or a Skilled Worker visa. need: they need one' },
  quote: { type: 'string', description: 'The words of the CV that say so, copied exactly and kept short, such as "EU Blue Card"' },
})), description: 'What the CV says about their right to work in `country`. Null when it says nothing: studies and jobs there prove nothing' };

const JOBS = { ...list(30, shape({
  what: { enum: ['job', 'doctorate'], description: 'doctorate: the time of a PhD or another doctorate, finished or not, also when it stands under education. A paid post held during it is a job of its own' },
  dates: { type: 'string', description: 'The dates of one job, copied exactly' },
  from: { type: ['string', 'null'], description: 'Its first month as YYYY-MM, or YYYY when the CV names no month. Null when the CV gives only a length, such as "2 months"' },
  to: { type: ['string', 'null'], description: 'Its last month, the same way. Null for the job they still have, and for a doctorate they still work on' },
  share: { type: ['number', 'null'], exclusiveMinimum: 0, maximum: 1, description: 'Only when the CV says that it was part-time: its share of a full week, such as 0.5 for 20 hours, or 0.5 when it gives no hours. Otherwise null' },
})), description: 'Their paid work in software, in data or in research, and a doctorate. Without internships, bachelor and master studies and time away. Code counts the years of experience from them' };

const INTRO_SCHEMA = shape({
  text, proof: text, unsure: list(2, shape({ what: text, quote: maybe })),
  tracks: list(3, track), own: OWN, country: maybe, city: maybe, cities: list(4), permit: PERMIT, jobs: JOBS, employer: maybe, start: maybe,
  pay: list(3, { type: 'integer', minimum: 1 }),
  questions: list(2, shape({ kind: { enum: Object.keys(KINDS) }, name: text, ask: text, why: text, about: maybe, options: list(4) }), 2),
});
const ANSWER_SCHEMA = shape({
  work: list(8, track), own: OWN, remote: { type: ['boolean', 'null'] }, places: list(8, shape({ name: text, quote: text, country: { type: 'string', description: 'The country it is in, by its usual English name' } })), office_days: { type: ['integer', 'null'], minimum: 1, maximum: 4 }, country: maybe,
  goal: maybe, floor: maybe, current: maybe, rules: list(8), avoid: list(8), notice: { type: ['integer', 'null'], minimum: 0, maximum: 365 }, start: maybe, permit_ends: orNull(shape({ on: { type: 'string', description: 'YYYY-MM-DD' }, quote: text })),
  note: text, follow_up: orNull(shape({ ask: text, options: list(4) })),
});

const GENDERED = /\b(?:he|she|him|her|his|hers|himself|herself)\b/i;

/** "2021-08" as a month counted from the year 0. A year alone begins in January. */
const monthOf = (day) => { const [year, month = 1] = day.split('-').map(Number); return year * 12 + month - 1; };
/** Every number of years a text names: "nine years", "10+ years". */
const yearsIn = (words) => (inDigits(words).match(/\b\d+(?:\.\d+)?\+?(?= years?\b)/g) ?? []).map((n) => Number.parseFloat(n));

/** The years of experience their jobs come to. A month counts once, also with two jobs in it, a part-time one for its share, and nothing is rounded up. */
export function yearsWorked(jobs, now = new Date()) {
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
  const months = Math.round([...worked.values()].reduce((sum, part) => sum + part, undated) * 100) / 100;
  return months < 24 ? Math.floor((months * 10) / 12) / 10 : Math.floor(months / 12);
}

/** How many of those years were a doctorate, or null without one. */
export const doctorateIn = (jobs) => { const own = jobs.filter(({ what }) => what === 'doctorate'); return own.length ? yearsWorked(own) : null; };

/** What is wrong with an introduction, in words the model can act on, or null. `theirs`: what they said about their CV, which can put a date on it right. */
export function checkIntro(intro, cv, theirs = '') {
  const source = `${cv}\n${theirs}`;
  const unsaid = yearsIn(`${intro.text} ${intro.proof}`).find((years) => !yearsIn(source).includes(years));
  const thai = /\p{Script=Thai}/u.test(source);
  const off = intro.jobs.flatMap(({ dates, from, to }) => [from, to].filter(Boolean).map((day) => [day, dates])).find(([day, dates]) => !/^\d{4}(?:-\d\d)?$/.test(day) || !fullYears(`${dates}\n${theirs}`, thai).includes(day.slice(2, 4)));
  const open = !theirs && intro.jobs.find(({ dates, from, to }) => from && !to && dates.match(/\b(?:19|20)\d\d\b/g)?.length > 1);
  const gendered = [intro.text, intro.proof, ...intro.questions.map((q) => q.ask), ...intro.unsure.map((u) => u.what)].join(' ').match(GENDERED)?.[0];
  return problems(
    inventedNumber({ text: intro.text, proof: intro.proof, ...Object.fromEntries(intro.questions.map((q) => [q.name, `${q.ask} ${q.options.join(' ')}`])) }, `${source}\n${fullYears(source)}`),
    inventedQuote([...intro.jobs.map((job) => job.dates), ...intro.unsure.map((u) => u.quote), ...intro.questions.map((q) => q.about), intro.permit?.quote ?? null], source)?.replace('the post', 'the CV'),
    gendered && `you wrote "${gendered}". Say "they", or repeat the name.`,
    off && `${off[0]} is not in "${off[1]}". Give the month as YYYY-MM, or the year alone.`,
    open && `\`to\` is null, and "${open.dates}" names an end.`,
    unsaid !== undefined && `the introduction says "${unsaid} years", and the CV does not. Leave the number out, because code counts the years.`,
    intro.employer && !flat(source).includes(flat(intro.employer)) && `"${intro.employer}" is not on the CV. Copy the employer's name, or use null.`,
    intro.start && (!isStart(intro.start, source) || Number(intro.start.match(/\b20\d\d\b/)?.[0] ?? Infinity) < new Date().getFullYear()) && `\`start\` is "${intro.start}". Copy a month or a day still ahead from the CV, or use null.`,
    !intro.tracks.length && !intro.own && 'give at least one kind of work, or `own`.',
  );
}

/** A start in their own words is a month, a day or an event they named, and no length of time. */
const isStart = (start, said) => flat(said).includes(flat(start)) && typeof startWhen(start) === 'string';

/** The languages whose words for a country and for a length of time I know. */
const LANGUAGES = 'ar bn cs da de el en es fa fi fr gu he hi hu id it ja kn ko ml mr ms nb nl pa pl pt ro ru sv ta te th tr uk ur vi zh'.split(' ');
/** A word that stands in what they said. Not every script puts a space between two words, and one sign of those is too little to go by. */
const says = (said, word) => (/^\p{Script=Latin}/u.test(word) ? word.length > 2 && nameIn(word).test(said) : word.length > 1 && said.includes(word));
const COMMON_NAMES = { GB: /\b(?:UK|U\.K|Britain|England|Scotland|Wales|Northern Ireland)\b/i, US: /\bUS\b|\b(?:[Tt]he|[Ii]n) us\b|\b[Uu]\.[Ss]\b|\b[Uu][Ss][Aa]\b|(?<!(?:[Nn]orth|[Ss]outh|[Ll]atin|[Cc]entral) )\b[Aa]merica\b/, AE: /\b(?:UAE|U\.A\.E|Emirates)\b/i, NL: /\bHolland\b/i };
const namesCountry = (said, country) => [...codesOf(country)].some((code) => COMMON_NAMES[code]?.test(said) || LANGUAGES.some((language) => says(said, new Intl.DisplayNames(language, { type: 'region' }).of(code))));
const namesLength = (said) => LANGUAGES.some((language) => ['day', 'week', 'month'].some((unit) => [1, 2, 3, 5].some((n) => says(said, new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay: 'long' }).formatToParts(n).find(({ type }) => type === 'unit')?.value ?? ''))));
const COUNTS = { 2: 'zwei deux dos dois duas twee dwa दो 二日 两天 兩天', 3: 'drei trois tres três drie trzy तीन 三日 三天', 4: 'vier quatre cuatro quatro quattro cztery चार 四日 四天' };

/** Is every place, day and figure in the notes one they really gave? */
export function checkAnswer(read, said, country, { today = localToday(), known = '' } = {}) {
  const words = flat(said);
  const loose = read.places.filter(({ quote }) => !quote || !words.includes(flat(quote)));
  const pays = ['goal', 'floor', 'current'].filter((key) => read[key]);
  const copied = pays.filter((key) => !words.includes(flat(read[key])));
  const unread = pays.filter((key) => words.includes(flat(read[key])) && !readPay(read[key], { home: homeCurrency(country), own: true })?.low);
  const ends = read.permit_ends;
  const unnamed = read.avoid.filter((name) => !words.includes(flat(name)));
  return problems(
    ...loose.map(({ quote, name }) => `they never said "${quote}". Copy the words they used for ${name}, or leave the place out.`),
    read.office_days && !/\b(?:[1-5]|one|two|three|four|five|once|twice|couple|half)\b/i.test(plainDigits(said)) && !COUNTS[read.office_days]?.split(' ').some((word) => says(said, word)) && 'they gave no number of days in an office. Use null for `office_days`.',
    read.country && !words.includes(flat(read.country).slice(0, 4)) && !namesCountry(said, read.country) && `they did not say they live in ${read.country}. Use null.`,
    ...copied.map((key) => `\`${key}\` is not in their answer. Copy their words for it exactly, or use null.`),
    ...unread.map((key) => `\`${key}\` is "${read[key]}", and that does not say what it comes to for a year before tax. Use null, and ask them for that figure in \`follow_up\`.`),
    ...unnamed.map((name) => `they never named "${name}". Leave it out.`),
    typeof read.notice === 'number' && read.notice > 0 && !/[1-9]|week|month|day|half|one|two|three|six|fortnight/i.test(plainDigits(inDigits(said))) && !namesLength(said) && 'they gave no notice period. Use null for `notice`.',
    read.start && !isStart(read.start, said) && '`start` needs the month, the day or the event they named, in their own words. A length of time is `notice`.',
    ends && (!words.includes(flat(ends.quote)) || !isDay(ends.on) || ends.on < today || !new RegExp(`(?<!\\d)0?${Number(ends.on.slice(8))}(?!\\d)`).test(ends.quote)) && '`permit_ends` needs a day they named, still ahead, written YYYY-MM-DD, and their own words for it. Use null when they named no day.',
    inventedNumber({ note: read.note }, said),
    known && read.follow_up && inventedNumber({ follow_up: [read.follow_up.ask, ...read.follow_up.options].join(' ') }, `${said} ${known}`),
  );
}

/** What they said about the introduction, with the questions of mine that stood beside the box: "seven" says nothing without them. */
const theirWords = (fixes) => fixes.map(({ asked = [], words }) => (asked.length ? `You asked: ${asked.join(' ')}\nThey said: ${words}` : words)).join('\n');

export async function copy(root, ask = askClaude) {
  const { source, fixes, cv: before } = loadMeeting(root);
  // What they put right since the last copy. It goes into that copy, which may hold changes they made by hand.
  const theirs = before ? theirWords(fixes.slice(before.fixed ?? 0)) : '';
  // A cv.md in our own layout is a copy already.
  const made = theirs ? await importCv(before.markdown, ask, theirs) : /^# CV -- \S/.test(source) && firstCv(source) ? { markdown: source, check: [] } : await importCv(source, ask);
  const cv = { ...made, fixed: fixes.length, check: [...made.check, ...leftOff(theirs ? made.markdown : source, made.markdown, made.check)] };
  // The first application is written from a job or a project, so without one I would only get stuck later.
  if (!firstCv(cv.markdown)) throw Object.assign(new Error('I need one job, project or piece of coursework to write your CV from. Tell me one, and what you used for it.'), { more: true });
  await change((m) => (m.source === source && m.cv?.markdown === before?.markdown ? { cv, fixes: m.fixes.map((fix) => ({ on: localToday(), ...fix })) } : null), root);
}

async function introduce(root) {
  const { source, fixes } = loadMeeting(root);
  const theirs = theirWords(fixes);
  const intro = await askClaude({
    task: 'first_meeting', system: readFileSync(path.join(HERE, 'prompts', 'first-introduce.md'), 'utf8'), schema: INTRO_SCHEMA,
    prompt: `Today is ${new Date().toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}. The kinds of work:\n${TRACKS.map(({ id, name, about }) => `- ${id}: ${name}. ${about}`).join('\n')}\n\n<cv>\n${source}\n</cv>${theirs ? `\n\n<their_words>\n${theirs}\n</their_words>` : ''}`,
    check: (made) => checkIntro(made, source, theirs),
  });
  await change((m) => (m.source === source ? { intro: { ...intro, text: plainPauses(intro.text), proof: plainPauses(intro.proof), years: yearsWorked(intro.jobs), doctorate: doctorateIn(intro.jobs) } } : null), root);
}

async function understand(id, root) {
  const m = loadMeeting(root);
  const question = questionsOf(m).find((q) => q.id === id);
  const answer = m.answers[id];
  const { country, years, doctorate } = factsOf(m);
  const pay = moneyOf(country) ? m.intro.pay.map((amount) => payGuess(amount, country)) : [];
  const named = (q, picked) => picked.map((value) => q.options.find((o) => o.value === value)?.name ?? value);
  // What they said to the other questions, so that a second question never asks for it again.
  const earlier = questionsOf(m).filter((q) => q.id !== id && m.answers[q.id] && !m.answers[q.id].skipped).map((q) => [q.ask, [...named(q, m.answers[q.id].picked), m.answers[q.id].said].filter(Boolean).join('; ')]).filter(([, words]) => words);
  const known = [m.intro.text, m.intro.proof, years !== null && `They have ${yearsWords({ years, doctorate })}.`,
    pay.length > 0 && `Pay: my own rough estimate of what good employers in ${country || 'their country'} pay for work and years like theirs is ${pay.join(', ')} a year.`,
    earlier.length > 0 && `Earlier in this talk:\n${earlier.map(([ask, words]) => `- ${ask} They answered: ${words}`).join('\n')}`].filter(Boolean).join('\n');
  const ticked = named(question, answer.picked);
  const read = await askClaude({
    task: 'first_answer', system: readFileSync(path.join(HERE, 'prompts', 'first-answer.md'), 'utf8'), schema: ANSWER_SCHEMA,
    prompt: `Today is ${localToday()}. The kinds of work:\n${TRACKS.map(({ id: key, name, about }) => `- ${key}: ${name}. ${about}`).join('\n')}\n\nThey live in ${country || 'a country they have not named'}.\n\n<question>\n${question.ask}\n</question>${ticked.length ? `\n\nThey also tapped: ${ticked.join('; ')}. That is noted already.` : ''}\n\n<answer>\n${answer.said}\n</answer>\n\n<known>\n${known}\n</known>`,
    check: (made) => checkAnswer(made, answer.said, country, { known }),
  });
  const { places, ...rest } = read;
  const saved = await change((now) => (now.answers[id]?.at === answer.at
    // A second question is asked once: the answer to it is taken as it is.
    ? { answers: { ...now.answers, [id]: { ...now.answers[id], read: { ...rest, cities: places.map(({ name }) => name), countries: [...new Set(places.map((place) => place.country))], follow_up: question.follows ? null : rest.follow_up } } } } : null), root);
  startLooking(saved, root);
}

const stepFor = (name) => (name.startsWith('answer:') ? (root) => understand(name.slice(7), root) : { copy, introduce }[name]);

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
  validateFlags(names, ['--help'], 'Usage: node agent/first-ai.mjs copy|introduce|answer:<question>...');
  await Promise.all(names.map((name) => take(name)));
}
