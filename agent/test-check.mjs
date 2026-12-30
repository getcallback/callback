/** A finished test, held against what the company asked for, before it goes out. I read the files and never run them, and when the company does not want AI on it I do not open them at all. */
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAC, WIN } from '../engine/lib/computer.mjs';
import { walkTree } from '../engine/lib/walk-tree.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { htmlToText } from '../engine/providers/_html-to-text.mjs';
import { readPasted } from '../web/src/lib/pasted.mjs';
import { aiRule } from '../web/src/lib/their-task.mjs';
import { askClaude } from './claude.mjs';
import { whoHires } from './companies.mjs';
import { flat, inventedNumber, inventedQuote, problems, sentences, within } from './grounding.mjs';
import { get } from './logos.mjs';
import { list, shape } from './schema.mjs';

const PROMPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompts', 'test-check.md');

/** What tools make or fetch says nothing about their work. */
export const NOT_THEIRS = /(?:^|\/)(?:node_modules|bower_components|vendor|venv|env|__pycache__|site-packages|dist|build|target|out|coverage|\.(?!github(?:\/|$)|gitignore$|dockerignore$|env)[^/]+)(?:\/|$)/i;
export const MADE = /(?:^|\/)(?:[\w-]*lock\.(?:json|ya?ml)|[\w-]+\.lock|go\.sum)$|\.(?:min\.js|min\.css|map|png|jpe?g|gif|webp|ico|svg|zip|gz|mp4|mov|mp3|wav|woff2?|ttf|parquet|pkl|pt|onnx|bin|db|sqlite)$/i;
/** What they wrote for the company may be in one of these, so I say that I did not read it. */
const PAPER = /\.(?:pdf|docx?|pptx?|xlsx?|odt|pages|numbers)$/i;
export const SECRET = /(?:^|\/)(?:\.env(?!\.(?:example|sample|template)$)[^/]*|id_(?:rsa|dsa|ecdsa|ed25519)|credentials(?:\.\w+)?|secrets?\.\w+|[^/]+\.(?:pem|key|p12|pfx|keystore))$/i;
const MOST_FILES = 400;
/** About 40,000 words. A file longer than the second number is data, or not worth reading to the end. */
const MOST = 200_000;
const MOST_IN_ONE = 30_000;
/** Their notes first, then the code, then its tests, then data, so what does not fit is what says least. */
const rank = (name) => (/(?:^|\/)(?:readme|notes?|decisions?|design|answers?|write-?up)\b[^/]*$/i.test(name) ? 0 : /\.(?:csv|tsv|jsonl?|txt|log)$/i.test(name) ? 3 : /(?:^|\/)(?:tests?|specs?|__tests__)\/|[._]test\.|(?:^|\/)test_/i.test(name) ? 2 : 1);
const notebook = (text) => { try { return JSON.parse(text).cells.map(({ source }) => [source].flat().join('')).join('\n\n'); } catch { return text; } };

/** The files worth reading, whole where they fit. `open` gives the text of one, or null when it has none. */
async function gather(names, open) {
  const [read, left] = [[], []];
  let room = MOST;
  for (const name of names.filter((one) => !MADE.test(one)).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))) {
    if (SECRET.test(name)) { left.push({ name, why: 'It can hold a key, so I did not open it. Make sure that it does not go out with your work.' }); continue; }
    if (room < 500) { left.push({ name, why: 'There was no room left for it.' }); continue; }
    const words = PAPER.test(name) ? '\0' : await open(name);
    if (words === null || words.includes('\0')) { left.push({ name, why: words ? 'I read only plain text. If it answers part of the task, paste what it says.' : 'It is too large to open.' }); continue; }
    if (!words.trim()) continue;
    const whole = name.endsWith('.ipynb') ? notebook(words) : words;
    const text = whole.slice(0, Math.min(room, MOST_IN_ONE));
    if (text.length < whole.length) left.push({ name, why: 'I read only the start of it.' });
    room -= text.length;
    read.push({ name, text });
  }
  if (!read.length) throw new Error('I found nothing in it that I can read. Give me the folder with your files, or paste the text.');
  return { names, read, left };
}

export const inside = (outer, inner) => { const way = path.relative(outer, inner); return !way.startsWith('..') && !path.isAbsolute(way); }; // another drive of Windows is no way up

