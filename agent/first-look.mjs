/**
 * The first search. It starts while the person is still talking, in a folder of its own
 * (data/first-look/), because their rules and their pay are not known yet. Once they agree with the
 * notes, what it found moves into their files, the good jobs are read again by everything they said,
 * and one application is prepared.
 */
import { execFile } from 'node:child_process';
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { loadYaml } from '../engine/lib/yaml-document.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { claudeEnv } from './account.mjs';
import { claudeIsAway, ClaudeLimitError, inParallel, OUT, signedOut } from './claude.mjs';
import { bestEmployers } from './employers.mjs';
import { change, factsOf, loadMeeting, lookFor, placeWords, wantOf, writeSetup } from './first-meeting.mjs';
import { loadPost, loadReads, saveRead } from './job-reads.mjs';
import { loadJobs, viewOf } from './jobs.mjs';
import { loadKit, readJson, readText, writeWhole } from './kits.mjs';
import { findLogos } from './logos.mjs';
import { whileOnline } from './online.mjs';
import { onePerCompanyFirst } from './prepare-best.mjs';
import { choose, oneEach, profileNotes, readPost, waitingJobs, worthAnotherTry } from './read-jobs.mjs';
import { KEEP_OUT } from './refused.mjs';
import { researchCompany } from './research.mjs';
import { WORTH_APPLYING } from './score.mjs';
import { scanList } from './sources.mjs';
import { addWork, limitIn, listWork, NO_LINE, startWorker, workId } from './work.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CODE_ROOT = path.dirname(HERE);
const run = promisify(execFile);

/** Few enough to read in a minute. When they hold too few good ones, I read on to the end of what I chose. */
const READ_FIRST = 16;
const ENOUGH_GOOD = 3;
const READ_AT_ONCE = 8;
const FRESH_DAYS = 30;
/** Read once more, by everything they said, before I judge them. */
const PROMISING = 3.5;
/** Prepared side by side, so a job that disappoints up close costs no time. */
const AT_ONCE = 2;
const TRIES = 2;

const lookDir = (root) => path.join(root, 'data', 'first-look');
const progressFile = (root) => path.join(lookDir(root), 'progress.json');
const progress = (root, changes) => writeWhole(progressFile(root), JSON.stringify({ ...readJson(progressFile(root)), ...changes }, null, 1)); // the app reads it every second
/** Note a stage and when it began, so how long each one took can be read afterwards. */
const stage = (root, name, more = {}) => progress(root, { ...more, stage: name, times: { ...readJson(progressFile(root))?.times, [name]: new Date().toISOString() }, now: [] });
/** What a script of mine prints while it works, as what the page shows: how many boards I checked, and which jobs I am reading at this moment. */
export function hearing(root) {
  const going = new Set();
  return (line) => {
    const [, done, all, seen, mb] = line.match(/^scan: (\d+)\/(\d+) boards, (\d+) jobs, (\d+) MB$/) ?? [];
    if (all) return progress(root, { boards: { done: Number(done), all: Number(all), seen: Number(seen), mb: Number(mb) } });
    const [, begins, company, title] = line.match(/^(?:(reading)|\d+\/\d+ .*?) \| (.+?) \| (.+)$/) ?? [];
    if (!title) return undefined;
    going[begins ? 'add' : 'delete'](JSON.stringify({ company, title }));
    return progress(root, { now: [...going].map((job) => JSON.parse(job)) });
  };
}

/* Where to look */

// The open index holds these systems' boards already. The two the best startups use go first, and India's own come next for India.
const SYSTEMS = ['greenhouse', 'ashby', 'lever', 'workable', 'gem', 'recruitee', 'teamtailor'];
/** I choose 40 of what I find, so with this many from the index I leave its other systems to the full search. Someone on phone data waits and pays for each. */
const ENOUGH_FOUND = 300;
const LOCAL_SYSTEMS = { India: ['keka', 'darwinbox', 'zoho_recruit'], Germany: ['personio'], Austria: ['personio'], Switzerland: ['personio'], Netherlands: ['personio'], Spain: ['personio'] };
const FIRST_EMPLOYERS = 40;

/** Their own search, cut down to what answers in seconds: the best employers for them and the open index. */
export function quickPortals(portals, { country, remote, cities, tracks }) {
  return scanList({ ...portals, max_posting_age_days: FRESH_DAYS, tracked_companies: bestEmployers({ country, remote, cities, tracks, limit: FIRST_EMPLOYERS, quick: true }),
    job_boards: [{ name: 'Open job index', provider: 'stapply', systems: [...SYSTEMS.slice(0, 2), ...(LOCAL_SYSTEMS[country] ?? []), ...SYSTEMS.slice(2)], enough: ENOUGH_FOUND, enabled: true }] }, []);
}

