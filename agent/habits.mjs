/** What the person does again and again: the kind of job they pass on, and how they change what I write. Seen three times, it is worth one question. Nothing here changes a setting: questions.mjs asks, and only Yes does. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readNotes } from '../web/src/lib/you/notes.mjs';
import { getCallbackRoot, getProfilePath } from '../engine/path-resolver.mjs';
import { guardPosting } from '../engine/posting-guard.mjs';
import { askClaude } from './claude.mjs';
import { whoHires } from './companies.mjs';
import { reasonsToPass } from './corrections.mjs';
import { flat, inventedNumber, problems, sentences } from './grounding.mjs';
import { asOneStep, readJson, readText, writeWhole } from './kits.mjs';
import { houseRules, voice } from './person.mjs';
import { run } from './run.mjs';

const TIMES = 3;
const LAST_TRY = 2; // askClaude asks three times, and after that only the wrong ones are left out
const EMPLOYERS = { services_or_consulting: 'services and consulting companies', staffing_firm: 'staffing firms', startup: 'startups', ai_lab: 'AI labs', health_or_biotech: 'health and biotech companies', product_company: 'product companies' };
const TITLES = ['Founding', 'Staff', 'Principal', 'Lead', 'Manager', 'Architect', 'Consultant', 'Data Scientist', 'Data Engineer', 'Data Analyst', 'Frontend', 'Full Stack', 'Junior', 'Intern'].map((word) => [word, new RegExp(`\\b${word.replace(' ', '[ -]?')}\\b`, 'i')]);

const officeDays = (read) => (read.workplace === 'remote' ? 0 : read.office_days ?? (read.workplace === 'office' ? 5 : 0));

/** What a job has that a person may be passing on it for, the narrowest first. `rule` is the line it becomes among their limits. */
export function traitsOf({ company, title, city, read }) {
  if (!read) return [];
  const days = officeDays(read);
  return [
    { id: `company-${company}`, said: `at ${company}`, rule: `No jobs at ${company}`, company },
    ...[5, 4, 3].filter((n) => days >= n).map((n) => { const words = `${n}${n < 5 ? ' or more' : ''} days in the office`; return { id: `office-${n}`, said: `with ${words}`, rule: `No jobs with ${words}` }; }),
    ...(EMPLOYERS[read.employer_type] ? [{ id: read.employer_type, said: `at ${EMPLOYERS[read.employer_type]}`, rule: `No jobs at ${EMPLOYERS[read.employer_type]}` }] : []),
    ...(city && days ? [{ id: `city-${city}`, said: `in ${city}`, rule: `No jobs in ${city}` }] : []),
    ...TITLES.filter(([, re]) => re.test(title)).map(([word]) => ({ id: `title-${word}`, said: `with “${word}” in the title`, rule: `No jobs with “${word}” in the title` })),
  ];
}

const KINDS = { services_or_consulting: 'A services or consulting company', staffing_firm: 'A staffing firm', startup: 'A startup', ai_lab: 'An AI lab', health_or_biotech: 'A health or biotech company' };
/** A longer sentence is no button. */
const TAP = 48;
const REASONS = 3;
/** What I tell them to do, or say of myself, them or their CV, is not how they would say it. */
const NOT_THEIRS = /^(?:ask|be|bring|check|clarify|confirm|do|expect|find|get|look|make|open|prepare|raise|read|say|see|settle|tell|verify|weigh)\b|\b(?:I|my|you\w*|CV)\b/i;
const orders = (words) => guardPosting(words).findings.instruction_shaped.length > 0;
/** What they may say when they pass on this very job, the likeliest first: what I said may not fit, then what stands out in it, then what is only true of it. In their words and as short as a button, because I keep the one they press as their reason. */
export function likelyReasons({ title, city, read, stretch, estimate }) {
  if (!read) return [];
  const [worry, ...more] = (read.top_worry ?? '').trim().split(/(?<=[.!?])\s+/);
  const [days, years, office] = [read.office_days ?? 0, read.min_years, officeDays(read) > 0];
  const facts = [
    { says: read.pay_below_floor ? 'The pay is too low' : !read.pay && !estimate && 'The pay is not stated', about: /\b(?:pay|salary)\b/i, strong: read.pay_below_floor },
    { says: office && (days ? `${days} ${days === 1 ? 'day' : 'days'} in the office` : 'It is in the office'), about: /\boffice\b|\bon-?site\b/i, strong: officeDays(read) >= 3 },
    { says: /\b(?:(?<!smart )contract|contractor|freelance|fixed[- ]term|temporary)\b/i.test(title) && 'It is a contract', about: /\b(?:contract|freelance)\b/i, strong: true },
    { says: stretch && years ? `It asks for ${years} years` : (stretch || read.fit?.level <= 3) && 'Not my level', about: /\b(?:years?|level|senior|junior)\b/i, strong: true },
    { says: city && office && read.fit?.place <= 3 && `It is in ${city}`, about: /\b(?:relocat\w*|move to)\b/i, strong: true },
    { says: KINDS[read.employer_type], strong: /^(?:services_or_consulting|staffing_firm)$/.test(read.employer_type) },
  ].filter(({ says }) => says);
  const meant = facts.filter(({ about }) => about?.test(worry));
  // Only one whole sentence. "The office is in St. Gallen." looks like two, so it is none.
  const own = !meant.length && !more.length && worry.length <= TAP && !NOT_THEIRS.test(worry) && worry.replace(/[.!?]$/, '');
  const rest = facts.filter((fact) => !meant.includes(fact)).sort((a, b) => Boolean(b.strong) - Boolean(a.strong));
  // A post can put an order to an AI in what I read from it, and their reason is read by Claude.
  return [...(own ? [own] : []), ...[...meant, ...rest].map(({ says }) => says), 'Not this company', 'Not this kind of work'].filter((says) => !orders(says)).slice(0, REASONS);
}

