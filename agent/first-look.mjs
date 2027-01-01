/**
 * The first search. It starts while the person is still talking, in a folder of its own (data/first-look/), because their rules and their pay are not known yet. Once they agree with
 * the notes, what it found moves into their files, the good jobs are read again by everything they said, and one application is prepared.
 */
import { appendFileSync, cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { atsVendorOf } from '../engine/ats-vendor.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { loadYaml } from '../engine/lib/yaml-document.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { buildLocationFilter } from '../engine/scan.mjs';
import { claudeEnv } from './account.mjs';
import { addJob } from './add.mjs';
import { searchSettings } from './boards.mjs';
import { awayIn, claudeIsAway, inParallel } from './claude.mjs';
import { CALLS } from './claude-calls.mjs';
import { bestEmployers } from './employers.mjs';
import { companyKey, whoHires } from './companies.mjs';
import { factsLine, LINE, saveCorrection } from './corrections.mjs';
import { change, factsOf, loadMeeting, lookFor, placeWords, wantOf, writeSetup } from './first-meeting.mjs';
import { traitsOf } from './habits.mjs';
import { loadPost, loadReads, saveRead } from './job-reads.mjs';
import { cityName, loadJobs, STRETCH_YEARS_OVER, viewOf } from './jobs.mjs';
import { comesClose, loadKit, readJson, readText, writeWhole } from './kits.mjs';
import { findLogos } from './logos.mjs';
import { whileOnline } from './online.mjs';
import { readProfile, wherePerson } from './person.mjs';
import { onePerCompanyFirst } from './prepare-best.mjs';
import { A_LOOK, bestToRead, changedBy, choose, FEW_YEARS, jobReader, nearThem, oneEach, profileNotes, readPost, unreadJobs, waitingJobs, worthAnotherTry } from './read-jobs.mjs';
import { KEEP_OUT, refusesSoftware } from '../engine/lib/refused.mjs';
import { researchCompany } from './research.mjs';
import { levelOf, trackOf } from './rounds.mjs';
import { run } from './run.mjs';
import { NEAR_MISS, WORTH_APPLYING } from './score.mjs';
import { scanList } from './sources.mjs';
import { plus } from './timeline.mjs';
import { named } from './why-here.mjs';
import { followPlaces, lookingFor, passedOver } from './wishes.mjs';
import { addWork, limitIn, listWork, removeWork, startWorker, workId } from './work.mjs';
import { waitWords } from '../web/src/lib/when-back.mjs';
import { placeName, yearsAsked } from '../web/src/lib/you/start.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CODE_ROOT = path.dirname(HERE);

/** Few enough to read in a minute. When they hold too few good ones, I read on to the end of what I chose. */
const READ_FIRST = 16;
const ENOUGH_GOOD = 3;
/** So many are chosen for somebody new to the work, and no more of them are read than for others: a third ask for years that nobody new has. */
const FOR_NEW = 60;
const READ_AT_ONCE = 8;
const FRESH_DAYS = 30;
/** Read once more, by everything they said, before I judge them. */
const PROMISING = 3.5;
/** At most so many jobs of the employers they named are read beside the ones I chose. */
const OF_NAMED = 3;
/** So many are prepared, one after another, before I show the one that came closest. */
const TRIES = 4;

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

// The open index holds these systems' boards already. The two the best startups use go first, and India's own come next for India.
const SYSTEMS = ['greenhouse', 'ashby', 'lever', 'workable', 'gem', 'recruitee', 'teamtailor'];
/** I choose 40 of what I find, so with this many from the index I leave its other systems to the full search. Someone on phone data waits and pays for each. */
const ENOUGH_FOUND = 300;
const LOCAL_SYSTEMS = { India: ['keka', 'zoho_recruit'], Germany: ['personio'], Austria: ['personio'], Switzerland: ['personio'], Netherlands: ['personio'], Spain: ['personio'] };
const FIRST_EMPLOYERS = 40;
/** On a day without the index. */
const MORE_EMPLOYERS = 200;
/** One list with most of the jobs of a first search on it. When it is down, what I found is not all there is. */
const INDEX = 'Open job index';

/** Their own search, cut down to what answers in seconds: the best employers for them and the open index. */
export function quickPortals(portals, { country, remote, cities, tracks }, employers = FIRST_EMPLOYERS) {
  return scanList({ ...portals, max_posting_age_days: FRESH_DAYS, tracked_companies: bestEmployers({ country, remote, cities, tracks, limit: employers, quick: true }),
    job_boards: [{ name: INDEX, provider: 'stapply', systems: [...SYSTEMS.slice(0, 2), ...(LOCAL_SYSTEMS[country] ?? []), ...SYSTEMS.slice(2)], enough: ENOUGH_FOUND, enabled: true }] }, []);
}

const pipelineOf = (jobs) => `# Pipeline — Pending URLs\n\n## Pending\n\n${jobs.map((job) => `- [ ] ${job.url} | ${job.company} | ${job.title}${job.place ? ` | ${job.place}` : ''}${job.posted ? ` | posted: ${job.posted}` : ''}`).join('\n')}\n\n## Processed\n`;

const asSaid = ({ ask, words }) => (ask ? `Asked "${ask}" they said "${words}"` : `In their own words: "${words}"`);
/** The work they want, with all they said of it in the first meeting. Later searches read the same in their notes. */
export const wishesFor = (tracks, { wish, told }) => [tracks.map((track) => track.name).join(', '), ...[wish, told.wish, told.more, told.level, told.break, told.size, told.trade].flat().map(asSaid), ...told.drains.map(({ words }) => `Work they want less of: "${words}"`)].join('\n');

/** A search that was stopped begins again, but the pages and the posts it got still hold: only what changed since is asked for. */
function clearLook(dir) {
  const all = (folder) => (existsSync(folder) ? readdirSync(folder) : []).map((name) => path.join(folder, name));
  const stay = ['data', 'data/cache', 'data/job-posts'].map((name) => path.join(dir, name));
  for (const file of [...all(dir), ...all(stay[0])]) if (!stay.includes(file)) rmSync(file, { recursive: true, force: true, maxRetries: 5 });
}

/** From here up a place cannot fit much better, whatever other place they name. */
const PLACE_FITS = 4;
/** What I read for the wish before this one and need not read again: the same work, in a place that was right already and that they did not take back. The list alone does not say so: "remote in India" also lists an office in Pune. */
function stillHolds(last, want, dir) {
  if (!last) return [];
  const [[work, , cities], [now, remote, named]] = [last.for, want].map((wish) => JSON.parse(wish));
  if (!isDeepStrictEqual(work, now)) return [];
  const [gone, wanted] = [cities.filter((city) => !named.includes(city)), named].map((list) => list.map(cityName));
  const isIn = (list, city) => list.some((name) => cityName(city)?.includes(name));
  return [...loadReads(dir).values()].filter(({ state, read }) => state === 'read' && read?.fit?.place >= PLACE_FITS && (read.workplace === 'remote' ? remote : !isIn(gone, read.city) || isIn(wanted, read.city)));
}

/** Runs one of my scripts in `dir`. The page shows each thing it prints (`hearing`). */
const runIn = (dir, root) => (name, args, signal) => {
  const env = { ...claudeEnv(process.env, root), CALLBACK_ROOT: dir, CALLBACK_PORTALS: path.join(dir, 'portals.yml'), CALLBACK_SCAN_CONCURRENCY: '40', CALLBACK_SCAN_EACH: '1' };
  const going = run(process.execPath, [...KEEP_OUT, path.join(CODE_ROOT, name), ...args], { cwd: dir, env, maxBuffer: 32e6, signal });
  const heard = hearing(root);
  for (const input of [going.child.stdout, going.child.stderr]) createInterface({ input }).on('line', heard);
  return going;
};

/** The job they came with is read before I look for others, so it is the first one I know. That I cannot read it is said on the page, and stops nothing. */
async function readTheirs(root, step, add = addJob) {
  const { door } = loadMeeting(root);
  const dir = lookDir(root);
  if (door?.kind !== 'job' || door.problem || loadReads(dir).has(door.job)) return;
  let read = { job: null, problem: null };
  try {
    const { job } = await add({ url: door.url, text: door.text }, { root: dir, step });
    const { title, company } = loadReads(dir).get(job) ?? {};
    read = { ...read, job, name: [title, company].filter(Boolean).join(' at ') };
  } catch (err) {
    if (claudeIsAway(err)) throw err;
    read.problem = err.message;
  }
  // They may have given me another one meanwhile.
  await change((m) => (m.door?.url === door.url && m.door.text === door.text ? { door: { ...m.door, ...read } } : null), root);
}
const wantedIn = ({ posts = {} }) => { const wanted = new Set(Object.values(posts).flatMap((post) => (post?.want ? post.ids ?? [] : []))); return ({ ids }) => ids.some((id) => wanted.has(id)); };
/** Of the jobs that are good enough, the ones they said yes to on the last page come first. */
export const wantedFirst = (good, meeting) => { const wanted = wantedIn(meeting); return good.toSorted((a, b) => Number(wanted(b)) - Number(wanted(a))); };

/** The systems that want an account before they show a form, as in web/src/lib/apply/unsupported-ats.mjs. */
const ACCOUNT_FIRST = new Set(['workday', 'icims', 'ultipro']);
const formIsClosed = ({ url }) => ACCOUNT_FIRST.has(atsVendorOf(url)) || Boolean(refusesSoftware(url));
/** About equally good, on the scale of 5. */
const NEAR = 0.3;
/** The order I prepare them in. When the form of the best one is closed to me, one that is about as good and has a form I can fill goes first: then the first job ends with a filled-in form. Never one that is clearly weaker. */
export function firstToTry(good, meeting) {
  const [wanted, order] = [wantedIn(meeting), wantedFirst(good, meeting)];
  const [top] = order;
  if (!top || !formIsClosed(top)) return order;
  const near = (a, b) => Math.round((a - b) * 10) / 10 <= NEAR;
  const open = order.find((job) => !formIsClosed(job) && viewOf(job) === viewOf(top) && wanted(job) === wanted(top) && near(top.score, job.score) && near(top.quality.order, job.quality.order));
  return open ? [open, ...order.filter((job) => job !== open)] : order;
}
const theirsIn = (jobs, { door }) => (door?.job ? jobs.find(({ ids }) => ids.includes(door.job)) : undefined);

async function lookOnce(want, root, step, { script = runIn(lookDir(root), root), pick = choose, research = researchCompany, add } = {}) {
  const m = loadMeeting(root);
  const facts = factsOf(m);
  const dir = lookDir(root);
  const list = path.join(dir, 'data', 'pipeline.md');
  /** They changed the work or the place since. What is left of this look would be for the old wish. */
  const moved = () => lookFor(loadMeeting(root)) !== want;
  // Their name and address are not needed to look, and may not be known yet.
  const setup = wantOf({ ...m, details: { ...m.details, contact: { full_name: 'New here', email: 'none@example.com' }, years: facts.years ?? 0 } });
  const last = readJson(progressFile(root));
  // Stopped on the way, for the same wish: the list, what I chose from it and the posts I read still hold.
  const goesOn = last?.for === want && last.stage !== 'search';
  const kept = goesOn ? [] : stillHolds(last, want, dir);
  if (!goesOn) {
    clearLook(dir);
    stage(root, 'search', { for: want, again: false });
    step('Going through employers’ own job boards');
    await writeSetup(dir, m, setup.want);
    await readTheirs(root, step, add);
    const portals = path.join(dir, 'portals.yml');
    const wanted = loadYaml(readFileSync(portals, 'utf8'));
    /** @returns {Promise<boolean>} whether the index was missed */
    const scan = async (employers) => {
      writeFileSync(portals, JSON.stringify(quickPortals(wanted, { ...facts, country: facts.base }, employers))); // JSON is YAML
      const done = await whileOnline((signal) => script('engine/scan.mjs', ['--quiet'], signal));
      return Boolean(done?.stdout.includes(`✗ ${INDEX}: `)); // with --json one silent board would end the whole look
    };
    // The second time asks the index once more too. The boards I read a minute ago come from my own copy.
    const missed = (await scan()) && !moved() && (await scan(MORE_EMPLOYERS));
    progress(root, { missed });
    if (moved()) return;
  }

  let picked = goesOn ? last.picked : undefined;
  if (picked === undefined) {
    const waiting = waitingJobs(readText(list));
    const where = { place: placeWords(facts), cities: facts.cities, cv: readText(path.join(dir, 'cv.md')) };
    const found = oneEach(waiting, nearThem(where));
    // One that is no longer on the list is in a place they do not want now.
    for (const read of kept) if (waiting.some(({ id }) => id === read.id)) saveRead(read, dir);
    stage(root, 'choose', { found: found.length });
    step(`Choosing the best of ${found.length} ${found.length === 1 ? 'job' : 'jobs'}`);
    const said = factsOf(loadMeeting(root)); // what they said while I searched counts too
    const chosen = found.length ? await pick(found, { work: wishesFor(setup.want.tracks, said), wanted: said.told.companies.map(({ words }) => `"${words}"`).join('\n'), avoid: said.rules.join('\n'), ...where, working: setup.want.working, years: facts.years, doctorate: facts.doctorate }, { limit: (facts.years ?? FEW_YEARS) < FEW_YEARS ? FOR_NEW : A_LOOK }) : [];
    if (moved()) return;
    // The rest stay on the list, for the full search to read, with the copies in other cities: a scan never finds one again that it has seen.
    writeWhole(list, pipelineOf([...chosen, ...waiting.filter((job) => !chosen.includes(job))]));
    picked = chosen.length;
    progress(root, { picked });
  }

  const read = async (count) => {
    const reads = loadReads(dir);
    const jobs = waitingJobs(readText(list)).slice(0, picked);
    const leftOf = (some) => some.filter(({ id }) => !reads.has(id) || worthAnotherTry(reads.get(id))).length;
    const [left, spare] = [leftOf(jobs.slice(0, count)), leftOf(jobs.slice(count))];
    // Some that I read for the wish before this one can stand further down the list, and the page counts those too.
    stage(root, 'read', { chosen: Math.max(count, left + [...reads.values()].filter(({ state }) => state === 'read').length) });
    step(`Reading ${count} ${count === 1 ? 'post' : 'posts'}`);
    if (left) await script('agent/read-jobs.mjs', ['--picked', ...(facts.years === null ? [] : ['--by-years']), '--parallel', String(READ_AT_ONCE), '--spare', String(spare), '--limit', String(left)]).catch((err) => { throw limitIn(err); });
    return ranked(dir, facts.years).filter(canBeFirst);
  };
  let top = await read(Math.min(READ_FIRST, picked));
  if (moved()) return;
  if (top.length < ENOUGH_GOOD && picked > READ_FIRST) top = await read(Math.min(A_LOOK, picked));

  stage(root, 'research');
  step('Reading about the employer of the best one');
  const now = loadMeeting(root);
  if (!now.done) await readAbout(theirsIn(loadJobs(dir), now) ?? firstToTry(top, now)[0], dir, { heard: hearing(root), research });
  stage(root, 'found');
}

/** What the web says about an employer needs nothing about the person, so it can be ready before their rules are. Only for the job I prepare first. A search that fails is done again when the job is studied. */
async function readAbout(job, root, { heard = () => {}, research = researchCompany } = {}) {
  if (!job) return;
  const about = `| ${job.company} | ${job.title}`;
  heard(`reading ${about}`);
  await research({ company: job.company, title: job.title, url: job.url }, { root }).catch((err) => { if (claudeIsAway(err)) throw err; });
  heard(`1/1 ${about}`);
}

/** Look for what they want. If they change the work or the place meanwhile, look again. `parts` are the things that reach outside this folder, so a test can stand in for them. */
export async function look(step = () => {}, root = getCallbackRoot(), parts = {}) {
  for (;;) {
    const want = lookFor(loadMeeting(root));
    const last = readJson(progressFile(root));
    if (!want || (last?.for === want && !['search', 'choose', 'read', 'research'].includes(last.stage))) return;
    await lookOnce(want, root, step, parts);
  }
}

/** Good enough to be the first one: it fits, it is on the employer's own page, and nothing in the post speaks against it. */
const canBeFirst = (job) => job.score >= WORTH_APPLYING && job.trust.verdict === 'verified' && !job.quality.aside;
/** As good, but I could not confirm the employer yet. They come last: for somebody new to the work they can be all there is. */
const isUnsure = (job) => job.score >= WORTH_APPLYING && job.trust.verdict === 'check' && !job.quality.aside;
/** A little under my line, and a close study can find that it fits. */
const isNear = (job) => job.score >= NEAR_MISS && job.score < WORTH_APPLYING && job.trust.verdict === 'verified' && !job.quality.aside;

/** Jobs in the order of the app's own list, with how early I picked each one for its employer and its age. One at the level they asked for loses nothing by coming late. */
function ranked(root, years) {
  const order = waitingJobs(readText(path.join(root, 'data', 'pipeline.md'))).map((job) => job.id);
  const place = (job) => { const at = Math.min(...job.ids.map((id) => order.indexOf(id)).filter((i) => i >= 0)); return Number.isFinite(at) ? at / order.length : 1; };
  const worth = (job) => job.quality.order - (job.quality.level ? 0 : 0.5 * place(job));
  return onePerCompanyFirst(loadJobs(root, { years }).filter((job) => ['best', 'stretch', 'weak'].includes(viewOf(job)) && job.score !== null).sort((a, b) => worth(b) - worth(a)));
}

/** Everything the first look found becomes theirs. */
export function carry(root) {
  const from = path.join(lookDir(root), 'data');
  if (!existsSync(from)) return;
  const pasted = path.join(lookDir(root), 'jds');
  if (existsSync(pasted)) cpSync(pasted, path.join(root, 'jds'), { recursive: true, force: false });
  const empty = !waitingJobs(readText(path.join(root, 'data', 'pipeline.md'))).length;
  for (const name of readdirSync(from)) {
    if (name === CALLS) appendFileSync(path.join(root, 'data', name), readText(path.join(from, name)));
    else cpSync(path.join(from, name), path.join(root, 'data', name), { recursive: true, force: name === 'pipeline.md' && empty });
  }
}

/* Real jobs on the last page: one tap on a post says more than one more question. */

const POSTS = 5;
/** Fewer than this say nothing about what they like. */
const ENOUGH_POSTS = 3;
/** What two jobs can differ in, and when I know already what they want there. */
const DIFFER = [
  { by: ({ read }) => read.employer_type, known: ({ told }) => told.size.length || told.companies.length },
  { by: ({ title }, { years }) => levelOf(title, years ?? 3), known: ({ told }) => told.level.length },
  { by: ({ title }) => trackOf(title), known: ({ tracks, titles, own }) => tracks.length + titles.length + (own ? 1 : 0) < 2 },
  { by: ({ read, city }) => (read.workplace === 'remote' ? 'remote' : city), known: ({ from, cities }) => from.length + cities.length < 2 },
];
/** The few jobs that are least alike in what they have not told me. Of two with as much new in them, the better one. */
export function unlike(jobs, facts) {
  const open = DIFFER.filter(({ known }) => !known(facts));
  const marks = (job) => (open.length ? open : DIFFER).map(({ by }, i) => `${i} ${by(job, facts)}`);
  const [left, seen, picked] = [[...jobs], new Set(), []];
  while (left.length && picked.length < POSTS) {
    const news = left.map((job) => marks(job).filter((mark) => !seen.has(mark)).length);
    const [job] = left.splice(news.indexOf(Math.max(...news)), 1);
    for (const mark of marks(job)) seen.add(mark);
    picked.push(job);
  }
  return picked;
}

const capital = (words) => words[0].toUpperCase() + words.slice(1);
/** What may put them off, in their voice, from what is true of this job: one of each sort, then the work, and the company itself last. */
export function reasonsAgainst(job, years = null) {
  const traits = [...new Map(traitsOf(job).toReversed().map((trait) => [trait.id.split('-')[0], trait])).values()].toReversed(); // of "5 days", "4 or more" and "3 or more", the first
  const words = ({ said, company }) => (company ? 'Not this company' : said.startsWith('with ') ? capital(said.slice(5)) : said.startsWith('in ') ? `Not ${said}` : `No ${said.slice(3)}`);
  // Most employers are product companies, so a no to all of them is never what one job tells me.
  const own = (theirs) => traits.filter(({ id, company }) => id !== 'product_company' && Boolean(company) === theirs).map(words);
  const asks = job.read.min_years ?? null;
  const level = years === null || asks === null ? null : years - asks >= 2 ? 'Too junior for me' : asks > years ? 'Too senior for me' : null;
  return [...(level ? [level] : []), ...own(false), 'Not this kind of work', ...own(true)].slice(0, 3);
}
/** One post, as the page and the meeting keep it. A title that gives orders to an AI is no words for their notes. */
function rowOf(job, theirYears = null) {
  const kind = /^(?:other|unclear)$/.test(job.read.employer_type) ? '' : job.read.employer_type.replaceAll('_', ' ').replace(/^ai /, 'AI ');
  const years = job.read.min_years && yearsAsked(job.read);
  return { id: job.id, ids: job.ids, url: job.url, urls: job.listings, own: job.own, company: job.company, title: job.title, about: [job.place, kind, years].filter(Boolean).join(', '), reasons: reasonsAgainst(job, theirYears), words: factsLine([`${job.title} at ${whoHires(job.company)}`, kind, job.place].filter(Boolean), ', ').replaceAll('"', "'") };
}
const canShow = (job) => job.read && job.trust.verdict === 'verified';
/** The posts for the last page, with what they said of them. None that asks for far more years than they have, none while there are too few, and none once the meeting is over. */
function postsFor(m, jobs) {
  if (!m?.answers || m.done) return [];
  const said = m.posts ?? {};
  const facts = factsOf(m);
  const inReach = ({ read }) => facts.years === null || (read.min_years ?? 0) <= facts.years + STRETCH_YEARS_OVER;
  const rows = [...Object.values(said), ...unlike(jobs.filter((job) => canShow(job) && inReach(job) && !Object.values(said).some(({ ids }) => ids.some((id) => job.ids.includes(id)))), facts).map((job) => rowOf(job, facts.years))].slice(0, POSTS);
  return rows.length < ENOUGH_POSTS ? [] : rows.map(({ id, url, company, title, about, reasons, want = null, why = '' }) => ({ id, url, company, title, about, reasons, want, why }));
}
/** "I want this", "Not for me" with the reason, or neither any more. It stays with the meeting until they agree to all of it. */
export async function sayPost({ id, want = null, why = '' }, root = getCallbackRoot()) {
  const job = loadMeeting(root).posts?.[id] ?? ranked(lookDir(root)).filter((one) => canShow(one) && one.ids.includes(id)).map((one) => rowOf(one))[0];
  if (!job) throw new Error('I do not have that job any more. The next ones are on your list when we are done here.');
  await change((m) => ({ posts: { ...m.posts, [id]: want === null ? undefined : { ...job, want, why: want ? '' : why.replace(/\s+/g, ' ').trim().slice(0, LINE), on: localToday() } } }), root);
}
/** A no on the last page is kept as one on the list of jobs is, with its reason, so I read the next posts by it. */
export async function keepPasses(root) {
  const { setInboxSkip } = await import('../web/src/lib/core/inbox-skip.mjs');
  for (const { want, why, ids, url, urls, own, title, company } of Object.values(loadMeeting(root).posts ?? {})) {
    if (want) continue;
    await setInboxSkip(path.join(root, 'data', 'pipeline.md'), urls, true);
    if (why && companyKey(company)) saveCorrection({ kind: 'no', line: why, company, job: { ids, url, title, own } }, root);
  }
}

/** What their notes say about the job they want. Their name, their pay and their CV are left out: the first two change no reading, because code compares the pay, and the best job is studied with all of their CV. */
const wishesIn = (notes) => notes.split('\n## Their CV\n')[0].split('\n').filter((line) => /[\p{L}\d]/u.test(line) && !/^#|\[private\]/.test(line));

/** What they said since, one line for each. @param {string} before their notes when I read the posts @param {string} now */
export const saidSince = (before, now) => { const known = new Set(wishesIn(before)); return [...new Set(wishesIn(now))].filter((line) => !known.has(line)); };

/** Read the promising ones again that their limits, or anything else they said since, can change. */
async function readAgain(root, step) {
  const notes = profileNotes(root);
  const { again } = readJson(progressFile(root)).times;
  const promising = [...loadReads(root).values()].filter((read) => read.state === 'read' && read.score >= PROMISING && !(read.at > again)); // later than that, I have read it again already
  const jobs = await changedBy(promising, saidSince(profileNotes(lookDir(root)), notes), root);
  if (!jobs.length) return;
  step(`Reading ${jobs.length} good ${jobs.length === 1 ? 'one' : 'ones'} again with your limits`);
  const heard = hearing(root);
  await inParallel(jobs, READ_AT_ONCE, async (job) => {
    heard(`reading | ${job.company} | ${job.title}`);
    try {
      const made = await readPost(job, loadPost(job.id, root), { notes });
      const entry = loadReads(root).get(job.id); // they can have said something about it while I read
      if (entry?.state === 'read') saveRead({ ...entry, ...made, at: new Date().toISOString() }, root);
    } catch (err) {
      if (claudeIsAway(err)) throw err; // any other failure leaves the first reading in place
    }
    heard(`1/1 | ${job.company} | ${job.title}`);
  });
}

/** Most people name the employer of their dreams when my choice is made already. Its best jobs are read too, before I say which one is the best. */
async function readNamed(root, isNamed, read = (job) => jobReader(root)(job)) {
  const jobs = await bestToRead({ waiting: unreadJobs(root).filter(isNamed) }, OF_NAMED);
  const heard = hearing(root);
  await Promise.all(jobs.map(async (job) => {
    heard(`reading | ${job.company} | ${job.title}`);
    await read(job).catch((err) => { if (claudeIsAway(err)) throw err; console.error('named:', err); });
    heard(`1/1 | ${job.company} | ${job.title}`);
  }));
}

const workFor = (job, root) => listWork(root).find((item) => item.id === workId('prepare', job.id));

/** Worth a try, in my own words about it, and nothing speaks against the employer: it is only no clear yes. */
const isMaybe = (job, root) => workFor(job, root)?.result?.stopped === 'ask';

/**
 * Prepare these one after another: the next only when the one before it was not worth applying to, or broke off. `theirs`: they asked for it, so what I think of it stops nothing.
 * One they said yes to (`wanted`) needs only a "worth a try" from me. When all are looked at and none was a clear yes, one of those is still better than nothing, and so is the one that comes closest (`closest`): somebody new to the work can have no clear yes at all.
 * `ahead` begins with the next one what costs little and takes long. Returns the first that has its CV, or null, at once when something is missing that every CV needs from them.
 */
export async function firstReady(jobs, root, { wait = 1_500, theirs = false, wanted = () => false, closest = false, ahead = () => {} } = {}) {
  for (const [i, job] of jobs.entries()) {
    addWork({ kind: 'prepare', subject: job.id, label: `${job.company}: application`, input: theirs ? null : { auto: true, pressed: true, ...(wanted(job) && { wanted: true }), ...(job.trust.verdict === 'check' && { unsure: true }), ...(closest && { closest }) } }, root);
    ahead(jobs[i + 1]);
    for (;;) {
      const item = workFor(job, root);
      const kit = kitOf(loadJobs(root).find((entry) => entry.ids.includes(job.id)), root);
      if (kit?.cv && (theirs || closest || kit.evaluation.score >= WORTH_APPLYING)) return job;
      if (item?.status === 'waiting') throw awayIn(item.error);
      if (item?.status === 'failed' && item.theirs) return null;
      if (!item || ['done', 'failed'].includes(item.status)) break;
      await new Promise((resolve) => { setTimeout(resolve, wait); });
    }
  }
  const maybe = jobs.find((job) => isMaybe(job, root) && !wanted(job));
  if (maybe) return firstReady([maybe], root, { wait, wanted: () => true });
  const close = closest ? [] : jobs.map((job) => [job, kitOf(loadJobs(root).find((entry) => entry.ids.includes(job.id)), root)]).filter(([, kit]) => kit && comesClose(kit)).sort(([, a], [, b]) => b.evaluation.score - a.evaluation.score);
  return close.length ? firstReady([close[0][0]], root, { wait, closest: true }) : null;
}
const kitOf = (job, root) => (job?.tracked?.report ? loadKit(job.tracked.report, root) : null);

/** What to show them. A good job whose papers I could not finish is still a good job, and never one that was not good enough. */
export function firstOf(ready, tried, root, years) {
  const unfinished = ready ? null : tried.find((job) => workFor(job, root)?.status === 'failed');
  const job = ready ?? unfinished ?? tried.find((one) => isMaybe(one, root)) ?? tried[0] ?? loadJobs(root, { years }).find((entry) => ['best', 'stretch', 'weak'].includes(viewOf(entry)));
  return { id: job?.id ?? null, ready: Boolean(ready), ...(unfinished && { unfinished: true }) };
}

/** What I may prepare first, in this order: one for each employer, because two read as unsure. Nothing without its post. `again`: after the full search, so only what I have not studied yet, and the ones that come close when none of it fits. */
export function toTry(root, years, again = false) {
  const jobs = ranked(root, years).filter((job) => loadPost(job.id, root) && !(again && job.tracked));
  const fits = [canBeFirst, isUnsure].flatMap((which) => firstToTry(jobs.filter(which), loadMeeting(root)));
  const best = fits.length || !again ? fits : jobs.filter(isNear);
  return best.filter(({ company }, i) => best.findIndex((job) => job.company === company) === i);
}

/** Get one application ready, then start the full search whatever happened. `parts.again`: that search is through, and the first one had nothing that fits (the rule `first` in follows.mjs). So I get one ready from what it found, and look no further. Their "Try again" after that goes the same way. */
export async function firstJob(step = () => {}, root = getCallbackRoot(), parts = {}) {
  parts = { ...parts, again: parts.again || readJson(progressFile(root))?.again };
  try {
    if (parts.again) {
      await change(() => ({ first: null }), root); // the page shows again how far I am
      stage(root, 'again', { again: true });
    } else await look(step, root, parts);
    for (const { id, kind, status } of listWork(root)) if (kind === 'look' && status === 'failed') removeWork(id, root); // done now, so Today has nothing to say about it
    const { years } = factsOf(loadMeeting(root));
    if (!readJson(progressFile(root))?.carried) {
      await readTheirs(root, step, parts.add); // one they gave me after I had looked
      carry(root);
      await keepPasses(root);
      stage(root, 'again', { carried: true });
      rmSync(path.join(lookDir(root), 'data'), { recursive: true, force: true, maxRetries: 5 }); // theirs now, and the pages it kept are big
    }
    // Their logos, for the page that shows them. A job without one shows its initial.
    // Reading about the employer of the best one begins now, and its study waits for what is left of it.
    const theirs = theirsIn(loadJobs(root, { years }), loadMeeting(root));
    const ahead = (job) => { readAbout(job, root, parts).catch((err) => console.error('research:', err)); };
    ahead(theirs ?? firstToTry(ranked(root, years).filter(canBeFirst), loadMeeting(root))[0]);
    const isNamed = named(root);
    await Promise.all([readAgain(root, step), readNamed(root, isNamed, parts.read), findLogos(root).catch((err) => console.error('logos:', err))]);
    const good = toTry(root, years, parts.again);
    stage(root, 'prepare', { good: good.filter(({ score }) => score >= WORTH_APPLYING).length });
    step(theirs ? 'Getting the one you came with ready' : 'Getting the best one ready');
    const tried = theirs ? [theirs] : good.slice(0, TRIES);
    const isTheirs = wantedIn(loadMeeting(root));
    const ready = await firstReady(tried, root, { theirs: Boolean(theirs), wanted: (job) => isTheirs(job) || isNamed(job), ahead });
    await change(() => ({ first: firstOf(ready, tried, root, years) }), root);
    stage(root, 'ready');
  } catch (err) {
    if (claudeIsAway(err)) throw err; // tried again when Claude is back
    followOn(root, parts);
    throw err;
  }
  followOn(root, parts);
}

function followOn(root, { again, start = startWorker }) {
  if (!again) addWork({ kind: 'find', subject: 'all', input: { auto: true } }, root);
  start(root);
}

/** Posts are often gone after this many days. */
const STILL_OPEN = 14;
/**
 * Nothing fits where they want to work: the one change to that which brings most jobs, and how many. They have a title of theirs, and I set them aside for their place or read others first.
 * `places` is what they would write under You, which saves it. Null when I can count none.
 * @returns {{ say: string, was: string, places: string, jobs: number } | null}
 */
export function widerPlaces(root = getCallbackRoot()) {
  const [settings, was] = [searchSettings(root), String(readProfile(root).compensation?.location_flexibility ?? '')];
  const { country, cities } = wherePerson(root);
  if (!country || !was.trim() || !settings.location_filter) return null;
  const letsIn = (filter) => { const passes = buildLocationFilter(filter); return (job) => passes(job.place, job.url, job.title, job); };
  const [now, home, remote] = [settings.location_filter, { allow: [country] }, { allow: ['Remote', 'Worldwide', 'Anywhere'] }].map(letsIn);
  const near = nearThem({ cities, place: was, cv: readText(path.join(root, 'cv.md')) });
  const aside = passedOver(root, plus(localToday(), -STILL_OPEN)).filter((job) => job.why === 'skipped_location' && !now(job));
  const unread = unreadJobs(root).filter((job) => job.place && !near(job));
  const [land, said] = [placeName(country), was.trim().replace(/[.,;]+$/, '')];
  const all = [
    // What they said about it themselves stands.
    !lookingFor(settings, root).remote && !/\bremote|\bhome\b/i.test(was) && { say: 'Look at remote jobs too', places: `${said}, or remote from ${land}`, brings: remote },
    !/\banywhere\b/i.test(was) && { say: cities.length ? `Look anywhere in ${land} too` : `Look at offices in ${land} too`, places: `${said}, or anywhere in ${land}`, brings: (job) => home(job) && !remote(job) },
  ].filter(Boolean).map(({ brings, ...change }) => {
    const then = letsIn(loadYaml(followPlaces(readText(path.join(root, 'portals.yml')), was, change.places, country)).location_filter);
    return { ...change, was, jobs: new Set([...aside.filter(then), ...unread.filter(brings)].map(({ company, title }) => `${companyKey(company)} ${title.toLowerCase()}`)).size };
  });
  const [most] = all.sort((a, b) => b.jobs - a.jobs);
  return most?.jobs ? most : null;
}

/** How far I am, in true numbers, and the job once there is one. */
export function viewLook(root = getCallbackRoot()) {
  const now = readJson(progressFile(root));
  const items = listWork(root).filter((item) => item.kind === 'look' || item.kind === 'first').sort((a, b) => b.addedAt.localeCompare(a.addedAt));
  const stopped = items[0] && ['failed', 'waiting'].includes(items[0].status) ? { limit: items[0].status === 'waiting', final: items[0].final, message: items[0].status === 'waiting' ? waitWords(items[0].error) : items[0].error } : null;
  const preparing = listWork(root).filter((item) => item.kind === 'prepare' && item.status === 'running').map(({ label, step }) => ({ company: label.replace(/: application$/, ''), step }));
  if (!now) return { stage: items.length ? 'search' : null, best: [], found: 0, missed: false, chosen: 0, read: 0, unread: 0, good: 0, boards: null, now: null, quiet: 0, posts: [], preparing, stopped };
  const jobs = ranked(now.carried ? root : lookDir(root));
  const good = jobs.filter(canBeFirst);
  // Counted after the good ones: another post can come in between.
  const reads = [...loadReads(now.carried ? root : lookDir(root)).values()];
  const [read, unread] = ['read', 'unread'].map((was) => reads.filter(({ state }) => state === was).length);
  // What they said on the last page counts at once: the ones they want first, and none they refused.
  const said = Object.values(loadMeeting(root)?.posts ?? {}).filter(Boolean);
  const theySaid = ({ ids }) => said.find((post) => post.ids?.some((id) => ids.includes(id)))?.want ?? null;
  const best = [...good.filter((job) => theySaid(job)), ...good.filter((job) => theySaid(job) === null)].slice(0, 3).map(({ company, title }) => ({ company, title }));
  return { stage: now.stage, best, found: now.found ?? 0, missed: now.missed ?? false, chosen: now.chosen ?? 0, read, unread, good: now.good ?? good.length, boards: now.boards ?? null, now: now.now?.at(-1) ?? null, quiet: Math.max(0, Math.round((Date.now() - statSync(progressFile(root)).mtimeMs) / 1000)), posts: postsFor(loadMeeting(root), jobs), preparing, stopped };
}
