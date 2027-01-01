import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { bestToRead, checkRead, choose, describes, fetchPost, firstPosted, jobReader, leftFor, leftToRead, noteLook, noteWhatIKnow, oneEach, openPost, oraclePost, placesAbroad, profileNotes, readAgain, readerPrompt, readEach, readPost, saysClosed, tooFarOff, toReadAgain, trackedJobs, waitingJobs, worthAnotherTry, sortTitles } from '../../agent/read-jobs.mjs';
import { jobId, loadReads, savePost, saveRead } from '../../agent/job-reads.mjs';
import { writeWhole } from '../../agent/kits.mjs';
import { fitScore, fitWords, mostAgainst, scoreChange, scoreParts } from '../../agent/score.mjs';
import { closingWords, pastClosing } from '../../agent/trust.mjs';

const fit = (n) => ({ work: n, skills: n, level: n, place: n, company: n });
const read = (over = {}) => ({ summary: 'You would build agents.', top_reason: 'You built 6 agents.', top_worry: 'It asks for 7 years.', dealbreakers: [], no_real_opening: null, asks_for_money: null, off_platform_contact: null, aimed_at_ai: null, scam_sign: null, other_employer: null, ...over });

test('the score is the weighted ratings, and a dealbreaker caps it', () => {
  assert.equal(fitScore({ fit: fit(4), dealbreakers: [], pay_below_floor: false }), 4);
  assert.deepEqual([4.5, 4, 3.9, 3, 2.9].map(fitWords), ['Excellent match', 'Strong match', 'Weaker match', 'Weaker match', 'Not a match'], 'under 4.0 is never called good');
  assert.equal(fitScore({ fit: fit(4), dealbreakers: [], pay_below_floor: true }), 3.5);
  assert.equal(fitScore({ fit: fit(5), dealbreakers: [{ what: 'PhD' }], pay_below_floor: false }), 2.5);
  assert.equal(fitScore({ fit: fit(5), dealbreakers: [], pay_below_floor: false, legitimacy: { tier: 'Suspicious' } }), 2.5, 'a scam is no match, however well it reads');
  assert.throws(() => fitScore({ fit: { ...fit(4), work: 9 }, dealbreakers: [] }), /work/);
});

test('a score opens as five lines, each with a word and the sentence there is for it, then what took something off', () => {
  const read = { fit: { work: 4, skills: 3.5, place: 2.5, level: 4, company: 4 }, must_have: ['Python', 'Search'], missing: ['Kafka', 'Go'], min_years: 4, dealbreakers: [], pay_below_floor: false };
  const parts = (over = {}, about = { years: 5, missing: ['Go'] }) => scoreParts({ score: fitScore({ ...read, ...over }), place: 'Pune, in the office', read: { ...read, ...over } }, about);
  const lines = (...given) => parts(...given).parts.map(({ name, word, says }) => [name, word, says]);
  assert.deepEqual(lines(), [
    ['The work', 'strong', null], ['Your skills', 'fair', 'You have 3 of the 4 things I checked. I did not find this: Go.'], ['The level', 'strong', 'It asks for 4 years, and you have 5.'],
    ['The place', 'weak', 'Pune, in the office.'], ['The company', 'strong', null],
  ], 'what they told me since I read it counts');
  assert.deepEqual(lines({ min_years: null, missing: [] }, { years: 5, missing: [] }).slice(1, 3).map(([, , says]) => says), ['You have both things I checked.', 'It does not say how many years it asks for.']);
  assert.deepEqual(lines({ must_have: [], missing: ['Go'], min_years: 0 }, { years: 5, missing: ['Go'] }).slice(1, 3).map(([, , says]) => says), ['I did not find this: Go.', 'It asks for no years of experience.']);
  const fit_why = { work: 'You would build agents.', skills: 'They want Go.', level: null, place: 'You would have to move.', company: 'It is a bank.' };
  assert.deepEqual(lines({ fit_why }).map(([, , says]) => says), ['You would build agents.', 'They want Go.', 'It asks for 4 years, and you have 5.', 'You would have to move.', 'It is a bank.'], 'a close study says it better');
  assert.deepEqual(lines({ fit_why, top_reason: 'You would build agents all day.', top_worry: 'They want Go.' }).map(([, , says]) => says), [null, null, 'It asks for 4 years, and you have 5.', 'You would have to move.', 'It is a bank.'], 'what stands above it as a reason is not said again');
  assert.deepEqual(lines({ min_years: 8, top_worry: 'They ask for 8 years. You have 5.' })[2], ['The level', 'strong', null]);
  assert.deepEqual(lines({ top_worry: 'You have not shown Go: I did not find it.' })[1][2], 'You have 3 of the 4 things I checked.');
  assert.equal(scoreParts({ score: fitScore(read), read, musts: { proven: 1, partly: 1, of: 2, lacks: ['Go'] } }, {}).parts[1].says, null, 'a study has its own count, and the page says that one');
  assert.deepEqual(parts().off, []);
  assert.deepEqual(parts({ pay_below_floor: true, ends: 'after 26 weeks', dealbreakers: [{ what: 'PhD' }] }).off, ['The pay is lower than you want, which takes 0.5 off.', 'It ends after 26 weeks, which takes 0.5 off.', 'It breaks one of your limits, so the score cannot be above 2.5.']);
  assert.equal(scoreParts({ score: 4.6, read }, {}), null, 'the tracker says another score than these parts make');
  assert.equal(scoreParts({ score: 4.4, read: null }, {}), null);
});

test('one very low mark keeps a job out of the good matches, however good the rest is', () => {
  const at = (over, more) => fitScore({ fit: { ...fit(5), ...over }, dealbreakers: [], pay_below_floor: false }, more);
  assert.deepEqual([at({ level: 1 }), at({ work: 2 }), at({ skills: 2 }), at({ place: 1.5 })], [3.9, 3.9, 3.9, 3.9]);
  assert.deepEqual([at({ level: 2.5 }), at({ company: 1 })], [4.6, 4.6], 'a weak mark is no reason by itself, and neither is the company');
  assert.deepEqual([at({ level: 2 }, { stretch: true }), at({ level: 2, work: 2 }, { stretch: true })], [4.6, 3.7], 'a job for more years has its own list, so its level does not count against it twice');
  assert.equal(at({ level: 1, work: 2, skills: 2 }), 2.8, 'a lower sum stays as it is');
  const read = { fit: { ...fit(5), level: 1 }, dealbreakers: [], pay_below_floor: false };
  assert.deepEqual(scoreParts({ score: 3.9, read }, {}).off, ['With a weak mark for the level, the score stays under 4.0.']);
  assert.deepEqual(scoreParts({ score: 4.4, read }, {}).off, [], 'an application scored before this rule still says where its score comes from');
  const fit_why = { work: 'w', skills: 's', level: 'It is two levels below yours.', place: 'p', company: 'c' };
  assert.equal(mostAgainst({ fit: { ...fit(5), level: 2, skills: 3 }, fit_why }), fit_why.level, 'what holds the score back is the catch');
});

test('a company the post says nothing about gets no mark, and the other parts share its weight', () => {
  const read = { fit: { work: 5, skills: 4, place: 5, level: 4, company: null }, dealbreakers: [], pay_below_floor: false };
  assert.equal(fitScore(read), 4.6);
  assert.deepEqual(scoreParts({ score: 4.6, read }, {}).parts.at(-1), { name: 'The company', word: 'not known yet', says: 'The post does not show what it is like. Check what it makes, who pays for it, and what people who work there say.' });
  assert.throws(() => fitScore({ ...read, fit: { ...read.fit, skills: null } }), /skills/, 'only the company can be missing');
  const fit_why = { work: 'w', skills: 's', level: 'l', place: 'p', company: 'People who work there warn about it.' };
  assert.equal(scoreChange({ ...read, score: 4.6 }, { score: 4.3, fit: { ...read.fit, company: 1.5 }, dealbreakers: [], fit_why }).why, fit_why.company, 'the study rates it, and that is what moved');
  assert.equal(mostAgainst({ ...read, fit_why }), 's');
});

