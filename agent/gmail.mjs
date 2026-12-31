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
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { classifyReply, parseFromHeader } from '../engine/reply-matcher.mjs';
import { addressFor, addressIn, MESSAGE_NAMES, TEST_REPLY, unnamed } from '../web/src/lib/applications.mjs';
import { MAX_CV_SOURCE_CHARS } from '../web/src/lib/cv/upload.mjs';
import { claudeEnv } from './account.mjs';
import { applicationsNow } from './applications.mjs';
import { siteNames } from './boards.mjs';
import { pressTool } from './claude.mjs';
import { idOf } from './email.mjs';
import { isFrom, isSurely } from './goto.mjs';
import { sharedWords } from './grounding.mjs';
import { asOneStep, neverAnswered, readJson, saveKit, seeKit, writeWhole } from './kits.mjs';
import { isOut, sorter } from './letters.mjs';
import { noteSent } from './sent.mjs';
import { setStatus } from './status.mjs';
import { forTest, plus } from './timeline.mjs';
import { addWork, listWork, removeWork } from './work.mjs';

const SERVER = 'claude_ai_Gmail';
/** Where a person connects it. Claude Code names this page itself (`claude mcp add --web gmail https://gmailmcp.googleapis.com/mcp/v1`, 31 December 2026). */
export const CONNECT_AT = 'https://claude.ai/customize/connectors?needed=gmail-gmailmcp&return=terminal';
/** While somebody can still write I look this often, and after a look that did not work I wait this long too. */
const EVERY = 2 * 3_600_000;
/** An application they sent without me can have a receipt from so many days ago. */
const SENT_LATELY = 14;
/** More than this wait for the next look, so that a full mailbox does not use up their Claude plan. */
const AT_ONCE = 25;
const COMPANIES_IN_A_SEARCH = 8;
const PAGES = 4;
const SHOWN = 10;
const KEEP_SEEN = 5_000;

