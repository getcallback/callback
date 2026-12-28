import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = mkdtempSync(path.join(os.tmpdir(), 'callback-profiles-'));
process.env.CALLBACK_ROOT = root;
const { byDemand, markCopied, profileSites, writeProfiles } = await import('../../agent/profiles.mjs');
test.after(() => rmSync(root, { recursive: true, force: true }));

const put = (file, content) => { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), typeof content === 'string' ? content : JSON.stringify(content)); };
const cvWith = (changes = {}) => ({
  page_format: 'a4', candidate: { name: 'Tara Quill', title: 'Senior AI Engineer', phone: '+91 00000 00000', email: 'tara@example.com', location: 'Bengaluru, India' },
  experience: [{ company: 'Kitebird Labs', role: 'Senior AI Engineer', dates: 'Mar 2024 - Now', bullets: ['Cut wrong answers from 14% to 3%'] }, { company: 'Fernway Systems', role: 'ML Engineer', dates: 'Jul 2021 - Feb 2024', bullets: ['Read invoices in 6 languages'] }],
  projects: [{ name: 'Second Reader', badge: 'Open Source', description: 'Checks quotes' }], skills: [{ category: 'AI', items: 'Python | RAG | PyTorch' }], ...changes,
});
const country = (name) => put('config/profile.yml', `location:\n  country: ${name}\ncompensation:\n  minimum: ₹42 lakh fixed\n`);
country('India');
put('modes/_profile.md', '');
put('config/cv-facts.json', { forbidden_phrases: ['world class'] });

const TEXTS = {
  headline: 'Senior AI Engineer. Document assistants that quote their source', about: 'I build assistants people trust.\n\nCut wrong answers from 14% to 3%.',
  jobs: [{ job: 'Senior AI Engineer, Kitebird Labs', full: '• Cut wrong answers from 14% to 3%', short: 'Cut wrong answers from 14% to 3%' }, { job: 'ML Engineer, Fernway Systems', full: '• Read invoices in 6 languages', short: 'Read invoices in 6 languages' }],
  skills: ['Python', 'RAG'], naukri_headline: 'Senior AI Engineer with Python, RAG and PyTorch in insurance claims', naukri_summary: 'Senior AI Engineer.', bio: 'AI engineer at Kitebird Labs', readme: '# Tara\n\nI build **assistants**.',
};
const write = async (changes = {}, seen = {}) => writeProfiles({ root, ask: async (input) => { seen.input = input; seen.check = input.check; const made = { ...TEXTS, ...changes }; assert.equal(input.check(made), null); return made; } });
const field = (key) => profileSites(root).sites.flatMap((site) => site.fields).find((entry) => entry.key === key);

test('a text that lies, runs over or says they are looking is refused', async () => {
  put('data/cv-approved.json', cvWith());
  const seen = {};
  await write({}, seen);
  const no = (changes, why) => assert.match(seen.check({ ...TEXTS, ...changes }) ?? '', why);
  assert.match(seen.input.system, /Forbidden phrases: world class$/, 'the writer is shown every phrase a draft is refused for');
  no({ headline: 'x'.repeat(221) }, /headline has 221 characters/);
  no({ about: 'Cut wrong answers by 40%' }, /40/);
  no({ about: 'Open to new roles.' }, /tells their employer/);
  no({ naukri_summary: 'Immediate joiner, notice period 30 days' }, /tells their employer/);
  no({ skills: ['Kubernetes'] }, /"Kubernetes" is not in the CV/);
  no({ bio: 'A world class engineer' }, /world class/);
  no({ about: '**I build**' }, /plain text/);
  no({ naukri_headline: 'AI Engineer' }, /at least 50/);
  no({ jobs: [TEXTS.jobs[0], TEXTS.jobs[0]] }, /every job once/);
  assert.doesNotMatch(seen.input.prompt, /tara@example|00000/);
});

test('each site gets the fields it has, and only the sites used where they live', () => {
  const { sites } = profileSites(root);
  assert.deepEqual(sites.map(({ id }) => id), ['linkedin', 'naukri', 'instahyre', 'wellfound', 'github']);
  assert.deepEqual(sites.find(({ id }) => id === 'instahyre').fields.map(({ key }) => key), ['instahyre.skills']);
  assert.equal(field('linkedin.headline').most, 220);
  assert.match(sites[0].seen.says, /Share profile updates/);
  country('Germany');
  assert.deepEqual(profileSites(root).sites.map(({ id }) => id), ['linkedin', 'wellfound', 'github']);
  country('India');
});

