/**
 * What follows what. A change says nothing here but "look": each rule reads the files and says what is owed now. So it makes no difference who made the change, or whether I was running when it came.
 * I look when something was saved, when a piece of work ends, every half a minute while the app runs, and in the morning.
 * What is owed is begun once for its reason (`why`). So I can look as often as I like, and work that failed, or that they stopped, is not begun again behind their back.
 *
 * A new step that is due gets a rule here, and nothing else begins it. What only has to be put right in the files is no work: agent/status.mjs does that at once.
 */
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot, getProfilePath } from '../engine/path-resolver.mjs';
import { tell, toTell } from './alerts.mjs';
import { applicationsNow } from './applications.mjs';
import { isCopyDue, weeklyCopy } from './backup.mjs';
import { draftsWait, gmailWaits } from './gmail.mjs';
import { listSessions, planAhead, resumeSession } from './interview.mjs';
import { asOneStep, comesClose, readJson, readText, seeKit, writeWhole } from './kits.mjs';
import { isMissed, schedule, startMissed } from './morning.mjs';
import { filedAs } from './outcome.mjs';
import { yearsOfExperience } from './person.mjs';
import { prepareBest, roomToPrepare } from './prepare-best.mjs';
import { toReadAgain } from './read-jobs.mjs';
import { mailWaits } from './saved-mail.mjs';
import { WORTH_APPLYING } from './score.mjs';
import { followSigning, signedFor } from './settle.mjs';
import { toCompare } from './shortlist.mjs';
import { plus } from './timeline.mjs';
import { isAway, pauseNow } from './today.mjs';
import { weighDue } from './weigh.mjs';
import { addWork, listWork, restingSince, startWorker, workDir } from './work.mjs';
import { asChanged } from '../web/src/lib/money.mjs';
import { onThePhone, unreadOffer } from '../web/src/lib/offers.mjs';

const MINUTE_MS = 60_000;
/** They can still be telling me more. */
const QUIET_MS = 10 * MINUTE_MS;
const LIVE = /^(queued|running|waiting)$/;
/** A post from before that is often closed. */
const CLOSE_DAYS = 14;
const SEARCHES = /^(morning|look|find|read|first|again|shortlist)$/;
/** They have nothing to send, nothing is out, and nothing is on its way to them. */
const emptyHanded = ({ applications, root }) => !applications.some(({ stage }) => /^(ready|applied|interview|offer)$/.test(stage)) && !listWork(root).some(({ kind, status }) => LIVE.test(status) && (kind === 'prepare' || SEARCHES.test(kind))) && roomToPrepare(applications, root) > 0;

/** @typedef {{ about?: string, why: string, work?: object, run?: () => unknown }} Owed */
/**
 * `owed`: what is owed now, each with what it is `about`, its reason `why`, and the `work` for the queue, or `run` for what is done here. `run` that gives false is tried again at the next look.
 * `app`: only the app may do it. `searching`: not once they have signed, on a break, or while they are away for long.
 * @type {{ name: string, app?: boolean, searching?: boolean, owed(facts: Awaited<ReturnType<typeof factsOf>>): Owed[] | Promise<Owed[]> }[]}
 */