test('a changed score names what moved it, and the same score says nothing', () => {
  const post = { score: 4.6, fit: fit(4.6), dealbreakers: [] };
  const fit_why = { work: 'You would build agents every day.', skills: 'They want four years of Go, and I found none in your history.', level: 'It is one level below yours.', place: 'It is in Pune.', company: 'It is a bank.' };
  const study = (over) => ({ score: 4.1, fit: fit(4.6), dealbreakers: [], fit_why, ...over });
  const why = (over) => scoreChange(post, study(over)).why;
  assert.equal(scoreChange(post, { ...post }), null);
  assert.equal(scoreChange(post, null), null, 'not studied yet');
  assert.equal(scoreChange(post, study()).words, 'I gave this 4.6 when I had read only the post, and I give it 4.1 after I studied it.');
  assert.equal(why({ fit: { ...fit(4.6), skills: 2, place: 4 } }), fit_why.skills);
  assert.equal(why({ score: 4.7, fit: { ...fit(4.6), work: 5, company: 4 } }), `The work counts for more now. ${fit_why.work}`, 'a part that rose says so first, because its sentence can still name what is missing');
  assert.equal(scoreChange({ ...post, pay_below_floor: true }, study({ score: 4.9 })).why, null, 'no part rose');
  assert.equal(why({ score: 2.5, dealbreakers: [{ what: 'It asks for a PhD.' }] }), 'It asks for a PhD.');
  assert.equal(why({ pay_below_floor: true }), 'The pay is lower than you want.');
  assert.equal(why({ fit_why: undefined, fit: { ...fit(4.6), skills: 2 }, needs: [{ need: 'Python', importance: 'must', match: 'strong', proof: 'x' }, { need: 'Go', importance: 'must', match: 'none', proof: null }] }), 'Go: I found nothing in your history that shows it.', 'an older study has no sentence for each part');
  assert.equal(why({ fit_why: undefined, fit: { ...fit(4.6), level: 2 } }), null);
});

test('the catch of a job is what takes the most from its score', () => {
  const fit_why = { work: 'w', skills: 's', level: 'l', place: 'p', company: 'c' };
  const at = (work, skills, level, place, company) => mostAgainst({ fit: { work, skills, level, place, company }, fit_why });
  assert.deepEqual([at(4.5, 3, 4, 1, 4), at(5, 4, 3, 5, 4), at(4, 4, 4, 5, 3.5), at(5, 5, 5, 5, 5)], ['p', 'l', 'w', null]);
  assert.equal(mostAgainst({ fit: fit(5), fit_why, dealbreakers: [{ what: 'It asks for a PhD.' }] }), 'It asks for a PhD.');
});

test('a reading may only quote the post and use numbers from the post or the notes', async () => {
  const post = 'We need 7 years of Python. Office: 3 days.\nIt’s in “Pune”.';
  assert.equal(checkRead(read(), post, '6 agents'), null);
  assert.match(checkRead(read(), post, 'agents'), /number 6/);
  assert.match(checkRead(read({ asks_for_money: 'Pay a deposit' }), post, '6 agents'), /not in the post/);
  assert.match(checkRead(read({ permit: 'We sponsor visas' }), post, '6 agents'), /not in the post/, 'what a post says about a work permit is shown in its own words');
  assert.equal(checkRead(read({ legal_name: 'Lumen Laboratories Corp.' }), post, '6 agents'), null, 'a legal name the post does not have is dropped later, and costs no second reading');
  assert.equal((await readPost({ company: 'Lumen Labs', title: 'Engineer' }, post, { country: 'India', system: '', notes: '6 agents', ask: async () => read({ fit: fit(4), legal_name: 'Lumen Laboratories Corp.' }) })).read.legal_name, null);
  const byDay = async (title, words = post) => (await readPost({ company: 'Lumen Labs', title }, words, { country: 'India', system: '', notes: '6 agents', ask: async () => read({ fit: fit(4), pay: '$1,500' }) })).read.pays_by_day;
  assert.deepEqual([await byDay('Engineer (Contract)'), await byDay('Engineer')], [true, undefined], 'what the post says about the time stays beside its pay');
  const most = async (min_years, words) => (await readPost({ company: 'Lumen Labs', title: 'Engineer' }, `${post}\n${words}`, { country: 'India', system: '', notes: '6 agents', ask: async () => read({ fit: fit(4), min_years }) })).read.max_years;
  assert.deepEqual([await most(2, '2-4 years of SQL'), await most(2, '2 to 4 yrs'), await most(2, '2+ years'), await most(2, '12 - 14 years as a company'), await most(null, '2-4 years')], [4, 4, undefined, undefined, undefined]);
  const closing = async (closes_on) => (await readPost({ company: 'Lumen Labs', title: 'Engineer' }, post, { country: 'India', system: '', notes: '6 agents', ask: async () => read({ fit: fit(4), closes_on }) })).read.closes_on;
  assert.deepEqual([await closing('2027-02-31'), await closing('2027-02-28')], [null, '2027-02-28'], 'a day that no calendar has');
  assert.equal(checkRead(read({ no_real_opening: 'It\'s in "Pune"' }), post, '6 agents'), null);
  const [year, ended] = [new Date().getFullYear(), (when) => checkRead(read({ top_worry: `Your last software job ended in ${when}, but the post gives no pay.` }), post, `6 agents ${when}`)];
  assert.match(ended(year), /no long time away/, 'nothing against a job, and no kind word to whoever lost theirs last month');
  assert.equal(ended(year - 3), null);
  const listed = (top_worry) => checkRead(read({ top_worry }), post, '6 agents', { company: 'Studio 54', title: 'Software Engineer 2', place: 'Pune', posted: '2025-10-03' });
  assert.deepEqual(['It was posted on 3 October 2025.', 'Software Engineer 2 is a step down.', 'Studio 54 is small.'].map(listed), [null, null, null], 'what the listing says is given too');
  assert.match(listed('It was posted on 4 October 2025.'), /number 4/);
});

test('the contract and the hours are in the words of the post, and the first thing it demands has to be shown', async () => {
  const post = 'You run Kubernetes. This is a six-month contract. You join a weekly on-call rota.';
  const made = async (over, title = 'Engineer', given = post) => (await readPost({ company: 'Lumen Labs', title }, given, { country: 'India', system: '', notes: '6 agents', ask: async ({ check }) => { const answer = read({ fit: fit(4), top_worry: 'It is far away.', ...over }); assert.equal(check(answer), null); return answer; } })).read;
  const contract = (quote, months = null, kind = 'contract') => ({ contract: { kind, quote, months } });
  assert.match(checkRead(read(contract('a one-year contract')), post, '6 agents'), /not in the post/);
  assert.match(checkRead(read({ hours: { kind: 'shifts', quote: 'rotational shifts' } }), post, '6 agents'), /not in the post/);
  assert.equal((await made(contract('six-month contract', 6))).contract.months, 6);
  assert.equal((await made(contract('six-month contract', 12))).contract.months, null, 'a length that the words do not give');
  assert.equal((await made(contract('Fixed term of 2 years', 24), 'Engineer', 'Fixed term of 2 years.')).contract.months, 24);
  assert.equal((await made(contract('(Contract)'), 'Engineer (Contract)')).contract.quote, '(Contract)', 'the listing can say it too');
  const skills = async (first_must) => (await made({ first_must })).fit.skills;
  assert.deepEqual([await skills({ skill: 'Kubernetes', shown: false }), await skills({ skill: 'Kubernetes', shown: true }), await skills(null), await skills(undefined)], [3, 4, 4, 4]);
});

test('whoever reads a post knows their notice, why they want to leave and what they want less of', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['modes', 'config', 'data']) mkdirSync(path.join(root, dir));
  writeFileSync(path.join(root, 'modes', '_brief.md'), 'The short version.\n');
  writeFileSync(path.join(root, 'config', 'profile.yml'), 'candidate:\n  full_name: Noor Vale\ncover_letter:\n  notice_period_days: 60\n');
  writeFileSync(path.join(root, 'modes', '_profile.md'), '## Your Exit Narrative\n\nI want to own a product.\n\n## Work They Want Less Of\n\nDashboards.\n\n## What They Would Trade\n\nThey want, told on 2026-12-01: "I would take ₹38 lakh for full remote"\n\n## Your Negotiation Scripts\n\nAsk first.\n');
  const notes = profileNotes(root);
  assert.match(notes, /## What They Would Trade\n\n.*for full remote/);
  assert.doesNotMatch(notes, /38/, 'the least they would take is theirs, wherever they said it');
  assert.match(notes, /I want to own a product[^]*Notice period: 60 days\./);
  assert.match(notes, /## Work They Want Less Of\n\nDashboards/);
  assert.doesNotMatch(notes, /Ask first/);
});

