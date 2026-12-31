/**
 * Their Gmail, read through the connection they switch on at Claude. Off until they say yes, and I hold no password and no key to it.
 * I search only for the companies where they applied, and open only what that search found. Each search is written here, and Claude does nothing but press the button for it (`pressTool` in claude.mjs): it reads no email on the way, and it can send, move or delete nothing.
 * What a company wrote then goes the way of an email they gave me themselves (letters.mjs). Everything else is forgotten at once. My answer to it goes into their drafts, and they press Send.
 * data/gmail.json holds whether it is on, which emails I have seen, by their number, and the words of one only while it waits for them to say which application it is about.
 */
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { localToday } from '../engine/lib/local-today.mjs';
import { loadTrackerRows } from '../engine/company-history.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { classifyReply, parseFromHeader } from '../engine/reply-matcher.mjs';
import { addressFor, addressIn, unnamed } from '../web/src/lib/applications.mjs';
import { MAX_CV_SOURCE_CHARS } from '../web/src/lib/cv/upload.mjs';
import { claudeEnv } from './account.mjs';
import { siteNames } from './boards.mjs';
import { pressTool } from './claude.mjs';
import { idOf } from './email.mjs';
import { isFrom } from './goto.mjs';
import { asOneStep, neverAnswered, readJson, saveKit, seeKit, writeWhole } from './kits.mjs';
import { isOut, sorter } from './letters.mjs';
import { addWork, isWork, listWork, removeWork, startWorker } from './work.mjs';

const SERVER = 'claude_ai_Gmail';
/** Where a person connects it. Claude Code names this page itself (`claude mcp add --web gmail https://gmailmcp.googleapis.com/mcp/v1`, 31 December 2026). */
export const CONNECT_AT = 'https://claude.ai/customize/connectors?needed=gmail-gmailmcp&return=terminal';
/** While something is open I look this often, and after a look that did not work I wait this long too. */
const EVERY = 2 * 3_600_000;
/** More than this wait for the next look, so that a full mailbox does not use up their Claude plan. */
const AT_ONCE = 25;
const COMPANIES_IN_A_SEARCH = 8;
const PAGES = 4;
const SHOWN = 10;
const KEEP_SEEN = 5_000;

const fileOf = (root) => path.join(root, 'data', 'gmail.json');
/** `tried`: the last look, and `looked` the last one that worked. `asks`: what waits for them. `more`: how many wait for the next look. `away`: the connection is gone. */
function load(root) {
  const kept = readJson(fileOf(root)) ?? {};
  const [seen, read, asks, others] = [kept.seen, kept.read, kept.asks, kept.others].map((all) => (Array.isArray(all) ? all.filter((one) => one !== null) : []));
  return { on: false, away: false, more: 0, looked: null, tried: null, ...kept, seen, read, asks, others };
}
const change = (root, now) => asOneStep(fileOf(root), () => writeWhole(fileOf(root), JSON.stringify({ ...load(root), ...now(load(root)) }, null, 1)));

/** Whether Claude has their Gmail: `on`, `asleep` when they have to sign in there again, and `off`. It asks Claude Code on this computer, and uses nothing of their plan. */
export const connection = (root = getCallbackRoot(), run = execFile) => new Promise((resolve) => {
  // From an empty place, so that it starts nothing that a folder of theirs has set up.
  run('claude', ['mcp', 'get', 'claude.ai Gmail'], { env: claudeEnv(process.env, root), cwd: tmpdir(), timeout: 30_000, windowsHide: true }, (_err, out = '') => {
    const [, status] = String(out).match(/^\s*Status:\s*(.+)$/m) ?? [];
    resolve(!status ? 'off' : /connected/i.test(status) && !/not connected|fail/i.test(status) ? 'on' : 'asleep');
  });
});

/** Applications that can still hear from their company, and those I put aside because it never wrote. */
const canHear = (root) => ({ stage, status, n }) => isOut({ stage }) && (stage !== 'closed' || neverAnswered(status, seeKit(n, root)));

