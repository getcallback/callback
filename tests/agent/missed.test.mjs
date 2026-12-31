// "Why did I not see this job?": the reason comes from their own search and nothing else, and one press makes the change that lets the next one through.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadYaml } from '../../engine/lib/yaml-document.mjs';
import { saveRead } from '../../agent/job-reads.mjs';
import { writeWhole } from '../../agent/kits.mjs';
import { fixMissed, undoFix, whyMissed } from '../../agent/missed.mjs';
import { longDay } from '../../web/src/lib/interviews/words.mjs';

const PORTALS = `# my search
max_posting_age_days: 45
title_filter:
  positive: ["Backend", "Search Engineer"]
  negative: ["Junior", "Frontend"]
location_filter:
  allow: ["Pune", "Bengaluru"]
tracked_companies:
  - name: Harrow Bikes
    careers_url: https://job-boards.greenhouse.io/harrowbikes
    enabled: true
  - name: Copperleaf
    careers_url: https://jobs.lever.co/copperleaf
    enabled: false
`;
/** A job they brought, that every part of the search above lets through. */
const JOB = { id: 'one', ids: ['one'], added: true, avoided: false, title: 'Backend Engineer', company: 'Harrow Bikes', listed_in: 'Pune', city: 'Pune', posted: '2026-12-20', foundAt: '2026-12-29T09:00:00.000Z', url: 'https://harrowbikes.example/jobs/1', listing: 'https://harrowbikes.example/jobs/1', own: false, trust: { verdict: 'check' }, read: { workplace: 'office', employer_named: true } };

/** One of Copperleaf, on a page that is proven theirs. */
const LEVER = { company: 'Copperleaf', own: true, trust: { verdict: 'verified' }, url: 'https://jobs.lever.co/copperleaf/77' };

function folder(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-missed-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeWhole(path.join(root, 'portals.yml'), PORTALS);
  writeWhole(path.join(root, 'config', 'profile.yml'), 'candidate:\n  full_name: "Tara Sen"\nlocation:\n  country: "India"\n  city: "Pune"\ntarget_roles:\n  primary: ["Backend Engineer"]\n');
  writeWhole(path.join(root, 'cv.md'), '# Tara Sen\n');
  return { root, portals: () => loadYaml(readFileSync(path.join(root, 'portals.yml'), 'utf8')), why: async (over) => { const { why, fix, way } = await whyMissed({ ...JOB, ...over }, root) ?? {}; return [why, fix?.label ?? way?.label]; } };
}