test('waiting jobs: only open rows, once each, with place and date', () => {
  const jobs = waitingJobs([
    '- [ ] https://a.com/1 | Acme | AI Engineer | Pune | posted: 2026-12-01',
    '- [ ] https://a.com/1?utm_source=x | Acme | AI Engineer | Pune',
    '- [x] https://a.com/2 | Acme | Done',
    '- [ ] https://a.com/3 | Acme | No place | posted: 2026-12-02',
    '- [ ] local:jds/x.md | Acme | Local',
  ].join('\n'));
  assert.deepEqual(jobs.map((j) => [j.title, j.place, j.posted]), [['AI Engineer', 'Pune', '2026-12-01'], ['No place', '', '2026-12-02']]);
});

test('a post that waits is not read once they avoid its company, however the post writes the name', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  writeFileSync(path.join(root, 'data', 'pipeline.md'), ['Fernbank', 'Fernbank Pvt Ltd', 'Tidewell', ''].map((company, i) => `- [ ] https://jobs.example.com/${i} | ${company} | Backend Engineer | Pune`).join('\n'));
  assert.equal(leftToRead(root), 4);
  writeFileSync(path.join(root, 'data', 'blacklist.md'), '| Company | Since | Scope | Reason |\n|---|---|---|---|\n| Fernbank | 2026-01-01 | company |  |\n');
  assert.equal(leftToRead(root), 2);
  writeFileSync(path.join(root, 'data', 'pipeline.md'), ['https://tidewell.darwinbox.in/ms/candidatev2/main/careers/jobDetails/a1', 'https://jobs.example.com/4'].map((url) => `- [ ] ${url} | Tidewell | Backend Engineer | Pune`).join('\n'));
  assert.equal(leftToRead(root), 1, 'and one on a site that keeps software out takes no place either');
});

test('a post that cannot be read gives its place to the next one that was chosen, at once', async () => {
  const jobs = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id, company: 'Mock Metals', title: id }));
  const shut = { b: 'unread', c: 'closed', d: 'unread' };
  const read = async (spare) => {
    const [began, said] = [[], []];
    await readEach(jobs.slice(0, 3), { spare, parallel: 2, say: (line) => said.push(line), readJob: async ({ id }) => { began.push(id); return { state: shut[id] ?? 'read', trust: { verdict: 'verified' } }; } });
    return [began.filter((id) => !shut[id]), began.length, said.at(-1).split(' ')[0]];
  };
  assert.deepEqual(await read(jobs.slice(3)), [['a', 'e', 'f'], 6, '6/6'], 'three were to be read, and three are');
  assert.deepEqual(await read([]), [['a'], 3, '3/3'], 'as long as there are some');
});