export const plain = (rule) => rule.trim().replace(/\.$/, '').toLowerCase();
const readRules = (root) => readNotes(readText(getProfilePath(root)), readText(path.join(root, 'modes', '_profile.md'))).rules;

/** The person's own limit that hides a job, or null. Only a limit I can check without reading: the rest are for whoever scores the job. */
export function ruler(root = getCallbackRoot()) {
  const rules = new Set(readRules(root).map(plain));
  return (job) => traitsOf(job).find((trait) => rules.has(plain(trait.rule)))?.rule ?? null;
}

/**
 * What the jobs they passed on share and the rest do not, as rules worth proposing.
 * One they applied to anyway, or one that most of the list has, says nothing about why they pass.
 * `explained`: the jobs they gave a reason for. What they said counts there, so I do not guess.
 * @returns {{ id: string, said: string, rule: string, company?: string, passed: object[], hides: object[] }[]}
 */
export function passPatterns(jobs, explained = new Set()) {
  // I prepare the best ones before they see them, so passing on a job is often skipping its application.
  const passed = jobs.filter((job) => !job.ids?.some((id) => explained.has(id)) && job.view === 'passed' && !job.avoided && !job.ruled);
  const kept = jobs.filter((job) => ['best', 'stretch', 'weak'].includes(job.view) && !job.tracked);
  const applied = jobs.filter((job) => job.tracked && (job.tracked.no_answer || !/^(evaluated|skip|discarded)$/i.test(job.tracked.status)));
  const ids = new Map(jobs.map((job) => [job, new Set(traitsOf(job).map(({ id }) => id))])); // once for each job, and not again for each trait
  const having = (list, id) => list.filter((job) => ids.get(job).has(id));
  const found = [...new Map(passed.flatMap(traitsOf).map((trait) => [trait.id, trait])).values()].map((trait) => ({ ...trait, passed: having(passed, trait.id), hides: having(kept, trait.id) }))
    .filter(({ id, passed: these, hides }) => these.length >= TIMES && !having(applied, id).length && hides.length / (kept.length || 1) <= these.length / passed.length / 2);
  // The same jobs say one thing: a second rule for them would ask the same question twice.
  const said = new Set();
  return found.sort((a, b) => b.passed.length - a.passed.length).filter(({ passed: these }) => these.some((job) => !said.has(job.id)) && these.forEach((job) => said.add(job.id)) === undefined);
}

const editsFile = (root) => path.join(root, 'data', 'edits.json');
const habitsFile = (root) => path.join(root, 'data', 'habits.json');

/** Keep what I wrote beside what they made of it. Saving twice while typing is one edit. `key` names the text: a letter, one answer, one line. */
export function keepEdit({ key, what, company, before, after }, root = getCallbackRoot()) {
  if (!before?.trim() || flat(before) === flat(after)) return;
  asOneStep(editsFile(root), () => {
    const edits = readJson(editsFile(root)) ?? {};
    const last = edits[key];
    edits[key] = { what, company, before: last?.after === before ? last.before : before, after, at: new Date().toISOString() };
    if (flat(edits[key].before) === flat(after)) delete edits[key];
    writeWhole(editsFile(root), JSON.stringify(edits, null, 1));
  });
}