const RULES = [
  { // Their search rests once they have signed, and goes on when that is taken back. The app can have been closed in between.
    name: 'rest', app: true,
    owed({ applications, moved, root }) {
      const signed = signedFor(applications, root);
      const since = restingSince(root);
      if (signed ? !moved.has(signed.row) : !since) return [];
      return [{ about: signed?.n, why: signed ? 'signed' : `goes on, ${since}`, run: async () => await followSigning(root, { row: signed?.row }) !== null }];
    },
  },
  { // What they said in an interview, when Claude was away or the computer went off while I read it.
    name: 'steps', app: true,
    owed: ({ root, now }) => listSessions(root).filter(({ kind, working = {}, problems = {} }) => kind !== 'plan' && Object.keys(working).some((name) => working[name] || problems[name]?.limit))
      .map(({ id }) => ({ about: id, why: String(Math.floor(now / (5 * MINUTE_MS))), run: () => resumeSession(id, root, undefined, { patient: true }) })),
  },
  { // What I said about their offers no longer holds once one more came, one is gone, or they want something else.
    name: 'weigh',
    owed({ applications, root }) {
      const why = weighDue(applications, root);
      return why ? [{ why, work: { kind: 'weigh', subject: 'offers', label: 'Your offers beside each other' } }] : [];
    },
  },
  { // A company wrote what it changes in its offer, and they saved that message. Until I have read it, the page is about the version before.
    name: 'offer',
    owed: ({ applications, root }) => applications.filter(({ status }) => /^offer$/i.test(status)).flatMap(({ n, company }) => {
      const kit = seeKit(n, root);
      const reply = kit?.offer && unreadOffer(kit);
      return reply?.kept ? [{ about: n, why: reply.at, work: { kind: 'offer', subject: n, label: `${company}: read the new version of the offer`, input: { offer: asChanged(reply.text, kit.offer.text), promised: onThePhone(kit) } } }] : [];
    }),
  },
  { // They may ask what you want to earn on the first call, so the figure is there before it.
    name: 'pay',
    owed: ({ applications, moved, root }) => applications.filter(({ n, row, status, interview_on: on }) => moved.has(row) && /^(responded|interview)$/i.test(status) && !on && !seeKit(n, root)?.pay_range)
      .map(({ n, company }) => ({ about: n, why: 'they talk', work: { kind: 'pay', subject: n, label: `${company}: what the job pays` } })),
  },
  { // A day for a talk needs a plan for it.
    name: 'plan',
    owed: ({ applications, root, today }) => applications.filter(({ interview_on: on }) => on >= today).map(({ n, interview_on: on }) => {
      const { interview, interview_round: round } = seeKit(n, root) ?? {};
      return { about: n, why: [on, round, interview?.starts].join(' '), run: () => { planAhead(n, root); } };
    }),
  },
  { // How it ended is already on its page. This files it with the engine, with what was sent.
    name: 'outcome',
    owed: ({ applications, moved, root, today }) => applications.flatMap(({ n, row, status, company, keeps }) => {
      const outcome = seeKit(n, root)?.outcome;
      const as = !keeps && filedAs(outcome, status);
      return as && (moved.has(row) || localToday(new Date(outcome?.at)) === today) ? [{ about: n, why: [as, outcome?.reason, outcome?.stage].join(', '), work: { kind: 'outcome', subject: n, label: `${company}: save how it ended` } }] : [];
    }),
  },
  { // The messages due today or tomorrow, so that on the day they only have to read one and send it. An answer to a company is written when its message comes in.
    name: 'message',
    // While I still go through what they told me of the talk, its thank-you waits for what comes out of that.
    owed: ({ applications, root, today }) => dueMessages(applications, plus(today, 1)).filter(({ n }) => { const { interview, review } = seeKit(n, root) ?? {}; return !interview?.told || interview.told === review?.on; }).map(({ n, company, message }) => {
      const purpose = message?.purpose ?? 'thank_you';
      return { about: n, why: `${purpose}, ${today}`, work: { kind: 'message', subject: n, label: `${company}: message`, input: { purpose, channel: 'Email' } } };
    }),
  },
  { // One went out, so there is room for the next best job. Only for somebody whose mornings do this too.
    name: 'next', searching: true,
    owed({ applications, moved, root }) {
      const sent = applications.filter(({ row, status }) => moved.has(row) && /^applied$/i.test(status));
      if (!sent.length || !roomToPrepare(applications, root) || !schedule(root).installed) return [];
      // Counted again for each, because the one before it may have taken the last place. Without a place it stays owed.
      return sent.map(({ row }) => ({ about: row, why: 'sent', run: () => Boolean(roomToPrepare(applications, root)) && prepareBest({ limit: 1, root, start: () => {} }) }));
    },
  },
  { // The first look had nothing that fits, and the full search after it is through: their first application comes from there, and no press is needed.
    name: 'first', searching: true,
    async owed(facts) {
      const { first, done } = readJson(path.join(facts.root, 'data', 'first-meeting.json')) ?? {};
      if (!first || first.ready || first.unfinished || !(done >= plus(facts.today, -CLOSE_DAYS)) || !emptyHanded(facts)) return [];
      const { toTry } = await import('./first-look.mjs'); // it loads the whole search, and hardly anybody is here
      const [best] = toTry(facts.root, yearsOfExperience(facts.root), true);
      return best ? [{ about: best.score >= WORTH_APPLYING ? 'fits' : 'comes close', why: facts.today, work: { kind: 'first', subject: 'first job' } }] : [];
    },
  },
  { // They have nothing to send and nothing is out, so the closest I studied lately is better than nothing. The first look does the same.
    name: 'closest', searching: true,
    owed({ applications, root, today }) {
      if (!emptyHanded({ applications, root })) return [];
      const near = applications.filter(({ n, stage, doubt, date, job_id: id }) => stage === 'looked' && !doubt && id && date >= plus(today, -CLOSE_DAYS) && seeKit(n, root)?.evaluation && comesClose(seeKit(n, root)));
      return near.sort((a, b) => b.score - a.score).slice(0, 1).map(({ row, company, job_id: id }) => ({ about: row, why: 'nothing else to send', work: { kind: 'prepare', subject: id, label: `${company}: application`, input: { closest: true } } }));
    },
  },
  { // The emails they saved in their folder.
    name: 'mail',
    owed({ root }) {
      const why = mailWaits(root);
      return why ? [{ why, work: { kind: 'mail', subject: 'folder' } }] : [];
    },
  },
  { // What companies wrote to their Gmail, and what they answered there.
    name: 'gmail',
    owed({ applications, root, now }) {
      const why = gmailWaits(applications, root, now);
      return why ? [{ why, work: { kind: 'gmail', subject: 'look' } }] : [];
    },
  },
  { // My reply belongs under the email it answers, in their drafts.
    name: 'drafts',
    owed({ applications, root }) {
      const why = draftsWait(applications, root);
      return why ? [{ why, work: { kind: 'gmail', subject: 'drafts', label: 'Put your reply into your Gmail drafts' } }] : [];
    },
  },
  { // A new wish can change what I made of the jobs I had read before it.
    name: 'again', searching: true,
    owed: ({ root, now, calm }) => (calm() && toReadAgain(root) ? [{ why: String(Math.floor(now / (60 * MINUTE_MS))), work: { kind: 'again', subject: 'all' } }] : []),
  },
  { // And which of them comes first.
    name: 'order', searching: true,
    owed: ({ root, today, calm }) => (calm() && toCompare(root) ? [{ why: today, work: { kind: 'shortlist', subject: 'all' } }] : []),
  },
  { // A copy of their files each week, so that they need not think of it. One that did not work is tried again the next day.
    name: 'copy',
    owed: ({ root, now, today }) => (isCopyDue(root, now) ? [{ why: today, run: () => weeklyCopy(root, now) }] : []),
  },
  { // The computer starts the search each morning. When it did not, I do.
    name: 'search', app: true,
    owed: ({ root, now, today, search }) => (isMissed(root, now) ? [{ why: today, run: () => { search(root); } }] : []),
  },
  { // What a good agent would phone for, once they said yes to that with the mornings. alerts.mjs knows the hours, the words and how many a day.
    name: 'tell', app: true,
    owed: (facts) => (schedule(facts.root).installed ? toTell(facts) : []).map(({ about, why, ...one }) => ({ about, why, run: () => tell(facts.root, { about, ...one }, facts) })),
  },
];