test('somebody new to the work has no place taken by a post that asks for years they cannot have', async (t) => {
  const far = (text, title = 'Software Engineer', years = 0, doctorate = null) => tooFarOff(text, title, { years, doctorate });
  const said = ['3+ years of experience with React', 'Experience: 5 - 8 yrs', 'You bring 4 to 6 years of hands-on experience.', 'Minimum of 10 years’ experience', 'More than 6 years of experience'];
  assert.deepEqual(said.map((text) => far(text)), [3, 5, 4, 10, 6]);
  const read = ['0-3 years of experience', '2+ years of experience', '5+ years of experience in Java, or 1 year of experience in Go', 'We have paid fair wages for 9 years.', '25 years of experience in retail', 'We want somebody who likes to learn.', 'For people with up to 4 years of experience.', 'Not more than 3 years of experience.', '3+ years of experience. Recent graduates are welcome too.'];
  assert.deepEqual(read.map((text) => far(text)), read.map(() => null), 'in doubt Claude reads it');
  assert.deepEqual([far(said[0], 'Junior Engineer'), far(said[0], 'Graduate Trainee'), far(said[1], 'Engineer', 2), far(said[1], 'Engineer', 3), far(said[1], 'Engineer', null), far(said[0], 'Engineer', 0, 4)], [null, null, 5, null, null, null], 'a title for beginners, more years than a beginner has, years I do not know, and years of a doctorate');

  const root = mkdtempSync(path.join(tmpdir(), 'far-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeWhole(path.join(root, 'config', 'profile.yml'), JSON.stringify({ candidate: { full_name: 'Asha Rao', years_of_experience: 0 } }));
  for (const name of ['_brief.md', '_profile.md']) writeWhole(path.join(root, 'modes', name), '');
  const job = { url: 'https://jobs.example.com/1', company: 'Mock Metals', title: 'Software Engineer', place: 'Pune, India', posted: null };
  job.id = jobId(job.url);
  let asked = 0;
  const reader = (more) => jobReader(root, { open: async () => ({ text: `Mock Metals wants a software engineer. ${said[1]}.` }), ask: async () => { asked += 1; throw new Error('not now'); }, find: async () => ({ why: 'Not there' }), askSite: async () => ({ linked: false }), reach: async () => true, ...more });
  const left = await reader({ mayLeave: () => true })(job);
  assert.deepEqual([left.state, left.why, asked], ['dropped', 'It asks for 5 years or more, and you have less than one.', 0]);
  assert.equal(worthAnotherTry(loadReads(root).get(job.id)), false, 'and the next look does not open it again');
  await reader()(job);
  assert.equal(asked, 1, 'one they ask me to read is read');
});

test('more are chosen than are read, and the best of them come first', async () => {
  const jobs = ['Delhi', 'Pune', 'Delhi', 'Pune', 'Pune'].map((place, i) => ({ url: `https://a.example/${i}`, company: `Mock ${i}`, title: 'SDET', place: `${place}, India`, posted: null }));
  let asked;
  const order = (await choose(jobs, { work: 'Testing', years: 5, cities: ['Pune'], place: 'An office in Pune' }, { limit: 3, spare: 1, ask: async ({ prompt, schema }) => { asked = [schema.properties.best.maxItems, prompt.match(/Return up to (\d+)/)[1]]; return { best: [4, 1, 5, 2] }; } })).map(({ company }) => company);
  assert.deepEqual([order, asked], [['Mock 1', 'Mock 0', 'Mock 2', 'Mock 3'], [4, '4']], 'one near them comes first among those that are read, and takes no place from a better one');
});

test('one opening is read once, however many cities it is posted in, and only from the list', async () => {
  const jobs = oneEach([
    { url: 'https://a.example/1', company: 'Mock Metals Inc.', title: 'ML Engineer', posted: '2026-12-01' }, { url: 'https://a.example/3', company: 'Mock Metals Corporation', title: 'ML Engineer', posted: '2026-12-02' }, { url: 'https://a.example/2', company: 'Mock Metals', title: 'ML  engineer', posted: '2026-12-20' },
    { url: 'https://b.example/1', company: 'Other', title: 'ML Engineer', posted: null },
  ]);
  assert.deepEqual(jobs.map((job) => job.url), ['https://a.example/2', 'https://b.example/1']);
  let check;
  const best = await choose(jobs, { work: 'AI', place: 'Remote', years: 4 }, { ask: async (request) => { check = request.check; return { best: [2, 1] }; } });
  assert.deepEqual(best.map((job) => job.company), ['Other', 'Mock Metals']);
  assert.match(check({ best: [3] }), /1 to 2/);
  assert.match(check({ best: [1, 1] }), /twice/);
  let asked;
  await choose(jobs, { work: 'AI', place: 'Remote', years: 4, cv: 'Built services in Kotlin and Java', avoid: '- No gambling companies' }, { ask: async ({ prompt }) => { asked = prompt; return { best: [1] }; } });
  assert.match(asked, /^<openings>\n1\. [\s\S]*<\/openings>[\s\S]*<they_said_no_to>\n- No gambling companies\n<\/they_said_no_to>\n\nReturn up to 40 numbers, best first\.$/, 'the long list comes first, then what they ruled out, and the question last');
  assert.match(asked, /\nTools on their CV: (?:Kotlin, Java|Java, Kotlin)\nWhere: Remote\n/, 'a title can name a tool they never used');
  await choose(jobs, { work: 'AI', place: 'Remote', years: 4 }, { ask: async ({ prompt }) => { asked = prompt; return { best: [1] }; } });
  assert.ok(!asked.includes('they_said_no_to'), 'nothing is said about rules they do not have');
  const lastTitle = async (years) => { await choose(jobs, { work: 'AI', place: 'Remote', years, cv: '## Work Experience\n\n### Acme -- Pune\n\n**Engineering Manager**\n2022 - 2026\n' }, { ask: async ({ prompt }) => { asked = prompt; return { best: [1] }; } }); return asked.match(/Their last title: (.+)/)?.[1]; };
  assert.deepEqual([await lastTitle(12), await lastTitle(0)], ['Engineering Manager', undefined], 'who leads engineers is not sent to write code, and the internship of a graduate is no level');
  // One odd title among thousands would stop each look, for ever.
  const refuses = async () => { throw Object.assign(new Error('no'), { refused: true }); };
  assert.deepEqual((await choose(jobs, { work: 'AI', place: 'Remote', years: 4 }, { ask: refuses, limit: 1 })).map((job) => job.company), ['Mock Metals']);
  assert.equal((await sortTitles(jobs, 'notes', { ask: refuses })).size, 0);
  await assert.rejects(sortTitles(jobs, 'notes', { ask: async () => { throw new Error('busy'); } }), /busy/);
});

test('where they live, and from home, comes before a city they would move to', async () => {
  const jobs = ['Bangalore, India', 'Local Office Pune, India', 'India', 'Remote - India', 'IND-Pune-Kharadi'].map((place, i) => ({ url: `https://a.example/${i}`, company: `Mock ${i}`, title: 'SDET', place, posted: null }));
  const order = async (them) => (await choose(jobs, { work: 'Testing', years: 5, ...them }, { ask: async ({ prompt }) => ({ best: prompt.match(/^\d+(?=\. SDET)/gm).map(Number).reverse() }) })).map((job) => job.company.slice(-1)).join('');
  const cv = '# Asha Rao\n\n**Location:** Pune, India';
  assert.equal(await order({ cities: ['Pune', 'Bengaluru'], place: 'Remote from India, or Pune or Bengaluru', cv }), '43120', 'and among those the order of the pick stays');
  assert.equal(await order({ cities: ['Pune', 'Bengaluru'], place: 'Pune or Bengaluru', cv }), '41320');
  assert.equal(await order({ cities: ['Bengaluru'], place: 'Bengaluru', cv }), '04321', 'one who wants to leave Pune');
  assert.equal(await order({ place: 'Anywhere' }), '43210');
});

test('a look reads the best titles of all that wait, never the first on the list, and leaves the rest', async () => {
  const waiting = Array.from({ length: 90 }, (_, i) => ({ url: `https://a.example/${i}`, company: `Mock ${i}`, title: 'ML Engineer', posted: null }));
  const tracked = [{ url: 'https://b.example/1', company: 'Applied', title: 'ML Engineer' }];
  const asked = [];
  const ask = async ({ prompt, schema }) => { asked.push(prompt); return { best: Array.from({ length: schema.properties.best.maxItems }, (_, i) => 90 - i) }; };
  const jobs = await bestToRead({ tracked, waiting }, 40, { ask });
  assert.deepEqual([jobs.length, jobs[0].company, jobs[1].company, asked.length], [40, 'Applied', 'Mock 89', 1]);
  assert.match(asked[0], /^90\. ML Engineer/m, 'every title is weighed');
  assert.equal((await bestToRead({ tracked, waiting: waiting.slice(0, 39) }, 40, { ask })).length, 40);
  assert.equal(asked.length, 1, 'and few enough need no choosing');
});

test('a job near them is weighed before thousands of newer ones elsewhere, also when nobody says how old it is', async () => {
  const far = Array.from({ length: 3_000 }, (_, i) => ({ id: `far${i}`, company: `Mock ${i}`, title: 'ML Engineer', place: 'Chennai, India', posted: '2026-12-29' }));
  const near = [{ id: 'old', company: 'Mock Metals', title: 'ML Engineer', place: 'Pune, India', posted: '2026-12-01' }, { id: 'undated', company: 'Mock Mills', title: 'ML Engineer', place: 'Pune, India', posted: null }];
  let asked;
  const best = await choose([...far, ...near], { work: 'AI', place: 'An office in Pune', cities: ['Pune'], years: 4 }, { ask: async ({ prompt }) => { asked = prompt; return { best: [2, 1] }; } });
  assert.deepEqual(best.map(({ id }) => id), ['undated', 'old']);
  assert.deepEqual([asked.match(/^\d+\. /gm).length, asked.match(/^3000\. (.*)$/m)[1].split(' | ')[1]], [3_000, 'Mock 2997'], 'and one call never weighs more than it can');
});

test('jobs already in the tracker leave half of a look for new ones, and one that has ended takes no place', async () => {
  const rows = (many, status) => Array.from({ length: many }, (_, i) => ({ url: `https://b.example/${status}/${i}`, company: status, role: 'ML Engineer', status }));
  const tracked = trackedJobs([...['Rejected', 'Discarded', 'SKIP', 'Hired'].flatMap((status) => rows(20, status)), ...rows(45, 'Evaluated')]);
  assert.deepEqual([tracked.length, tracked[0].company], [45, 'Evaluated']);
  const waiting = Array.from({ length: 90 }, (_, i) => ({ url: `https://a.example/${i}`, company: `New ${i}`, title: 'ML Engineer', posted: null }));
  const ask = async ({ schema }) => ({ best: Array.from({ length: schema.properties.best.maxItems }, (_, i) => i + 1) });
  const fresh = async (left) => (await bestToRead({ tracked, waiting: waiting.slice(0, left) }, 40, { ask })).filter(({ company }) => company.startsWith('New')).length;
  assert.deepEqual([await fresh(90), await fresh(5), await fresh(0)], [20, 5, 0]);
  assert.equal((await bestToRead({ tracked, waiting: [] }, 40, { ask })).length, 40, 'all of it when nothing new waits');
});

test('the first pick hears their hard rules, so no place goes to a job the next step would drop', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-pick-'));
  const before = process.env.CALLBACK_ROOT;
  process.env.CALLBACK_ROOT = root;
  t.after(() => { if (before === undefined) delete process.env.CALLBACK_ROOT; else process.env.CALLBACK_ROOT = before; rmSync(root, { recursive: true, force: true }); });
  mkdirSync(path.join(root, 'modes'));
  writeFileSync(path.join(root, 'modes', '_profile.md'), '## Your Comp Targets\n\n- **Target:** 50 lakh.\n\n## Dealbreakers (hard no)\n\n- No gambling companies\n');
  let asked;
  const waiting = ['Mock Dice', 'Mock Metals'].map((company, i) => ({ url: `https://a.example/${i}`, company, title: 'ML Engineer', posted: null }));
  await bestToRead({ waiting }, 1, { ask: async ({ prompt }) => { asked = prompt; return { best: [2] }; } });
  assert.match(asked, /<they_said_no_to>\n## Dealbreakers \(hard no\)\n\n- No gambling companies\n<\/they_said_no_to>/);
  assert.ok(!asked.includes('50 lakh'), 'and nothing else from their notes');
  assert.ok(!asked.includes('what_happened_before'), 'someone who has not applied gets the question as it was');
  mkdirSync(path.join(root, 'data'));
  writeFileSync(path.join(root, 'data', 'applications.md'), '| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-12-01 | Mock Metals | Data Engineer | 3.2/5 | Interview | | | | |\n');
  await bestToRead({ waiting }, 1, { ask: async ({ prompt }) => { asked = prompt; return { best: [2] }; } });
  assert.match(asked, /<what_happened_before>\n## What happened with jobs before\n[\s\S]*\n- Data Engineer: it led to an interview\n<\/what_happened_before>\n\nReturn/);
});

test('the daily pick hears what they said about the work and the companies, in their own words, and no pay', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-pick-'));
  const before = process.env.CALLBACK_ROOT;
  process.env.CALLBACK_ROOT = root;
  t.after(() => { if (before === undefined) delete process.env.CALLBACK_ROOT; else process.env.CALLBACK_ROOT = before; rmSync(root, { recursive: true, force: true }); });
  for (const dir of ['modes', 'config']) mkdirSync(path.join(root, dir));
  writeFileSync(path.join(root, 'config', 'profile.yml'), 'target_roles:\n  primary: ["ML Engineer"]\ncompensation:\n  minimum: "₹41,00,000"\n  currency: INR\n');
  writeFileSync(path.join(root, 'modes', '_profile.md'), '## Your Target Roles\n\n| Role | The work |\n|---|---|\n| **ML Engineer** | Models |\n\nAsked "What do you want more of?" Said by them on 2026-12-01: "evaluations, not under ₹41,00,000"\n\n## Work They Want Less Of\n\nSaid by them on 2026-12-01: "dashboards"\n\n## Your Natural Level & Company-Stage Calibration\n\nReal jobs they said yes to when we met: "ML Engineer at Mock Mills"\n\n## What They Would Trade\n\nThey want, told on 2026-12-01: "a smaller title for better work"\n\n## Companies They Want\n\nSaid by them on 2026-12-01: "Mock Metals"\n\n## Dealbreakers (hard no)\n\n- No job that pays under ₹41 lakh\n- No crypto\n');
  let asked;
  const waiting = ['Mock Dice', 'Mock Metals'].map((company, i) => ({ url: `https://a.example/${i}`, company, title: 'ML Engineer', posted: null }));
  await bestToRead({ waiting }, 1, { ask: async ({ prompt }) => { asked = prompt; return { best: [2] }; } });
  assert.match(asked, /They want: ML Engineer\nIn their own words: .*"evaluations, not under .*"\nWork They Want Less Of: .*"dashboards"/);
  assert.match(asked, /"ML Engineer at Mock Mills"\nWhat They Would Trade: .*"a smaller title for better work"/);
  assert.match(asked, /<companies_they_want>\n.*"Mock Metals"\n<\/companies_they_want>/);
  assert.match(asked, /<they_said_no_to>[^<]*- No job that pays under \[private\] ?\n- No crypto\n<\/they_said_no_to>/);
  assert.doesNotMatch(asked, /41|Models|What do you want/);
});

test('what they say later has the open jobs read again that it can change, once, and the old reading stays until then', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-again-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['modes', 'data', 'config']) mkdirSync(path.join(root, dir));
  writeFileSync(path.join(root, 'modes', '_brief.md'), 'The short version.\n');
  const profile = (...rules) => writeFileSync(path.join(root, 'modes', '_profile.md'), `## Dealbreakers (hard no)\n\n${rules.map((rule) => `- ${rule}\n`).join('')}`);
  const at = '2026-12-01T08:00:00.000Z';
  const found = (company, score, over) => { const url = `https://careers.${company.toLowerCase()}.com/jobs/1`; const id = jobId(url); savePost(id, `${company} works in shifts.`, root); saveRead({ id, url, company, title: 'Engineer', place: 'Pune', posted: null, at, state: 'read', score, trust: { verdict: 'verified', reasons: [] }, read: read({ company, fit: fit(4), pay: null }), ...over }, root); };
  for (const [company, score] of [['Alder', 4], ['Birch', 3.5], ['Cedar', 3.3]]) found(company, score);
  profile('No sales work');
  const asked = [];
  const ask = async ({ task, prompt, check }) => {
    asked.push(task === 'read_job' ? prompt.match(/^Company: (.*)$/m)[1] : prompt.match(/<new>\n(.*)\n<\/new>/s)[1]);
    if (task !== 'read_job') return { again: prompt.match(/^\d+(?=\. )/gm).map(Number) };
    if (/Birch/.test(prompt)) throw new Error('It could not be used.');
    const answer = read({ top_reason: 'The work fits.', top_worry: 'It is shift work.', company: 'Alder', fit: { ...fit(4), work: 2 }, dealbreakers: [] });
    assert.equal(check(answer), null);
    return answer;
  };
  const again = async () => { asked.length = 0; await readAgain(root, { ask }); return asked.sort(); };
  assert.deepEqual(await again(), [], 'the first time I only write down what I know of them');
  assert.deepEqual(await again(), []);
  profile('No sales work', 'No regular night shifts');
  noteLook(root);
  found('Damson', 4, { at: new Date().toISOString() });
  await new Promise((go) => setTimeout(go, 5));
  assert.deepEqual(await again(), ['- No regular night shifts', 'Alder', 'Birch'], 'not the one far under the line, and not the one read with it in mind');
  const now = Object.fromEntries([...loadReads(root).values()].map((entry) => [entry.company, [entry.score, entry.at]]));
  assert.deepEqual(now.Alder, [3.4, at], 'it does not become a new job');
  assert.deepEqual(now.Birch, [3.5, at], 'a reading that failed leaves the old one');
  assert.deepEqual(await again(), [], 'each change is asked about once');
});