test('each reason is one line, with the change that helps', async (t) => {
  const { root, why } = folder(t);
  assert.equal(await whyMissed(JOB, root), null, 'I do not guess when nothing in the search kept it out');
  assert.deepEqual(await why({ title: 'Senior Payments Specialist, Rides (Pune)' }), ['I do not look for the title “Senior Payments Specialist, Rides (Pune)”', 'Look for “Payments Specialist” too']);
  assert.deepEqual(await why({ title: 'Payments Specialist II' }), ['I do not look for the title “Payments Specialist II”', 'Look for “Payments Specialist” too']);
  assert.deepEqual(await why({ title: 'Lead SDE Rides' }), ['I do not look for the title “Lead SDE Rides”', 'Look for “SDE” too'], 'a name of their own work comes first');
  assert.deepEqual(await why({ title: 'Engineer' }), ['I do not look for the title “Engineer”', undefined], 'which would find almost anything');
  assert.deepEqual(await why({ title: 'Junior Backend Engineer' }), ['I leave out titles with “Junior”', 'Stop leaving out “Junior”']);
  assert.deepEqual(await why({ listed_in: 'Leeds, United Kingdom', city: 'Leeds' }), ['it is in Leeds, and I do not look there', 'Look in Leeds too']);
  assert.deepEqual(await why({ listed_in: 'Remote', city: '', read: { workplace: 'remote', employer_named: true } }), ['it is a remote job, and I do not look for those', 'Look for remote jobs too']);
  const abroad = { listed_in: 'Remote (US)', city: '', read: { workplace: 'remote', employer_named: true } };
  assert.deepEqual(await why(abroad), ['it is a remote job, and I do not look for those', 'Look for remote jobs too'], 'not all of the country it is for');
  writeWhole(path.join(root, 'portals.yml'), PORTALS.replace('"Pune", "Bengaluru"', '"India", "Remote"'));
  assert.deepEqual(await why(abroad), ['it is a remote job in the US, and I do not look there', undefined]);
  writeWhole(path.join(root, 'portals.yml'), PORTALS);
  // Too old at every search I made, and not only on the day they brought it.
  const looked = (day) => writeWhole(path.join(root, 'data', 'scan-history.tsv'), `url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation\nhttps://x.example/2\t2027-01-02\tx\tBaker\tX\tskipped_title\tPune\nhttps://x.example/1\t${day}\tx\tBaker\tX\tskipped_title\tPune\n`);
  looked('2026-12-15');
  assert.deepEqual(await why({ posted: '2026-11-01' }), [undefined, undefined]);
  looked('2026-12-17');
  assert.deepEqual(await why({ posted: '2026-11-01' }), [`it was posted on ${longDay('2026-11-01')}, and I leave out a post that is older than 45 days`, 'Look 60 days back']);
  assert.deepEqual((await why({ posted: '2026-03-01' }))[1], undefined, 'an old post is seldom still open');
  assert.deepEqual(await why({ company: 'Copperleaf' }), ['I do not check Copperleaf now', 'See if I can check it'], 'its page may be gone, and then I stopped by myself');
  assert.deepEqual(await why(LEVER), ['I do not check Copperleaf now', 'Check Copperleaf again']);
  assert.deepEqual(await why({ company: 'Fernbank' }), ['Fernbank is not on the list of companies I check', 'See if I can check it']);
  const theirs = { company: 'Fernbank', own: true, trust: { verdict: 'verified' }, url: 'https://job-boards.greenhouse.io/fernbank/jobs/77' };
  assert.deepEqual(await why({ ...theirs, listing: 'https://www.linkedin.com/jobs/view/77/' }), ['Fernbank is not on the list of companies I check, and LinkedIn does not let software read its pages', 'Check Fernbank at every search']);
  assert.deepEqual(await why({ listing: 'https://www.linkedin.com/jobs/view/77/' }), ['LinkedIn does not let software read its pages', 'Give me its job alerts']);
  assert.equal(await whyMissed({ ...JOB, title: 'Tailor', added: false }, root), null, 'one I found myself needs no reason');
  assert.equal(await whyMissed({ ...JOB, title: 'Tailor', avoided: true }, root), null, 'its page says that they avoid it');
  saveRead({ ...JOB, state: 'read', left_out: 'It leads people, and you want to build' }, root);
  assert.deepEqual(await whyMissed({ ...JOB, title: 'Tailor' }, root), { says: 'I had this job, and left it out by its title alone: It leads people, and you want to build.' });
  writeWhole(path.join(root, 'portals.yml'), 'title_filter: [broken');
  assert.equal(await whyMissed({ ...JOB, id: 'two', title: 'Tailor' }, root), null, 'a search I cannot read explains nothing');
});