export const turnOn = (root = getCallbackRoot()) => change(root, () => ({ on: true, away: false, tried: null }));
/** What I read stays known, so switching it on again reads nothing twice. */
export function turnOff(root = getCallbackRoot()) {
  change(root, () => ({ on: false, away: false, asks: [], more: 0 }));
  for (const { id } of listWork(root).filter(isWork('mail', 'gmail'))) removeWork(id, root);
}
/** For Settings and for Today: no word of an email. */
export function gmail(root = getCallbackRoot()) {
  const { on, away, looked, more, asks, read } = load(root);
  return { on, away, looked, more, asks: asks.map(({ text, ...one }) => one), read: read.slice(0, SHOWN) };
}
/** The words of one that waits, so that they can say which application it is about. */
export const waitingLetter = (id, root = getCallbackRoot()) => load(root).asks.find((one) => one.id === id)?.text ?? null;
export const settleLetter = (id, root = getCallbackRoot()) => change(root, ({ asks }) => ({ asks: asks.filter((one) => one.id !== id) }));

/** Whether it is time to look: it is on, somebody can still write, and the last look is a while ago. */
export function gmailIsDue(root = getCallbackRoot(), now = Date.now()) {
  const { on, tried, more } = load(root);
  if (!on || (tried && now - Date.parse(tried) < (more ? EVERY / 4 : EVERY))) return false;
  return loadTrackerRows(root).rows.some(({ status, report }) => /^(applied|responded|assessment|interview|offer)$/i.test(status) || neverAnswered(status, seeKit(report?.match(/\[(\d+)\]/)?.[1] ?? 0, root)));
}
/** @param {{ now?: boolean }} [how] `now`: they asked for it, so the clock does not matter */
export function lookInGmail(root = getCallbackRoot(), { now = false, start = startWorker } = {}) {
  if (!(now ? load(root).on : gmailIsDue(root))) return false;
  addWork({ kind: 'mail', subject: 'gmail', label: 'Look for answers in your Gmail' }, root);
  start(root);
  return true;
}

const inQuotes = (words) => `"${words.replace(/["{}()\\]/g, ' ').replace(/\s+/g, ' ').trim()}"`;
/** The searches: who can have written from each company, by its name, by its address, and by an address that wrote before. */
export function searchesFor(applications, since, root) {
  const companies = [...Map.groupBy(applications, ({ company }) => company).values()].map((all) => {
    const [{ company }] = all;
    const wrote = all.flatMap(({ n }) => seeKit(n, root)?.replies ?? []).filter(({ scam, elsewhere }) => !scam && !elsewhere).map(({ from }) => addressIn(from));
    const named = company === '?' ? [] : [`from:${inQuotes(company)}`, `subject:${inQuotes(company)}`, ...siteNames(company).map((site) => `from:${site.split('.')[0]}`)];
    return [...new Set([...named, ...wrote.filter(Boolean).map((address) => `from:${address}`)])];
  }).filter((terms) => terms.length);
  const searches = [];
  while (companies.length) searches.push(`{${companies.splice(0, COMPANIES_IN_A_SEARCH).flat().join(' ')}} -in:sent after:${since.replaceAll('-', '/')}`);
  return searches;
}

/** Words of a letter about a job. A shop where they applied writes about their orders too, from the same address. */
const ABOUT_A_JOB = /\b(?:appl(?:ied|ying|ication|icants?)|candida(?:te|cy|ture|tura)|interview\w*|recruit\w*|hiring|talent|vacanc\w+|r[eé]sum[eé]|cv|assessment|take[- ]home|coding (?:test|challenge)|offer letter|joining date|notice period|bewerbung\w*|vorstellungsgespr\w*|entretien|entrevista|sollicitatie|colloquio)\b/iu;
const squash = (words) => words.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** Whether this letter from a company is about the job, and not an order, an invoice or its newsletter. */
export function aboutTheJob({ subject, body }, { title }, { wrote = false, bulk = false } = {}) {
  if (wrote) return true;
  const said = `${subject}\n${body.slice(0, 4_000)}`;
  return squash(said).includes(squash(title)) || (ABOUT_A_JOB.test(bulk ? subject : said));
}

const parsed = (text) => { try { return JSON.parse(text); } catch { return null; } };
const isTheirs = ({ labelIds = [] }) => labelIds.some((label) => /^(?:SENT|DRAFT)$/.test(label));