test('a limit they take back gives back the jobs it held, a CV counts only by a skill that is new, and a job that closed meanwhile stays closed', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-back-'));
  const before = process.env.CALLBACK_ROOT;
  process.env.CALLBACK_ROOT = root;
  t.after(() => { if (before === undefined) delete process.env.CALLBACK_ROOT; else process.env.CALLBACK_ROOT = before; rmSync(root, { recursive: true, force: true }); });
  for (const dir of ['config', 'modes', 'data']) mkdirSync(path.join(root, dir));
  writeFileSync(path.join(root, 'config', 'profile.yml'), 'candidate:\n  full_name: Test Person\n  location: "Pune, India"\n');
  const profile = (...rules) => writeFileSync(path.join(root, 'modes', '_profile.md'), `## Dealbreakers (hard no)\n\n${rules.map((rule) => `- ${rule}\n`).join('')}`);
  const cv = (skills) => writeFileSync(path.join(root, 'cv.md'), `# Test Person\n\n## Skills\n\n${skills}\n`);
  writeFileSync(path.join(root, 'modes', '_brief.md'), 'You build search.\n');
  const long = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
  const urlOf = (company) => `https://careers.${company.toLowerCase()}.com/jobs/1`;
  const found = (company, days, over) => { const url = urlOf(company); savePost(jobId(url), `${company} works in shifts.`, root); saveRead({ id: jobId(url), url, company, title: 'Engineer', place: 'Pune', posted: null, at: long(days), state: 'read', score: 2.5, trust: { verdict: 'verified', reasons: [] }, read: read({ company, fit: fit(4), pay: null, dealbreakers: [{ what: 'It is shift work.', quote: null }] }), ...over }, root); };
  found('Alder', 5);
  found('Birch', 60);
  found('Cedar', 5, { score: 4, read: read({ company: 'Cedar', fit: fit(4), pay: null }) });
  profile('No regular night shifts', 'No sales work');
  cv('Python, SQL');
  noteWhatIKnow(root);
  assert.equal(toReadAgain(root), false);
  const asked = [];
  const again = async (meanwhile = () => {}) => {
    asked.length = 0;
    await readAgain(root, { ask: async ({ task, prompt }) => {
      asked.push(task === 'read_job' ? prompt.match(/^Company: (.*)$/m)[1] : prompt.match(/<new>\n(.*)\n<\/new>/s)[1]);
      if (task !== 'read_job') return { again: prompt.match(/^\d+(?=\. )/gm).map(Number) };
      meanwhile();
      return read({ top_reason: 'The work fits.', top_worry: 'It is shift work.', fit: fit(4) });
    } });
    return asked.sort();
  };
  profile('No sales work');
  assert.equal(toReadAgain(root), true);
  assert.deepEqual(await again(), ['Alder', 'They took this back: - No regular night shifts'], 'one from two months ago has mostly closed, and one it did not hold back lost nothing');
  const entryOf = (company) => loadReads(root).get(jobId(urlOf(company)));
  assert.deepEqual([entryOf('Alder').score, entryOf('Alder').read.dealbreakers], [4, []]);

  cv('SQL and Python every day');
  assert.deepEqual([toReadAgain(root), await again()], [false, []], 'the same skills in other words');
  cv('SQL and Python every day\n\nKubernetes');
  assert.deepEqual(await again(() => { if (entryOf('Cedar').state === 'read') saveRead({ ...entryOf('Cedar'), state: 'closed' }, root); }), ['Alder', 'Cedar', 'On their CV: Kubernetes']);
  assert.deepEqual([entryOf('Cedar').state, entryOf('Cedar').read_at], ['closed', undefined], 'it closed while I read it');

  const file = path.join(root, 'data', 'read-for.json');
  writeWhole(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), left: [jobId(urlOf('Cedar'))] }));
  assert.deepEqual([toReadAgain(root), await again(), toReadAgain(root)], [true, [], false], 'one that closed is not waited for');

  writeWhole(file, '{"lines":7}');
  assert.deepEqual([toReadAgain(root), await again()], [false, []], 'a file that says nothing is written anew');
  assert.ok(Array.isArray(JSON.parse(readFileSync(file, 'utf8')).lines));
});