/* Looking */

const pipelineOf = (jobs) => `# Pipeline — Pending URLs\n\n## Pending\n\n${jobs.map((job) => `- [ ] ${job.url} | ${job.company} | ${job.title}${job.place ? ` | ${job.place}` : ''}${job.posted ? ` | posted: ${job.posted}` : ''}`).join('\n')}\n\n## Processed\n`;

/** A search that was stopped begins again, but the pages it got still hold: only what changed since is asked for. */
function clearLook(dir) {
  const all = (folder) => (existsSync(folder) ? readdirSync(folder) : []).map((name) => path.join(folder, name));
  const [data, pages] = [path.join(dir, 'data'), path.join(dir, 'data', 'cache')];
  for (const file of [...all(dir), ...all(data)]) if (file !== data && file !== pages) rmSync(file, { recursive: true, force: true });
}

/** Runs one of my scripts in `dir`. The page shows each thing it prints (`hearing`). */
const runIn = (dir, root) => (name, args, signal) => {
  const env = { ...claudeEnv(process.env, root), CALLBACK_ROOT: dir, CALLBACK_PORTALS: path.join(dir, 'portals.yml'), CALLBACK_SCAN_CONCURRENCY: '40', CALLBACK_SCAN_EACH: '1' };
  const going = run(process.execPath, [...KEEP_OUT, path.join(CODE_ROOT, name), ...args], { cwd: dir, env, maxBuffer: 32e6, signal });
  const heard = hearing(root);
  for (const input of [going.child.stdout, going.child.stderr]) createInterface({ input }).on('line', heard);
  return going;
};

async function lookOnce(want, root, step, { script = runIn(lookDir(root), root), pick = choose, research = researchCompany } = {}) {
  const m = loadMeeting(root);
  const facts = factsOf(m);
  const dir = lookDir(root);
  const list = path.join(dir, 'data', 'pipeline.md');
  // Their name and address are not needed to look, and may not be known yet.
  const setup = wantOf({ ...m, details: { ...m.details, contact: { full_name: 'New here', email: 'none@example.com' }, years: facts.years ?? 0 } });
  const last = readJson(progressFile(root));
  // Stopped on the way, for the same wish: the list, what I chose from it and the posts I read still hold.
  const goesOn = last?.for === want && last.stage !== 'search';
  if (!goesOn) {
    clearLook(dir);
    stage(root, 'search', { for: want });
    step('Going through employers’ own job boards');
    await writeSetup(dir, m, setup.want);
    const portals = path.join(dir, 'portals.yml');
    writeFileSync(portals, JSON.stringify(quickPortals(loadYaml(readFileSync(portals, 'utf8')), facts))); // JSON is YAML
    await whileOnline((signal) => script('engine/scan.mjs', ['--quiet'], signal));
  }

  let picked = goesOn ? last.picked : undefined;
  if (picked === undefined) {
    const found = oneEach(waitingJobs(readText(list)));
    stage(root, 'choose', { found: found.length });
    step(`Choosing the best of ${found.length} openings`);
    const chosen = found.length ? await pick(found, { work: setup.want.tracks.map((track) => track.name).join(', '), place: placeWords(facts), years: facts.years ?? 0, doctorate: facts.doctorate }) : [];
    // The rest stay on the list, for the full search to read.
    writeWhole(list, pipelineOf([...chosen, ...found.filter((job) => !chosen.includes(job))]));
    picked = chosen.length;
    progress(root, { picked });
  }

  const read = async (count) => {
    stage(root, 'read', { chosen: count });
    const reads = loadReads(dir);
    const left = waitingJobs(readText(list)).slice(0, count).filter(({ id }) => !reads.has(id) || worthAnotherTry(reads.get(id))).length;
    step(`Reading ${count} posts`);
    if (left) await script('agent/read-jobs.mjs', ['--picked', '--parallel', String(READ_AT_ONCE), '--limit', String(left)]).catch((err) => { throw limitIn(err); });
    return ranked(dir, facts.years).filter(canBeFirst);
  };
  let top = await read(Math.min(READ_FIRST, picked));
  if (top.length < ENOUGH_GOOD && picked > READ_FIRST) top = await read(picked);

  stage(root, 'research');
  step('Reading about the best employers');
  if (!loadMeeting(root).done) await readAbout(top, dir, { heard: hearing(root), research });
  stage(root, 'found');
}