/** `meets`: the interview is today, and the thank-you should be there when they come out of it. */
export const dueMessages = (applications, day) => applications.filter(({ message, meets, drafted, owes }) => !drafted && !owes && (meets || (message?.purpose && message.purpose !== 'reply' && message.on <= day)));

/** The rows of the tracker whose status changed since yesterday. What was so before is no news, or the first look after an update would begin work for every old application. */
function movedLately(root, today) {
  const since = plus(today, -1);
  return new Set(readText(path.join(root, 'data', 'status-log.tsv')).split('\n').map((line) => line.split('\t')).filter(([, date]) => date >= since).map(([row]) => row.trim()));
}

async function factsOf(root, now) {
  const today = localToday(now);
  const applications = await applicationsNow(root);
  const wishes = path.join(root, 'modes/_profile.md'); // before the first meeting it is not there, and there is nothing to hold a job against
  const told = () => Math.max(...[wishes, getProfilePath(root), ...['cv.md', 'interview-prep/story-bank.md'].map((file) => path.join(root, file))].map((file) => statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0));
  return {
    root, now, today, applications, moved: movedLately(root, today), rests: signedFor(applications, root) !== null || pauseNow(root, today) !== null || isAway(root),
    calm: () => existsSync(wishes) && now - told() > QUIET_MS && !listWork(root).some(({ kind, status }) => LIVE.test(status) && SEARCHES.test(kind)),
  };
}