test('older posts are held against new wishes for 200 posts a day, what did not fit waits for the next day in one question, and a wish said again on another day is not new', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-daily-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['modes', 'data', 'config']) mkdirSync(path.join(root, dir));
  writeFileSync(path.join(root, 'modes', '_brief.md'), 'The short version.\n');
  const wishes = (day, ...rules) => writeFileSync(path.join(root, 'modes', '_profile.md'), `## Companies They Want\n\nAsked "Which ones?" Said by them on ${day}: "small ones"\n\n## Dealbreakers (hard no)\n\n${rules.map((rule) => `- ${rule}\n`).join('')}`);
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-10T08:00:00Z') });
  for (let n = 0; n < 90; n += 1) { const url = `https://careers.alder${n}.com/jobs/1`; savePost(jobId(url), 'We work in shifts.', root); saveRead({ id: jobId(url), url, company: `Alder ${n}`, title: 'Engineer', place: 'Pune', posted: null, at: '2026-12-01T08:00:00.000Z', state: 'read', score: 4, trust: { verdict: 'verified', reasons: [] }, read: read({ company: `Alder ${n}`, fit: fit(4), pay: null }) }, root); }
  wishes('2026-12-01', 'No sales work');
  noteWhatIKnow(root);
  wishes('2026-12-09', 'No sales work');
  assert.equal(toReadAgain(root), false, 'the same words on another day');
  const looked = async () => { let [posts, about] = [0, '']; await readAgain(root, { ask: async ({ prompt }) => { posts += prompt.match(/<post>/g).length; about = prompt.match(/<new>\n(.*)\n<\/new>/s)[1]; return { again: [] }; } }); return [posts, about]; };
  wishes('2026-12-09', 'No sales work', 'No shifts');
  assert.deepEqual(await looked(), [90, '- No shifts']);
  wishes('2026-12-09', 'No sales work', 'No shifts', 'No crypto');
  assert.deepEqual(await looked(), [90, '- No crypto']);
  wishes('2026-12-09', 'No sales work', 'No shifts', 'No crypto', 'No games');
  assert.deepEqual([toReadAgain(root), await looked(), toReadAgain(root)], [true, [0, ''], false], 'the day is full');
  wishes('2026-12-09', 'No sales work', 'No shifts', 'No crypto', 'No games', 'No banks');
  assert.deepEqual([toReadAgain(root), await looked()], [false, [0, '']]);
  t.mock.timers.setTime(Date.parse('2026-12-11T08:00:00Z'));
  assert.deepEqual([toReadAgain(root), await looked(), toReadAgain(root)], [true, [90, '- No games\n- No banks'], false], 'nothing they said is lost');
});

test('the words about the hours can stand in the title', () => {
  const answer = read({ top_reason: 'The work fits.', top_worry: 'It is shift work.', fit: fit(4), hours: { kind: 'shifts', quote: 'Night Shift' } });
  const notes = { text: '', years: 4 };
  assert.equal(checkRead(answer, 'You build search.', notes, { title: 'Engineer, Night Shift' }), null);
  assert.match(checkRead(answer, 'You build search.', notes, { title: 'Engineer' }), /Night Shift/);
});

test('a post that names another employer is asked for again once, when no worry says so', async () => {
  const post = 'You build search in Python. You are employed by our local partner, Northbeam Payroll.';
  const heard = [];
  const made = read({ fit: fit(4), open_to_them: 'yes', top_worry: 'The team is small.', top_reason: 'The work fits.' });
  await readPost({ id: 'a', company: 'Alder', title: 'Engineer', place: 'Pune' }, post, { notes: 'notes', ask: async ({ check }) => { heard.push(check(made, 0), check(made, 1), check({ ...made, top_worry: 'Another company employs you.' }, 0)); return made; } });
  assert.match(heard[0], /another company would employ or pay them/);
  assert.deepEqual(heard.slice(1), [null, null]);
});

test('a place they picked abroad is named to who sorts the titles and who reads the posts, and nobody else hears of one', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-abroad-'));
  const before = process.env.CALLBACK_ROOT;
  process.env.CALLBACK_ROOT = root;
  t.after(() => { if (before === undefined) delete process.env.CALLBACK_ROOT; else process.env.CALLBACK_ROOT = before; rmSync(root, { recursive: true, force: true }); });
  mkdirSync(path.join(root, 'config'));
  const lives = (location) => writeFileSync(path.join(root, 'config', 'profile.yml'), JSON.stringify({ candidate: { location: 'Lagos, or Austin, TX' }, location })); // JSON is YAML
  const job = { id: 'a', company: 'Mock Metals', title: 'ML Engineer', place: 'Berlin' };
  const told = async () => {
    const heard = [];
    await sortTitles([job], 'notes', { ask: async ({ system }) => { heard.push(system); return { drop: [] }; } });
    await readPost(job, 'A post.', { notes: 'notes', ask: async ({ system }) => { heard.push(system); return read({ fit: fit(4), open_to_them: 'unclear' }); } });
    return heard;
  };
  lives({ country: 'Nigeria', city: 'London and Berlin' });
  for (const system of await told()) {
    assert.match(system, /places they picked[^\n]*: London, Berlin\. /);
    assert.doesNotMatch(system, /\{\w+\}/);
  }
  lives({ country: 'Nigeria', city: 'Lagos' });
  for (const system of await told()) assert.doesNotMatch(system, /places they picked|\{\w+\}/);
  assert.equal(readerPrompt('Nigeria', ['Berlin']).split('\n').length, readerPrompt('Nigeria').split('\n').length + 1, 'one line more, and every other one as it was');

  const abroad = (location) => { lives(location); return placesAbroad(root); };
  for (const [country, city] of [['Nigeria', 'Lagos, Hamburg'], ['Nigeria', 'Lagos, Europe'], ['Germany', 'Berlin, Basel'], ['United States', 'Austin, London'], ['United States', 'Austin, Toronto'], ['Canada', 'Toronto, Oslo']]) assert.deepEqual(abroad({ country, city }), city.split(', '), 'a place I do not know, or one that is known best in another country');
  for (const [country, city] of [['United States', 'Austin'], ['India', 'Pune and Kochi'], ['the Netherlands', 'Amsterdam'], ['', 'Hamburg']]) assert.deepEqual(abroad({ country, city, needs_visa_in: ['United Kingdom'] }), [], country);
  assert.deepEqual(abroad({}), []);
});

test('sites that refuse software are never opened by it', async () => {
  for (const url of ['https://in.linkedin.com/jobs/view/1', 'https://www.naukri.com/job-1', 'https://cutshort.io/job/1', 'https://hiring.cafe/job/1', 'https://hiringcafe.com/job/1']) assert.deepEqual(await fetchPost(url), { refused: true });
});

test('a post that would not open is tried three times', () => {
  assert.deepEqual([{ state: 'unread' }, { state: 'unread', tries: 2 }, { state: 'unread', tries: 3 }, { state: 'read' }, { state: 'closed' }].map(worthAnotherTry), [true, true, false, false, false]);
});