/** Gmail gives the names beside the addresses: "Priya Nair <priya@kite.example>". */
function senderOf({ sender = '', addressDisplayNames: names }) {
  const { email } = parseFromHeader(sender);
  const name = Array.isArray(names) ? names.find((one) => Object.values(one).includes(email))?.displayName : names?.[email];
  return name && !sender.includes('<') ? `${name} <${email}>` : sender;
}

/** Each new email that my searches find, opened, the oldest first. */
async function fetchLetters(searches, { seen, others }, { root, press, step }) {
  const use = (tool, inputs) => press({ server: SERVER, tool, inputs, others, onServers: (names) => change(root, (now) => ({ others: [...new Set([...now.others, ...names])].filter((name) => name !== SERVER) })) });
  const threads = new Map();
  let asked = searches.map((query) => ({ query, pageSize: 50 }));
  for (let page = 0; page < PAGES && asked.length; page += 1) {
    const found = (await use('search_threads', asked)).map(parsed);
    if (found.includes(null)) throw new Error('Gmail did not answer my search. I look again later.');
    for (const { threads: some = [] } of found) for (const thread of some) threads.set(thread.id, thread);
    asked = asked.flatMap((input, at) => (found[at].nextPageToken ? [{ ...input, pageToken: found[at].nextPageToken }] : []));
  }
  const known = new Set(seen);
  const fresh = [...threads.values()].filter(({ messages = [] }) => messages.some((one) => !known.has(one.id) && !isTheirs(one)));
  if (fresh.length) step(fresh.length === 1 ? 'Opening one email' : `Opening ${fresh.length} emails`);
  const opened = [];
  for (let at = 0; at < fresh.length; at += 10) opened.push(...(await use('get_thread', fresh.slice(at, at + 10).map(({ id }) => ({ threadId: id, messageFormat: 'PLAIN_TEXT' })))).map(parsed));
  if (fresh.length && opened.every((thread) => thread === null)) throw new Error('Gmail did not let me open what I found. I look again later.');
  const letters = opened.filter(Boolean).flatMap((thread) => (thread.messages ?? []).filter((one) => !known.has(one.id) && !isTheirs(one)).map((one) => ({
    id: one.id, thread: thread.id, link: one.viewUrl ?? thread.viewUrl ?? null, from: senderOf(one), subject: one.subject ?? '', body: (one.plaintextBody ?? '').trim(), at: Date.parse(one.date) || Date.now(), bulk: (one.labelIds ?? []).includes('CATEGORY_PROMOTIONS'),
  })));
  return letters.sort((a, b) => a.at - b.at);
}

/** Look for what companies wrote, and send each letter its way. @returns {Promise<{ read?: number, asks?: number }>} `read`: how many are from a company of theirs */
export async function readGmail(root = getCallbackRoot(), step = () => {}, { press = pressTool } = {}) {
  const now = load(root);
  if (!now.on) return {};
  step('Looking for answers in your Gmail');
  const { applications, known, sort } = await sorter(root);
  const open = applications.filter(canHear(root));
  change(root, () => ({ tried: new Date().toISOString() }));
  if (!open.length) return {};
  const began = new Date();
  const first = open.map(({ applied }) => applied).filter(Boolean).sort()[0] ?? localToday();
  const since = now.looked ? localToday(new Date(Date.parse(now.looked) - 2 * 86_400_000)) : first;
  let letters;
  try {
    letters = await fetchLetters(searchesFor(open, since < first ? first : since, root), now, { root, press, step });
  } catch (err) {
    if (!err.unconnected) throw err;
    change(root, () => ({ away: true }));
    throw Object.assign(new Error('Claude cannot reach your Gmail any more. Connect it again, and I go on where I stopped.'), { final: true });
  }
  const [read, asks, seen] = [[], [], []];
  let later = 0;
  for (const letter of letters) {
    // They can say stop at any moment, and then nothing more goes to Claude.
    if (!load(root).on) return {};
    if (read.length + asks.length >= AT_ONCE) { later += 1; continue; }
    seen.push(letter.id);
    const { from, subject, body } = letter;
    if (!body || body.length > MAX_CV_SOURCE_CHARS) continue;
    const address = parseFromHeader(from).email;
    const theirs = open.filter((one) => isFrom({ from, subject }, one, { root, known }) && aboutTheJob(letter, one, { bulk: letter.bulk, wrote: Boolean(seeKit(one.n, root)?.replies?.some((reply) => parseFromHeader(reply.from).email === address)) }));
    if (!theirs.length) continue;
    const entry = { id: letter.id, link: letter.link, at: new Date(letter.at).toISOString() };
    const [{ company, n }] = theirs;
    // Nothing in it is for them to do, so it costs nothing of their plan.
    if (theirs.length === 1 && classifyReply({ from, subject, body_snippet: body }).type === 'Auto-confirmation') { read.push({ ...entry, n, says: `${unnamed(company)} has your application.` }); continue; }
    const text = `From: ${from}\nDate: ${new Date(letter.at).toUTCString()}\nSubject: ${subject}\n\n${body}`;
    const { place } = sort(text, { more: { mail: { id: letter.id, thread: letter.thread, link: letter.link, subject } } });
    if (place && !place.asks) read.push({ ...entry, n: place.n, says: place.says });
    else asks.push({ ...entry, says: place?.says ?? `${unnamed(company)} wrote to you, and you applied there for more than one job. Which one is it about?`, choices: theirs.map((one) => ({ n: one.n, title: one.title })), text });
  }
  change(root, (then) => ({ away: false, looked: later ? then.looked : began.toISOString(), more: later, seen: [...then.seen, ...seen].slice(-KEEP_SEEN), asks: [...asks, ...then.asks], read: [...read.reverse(), ...then.read].slice(0, SHOWN * 5) }));
  return { read: read.length, asks: load(root).asks.length };
}