/**
 * What the web says about an employer needs nothing about the person, so it can be ready before their rules are, or while I read by them.
 * `ranked` puts one job from each employer before any second one. A search that fails is done again when the job is studied.
 */
const readAbout = (top, root, { heard = () => {}, research = researchCompany } = {}) => inParallel(top.slice(0, AT_ONCE + 1), AT_ONCE + 1, async (job) => {
  const about = `| ${job.company} | ${job.title}`;
  heard(`reading ${about}`);
  await research({ company: job.company, title: job.title, url: job.url }, { root }).catch((err) => { if (claudeIsAway(err)) throw err; });
  heard(`1/1 ${about}`);
});

/** Look for what they want. If they change the work or the place meanwhile, look again. `parts` are the things that reach outside this folder, so a test can stand in for them. */
export async function look(step = () => {}, root = getCallbackRoot(), parts = {}) {
  for (;;) {
    const want = lookFor(loadMeeting(root));
    const last = readJson(progressFile(root));
    if (!want || (last?.for === want && !['search', 'choose', 'read', 'research'].includes(last.stage))) return;
    await lookOnce(want, root, step, parts);
  }
}

/* The first job */

/** Good enough to be the first one: it fits, it is on the employer's own page, and nothing in the post speaks against it. */
const canBeFirst = (job) => job.score >= WORTH_APPLYING && job.trust.verdict === 'verified' && !job.quality.aside;

/** Jobs in the order of the app's own list, with how early I picked each one for its employer and its age. One at the level they asked for loses nothing by coming late. */
function ranked(root, years) {
  const order = waitingJobs(readText(path.join(root, 'data', 'pipeline.md'))).map((job) => job.id);
  const place = (job) => { const at = Math.min(...job.ids.map((id) => order.indexOf(id)).filter((i) => i >= 0)); return Number.isFinite(at) ? at / order.length : 1; };
  const worth = (job) => job.quality.order - (job.quality.level ? 0 : 0.5 * place(job));
  return onePerCompanyFirst(loadJobs(root, { years: years ?? 0 }).filter((job) => ['best', 'stretch', 'weak'].includes(viewOf(job)) && job.score !== null).sort((a, b) => worth(b) - worth(a)));
}

/** Everything the first look found becomes theirs. */
function carry(root) {
  const from = path.join(lookDir(root), 'data');
  if (!existsSync(from)) return;
  const empty = !waitingJobs(readText(path.join(root, 'data', 'pipeline.md'))).length;
  for (const name of readdirSync(from)) {
    if (name === 'agent-runs.jsonl') continue; // how long each call took, already counted there
    cpSync(path.join(from, name), path.join(root, 'data', name), { recursive: true, force: name === 'pipeline.md' && empty });
  }
}

/** Read the promising ones again, now that their limits and pay are known. */
async function readAgain(root, step) {
  const notes = profileNotes(root);
  if (notes === profileNotes(lookDir(root))) return;
  const { again } = readJson(progressFile(root)).times;
  const jobs = [...loadReads(root).values()].filter((read) => read.state === 'read' && read.score >= PROMISING && !(read.at > again)); // later than that, I have read it again already
  step(`Reading ${jobs.length} good ones again with your rules`);
  const heard = hearing(root);
  await inParallel(jobs, READ_AT_ONCE, async (job) => {
    heard(`reading | ${job.company} | ${job.title}`);
    try {
      saveRead({ ...job, at: new Date().toISOString(), ...(await readPost(job, loadPost(job.id, root), { notes })) }, root);
    } catch (err) {
      if (claudeIsAway(err)) throw err; // any other failure leaves the first reading in place
    }
    heard(`1/1 | ${job.company} | ${job.title}`);
  });
}

const workFor = (job, root) => listWork(root).find((item) => item.id === workId('prepare', job.id));

/** Wait until one of these has its CV. Returns it, or null when none was worth applying to. */
async function firstReady(jobs, root, { wait = 1_500 } = {}) {
  for (const job of jobs) addWork({ kind: 'prepare', subject: job.id, label: `${job.company}: application`, input: { auto: true } }, root);
  for (;;) {
    const items = jobs.map((job) => ({ job, item: workFor(job, root) }));
    const now = loadJobs(root);
    for (const { job } of items) {
      const kit = kitOf(now.find((entry) => entry.ids.includes(job.id)), root);
      if (kit?.cv && kit.evaluation.score >= WORTH_APPLYING) return job;
    }
    const limit = items.find(({ item }) => item?.status === 'waiting')?.item;
    if (limit) throw limit.error === OUT ? signedOut() : new ClaudeLimitError(`resets ${limit.resets ?? 'later'}`);
    if (items.every(({ item }) => !item || ['done', 'failed'].includes(item.status))) return null;
    await new Promise((resolve) => { setTimeout(resolve, wait); });
  }
}
const kitOf = (job, root) => (job?.tracked?.report ? loadKit(job.tracked.report, root) : null);