test('the skills that fitting jobs ask for come first, so a site that takes few gets those', () => {
  const jobs = [['Python and FastAPI', 'Kubernetes'], ['K8s in production', 'Python'], ['Hybrid search'], []].map((must_have) => ({ read: { must_have } }));
  const plain = ['Go', 'Celery', 'Redis', 'Docker', 'Git', 'Flask', 'Pandas', 'NumPy', 'Airflow', 'dbt'];
  assert.deepEqual(byDemand([...plain, 'hybrid search', 'Kubernetes', 'Python'], [...jobs, {}]), ['Kubernetes', 'Python', 'hybrid search', ...plain], 'one job counts once, and equals keep the order they had');
});

test('when the CV changes I say what changed and which pasted texts are out of date', async () => {
  for (const key of ['linkedin.headline', 'linkedin.Senior AI Engineer, Kitebird Labs', 'linkedin.ML Engineer, Fernway Systems']) assert.equal(markCopied(key, root), true);
  assert.equal(markCopied('linkedin.nothing', root), false);
  assert.equal(field('linkedin.headline').state, 'copied');
  const cv = cvWith({ skills: [{ category: 'AI', items: 'Python | RAG | PyTorch | Ray' }] });
  cv.experience[0].bullets.push('Halved the cost of each answer');
  put('data/cv-approved.json', cv);
  assert.deepEqual([profileSites(root).behind, profileSites(root).changes], [true, ['Changed: Senior AI Engineer, Kitebird Labs', 'New skills: Ray']]);
  const seen = {};
  await write({ jobs: [{ ...TEXTS.jobs[0], full: '• Cut wrong answers from 14% to 3%\n• Halved the cost of each answer' }, { ...TEXTS.jobs[1], full: '• Reworded for no reason' }] }, seen);
  assert.match(seen.input.prompt, /<texts_now>/);
  assert.deepEqual([field('linkedin.headline').state, field('linkedin.Senior AI Engineer, Kitebird Labs').state, field('linkedin.ML Engineer, Fernway Systems').state], ['copied', 'changed', 'copied']);
  assert.equal(profileSites(root).again, 1);
  let asked = false;
  await writeProfiles({ root, ask: async () => { asked = true; } });
  assert.equal(asked, false, 'the same CV is not written up twice');
});

test('a new phone number is not a change, and someone with no job now has nobody to hide from', async () => {
  const cv = cvWith({ skills: [{ category: 'AI', items: 'Python | RAG | PyTorch | Ray' }] });
  cv.experience[0].bullets.push('Halved the cost of each answer');
  cv.candidate.phone = '+91 11111 11111';
  put('data/cv-approved.json', cv);
  assert.equal(profileSites(root).behind, false);
  cv.experience[0].dates = 'Mar 2024 - Nov 2026';
  put('data/cv-approved.json', cv);
  await write();
  assert.equal(profileSites(root).sites[0].seen, null);
});

test('a text that takes shared work alone has a doubt beside it, as a letter does', async () => {
  const cv = cvWith();
  cv.experience[0].bullets.push('Ran the on-call rota with two other engineers');
  put('data/cv-approved.json', cv);
  await write({ jobs: [{ ...TEXTS.jobs[0], full: '• Ran the on-call rota\n• Cut wrong answers from 14% to 3%', short: 'Ran the on-call rota with two other engineers' }, TEXTS.jobs[1]], readme: '# Tara\n\n- Ran the on-call rota' });
  assert.deepEqual(['linkedin.Senior AI Engineer, Kitebird Labs', 'wellfound.Senior AI Engineer, Kitebird Labs', 'github.readme'].map((key) => field(key).doubts.map(({ claim }) => claim)), [['Ran the on-call rota'], [], ['Ran the on-call rota']]);
});

test('their own name is no unknown name, and another one is', async () => {
  put('data/cv-approved.json', cvWith());
  await write({ readme: 'I am Tara Quill.' });
  assert.deepEqual(field('github.readme').doubts, []);
  put('data/cv-approved.json', cvWith({ projects: [] }));
  await write({ readme: 'I am Tara Quill, and I worked with Brindle.' });
  assert.deepEqual(field('github.readme').doubts, ['Brindle']);
});

test('a new graduate without a job gets the texts from their projects, and an empty CV gets none', async () => {
  put('data/cv-approved.json', cvWith({ experience: [] }));
  await write({ jobs: [], about: 'I build things that check quotes.' });
  assert.deepEqual([field('linkedin.about').text, profileSites(root).sites.find(({ id }) => id === 'wellfound').fields.map(({ key }) => key)], ['I build things that check quotes.', ['wellfound.skills']]);
  put('data/cv-approved.json', cvWith({ experience: [], projects: [] }));
  await assert.rejects(writeProfiles({ root, ask: () => assert.fail('nothing to write from') }), /no job, project or degree/);
});