test('when a hiring system gives too little to be a post, its page is opened too', async () => {
  const url = 'https://job-boards.greenhouse.io/acme/jobs/12';
  const open = (start) => openPost(url, start, async () => false);
  const ways = (page) => { const asked = []; return [asked, async (script) => { asked.push(script); return script.includes('fetch-jd') ? { code: 0, stdout: 'Engineer\n\nRequirements' } : page; }]; };
  const whole = 'You build agents in Python. '.repeat(20);
  const [asked, start] = ways({ code: 0, stdout: JSON.stringify({ url, text: whole }) });
  assert.deepEqual(await open(start), { text: whole, at: url });
  assert.deepEqual(asked, ['engine/fetch-jd.mjs', 'engine/browser-extract.mjs']);
  for (const stderr of ['', '{"code":"access_blocked"}', '{"code":"empty_text","body_text":"Menu"}']) assert.deepEqual(await open(ways({ code: 1, stdout: '', stderr })[1]), { text: 'Engineer\n\nRequirements' }, 'the little there is stays');
  assert.deepEqual(await open(async (script) => (script.includes('fetch-jd') ? { code: 0, stdout: whole } : assert.fail('a whole post needs no browser'))), { text: whole });
});

test('a page that robots.txt closes to everyone is not opened', async () => {
  const url = 'https://jobs.example.com/12';
  assert.deepEqual(await openPost(url, () => assert.fail('nothing opens it'), async () => true), { refused: true });
});

test('a site that keeps the page of a closed job up is asked whether the job is still on its list', async (t) => {
  const url = 'https://www.atlassian.com/company/careers/details/99901';
  const text = `Backend Engineer. ${'You build services with the team and own them in production. '.repeat(20)} Apply for this job`;
  const page = async (script) => ({ code: 0, stdout: script.includes('fetch-jd') ? text : JSON.stringify({ text, url }) });
  const listOf = (...ids) => `<script>window._uniformPreloadedComposition=${JSON.stringify({ slots: [{ type: 'careersGallery', parameters: { data: { value: ids.map((id) => ({ fields: { id } })) } } }] })}</script>`;
  const answers = (answer) => t.mock.method(globalThis, 'fetch', answer);
  const look = (link = url, shut = async () => false) => fetchPost(link, 'Backend Engineer', (address) => openPost(address, page, shut));

  answers(async () => new Response(listOf(12345)));
  assert.match((await look()).closed, /no longer lists it/);
  answers(async () => new Response(listOf(12345, 99901)));
  assert.equal((await openPost(url, page, async () => false)).text, text);
  for (const answer of [async () => new Response('', { status: 500 }), async () => new Response('<p>Back soon</p>'), async () => { throw new Error('too slow'); }]) {
    answers(answer);
    assert.equal((await openPost(url, page, async () => false)).text, text, 'no clear answer is no proof that it closed');
  }
  answers(async () => new Response('', { status: 403 }));
  assert.deepEqual(await openPost(url, page, async () => false), { refused: true }, 'a site that says no is not asked a second way');
  answers(() => assert.fail('robots.txt closes the list'));
  assert.equal((await openPost(url, page, async (address) => address !== url)).text, text);

  answers(async () => new Response(JSON.stringify({ status: 1, data: { jobUnionId: '7', jobStatus: '001' } })));
  assert.ok((await look('https://zhaopin.meituan.com/web/position/detail?jobUnionId=7')).closed);
  answers(() => assert.fail('the first reader already asks this hiring system'));
  assert.equal((await openPost('https://job-boards.greenhouse.io/acme/jobs/12', page, async () => false)).text, text);
});

test("a post on Oracle's hiring site is read from the address the page itself uses", async () => {
  const asked = [];
  const get = (item) => async (url) => { asked.push(url); return { ok: true, json: async () => ({ items: item ? [item] : [] }) }; };
  const url = 'https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/2108';
  const text = await oraclePost(url, get({ Title: 'AI Lead', PrimaryLocation: 'Bengaluru, India', ExternalPostedStartDate: '2026-12-12T00:00:00+00:00', ExternalDescriptionStr: '<p>Build agents.</p><ul><li>In Python</li></ul><p style="display:none">Not on the page</p>' }));
  assert.doesNotMatch(text.text, /Not on the page/);
  assert.match(text.text, /^AI Lead\n\nBengaluru, India\n\nBuild agents\./);
  assert.match(asked[0], /^https:\/\/acme\.fa\.us2\.oraclecloud\.com\/hcmRestApi\/.*Id=%222108%22,siteNumber=CX_1001$/);
  assert.equal(text.posted, '2026-12-12');
  assert.ok((await oraclePost(url, get({ Title: 'AI Lead', ExternalDescriptionStr: `<p>${'Build agents. '.repeat(3_000)}</p>` }))).text.length > 40_000, 'a long post is kept whole, so I can tell that I read only a part of it');
  assert.match((await oraclePost(url, get(null))).closed, /no longer has it/);
  assert.deepEqual(await oraclePost(url, async () => ({ ok: false, status: 403 })), { refused: true }, 'a hiring system that says no is not opened another way');
  assert.equal(await oraclePost(url, get({ Title: 'Data Scientist' })), null, 'a job with no description is left to the page itself');
  assert.equal(await oraclePost('https://oraclecloud.com.evil.test/sites/CX_1/job/1', get({ Title: 'x' })), null);
  assert.equal(asked.length, 4);
});

test('a page that lost the job is closed, and one that never mentions it describes nothing', () => {
  const list = 'https://acme.example/apply/jobs';
  assert.equal(leftFor(`${list}/details/VIkDf4enjx`, list, 'Search Applied AI Engineer Remote', 'Applied AI Engineer'), true, 'the list above it');
  assert.equal(leftFor('https://acme.example/global/en/job/R-293966/Data-Scientist', 'https://acme.example/us/en', 'Explore job openings and careers', 'Data Scientist'), true);
  assert.equal(leftFor('https://acme.example/jobs/293966', 'https://acme.example/careers/data-scientist', 'Data Scientist, Pune', 'Data Scientist'), false, 'a new address for the same job');
  assert.equal(leftFor(list, list, '', 'x'), false);
  const words = 'You will build and run models with a small team that ships every week. '.repeat(6);
  assert.equal(describes(`Data Scientist\n${words}`, 'Lead Data Scientist'), true);
  assert.equal(describes(`All open roles. First name. Email. ${words}`, 'AI Analyst'), false);
  assert.equal(describes('Data Scientist, Pune. Apply now', 'Data Scientist'), false);
  assert.equal(describes(`Développeur logiciel\n${words}`, 'Développeur logiciel'), true);
});

test('a post in a language without spaces is a post, and a cookie notice in it is none', () => {
  const japanese = '機械学習エンジニア\n株式会社サンプル地図は、地図データを扱うソフトウェアを開発しています。あなたは推薦モデルの設計、学習、評価、本番運用までを担当します。Python を使った開発経験が三年以上必要です。勤務地は東京都渋谷区、週三日出社です。応募資格は、機械学習モデルを本番環境で運用した経験と、日本語での会話力です。選考は書類、技術面接、最終面接の順に進みます。';
  const thai = 'วิศวกรซอฟต์แวร์\nบริษัทตัวอย่างแผนที่พัฒนาซอฟต์แวร์สำหรับข้อมูลแผนที่ คุณจะออกแบบและพัฒนาระบบค้นหา ดูแลระบบที่ใช้งานจริง และทำงานร่วมกับทีมขนาดเล็กในกรุงเทพ ผู้สมัครต้องมีประสบการณ์เขียนโปรแกรมอย่างน้อยสามปี เข้าใจฐานข้อมูล และสื่อสารภาษาไทยได้ดี เราสัมภาษณ์สองรอบ รอบแรกคุยกับทีม และรอบที่สองทำโจทย์ร่วมกัน';
  const chinese = '机器学习工程师\n示例地图公司开发处理地图数据的软件。你将负责推荐模型的设计、训练、评估和上线运行。要求三年以上开发经验，熟悉数据库，并有在生产环境中运行机器学习模型的经验。工作地点在上海，每周三天到办公室。面试包括简历筛选、技术面试和最终面试，通过后我们会在一周内给你答复。';
  const jobs = [['機械学習エンジニア', japanese], ['วิศวกรซอฟต์แวร์', thai], ['机器学习工程师', chinese]];
  for (const [title, post] of jobs) assert.equal(describes(post, title), true, title);
  const cookies = [
    '当サイトでは、利便性の向上とアクセス解析のためにクッキーを使用しています。「同意する」をクリックすると、すべてのクッキーの使用に同意したことになります。設定はいつでも変更できます。詳しくはプライバシーポリシーをご覧ください。',
    'เว็บไซต์นี้ใช้คุกกี้เพื่อพัฒนาประสบการณ์การใช้งานของคุณ คุณสามารถศึกษารายละเอียดได้ที่นโยบายความเป็นส่วนตัว และเปลี่ยนการตั้งค่าได้ทุกเมื่อ ยอมรับทั้งหมด ตั้งค่าคุกกี้',
    '本网站使用 Cookie 来改善您的浏览体验并分析访问量。点击“接受”即表示您同意我们使用所有 Cookie。您可以随时更改设置。详情请参阅我们的隐私政策。',
  ];
  for (const [i, notice] of cookies.entries()) for (const text of [notice, notice.repeat(4)]) assert.equal(describes(text, jobs[i][0]), false, text);
  for (const [title, post] of jobs) assert.equal(describes(post.slice(0, 40), title), false, 'a title and a button are too short in any language');
});