/** What to show them. A good job whose papers I could not finish is still a good job, and never one that was not good enough. */
export function firstOf(ready, tried, root, years) {
  const unfinished = ready ? null : tried.find((job) => workFor(job, root)?.status === 'failed');
  const job = ready ?? unfinished ?? tried[0] ?? loadJobs(root, { years: years ?? 0 }).find((entry) => ['best', 'stretch', 'weak'].includes(viewOf(entry)));
  return { id: job?.id ?? null, ready: Boolean(ready), ...(unfinished && { unfinished: true }) };
}

/** Get one application ready, then start the full search whatever happened. */
export async function firstJob(step = () => {}, root = getCallbackRoot()) {
  try {
    await look(step, root);
    const { years } = factsOf(loadMeeting(root));
    if (!readJson(progressFile(root))?.carried) {
      carry(root);
      stage(root, 'again', { carried: true });
      rmSync(path.join(lookDir(root), 'data'), { recursive: true, force: true }); // theirs now, and the pages it kept are big
    }
    // Their logos, for the page that shows them. A job without one shows its initial.
    // Reading about the employers goes on while the best jobs are studied: each study waits only for its own.
    readAbout(ranked(root, years).filter(canBeFirst), root).catch((err) => console.error('research:', err));
    await Promise.all([readAgain(root, step), findLogos(root).catch((err) => console.error('logos:', err))]);
    const good = ranked(root, years).filter((job) => canBeFirst(job) && loadPost(job.id, root));
    stage(root, 'prepare', { good: good.length });
    step('Getting the best one ready');
    let ready = null;
    for (let i = 0; i < TRIES && !ready; i += 1) {
      const next = good.slice(i * AT_ONCE, (i + 1) * AT_ONCE);
      if (!next.length) break;
      ready = await firstReady(next, root);
    }
    await change(() => ({ first: firstOf(ready, good.slice(0, TRIES * AT_ONCE), root, years) }), root);
    stage(root, 'ready');
  } catch (err) {
    if (claudeIsAway(err)) throw err; // tried again when Claude is back
    followOn(root);
    throw err;
  }
  followOn(root);
}

function followOn(root) {
  addWork({ kind: 'find', subject: 'all', input: { auto: true } }, root);
  startWorker(root);
}

/* What the app shows */

/** How far I am, in true numbers, and the job once there is one. */
export function viewLook(root = getCallbackRoot()) {
  const now = readJson(progressFile(root));
  const items = listWork(root).filter((item) => item.kind === 'look' || item.kind === 'first').sort((a, b) => b.addedAt.localeCompare(a.addedAt));
  const stopped = items[0]?.status === 'running' && items[0].step === NO_LINE ? { limit: true, message: `${NO_LINE}. I go on by myself when it is back.` }
    : items[0] && ['failed', 'waiting'].includes(items[0].status) ? { limit: items[0].status === 'waiting', message: items[0].status === 'waiting' ? `${items[0].error ?? 'Your Claude account is used up.'} I go on by myself when it is back.` : items[0].error } : null;
  const preparing = listWork(root).filter((item) => item.kind === 'prepare' && item.status === 'running').map(({ label, step }) => ({ company: label.replace(/: application$/, ''), step }));
  if (!now) return { stage: items.length ? 'search' : null, best: [], found: 0, chosen: 0, read: 0, good: 0, boards: null, now: null, quiet: 0, preparing, stopped };
  const good = ranked(now.carried ? root : lookDir(root)).filter(canBeFirst);
  // Counted after the good ones: another post can come in between.
  const read = [...loadReads(now.carried ? root : lookDir(root)).values()].filter(({ state }) => state === 'read').length;
  const best = good.slice(0, 3).map(({ company, title }) => ({ company, title }));
  return { stage: now.stage, best, found: now.found ?? 0, chosen: now.chosen ?? 0, read, good: good.length, boards: now.boards ?? null, now: now.now?.at(-1) ?? null, quiet: Math.round((Date.now() - statSync(progressFile(root)).mtimeMs) / 1000), preparing, stopped };
}