const HABITS_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['habits'],
  properties: { habits: { type: 'array', maxItems: 2, items: {
    type: 'object', additionalProperties: false, required: ['seen', 'rule', 'examples'],
    properties: {
      seen: { type: 'string', description: 'What they did, said to them in one short sentence that starts with "You", such as "You cut the first sentence of three letters."' },
      rule: { type: 'string', maxLength: 200, description: 'The instruction to follow from now on, as one line for whoever writes for them, about how to write and never about a fact' },
      examples: { type: 'array', minItems: TIMES, maxItems: 6, items: { type: 'object', additionalProperties: false, required: ['edit', 'before', 'after'], properties: {
        edit: { type: 'integer', description: 'The number of the edit' }, before: { type: 'string', description: 'The words I wrote that are gone, copied exactly from <before>. Empty when they only added words' }, after: { type: 'string', description: 'The words they put there, copied exactly from <after>. Empty when they only cut words' },
      } } },
    },
  } } },
};
const PROMPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompts', 'habits.md');

const has = (text, words) => flat(text).includes(flat(words));
/** What is wrong with a habit Claude says it saw, or null. Every example has to be a change they really made: words that went, words that came, or a phrase made shorter or longer. */
export function wrongHabit({ rule, examples }, edits) {
  if (new Set(examples.map((e) => e.edit)).size < TIMES) return `"${rule}" needs an example from ${TIMES} different edits. Leave it out if there are not ${TIMES}.`;
  for (const { edit, before, after } of examples) {
    const it = edits[edit - 1];
    if (!it) return `there is no edit ${edit}.`;
    if (flat(before) === flat(after)) return `the example from edit ${edit} shows no change.`;
    if (before.trim() && (!has(it.before, before) || (has(it.after, before) && !has(after, before)))) return `"${before}" is not something they took out in edit ${edit}. Copy the words exactly, or drop the example.`;
    if (after.trim() && (!has(it.after, after) || (has(it.before, after) && !has(before, after)))) return `"${after}" is not something they put in in edit ${edit}. Copy the words exactly, or drop the example.`;
  }
  return null;
}

const LEARN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'engine/learn.mjs');
/** Put a change to how I write to the engine's own gate, learn.mjs, which refuses a fact, a claim or words from a job post. `said` is null when they have not answered yet. */
export async function teach(root, change, { quote, said = null }) {
  const custom = path.join(root, 'modes', '_custom.md');
  if (!/^## Output Preferences\s*$/m.test(readText(custom))) writeWhole(custom, `${readText(custom).trimEnd()}\n\n## Output Preferences\n`.trimStart());
  const learn = async (...args) => JSON.parse((await run(process.execPath, [LEARN, ...args], { env: { ...process.env, CALLBACK_ROOT: root }, timeout: 60_000 })).stdout);
  const file = path.join(root, 'data', 'learning', 'candidates.json');
  writeWhole(file, JSON.stringify({ candidates: [{ kind: 'output-pref', change, evidence: { source: 'user-edit', quote: quote.replace(/\s+/g, ' ').trim().slice(0, 400) } }] }));
  const { pending, candidates: [{ status, reason }] } = await learn('check', file);
  if (status !== 'ok') return reason === 'duplicate';
  if (said) await learn('apply', pending, '--accept', '1', '--reply', said);
  return true;
}

/** Look for a habit in how they change my words, once there are three new changes. Found ones wait to be asked about. */
export async function lookForHabits(root = getCallbackRoot(), { ask = askClaude } = {}) {
  const seen = readJson(habitsFile(root)) ?? { at: '', found: [] };
  const edits = Object.values(readJson(editsFile(root)) ?? {}).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 12);
  if (edits.filter((edit) => edit.at > seen.at).length < TIMES) return [];
  const known = [voice(root), houseRules(root), ...seen.found.map((habit) => `- ${habit.rule}`)].join('\n');
  const { habits } = await ask({
    task: 'habits', schema: HABITS_SCHEMA, system: readFileSync(PROMPT, 'utf8'),
    prompt: `<already_known>\n${known}\n</already_known>\n\n${edits.map((edit, i) => `<edit n="${i + 1}" of="${edit.what}">\n<before>\n${edit.before}\n</before>\n<after>\n${edit.after}\n</after>\n</edit>`).join('\n\n')}`,
    check: ({ habits: made }, attempt = 0) => (attempt < LAST_TRY ? problems(...made.map((habit) => wrongHabit(habit, edits))) : null),
  });
  const at = new Date().toISOString();
  const found = [];
  for (const { seen: words, rule, examples } of habits.filter((habit) => !wrongHabit(habit, edits))) {
    const habit = { seen: words, rule: rule.replace(/\s+/g, ' ').trim(), at, examples: examples.map(({ edit, before, after }) => ({ company: edits[edit - 1].company, what: edits[edit - 1].what, before, after })) };
    if (await teach(root, { op: 'add', text: habit.rule }, { quote: examples[0].after.trim() || words })) found.push(habit);
  }
  writeWhole(habitsFile(root), JSON.stringify({ ...seen, at, found: [...found, ...seen.found] }, null, 1));
  return found;
}