test("the day a post was put up comes from the employer's own hiring system", async () => {
  const url = 'https://acme.keka.com/careers/jobdetails/88375';
  const board = async (address) => (/^https:\/\/acme\.keka\.com/.test(address) ? [{ url: 'https://acme.keka.com/careers/jobdetails/1', postedAt: Date.UTC(2026, 0, 1) }, { url, postedAt: Date.UTC(2026, 8, 14) }] : null);
  const nothing = async () => ({ company: null, posted: null });
  assert.equal(await firstPosted(url, { facts: async () => ({ posted: '2025-06-25' }), list: () => assert.fail('the post itself gave it') }), '2025-06-25');
  assert.equal(await firstPosted(url, { facts: nothing, list: board }), '2026-09-14', 'the list of all their jobs has it');
  assert.equal(await firstPosted('https://acme.com/jobs/1', { facts: async () => null, list: board }), null);
  assert.equal(await firstPosted('https://himalayas.app/companies/acme/jobs/1', { facts: nothing, list: () => assert.fail("a job board gives the day it was copied") }), null);
  assert.equal(await firstPosted('https://acme.wd5.myworkdayjobs.com/en-US/External/job/Pune/Engineer_R1', { facts: nothing, list: () => assert.fail('a list of thousands takes minutes and says no more') }), null);
});

test('a post that says it is over is closed, even when the employer still hands it out', () => {
  const url = 'https://jobs.acme.com/1';
  const post = 'Lead AI Engineer\nBengaluru\n\nNo longer accepting applications.\n\nYou would build agents for a team of eight, with your own choice of tools and models.';
  assert.equal(saysClosed(url, post), true);
  assert.equal(saysClosed(url, post.replace('No longer accepting applications.', 'We are no longer accepting applications from staffing agencies.')), false);
  const saying = (line) => post.replace('No longer accepting applications.', line);
  for (const line of [
    'Since 2019, people like you made 40,000 jobs found on Lumenfield.', 'Similar jobs\n24 jobs found\nData Engineer',
    'You will own the alerts for when a job expired in our Sidekiq queue.', 'You will fix the error our API gives for a job not found in the queue.',
    'This position has removed all travel.',
  ]) assert.equal(saysClosed(url, saying(line)), false, line);
  for (const line of ['Job not found', 'JOB EXPIRED', 'This position has been removed.']) assert.equal(saysClosed(url, saying(line)), true, line);
});

test('a closing date that has passed asks for a look, and never softens a worse verdict', () => {
  const fine = { verdict: 'verified', reasons: ['Open'] };
  assert.equal(pastClosing(fine, '2026-01-10', '2026-01-10'), fine, 'the last day still counts');
  assert.equal(pastClosing(fine, 'soon', '2026-01-10'), fine);
  assert.deepEqual(pastClosing(fine, '2026-01-09', '2026-01-10'), { verdict: 'check', reasons: ['Its closing date was 9 January, though the page was still up'] });
  assert.equal(pastClosing({ verdict: 'check', reasons: ['Old'] }, '2026-01-09', '2026-01-10').reasons.length, 2);
  assert.equal(pastClosing({ verdict: 'fake', reasons: ['Money'] }, '2026-01-09', '2026-01-10').verdict, 'fake');
});

test('a last day within the week is said in words, and any other is left out', () => {
  const said = (day) => closingWords(day, '2026-01-07');
  assert.deepEqual(['2026-01-07', '2026-01-08', '2026-01-11'].map(said), ['Closes today', 'Closes tomorrow', 'Closes on Sunday']);
  assert.deepEqual(['2026-01-06', '2026-01-14', null, 'soon'].map(said), [null, null, null, null]);
});

test('sites that refuse software are left for the person to open', async () => {
  assert.deepEqual(await fetchPost('https://in.linkedin.com/jobs/view/1', '', () => assert.fail('nothing is started to read it')), { refused: true });
});

test('a link that leads to the careers home page is tried at its other address before the job counts as closed', async () => {
  const post = `AI Engineer. ${'We build agents that settle claims. '.repeat(20)}`;
  const home = `Search our jobs. ${'Life here, benefits and teams. '.repeat(20)}`;
  const site = (pages) => async (url) => pages[new URL(url).pathname.split('/')[1]] ?? {};
  const at = (region) => `https://careers.acme.com/${region}/en`;
  const link = `${at('global')}/job/R174269/AI-Engineer`;
  const real = await fetchPost(link, 'AI Engineer', site({ global: { text: post, at: link }, us: { text: home, at: at('global') } }));
  assert.deepEqual([Boolean(real.text), real.url], [true, undefined], 'this employer uses /global/en itself');
  const moved = await fetchPost(link, 'AI Engineer', site({ global: { text: home, at: at('us') }, us: { text: post, at: `${at('us')}/job/R174269/AI-Engineer` } }));
  assert.equal(moved.url, `${at('us')}/job/R174269/AI-Engineer`);
  assert.ok((await fetchPost(link, 'AI Engineer', site({ global: { text: home, at: at('us') }, us: { closed: 'Gone' } }))).closed);
  assert.deepEqual(await fetchPost(link, 'AI Engineer', site({ global: { text: home, at: at('us') } })), {}, 'not being able to look is not proof that it closed');
});

test('a page where no post was found is closed when it says so, read when the post is there, and otherwise left for another try', async () => {
  const link = 'https://apply.example.com/j/1B3A632586';
  const page = (seen, at = link) => () => ({ seen, at });
  const post = `AI Engineer\n${'You build the search that hospitals use every day. '.repeat(12)}`;
  assert.ok((await fetchPost(link, 'AI Engineer', page('Page not found.\nWe cannot find this page.', 'https://apply.example.com/oops'))).closed);
  assert.equal((await fetchPost(link, 'AI Engineer', page(post))).text, post);
  assert.equal((await fetchPost(link, 'AI Engineer', () => ({ text: `Job type: Full time\nPosted: 2026-12-10\n\n${post}`, at: link }))).posted, '2026-12-10', 'the day above the post needs no second look');
  assert.deepEqual(await fetchPost(link, 'AI Engineer', page(`${post}\n…\n${post}`)), {}, 'half a post could hide the line that rules it out');
  assert.deepEqual(await fetchPost(link, 'AI Engineer', page('Checking your browser', 'https://apply.example.com/check')), {}, 'a bot check says nothing about the job');
});

test('the signs of a scam are listed once, in the prompt, with what is no sign', () => {
  const prompt = readFileSync(new URL('../../agent/prompts/read-job.md', import.meta.url), 'utf8');
  for (const said of ['a cheque to pass on', 'other people to bring in', 'pay that does not fit the work', 'a short take-home task', 'checks after an offer']) assert.ok(prompt.includes(said), said);
  assert.match(readFileSync(new URL('../../agent/read-jobs.mjs', import.meta.url), 'utf8'), /scam_sign: nullable\('string'\),/, 'a second list in the schema has to be kept in step by hand');
});