test('one press makes that change alone, and then says what else stands in the way', async (t) => {
  const { root, portals } = folder(t);
  const job = { ...JOB, title: 'Junior Payments Specialist', listed_in: 'Leeds', city: 'Leeds', posted: '2026-11-01', ...LEVER };
  assert.equal(await fixMissed(job, 'place', root), null, 'only the change I offer');
  assert.deepEqual(portals(), loadYaml(PORTALS));
  const press = async (kind) => { const { done, next } = await fixMissed(job, kind, root); return [done, next?.fix?.kind]; };
  assert.deepEqual(await press('title'), ['I look for “Payments Specialist” too from now on.', 'word']);
  assert.deepEqual(portals().title_filter, { positive: ['Backend', 'Search Engineer', 'Payments Specialist'], negative: ['Junior', 'Frontend'] });
  assert.deepEqual(portals().added_by_hand, { titles: ['Payments Specialist'] }, 'so a change to what they want does not take it away');
  assert.deepEqual(await press('word'), ['I do not leave out “Junior” any more.', 'place']);
  assert.deepEqual(await press('place'), ['I look in Leeds too from now on.', 'age']);
  assert.deepEqual(await press('age'), ['I look 60 days back from now on.', 'on']);
  assert.deepEqual(await press('on'), ['I check the jobs of Copperleaf at every search from now on.', undefined]);
  const { title_filter: titles, location_filter: places, max_posting_age_days: days, tracked_companies: companies } = portals();
  assert.deepEqual([titles.negative, places.allow, days, companies.map(({ enabled }) => enabled)], [['Frontend'], ['Pune', 'Bengaluru', 'Leeds'], 60, [true, true]]);
  const theirs = { ...JOB, company: 'Fernbank', own: true, trust: { verdict: 'verified' }, url: 'https://job-boards.greenhouse.io/fernbank/jobs/77' };
  assert.equal((await fixMissed(theirs, 'watch', root)).next, null);
  assert.deepEqual(portals().tracked_companies.map(({ name }) => name), ['Harrow Bikes', 'Copperleaf', 'Fernbank']);
});

test('undo takes back its own change and no other', async (t) => {
  const { root, portals } = folder(t);
  const [one, two] = [await fixMissed({ ...JOB, title: 'Payments Specialist' }, 'title', root), await fixMissed({ ...JOB, listed_in: 'Leeds', city: 'Leeds' }, 'place', root)];
  await assert.rejects(undoFix(one.id, root), /You changed something else in your search after this/);
  assert.deepEqual(portals().location_filter.allow, ['Pune', 'Bengaluru', 'Leeds']);
  await undoFix(two.id, root);
  assert.deepEqual([portals().location_filter.allow, portals().title_filter.positive.at(-1)], [['Pune', 'Bengaluru'], 'Payments Specialist']);
  await assert.rejects(undoFix(two.id, root), /has changed since, so I left it/, 'and nothing they changed meanwhile is lost');
  const again = await import('../../agent/missed.mjs?again'); // as after a restart
  await assert.rejects(again.undoFix(two.id, root), /I was started again since/);
});

test('a title that other trades use too brings the words to skip, and both go together', async (t) => {
  const { root, portals } = folder(t);
  const { done, id } = await fixMissed({ ...JOB, title: 'Senior Engineer' }, 'title', root);
  assert.match(done, /^I look for “Senior Engineer” too from now on, and leave out other trades, such as “.+” and “.+”\.$/);
  const { positive, negative } = portals().title_filter;
  assert.deepEqual([positive.at(-1), negative.slice(0, 2), negative.some((word) => word.startsWith('Mechanical'))], ['Senior Engineer', ['Junior', 'Frontend'], true]);
  assert.equal(await whyMissed({ ...JOB, title: 'Senior Engineer' }, root), null);
  await undoFix(id, root);
  assert.deepEqual(portals(), loadYaml(PORTALS));
});

test('a company whose page has moved is checked at its new one', async (t) => {
  const { root, portals } = folder(t);
  await fixMissed({ ...JOB, ...LEVER, url: 'https://jobs.ashbyhq.com/copperleaf/77' }, 'on', root);
  const { careers_url: page, enabled } = portals().tracked_companies[1];
  assert.deepEqual([page, enabled], ['https://jobs.ashbyhq.com/copperleaf', true]);
});

test('a change that I could not make is not said to be made', async (t) => {
  const { root, portals } = folder(t);
  const old = { ...JOB, posted: '2026-11-01' };
  const kept = (line) => writeWhole(path.join(root, 'portals.yml'), PORTALS.replace('max_posting_age_days: 45', line));
  kept('"max_posting_age_days" : 45 # days');
  assert.match((await fixMissed(old, 'age', root)).done, /60 days back/);
  assert.equal(portals().max_posting_age_days, 60);
  kept('? max_posting_age_days\n: 45');
  await assert.rejects(fixMissed(old, 'age', root), /I could not make that change/);
});