const fileOf = (root) => path.join(root, 'data', 'gmail.json');
/** `on`: since when, or null. `tried`: the last look, and `looked` the last one that worked. `asks`: what waits for them. `more`: how many wait for the next look. `away`: the connection is gone. */
function load(root) {
  const kept = readJson(fileOf(root)) ?? {};
  const [seen, read, asks, others] = [kept.seen, kept.read, kept.asks, kept.others].map((all) => (Array.isArray(all) ? all.filter((one) => one !== null) : []));
  return { on: null, away: false, more: 0, looked: null, tried: null, ...kept, seen, read, asks, others };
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

/** An application that is ready can have gone out without me, and its receipt tells. */
const isReady = ({ stage }) => stage === 'ready';

export const turnOn = (root = getCallbackRoot()) => change(root, () => ({ on: new Date().toISOString(), away: false, tried: null }));
/** What I read stays known, so switching it on again reads nothing twice. */
export function turnOff(root = getCallbackRoot()) {
  change(root, () => ({ on: null, away: false, asks: [], more: 0 }));
  for (const { id, kind } of listWork(root)) if (kind === 'gmail') removeWork(id, root);
}
/** For Settings and for Today: no word of an email. */
export function gmail(root = getCallbackRoot()) {
  const { on, away, looked, more, asks, read } = load(root);
  return { connect: CONNECT_AT, on: Boolean(on), away, looked, more, asks: asks.map(({ text, mail, ...one }) => one), read: read.slice(0, SHOWN) };
}
/** They said which of these applications it is about, or with none that I shall leave it. False when it waits no longer. */
export function placeLetter(id, n, root = getCallbackRoot()) {
  const letter = load(root).asks.find((one) => one.id === id);
  const about = n && letter?.choices.find((one) => one.n === n);
  if (!letter || (n && !about)) return false;
  if (about) addWork({ kind: 'reply', subject: n, label: `${about.company}: read what they wrote`, input: { text: letter.text, auto: true, mail: letter.mail } }, root);
  change(root, ({ asks }) => ({ asks: asks.filter((one) => one.id !== id) }));
  return true;
}

/** Why it is time to look again, or null: it is on, somebody can still write, and the last look is a while ago. A connection that is gone is tried once a day. */
export function gmailWaits(applications, root = getCallbackRoot(), now = Date.now()) {
  const { on, tried, more, away } = load(root);
  if (!on || (tried && now - Date.parse(tried) < (away ? 12 : more ? 1 / 4 : 1) * EVERY)) return null;
  return applications.some((one) => isReady(one) || canHear(root)(one)) ? `after ${tried ?? on}` : null;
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

/** Press one button of Gmail's, for each input once. Other things they connected at Claude are kept out of it, and I learn their names on the way. */
const gmailOf = (root, press) => async (tool, inputs) => {
  try {
    return (await press({ server: SERVER, tool, inputs, others: load(root).others, onServers: (names) => change(root, (now) => ({ others: [...new Set([...now.others, ...names])].filter((name) => name !== SERVER) })) })).map(parsed);
  } catch (err) {
    if (!err.unconnected) throw err;
    change(root, () => ({ away: true }));
    throw Object.assign(new Error('Claude cannot reach your Gmail any more. Connect it again, and I go on where I stopped.'), { final: true });
  }
};
const OPEN = (thread) => ({ threadId: thread, messageFormat: 'PLAIN_TEXT' });

/** Each new email that my searches find, opened, the oldest first. */
async function fetchLetters(searches, seen, { use, step }) {
  const threads = new Map();
  let asked = searches.map((query) => ({ query, pageSize: 50 }));
  for (let page = 0; page < PAGES && asked.length; page += 1) {
    const found = await use('search_threads', asked);
    if (found.includes(null)) throw new Error('Gmail did not answer my search. I look again later.');
    for (const { threads: some = [] } of found) for (const thread of some) threads.set(thread.id, thread);
    asked = asked.flatMap((input, at) => (found[at].nextPageToken ? [{ ...input, pageToken: found[at].nextPageToken }] : []));
  }
  const known = new Set(seen);
  const fresh = [...threads.values()].filter(({ messages = [] }) => messages.some((one) => !known.has(one.id) && !isTheirs(one)));
  if (fresh.length) step(fresh.length === 1 ? 'Opening one email' : `Opening ${fresh.length} emails`);
  const opened = [];
  for (let at = 0; at < fresh.length; at += 10) opened.push(...await use('get_thread', fresh.slice(at, at + 10).map(({ id }) => OPEN(id))));
  if (fresh.length && opened.every((thread) => thread === null)) throw new Error('Gmail did not let me open what I found. I look again later.');
  const letters = opened.filter(Boolean).flatMap((thread) => (thread.messages ?? []).filter((one) => !known.has(one.id) && !isTheirs(one)).map((one) => ({
    id: one.id, thread: thread.id, link: one.viewUrl ?? thread.viewUrl ?? null, from: senderOf(one), subject: one.subject ?? '', body: (one.plaintextBody ?? '').trim(), at: Date.parse(one.date) || Date.now(), bulk: (one.labelIds ?? []).includes('CATEGORY_PROMOTIONS'),
  })));
  return letters.sort((a, b) => a.at - b.at);
}

/** Is what they sent my draft, also when they changed some of it? */
const isMine = (sent, draft) => sharedWords(draft, sent) >= sharedWords(draft, draft) / 2;
/** What they answered in Gmail: my draft, or words of their own. Then I ask for it no longer. */
async function seeSent(applications, { root, use }) {
  const waiting = applications.flatMap((one) => {
    const kit = one.owes || one.draft ? seeKit(one.n, root) : null;
    const [last] = kit?.replies ?? [];
    return last?.mail?.at && !last.scam ? [{ one, kit, mail: last.mail }] : [];
  });
  if (!waiting.length) return [];
  const threads = await use('get_thread', waiting.map(({ mail }) => OPEN(mail.thread)));
  const saw = [];
  for (const [at, { one, kit, mail }] of waiting.entries()) {
    const mine = threads[at]?.messages?.findLast(({ labelIds = [], date }) => labelIds.includes('SENT') && Date.parse(date) > Date.parse(mail.at));
    if (!mine) continue;
    const draft = kit.messages?.find((message) => message.at === one.draft);
    const same = Boolean(draft) && isMine(mine.plaintextBody ?? '', draft.body);
    if (draft?.purpose === 'withdraw') {
      if (!same) continue; // they wrote something else, and have still to say that they are out
      // Once the company knows, this application is over. As in the app, that goes first.
      await setStatus(root, '--report', one.n, 'Discarded', '--expect-status', one.status);
    }
    await noteSent({ row: one.row, n: one.n, company: one.company, title: one.title, channel: 'Email', name: one.stage === 'offer' && draft && forTest(kit, draft) ? TEST_REPLY : MESSAGE_NAMES[same ? draft.purpose : 'reply'], message: same ? draft.at : null, on: localToday(new Date(mine.date)) }, root);
    saw.push({ id: mine.id, n: one.n, link: mine.viewUrl ?? null, at: new Date(mine.date).toISOString(), says: `You answered ${unnamed(one.company)}.` });
  }
  return saw;
}

/** Look for what companies wrote, and send each letter its way. @returns {Promise<{ read?: number, asks?: number }>} `read`: how many are from a company of theirs */
export async function readGmail(root = getCallbackRoot(), step = () => {}, { press = pressTool } = {}) {
  const now = load(root);
  if (!now.on) return {};
  step('Looking for answers in your Gmail');
  const began = new Date();
  change(root, () => ({ tried: began.toISOString() }));
  const { applications, known, sort } = await sorter(root);
  const [open, ready] = [applications.filter(canHear(root)), applications.filter(isReady)];
  if (!open.length && !ready.length) return {};
  const first = [...open.map(({ applied }) => applied), ready.length ? plus(localToday(), -SENT_LATELY) : null].filter(Boolean).sort()[0] ?? localToday();
  const since = now.looked ? localToday(new Date(Date.parse(now.looked) - 2 * 86_400_000)) : first;
  const use = gmailOf(root, press);
  const mine = await seeSent(open, { root, use });
  const letters = await fetchLetters(searchesFor([...open, ...ready], since < first ? first : since, root), now.seen, { use, step });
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
    const receipt = classifyReply({ from, subject, body_snippet: body }).type === 'Auto-confirmation';
    const entry = { id: letter.id, link: letter.link, at: new Date(letter.at).toISOString() };
    const isNamed = ({ title }) => squash(`${subject}\n${body}`).includes(squash(title));
    // The company itself says that it has this one, so it went out, also when nobody told me.
    const [out, ...more] = receipt && !theirs.some(isNamed) ? ready.filter((one) => isNamed(one) && isSurely({ from, subject }, one, { root, known })) : [];
    if (out && !more.length) {
      const saved = await setStatus(root, '--report', out.n, 'Applied', '--expect-status', 'Evaluated', '--on', localToday(new Date(letter.at)), '--source', 'reply-watch').then(() => true, (err) => console.error(`Application ${out.n} went in, and I could not save that:`, err));
      if (saved) read.push({ ...entry, n: out.n, says: `${unnamed(out.company)} has your application, so I saved that you applied.` });
      else seen.pop(); // the next look finds it again
      continue;
    }
    if (!theirs.length) continue;
    const [{ company, n }] = theirs;
    // Nothing in it is for them to do, so it costs nothing of their plan.
    if (receipt && theirs.length === 1) { read.push({ ...entry, n, says: `${unnamed(company)} has your application.` }); continue; }
    const text = `From: ${from}\nDate: ${new Date(letter.at).toUTCString()}\nSubject: ${subject}\n\n${body}`;
    const mail = { id: letter.id, thread: letter.thread, link: letter.link, subject, at: entry.at };
    const { place } = sort(text, { more: { mail } });
    if (place && !place.asks) read.push({ ...entry, n: place.n, says: place.says });
    else asks.push({ ...entry, says: place?.says ?? `${unnamed(company)} wrote to you, and you applied there for more than one job. Which one is it about?`, choices: theirs.map((one) => ({ n: one.n, title: one.title, company: one.company })), text, mail });
  }
  change(root, (then) => ({ away: false, looked: later ? then.looked : began.toISOString(), more: later, seen: [...then.seen, ...seen].slice(-KEEP_SEEN), asks: [...asks, ...then.asks], read: [...mine, ...read.reverse(), ...then.read].slice(0, SHOWN * 5) }));
  return { read: read.length + mine.length, asks: load(root).asks.length };
}

/** A message of mine as a draft in their Gmail, under the email it answers, and `there` when it is in it as it stands now. Null while something is left to fill in, and when it answers nothing that is in their Gmail. */
function draftOf(n, message, kit) {
  if (message?.channel !== 'Email' || /\[[^\]]+\]/.test(message.body)) return null;
  const to = addressFor(message, kit.replies, []) ?? addressFor({}, kit.replies, []);
  const answers = to && kit.replies.find((reply) => reply.mail && !reply.scam && addressIn(reply.from) === to)?.mail;
  if (!answers) return null;
  const input = { to: [to], subject: answers.subject ? `Re: ${answers.subject.replace(/^(?:\s*(?:re|aw|sv|antw)\s*:)+\s*/i, '')}` : message.subject ?? '', body: message.body };
  const mark = idOf(`${input.subject}\n${input.body}`);
  return { n, at: message.at, mark, id: message.gmail?.id ?? null, there: message.gmail?.mark === mark, input: { ...input, replyToMessageId: answers.id } };
}
/** Those that wait to be sent and are not in their drafts yet. */
const draftsOf = (applications, root) => applications.flatMap(({ n, draft }) => {
  const kit = draft && seeKit(n, root);
  const one = kit && draftOf(n, kit.messages?.find(({ at }) => at === draft), kit);
  return one && !one.there ? [one] : [];
});
/** What the page has to know of each email I wrote, while Gmail is on: `there` when it is in their drafts, `coming` when I put it there now, and `open` when a press opens Gmail with the words filled in. */
export function withDrafts(kit, root = getCallbackRoot()) {
  const { on, away } = load(root);
  if (!kit?.messages || !on || away) return kit;
  const placeOf = (one) => (!one ? 'open' : !one.there ? 'coming' : one.id ? 'there' : 'open');
  return { ...kit, messages: kit.messages.map((message) => (message.channel === 'Email' ? { ...message, in_gmail: placeOf(draftOf(kit.n, message, kit)) } : message)) };
}
/** A name for the replies that are not in their drafts yet, or null. Once they connect Gmail again, it is another one. */
export function draftsWait(applications, root = getCallbackRoot()) {
  const { on, away } = load(root);
  const waiting = on && !away ? draftsOf(applications, root) : [];
  return waiting.length ? [on, ...waiting.map(({ mark }) => mark)].join(' ') : null;
}

/** Put what I wrote into their drafts, under the email it answers. They read it there and press Send: nothing here can. */
export async function saveDrafts(root = getCallbackRoot(), step = () => {}, { press = pressTool } = {}) {
  const waiting = load(root).on ? draftsOf(await applicationsNow(root), root) : [];
  if (!waiting.length) return {};
  const use = gmailOf(root, press);
  step('Putting your reply into your Gmail drafts');
  let saved = 0;
  for (const { n, at, mark, id, input: { replyToMessageId, ...input } } of waiting) {
    const [answer] = await (id ? use('update_draft', [{ draftId: id, ...input }]) : use('create_draft', [{ ...input, replyToMessageId }]));
    // Their Gmail does not take drafts from Claude, or this one is gone. The page then opens Gmail with the words filled in.
    const gmail = answer?.id ? { id: answer.id, link: answer.viewUrl ?? null, mark } : { id: null, link: null, mark };
    if (answer?.id) saved += 1;
    saveKit(n, ({ messages = [] }) => ({ messages: messages.map((one) => (one.at === at ? { ...one, gmail } : one)) }), root, { quiet: true });
  }
  return { saved };
}