const FOLLOWED = 'followed.json';
const KEPT_FOR_MS = 60 * 24 * 60 * MINUTE_MS;
/** Note that this was begun for this reason. `begin` gives false when it was not, and then nothing is noted. Under a lock, because the app and the worker both look. */
function once(root, about, why, now, begin) {
  const file = path.join(workDir(root), FOLLOWED);
  return asOneStep(file, () => {
    const known = readJson(file) ?? {};
    if (known[about]?.why === why || begin() === false) return false;
    writeWhole(file, JSON.stringify({ ...Object.fromEntries(Object.entries(known).filter(([, { at }]) => now - Date.parse(at) < KEPT_FOR_MS)), [about]: { why, at: now.toISOString() } }, null, 1));
    return true;
  });
}

/** What went wrong at the last look, by rule, so that a file nobody can read does not fill the log. */
const troubles = new Map();
/**
 * Begin what is owed. Rules that fail leave the others alone.
 * @param {{ start?: (root: string) => void, app?: boolean, now?: Date, rules?: typeof RULES, show?: typeof import('./alerts.mjs').showAlert, search?: typeof startMissed }} how `app`: this is the app itself, which may also end what runs. `show` and `search` reach outside this folder, so a test can stand in for them
 * @returns {Promise<string[]>} what was begun
 */
export async function look(root = getCallbackRoot(), { start = startWorker, app = false, now = new Date(), rules = RULES, show, search = startMissed } = {}) {
  const facts = { ...await factsOf(root, now), show, search };
  const begun = [];
  for (const { name, owed, ...rule } of rules) {
    if ((rule.app && !app) || (rule.searching && facts.rests)) continue;
    try {
      for (const { about = 'all', why, work, run } of await owed(facts)) {
        const key = `${name} ${about}`;
        // The same kind of work that runs now began before this reason came, so this is asked again when it is through.
        const mine = once(root, key, why, now, () => !work || addWork({ ...work, input: { ...work.input, auto: true } }, root).status !== 'running');
        if (!mine) continue;
        begun.push(key);
        if (run && await run() === false) once(root, key, null, now, () => true);
      }
    } catch (err) {
      if (troubles.get(name) !== err.message) console.error(new Date().toISOString(), `What follows from "${name}":`, err);
      troubles.set(name, err.message);
    }
  }
  if (begun.length && listWork(root).some(({ status }) => status === 'queued')) start(root);
  return begun;
}