export const habitsFound = (root = getCallbackRoot()) => (readJson(habitsFile(root)) ?? { found: [] }).found;

// The only words of a text that I can say back stand in these four lists. So no name, company, figure or subject of it is ever kept.
const GREETINGS = ['good morning', 'good afternoon', 'good evening', 'hello', 'dear', 'hey', 'hi'];
const GOODBYES = ['best regards', 'kind regards', 'warm regards', 'best wishes', 'all the best', 'many thanks', 'thank you', 'yours sincerely', 'sincerely', 'take care', 'talk soon', 'regards', 'thanks', 'cheers', 'best'];
const OPENERS = ['and', 'but', 'so', 'also', 'because'];
const LIKED = ['I think', 'I feel', 'I guess', 'to be honest', 'of course', 'a bit', 'a lot', 'kind of', 'actually', 'anyway', 'basically', 'definitely', 'glad', 'great', 'happy', 'honestly', 'hopefully', 'just', 'maybe', 'perhaps', 'please', 'pretty', 'probably', 'quite', 'really', 'simply', 'sorry', 'though', 'very'];
/** Fewer words than this say little about how somebody writes. */
const ENOUGH = 40;
const quoted = (words) => new Intl.ListFormat('en', { type: 'conjunction' }).format(words.map((word) => `"${word}"`));
const capital = (word) => word[0].toUpperCase() + word.slice(1);
const count = (text, word) => text.match(new RegExp(`\\b${word}\\b`, 'gi'))?.length ?? 0;
/** Not every language puts a space between its words. */
const wordsIn = (text) => [...new Intl.Segmenter('en', { granularity: 'word' }).segment(text)].filter(({ isWordLike }) => isWordLike).length;
// What an email program writes over a text, in English, German, French, Spanish, Portuguese, Italian and Dutch.
const FROM = '[*_]*(?:From|Von|De|Da|Van)[*_]*\\s?:.*';
const ON_TOP = new RegExp(`^\\s*(?:(?:${FROM}|[*_]*(?:To|An|À|A|Para|Aan|B?Cc|Date|Sent|Datum|Gesendet|Envoyé|Fecha|Enviad[oa]|Data|Inviato|Verzonden|Subject|Betreff|Objet|Asunto|Assunto|Oggetto|Onderwerp)[*_]*\\s?:.*)\\n\\s*)+`, 'i');
const ANSWERED = new RegExp(`^(?:>.*|(?:On|Am|Le|El|Em|Il|Op) .+(?:\\n.*)?(?:\\bwrote| schrieb .+| a écrit| escribió| escreveu| ha scritto| schreef .+)\\s?:|-{2,} ?(?:Original|Forwarded) message.*|-{5,} ?\\p{L}.*|${FROM})$`, 'imu');
/**
 * How somebody writes, counted in a text of theirs, one sentence for each thing.
 * shortcut: it counts, with English words only. Let Claude read the text when that is too little to tell two people apart, and check what comes back for names and figures.
 */