/** The names in a folder. A link in it can lead anywhere on this computer, so I follow none. */
function namesIn(folder) {
  let found = 0;
  return walkTree(folder, {
    // A part of their test can have its own git folder, and it is still their work.
    allowNestedCheckouts: true,
    skip: (entry) => NOT_THEIRS.test(entry.name),
    onFile: () => {
      found += 1;
      if (found > MOST_FILES) throw new Error(`There are more than ${MOST_FILES} files in it. Give me the folder of this test alone.`);
    },
  }).map((file) => path.relative(folder, file).split(path.sep).join('/'));
}

/** Where a path that they typed or copied really leads. */
export function placeOf(given) {
  try {
    return realpathSync(given.replace(/^~(?=[\\/]|$)/, homedir()));
  } catch {
    throw new Error(`I cannot find ${given} on this computer.${MAC ? ' In Finder, pick the folder and press Option, Command and C to copy where it is.' : WIN ? ' In File Explorer, hold Shift, right-click the folder and choose Copy as path.' : ''}`);
  }
}
/** Windows copies a path with quotes around it, and a terminal shows it in either kind. */
export const bare = (given) => given.trim().replace(/^(["'])((?:~|\/|\\\\|[A-Z]:\\)(?:(?!\1)[^\n])*)\1$/i, '$2');
const isPath = (one) => !one.includes('\n') && /^(?:[~/]|\\\\|[A-Z]:\\)/i.test(one);

function fromFolder(given, root) {
  const folder = placeOf(given);
  if (!lstatSync(folder).isDirectory()) return gather([path.basename(folder)], () => readFileSync(folder, 'utf8'));
  // Their whole home, my own files or a hidden folder is never one test.
  if (folder === path.parse(folder).root || [homedir(), root].some((mine) => inside(folder, realpathSync(mine))) || inside(realpathSync(root), folder) || folder.split(path.sep).some((part) => part.startsWith('.'))) throw new Error('That is not the folder of one test. Give me only the folder you would send them.');
  return gather(namesIn(folder), (name) => (lstatSync(path.join(folder, name)).size > 10_000_000 ? null : readFileSync(path.join(folder, name), 'utf8')));
}

export const PROJECT = /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/(?:tree|blob)\/([^/]+)(?:\/(.+?))?)?\/?$/i;

/** The words of a web page. */
export const pageWords = (html) => htmlToText(html.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, ' '));

async function fromAddress(url, open) {
  const [, owner, project, branch = 'HEAD', within = ''] = url.match(PROJECT) ?? [];
  const page = async (address) => {
    try {
      return (await open(address, 4_000_000)).bytes.toString('utf8');
    } catch (err) {
      throw new Error('I cannot open that address. If the project is private, give me its folder on this computer.', { cause: err });
    }
  };
  if (!project) return gather([url], async () => pageWords(await page(url)));
  const { tree } = JSON.parse(await page(`https://api.github.com/repos/${owner}/${project}/git/trees/${branch}?recursive=1`));
  const names = tree.filter(({ type, mode, path: name }) => type === 'blob' && mode !== '120000' && name.startsWith(decodeURI(within)) && !NOT_THEIRS.test(name)).map(({ path: name }) => name);
  if (names.length > MOST_FILES) throw new Error(`There are more than ${MOST_FILES} files in it. Give me the folder of this test alone.`);
  return gather(names, (name) => page(`https://raw.githubusercontent.com/${owner}/${project}/${branch}/${name.split('/').map(encodeURIComponent).join('/')}`));
}

/** What they gave me: a folder on this computer, a public address, or the text itself. `where` is what to read again after a change. */
export async function readWork(given, { root = getCallbackRoot(), open = get } = {}) {
  const one = bare(given);
  if (isPath(one)) return { where: one, ...await fromFolder(one, root) };
  const { url, text } = readPasted(one);
  if (url && !text) return { where: url, ...await fromAddress(url, open) };
  return { where: null, ...await gather(['What you pasted'], () => one) };
}

const text = (description) => ({ type: 'string', description });
const maybe = (description) => ({ type: ['string', 'null'], description });
const CHECK_SCHEMA = shape({
  requirements: list(40, shape({
    quote: text('The words of the task that ask for it, one unbroken run, copied exactly'), what: text('The same in a few plain words'),
    state: { enum: ['met', 'missing', 'cannot tell'] },
    proof: maybe('For "met": 3 to 30 words in a row from the work that show it, copied exactly, or the name of the file when having the file is what they asked for. Null otherwise'),
    why: text('One or two sentences: what shows it, what is not there, or what they have to run or look at to know'),
  }), 1),
  questions: list(3, shape({ question: text('What the person who marks it asks out loud'), about: text('3 to 20 words in a row from the work it is about, copied exactly'), why: text('What they want to find out, in one sentence') }), 3),
});

/** What the company does itself: "I will send you a form when you hand it in" asks for nothing. */
const THEY_DO = /\b(?:I|we)\b(?:['’]ll| will| can| would)?(?: (?:also|then|happily|gladly))? (?:pay|send|provide|include|explain|describe)\b/gi;
/** The lines of a task that can ask for something, so that I skip none of them in silence. */
export const demands = (brief) => brief.split(/\n+/).flatMap((line) => (/^\s*(?:[-*•]|\d+[.)])\s/.test(line) ? [line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '')] : sentences(line).filter((one) => /\b(?:must|should|needs? to|have to|required?|please|include|submit|send|provide|explain|describe|at (?:most|least)|no more than|do not|only)\b/i.test(one.replace(THEY_DO, ''))))).map((line) => line.trim()).filter((line) => /\w+\W+\w+/.test(line));
const unjudged = (brief, requirements) => demands(brief).filter((line) => !requirements.some(({ quote }) => flat(line).includes(flat(quote)) || flat(quote).includes(flat(line))));

export const NO_AI = 'They do not want AI on this, so I have not opened your work. What I say about it would be the help they ruled out.';

/**
 * @param {{ company: string, title: string, brief: string, ai: 'allowed' | 'unsaid' | 'banned', given: string, limits?: string }} input `ai`: what the person says the company allows. Their own words decide when nobody has said otherwise. `limits`: where they may work, and what I told them about it
 */
export async function checkTest({ company, title, brief, ai, given, limits = '' }, { root = getCallbackRoot(), open, ask = askClaude, step = () => {} } = {}) {
  if (ai === 'banned' || (ai !== 'allowed' && aiRule(brief)?.bans)) throw new Error(NO_AI);
  if (ai !== 'allowed' && ai !== 'unsaid') throw new Error('Tell me first whether they let you use AI on it.');
  if (!brief.trim()) throw new Error('Paste their task first, so that I know what to look for.');
  if (!given.trim()) throw new Error('Give me your work first: a folder, a public address or the text.');
  step('Reading your work');
  const { where, names, read, left } = await readWork(given, { root, open });
  const work = read.map((file) => `<file name="${file.name}">\n${file.text}\n</file>`).join('\n\n');
  const words = `${names.join('\n')}\n${read.map((file) => file.text).join('\n\n')}`;
  step('Holding it against their task');
  const { requirements, questions } = await ask({
    task: 'review', schema: CHECK_SCHEMA, exact: ['quote', 'proof', 'about'], system: readFileSync(PROMPT, 'utf8'),
    prompt: `The test for ${title} at ${whoHires(company)}.\n\n${limits && `<engineer>\n${limits}\n</engineer>\n\n`}${within('their_task', brief)}\n\n<files>\n${names.join('\n')}\n</files>\n\n${left.length ? `Not read, or not to the end: ${left.map((file) => file.name).join(', ')}.\n\n` : ''}<work>\n${work}\n</work>`,
    check: (made, attempt) => problems(
      inventedQuote(made.requirements.map((one) => one.quote), brief)?.replace('not in the post', 'not in the task'),
      inventedQuote([...made.requirements.map((one) => one.proof), ...made.questions.map((one) => one.about)], words)?.replace('not in the post', 'not in the work').replace(', or use null', ''),
      made.requirements.some((one) => (one.state === 'met') !== Boolean(one.proof)) && 'every "met" needs a `proof` from the work, and nothing else has one.',
      inventedNumber({ 'the check': [...made.requirements.map((one) => one.why), ...made.questions.map((one) => one.question)].join('\n') }, `${brief}\n${words}`),
      // Asked for once. A line that asks for nothing is shown to them as such.
      attempt === 0 && unjudged(brief, made.requirements).length > 0 && `these lines of the task are in none of your requirements: ${unjudged(brief, made.requirements).map((line) => `"${line}"`).join(', ')}. Add each one that asks for something.`,
    ),
  });
  return { at: new Date().toISOString(), where, read: read.length, left, requirements, questions, skipped: unjudged(brief, requirements) };
}