const markOf = ({ subject, body }) => idOf(`${subject}\n${body}`);
/** The message that waits to be sent and answers an email of theirs in Gmail, when it is complete and is not in their drafts as it stands now. */
function draftFor({ n, draft }, root) {
  const kit = draft && seeKit(n, root);
  const message = kit?.messages?.find(({ at }) => at === draft);
  if (!message || message.channel !== 'Email' || /\[[^\]]+\]/.test(message.body)) return null;
  const to = addressFor(message, kit.replies, []) ?? addressFor({}, kit.replies, []);
  const answers = to && kit.replies.find((reply) => reply.mail && !reply.scam && addressIn(reply.from) === to)?.mail;
  if (!answers) return null;
  const input = { to: [to], subject: answers.subject ? `Re: ${answers.subject.replace(/^(?:\s*(?:re|aw|sv|antw)\s*:)+\s*/i, '')}` : message.subject ?? '', body: message.body };
  const mark = markOf(input);
  return message.gmail?.mark === mark ? null : { n, at: message.at, mark, id: message.gmail?.id ?? null, input: { ...input, replyToMessageId: answers.id } };
}
export const draftsWaiting = (applications, root = getCallbackRoot()) => (load(root).on && !load(root).away ? applications.map((one) => draftFor(one, root)).filter(Boolean) : []);

/** Put what I wrote into their drafts, under the email it answers. They read it there and press Send: nothing here can. */
export async function saveDrafts(root = getCallbackRoot(), step = () => {}, { press = pressTool } = {}) {
  const { applications } = await sorter(root);
  const waiting = draftsWaiting(applications, root);
  if (!waiting.length) return {};
  step('Putting your reply into your Gmail drafts');
  let saved = 0;
  for (const { n, at, mark, id, input: { replyToMessageId, ...input } } of waiting) {
    const { others } = load(root);
    const [answer] = (await press(id ? { server: SERVER, tool: 'update_draft', inputs: [{ draftId: id, ...input }], others } : { server: SERVER, tool: 'create_draft', inputs: [{ ...input, replyToMessageId }], others })).map(parsed);
    // Their Gmail does not take drafts from Claude, or this one is gone. The page then opens Gmail with the words filled in.
    const gmail = answer?.id ? { id: answer.id, link: answer.viewUrl ?? null, mark } : { id: null, link: null, mark };
    if (answer?.id) saved += 1;
    saveKit(n, ({ messages = [] }) => ({ messages: messages.map((one) => (one.at === at ? { ...one, gmail } : one)) }), root, { quiet: true });
  }
  return { saved };
}