export function waysOf(text) {
  const startsWith = (line, list) => list.find((words) => new RegExp(`^${words}(?![\\p{L}\\p{N}])`, 'iu').test(line));
  // Under an email they answered stands what somebody else wrote.
  const lines = text.replace(ON_TOP, '').split(ANSWERED)[0].split('\n').map((line) => line.trim()).filter(wordsIn);
  const greeting = startsWith(lines[0] ?? '', GREETINGS);
  const end = lines.findIndex((line, i) => i > 0 && i >= lines.length - 4 && wordsIn(line) <= 4 && startsWith(line, GOODBYES));
  const body = lines.slice(greeting && wordsIn(lines[0]) <= 5 ? 1 : 0, end < 0 ? undefined : end);
  const all = body.join('\n');
  const said = sentences(all.replace(/[。！？]/g, '$&\n'));
  const long = said.map(wordsIn).filter(Boolean);
  if (long.length < 3 || wordsIn(all) < ENOUGH) throw new Error(`That is too little to learn from. Paste at least ${ENOUGH} words that you wrote yourself, in a few sentences.`);
  const openers = OPENERS.map((word) => [word, said.filter((sentence) => startsWith(sentence, [word])).length]).filter(([, times]) => times);
  const liked = LIKED.map((word) => [word, count(all, word)]).filter(([, times]) => times > 1).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const each = Math.round(long.length / body.length);
  return [
    `Sentences have about ${Math.round(wordsIn(all) / long.length)} words, and the longest has ${Math.max(...long)}.`,
    `Paragraphs have about ${each} ${each === 1 ? 'sentence' : 'sentences'}.`,
    greeting && `A message starts with "${capital(greeting)}"${/^\s+\p{Lu}/u.test(lines[0].slice(greeting.length)) ? ' and the name of the reader' : ''}.`,
    end > 0 && `It ends with "${capital(startsWith(lines[end], GOODBYES))}".`,
    openers.length > 0 && openers.reduce((sum, [, times]) => sum + times, 0) > 1 && `Some sentences start with ${quoted(openers.map(([word]) => capital(word)))}.`,
    liked.length > 0 && `Words used often: ${quoted(liked.map(([word]) => word))}.`,
    /[!！]/.test(all) ? 'An exclamation mark is fine now and then.' : 'No exclamation marks.',
  ].filter(Boolean);
}

const LIMITS_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['limits'],
  properties: { limits: { type: 'array', maxItems: 2, items: { type: 'object', additionalProperties: false, required: ['said', 'rule', 'from'], properties: {
    said: { type: 'string', maxLength: 80, description: 'What those jobs share, to follow "You passed on three jobs", such as "because of the travel"' },
    rule: { type: 'string', maxLength: 100, description: 'The limit, starting with "No jobs", such as "No jobs with 5 days in the office" or "No jobs that need regular travel"' },
    from: { type: 'array', items: { type: 'integer' }, description: 'The numbers of the reasons that say this' },
  } } } },
};
const LIMITS_PROMPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompts', 'limits.md');

/** What is wrong with a limit Claude says they keep giving as a reason, or null. */
export function wrongLimit({ rule, from }, reasons) {
  if (from.some((n) => !reasons[n - 1])) return `use only the reason numbers 1 to ${reasons.length}.`;
  if (new Set(from).size < TIMES) return `"${rule}" needs ${TIMES} different reasons behind it. Leave it out if there are not ${TIMES}.`;
  if (!/^No jobs /.test(rule)) return `"${rule}" has to start with "No jobs".`;
  return inventedNumber({ 'the limit': rule }, from.map((n) => reasons[n - 1].line).join(' '));
}

/** Look for one reason behind three jobs they passed on, once there are three new reasons. A found one waits to be asked about. */
export async function lookForLimits(root = getCallbackRoot(), { ask = askClaude } = {}) {
  const seen = readJson(habitsFile(root)) ?? {};
  const reasons = reasonsToPass(root);
  if (reasons.filter((entry) => entry.at > (seen.limits_at ?? '')).length < TIMES) return [];
  const { limits } = await ask({
    task: 'habits', schema: LIMITS_SCHEMA, system: readFileSync(LIMITS_PROMPT, 'utf8'),
    prompt: `<their_limits>\n${readRules(root).join('\n')}\n</their_limits>\n\n<reasons>\n${reasons.map(({ line, job, company }, i) => `${i + 1}. ${job.title} at ${whoHires(company)}: ${line}`).join('\n')}\n</reasons>`,
    check: ({ limits: made }, attempt = 0) => (attempt < LAST_TRY ? problems(...made.map((limit) => wrongLimit(limit, reasons))) : null),
  });
  const found = limits.filter((limit) => !wrongLimit(limit, reasons)).map(({ said, rule, from }) => ({ said, rule: rule.trim().replace(/\.$/, ''), jobs: [...new Set(from)].map((n) => `${reasons[n - 1].job.title} at ${reasons[n - 1].company}`) }));
  writeWhole(habitsFile(root), JSON.stringify({ at: '', found: [], ...seen, limits_at: new Date().toISOString(), limits: [...found, ...(seen.limits ?? [])] }, null, 1));
  return found;
}

export const limitsFound = (root = getCallbackRoot()) => readJson(habitsFile(root))?.limits ?? [];
