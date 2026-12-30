import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkedBoards, siteNames, whoseBoard } from '../../agent/boards.mjs';
import { jobId, saveRead } from '../../agent/job-reads.mjs';
import { loadJobs, viewOf } from '../../agent/jobs.mjs';
import { saveKit } from '../../agent/kits.mjs';
import { askTheirSite, findOwners } from '../../agent/owners.mjs';
import { factsIn } from '../../agent/read-jobs.mjs';
import { postSigns } from '../../agent/signs.mjs';
import { cpuMs } from '../helpers/cpu-ms.mjs';
import { ageOf, correctJob, judge, loadKnown, ownPage, signsOf, trustVerdict } from '../../agent/trust.mjs';
import { ASKS_MONEY, BAD, HONEST, NO_FEE, NOT_YET } from './posts.mjs';

const NOW = new Date('2026-12-24T12:00:00');

/** What the app says about a made-up post, asking the company's made-up site when the address leaves a doubt. */
async function verdictOf(t, { url, company, title = 'AI Engineer', text, pages = {}, reader = {} }) {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const open = async (address) => { const at = address.replace(/\/$/, ''); if (!pages[at]) throw new Error('no such page'); return { bytes: pages[at], url: at }; };
  const pageNow = () => ownPage(url, company, { ...loadKnown(root), post: () => text });
  if (!pageNow().own) await findOwners([{ url, company }], { root, reach: async () => true, askSite: (link, name) => askTheirSite(link, name, { open, draw: async () => '' }) });
  const job = { url, company, title };
  return judge({ ...job, at: NOW.toISOString(), posted: '2026-12-20', state: 'read', read: { employer_named: true, ...reader }, ...factsIn(text, job) }, { company, page: pageNow(), now: NOW });
}

test('no bad post is ever Verified, though the reader notices almost nothing', async (t) => {
  for (const post of BAD) {
    const { verdict, reasons } = await verdictOf(t, post);
    const wanted = post.want.split(' or ').includes(verdict);
    assert.ok(wanted, `${post.n}, ${post.kind}: ${verdict}, not ${post.want}. ${reasons.join('. ')}`);
  }
});

test('an honest post stays Verified, however odd its page looks', async (t) => {
  for (const post of HONEST) {
    const { verdict, reasons } = await verdictOf(t, post);
    assert.equal(verdict, 'verified', `${post.n}, ${post.kind}: ${reasons.join('. ')}`);
  }
});

const facts = { url: 'https://acme.com/jobs/1', company: 'Acme', page: { own: true, by: 'domain' }, opened: '2026-12-24T07:00:00', ageDays: 5, reposts: 1, read: true, employerNamed: true };
test('Verified says what was checked and when, and everything against a job is said', () => {
  assert.deepEqual(trustVerdict(facts), { verdict: 'verified', reasons: ["The page opened on 24 December, on Acme's own site, and I found no warning signs"] });
  const money = [{ kind: 'money', quote: 'pay 500' }];
  for (const [over, verdict, reason] of [
    [{ ageDays: 90 }, 'check', /an old post/], [{ ageDays: null }, 'check', /gives no date/], [{ page: { own: false } }, 'check', /own careers page/], [{ opened: null }, 'check', /have not opened/], [{ closed: 'Gone' }, 'closed', /Gone/],
    [{ url: 'https://acme.com/careers' }, 'check', /all their jobs/], [{ signs: money }, 'fake', /pay 500/],
    [{ elsewhere: money }, 'check', /Another copy/], [{ elsewhere: money, page: { own: false } }, 'fake', /Another copy/],
  ]) {
    const said = trustVerdict({ ...facts, ...over });
    assert.equal(said.verdict, verdict, JSON.stringify(over));
    assert.match(said.reasons[0], reason);
  }
});

test('what Claude quotes counts as much as what the code finds, and is said once', () => {
  const kinds = (read, signs) => signsOf({ read, signs }).map(({ kind }) => kind);
  assert.deepEqual(kinds({ asks_for_money: 'Pay a fee', scam_sign: 'Pay a fee' }, [{ kind: 'money', quote: 'Pay a fee' }]), ['money']);
  assert.deepEqual(kinds({ scam_sign: 'Text me on WhatsApp. Pay a fee', asks_for_money: 'Pay a fee', off_platform_contact: 'Text me on WhatsApp' }), ['money', 'whatsapp']);
  assert.deepEqual(kinds({ scam_sign: 'Odd', off_platform_contact: 'Text me on WhatsApp' }), ['scam', 'whatsapp'], 'another sign does not hide it');
  assert.deepEqual(kinds({ scam_sign: 'Odd' }), ['scam']);
  assert.deepEqual(kinds({ employer_type: 'staffing_firm' }), ['recruiter']);
});

test('a post that wants papers or a scan before an offer says so first, and an honest one is left alone', () => {
  const own = 'We ask for your SIN and a copy of your passport with your application so that we can start fast.';
  const post = `Write to hr.acme@gmail.com. The trial week is not paid. ${own}`;
  const signs = signsOf({ signs: postSigns(post), read: { scam_sign: own, off_platform_contact: 'Write to hr.acme@gmail.com.' } });
  assert.deepEqual(signs.map(({ kind }) => kind), ['papers', 'mailbox', 'unpaid']);
  const { verdict, reasons } = trustVerdict({ ...facts, page: { own: false }, signs });
  assert.equal(verdict, 'fake');
  assert.match(reasons[0], /^Do not send papers.*SIN and a copy of your passport/);
  const kinds = (words) => postSigns(words).map(({ kind }) => kind);
  for (const words of ['Before the interview, verify your identity with a live face scan.', 'To apply, send a scan of your eye.', 'A fingerprint scan is needed before the interview.', 'Send a copy of your passport to apply.', 'Social insurance number and photo with the application.']) assert.deepEqual(kinds(words), ['papers'], words);
  for (const words of ['You will build biometric verification for 40 banks.', 'You will own the page where users verify their identity with a face scan.', 'We ask for a copy of your passport only after you accept the offer.', 'We never ask for your SIN or passport with your application.', 'You need a valid passport to travel to the team weeks.', 'Build KYC APIs for Aadhaar, PAN and bank statements.', 'Experience with Aadhaar eKYC, PAN verification and bank statement analysis.', "Our models read bank statements and driver's licence photos for 200 lenders."]) assert.deepEqual(kinds(words), [], words);
});

test('the product of a payments or identity company is not what a post asks of the applicant, and a scam in the same words still is', () => {
  const kinds = (words) => postSigns(words, { company: 'Acme' }).map(({ kind }) => kind);
  for (const words of ['Build flows where customers share a one-time password to confirm a payment.', 'You get an offer letter within 48 hours of the last interview.', 'If you are not successful, we may keep your CV on file for future roles.', 'With your consent we keep your resume on file.', 'We keep applications and CVs on file for up to 12 months.']) assert.deepEqual(kinds(words), [], words);
  for (const [words, kind] of [
    ['Our customers love us, so pay the $50 registration fee and start.', 'money'], ['Users top up the wallet with $100 to unlock better tasks.', 'money'], ['Players top up the wallet with $20 to begin.', 'money'], ['Pay $50 to build a portfolio before the first day.', 'money'], ['You will pay $50 to maintain the account.', 'money'],
    ['You will develop websites after a registration fee of ₹1,000.', 'money'], ['Experience with Excel, plus a refundable deposit of ₹3,000 for the laptop.', 'money'], ['Send the passport scan and bank statements to build the file.', 'papers'], ['Design work from home, share a one-time password to verify.', 'accounts'], ['Pay 49 USD for the background check before your interview.', 'money'],
    ['Documents required, as for all our customers: Aadhaar card, PAN card and a photo.', 'papers'], ['Join 2,000 happy users and message @acme_hr on Telegram to apply.', 'contact'], ['Connect on Telegram to begin: we help merchants grow.', 'contact'], ['If nothing fits today, we keep your CV on file.', 'pool'], ['You get an offer letter within 2 hours of applying.', 'interview'], ['We keep strong profiles on file for when a position opens.', 'pool'], ['You receive an offer letter within 2 hours.', 'interview'],
  ]) assert.ok(kinds(words).includes(kind), words);
});

test('a post that says it fills no existing vacancy collects CVs, and one for a new role does not', () => {
  const pool = (post) => postSigns(post).some(({ kind }) => kind === 'pool');
  const at = (url) => postSigns('We build kites.', { url }).map(({ kind }) => kind);
  assert.deepEqual([at('https://kite.example/Talent%20Pool/12'), at('https://kite.example/caf%E9/12')], [['pool'], []], 'an address from an older site stops nothing');
  for (const post of ['This posting is not for an existing vacancy.', 'This is a future opportunity and not an existing vacancy.', 'This posting does not represent an existing vacancy.', 'Existing vacancy: No']) assert.equal(pool(post), true, post);
  for (const post of ['This posting is for an existing vacancy.', 'Existing vacancy: Yes', 'This is a new role and not an existing position.']) assert.equal(pool(post), false, post);
});

test('a cost the applicant pays is a sign, and one the employer pays is none', () => {
  const asks = (post) => postSigns(post, { company: 'Acme' }).some(({ kind }) => kind === 'money');
  for (const post of [...ASKS_MONEY, ...NOT_YET.flagged]) assert.equal(asks(post), true, post);
  for (const post of [...NO_FEE, ...NOT_YET.missed]) assert.equal(asks(post), false, post);
  const long = `Visa costs are paid by the company, ${'as we have done for everybody who moved here, '.repeat(6)}registration fee ₹2,000 only.`;
  assert.match(postSigns(long)[0].quote, /registration fee ₹2,000/, 'the quote shows the words that count');
});

test("a free mail address on the employer's own page asks for a look, and Telegram is fake everywhere", () => {
  const verdict = (post, own = true, reader = {}) => trustVerdict({ ...facts, page: own ? facts.page : { own: false }, signs: signsOf({ signs: postSigns(post), read: { employer_named: true, ...reader } }) }).verdict;
  const mail = 'Send your CV to acme.jobs@gmail.com.';
  assert.deepEqual([verdict(mail), verdict(mail, false)], ['check', 'fake']);
  assert.deepEqual([verdict('', true, { off_platform_contact: mail }), verdict('', false, { off_platform_contact: mail })], ['check', 'fake'], 'also when it was Claude who noticed');
  for (const post of ['Message us on Telegram @acme_hr to start.', `${mail}\nMessage us on Telegram @acme_hr to start.`, 'Write to acme.jobs (at) gmail (dot) com.']) assert.deepEqual([verdict(post), verdict(post, false)], ['fake', 'fake'], post);
  assert.equal(verdict(mail, true, { off_platform_contact: 'Our Telegram is acme_hr' }), 'fake', 'the address does not hide what Claude noticed');
  assert.equal(verdict('Beware of scams: we never write from acme.jobs@gmail.com.'), 'verified');
  const told = { said: 'real', said_of: ['contact'], signs: postSigns(mail) };
  assert.deepEqual(signsOf(told), [], 'what they told me before it had a kind of its own still holds');
});

test("only the employer's own page counts as theirs", () => {
  const known = { checked: new Map([['gs.com', ['Goldman Sachs']]]), owners: {} };
  const own = (url, company) => ownPage(url, company, known).own;
  for (const [url, company] of [['https://jobs.ashbyhq.com/acme/1', 'Acme'], ['https://careers.acme.com/1', 'Acme'], ['https://www.acme.co.in/jobs', 'Acme'], ['https://higher.gs.com/roles/1', 'Goldman Sachs'], ['https://www.jobs.abbott/1', 'Abbott'], ['https://acme.wd5.myworkdayjobs.com/x/job/1', 'Acme Robotics']]) assert.equal(own(url, company), true, url);
  for (const [url, company] of [['https://forms.gle/x', 'Acme'], ['https://acme.jobs-portal.xyz/1', 'Acme'], ['https://wa.me/91', 'Acme'], ['not a link', 'Acme'], ['https://acmehq.com/careers', 'Acme'], ['https://jobs.ashbyhq.com/acme/1', '']]) assert.equal(own(url, company), false, url);
  const boards = ['https://hiringcafe.com/job/x', 'https://hiring.cafe/job/x', 'https://www.naukri.com/1', 'https://cutshort.io/job/x', 'https://wellfound.com/jobs/1', 'https://www.foundit.in/job/x', 'https://de.indeed.com/viewjob?jk=1', 'https://www.glassdoor.co.in/job/x', 'https://himalayas.app/companies/acme/jobs/x', 'https://jobs.lever.co/jobgether/1', 'https://uplers.com/x', 'https://www.workatastartup.com/jobs/1'];
  for (const url of boards) for (const company of ['Acme', new URL(url).hostname.split('.').at(-2)]) assert.equal(own(url, company), false, `${url} is a job board, whoever it says is hiring`);
  assert.equal(own('https://job-boards.greenhouse.io/gleanwork/jobs/1', 'Glean'), false);
  assert.equal(whoseBoard('https://job-boards.greenhouse.io/gleanwork/jobs/1', 'Glean', { checked: checkedBoards(), owners: {} }).by, 'list', 'an employer Callback comes with has a checked board');
  assert.match(whoseBoard('https://jobs.ashbyhq.com/desk/1', 'Acme', known).why, /called "desk", and nothing I found links the two/);
});

test("a study's doubt, the person's own word and a warning in another copy each take the badge down", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'callback-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'data'));
  const url = 'https://acme.com/jobs/ai-engineer-1204';
  const entry = { id: jobId(url), url, company: 'Acme', title: 'AI Engineer', at: NOW.toISOString(), posted: '2026-12-20', state: 'read', score: 4.5, signs: [], read: { employer_named: true, must_have: ['Python'], missing: [] } };
  saveRead(entry, root);
  const now = () => { const [job, ...rest] = loadJobs(root, { now: NOW }); assert.equal(rest.length, 0); return [job.trust.verdict, viewOf(job), job.trust.reasons[0]]; };
  assert.deepEqual(now().slice(0, 2), ['verified', 'best']);

  writeFileSync(path.join(root, 'data', 'applications.md'), `| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-12-24 | Acme | AI Engineer | 4.5/5 | Evaluated |  | [001](reports/001.md) |  | ${url} |\n`);
  const study = (doubt) => { saveKit('001', { url, evaluation: { legitimacy: { tier: doubt ? 'Suspicious' : 'High Confidence', signals: [], doubt } } }, root); return now(); };
  assert.equal(study(null)[0], 'verified');
  for (const about of ['employer', 'closed']) assert.deepEqual(study({ about, what: 'Nobody by that name is registered there.' }).toSpliced(1, 1), ['check', 'Nobody by that name is registered there']);
  study(null);

  const { ids } = loadJobs(root, { now: NOW })[0];
  for (const [said, verdict, view] of [['closed', 'closed', 'closed'], ['not_real', 'fake', 'fake'], ['not_them', 'check', 'weak'], [null, 'verified', 'best']]) {
    correctJob(ids, said, root);
    assert.deepEqual(now().slice(0, 2), [verdict, view], String(said));
  }
  assert.throws(() => correctJob(ids, 'constructor', root), /do not know/);
  saveRead({ ...entry, signs: [{ kind: 'money', quote: 'Pay ₹500' }] }, root);
  assert.equal(loadJobs(root, { now: NOW })[0].score, 2.5, 'however well a false job fits, it is no match');
  saveRead(entry, root);

  const copy = 'https://himalayas.app/companies/acme/jobs/ai-engineer';
  saveRead({ ...entry, id: jobId(copy), url: copy, signs: [{ kind: 'money', quote: 'Pay ₹500' }] }, root);
  const [verdict, view, reason] = now();
  assert.deepEqual([verdict, view], ['check', 'best'], 'the job on their own page is still real');
  assert.match(reason, /Another copy.*Pay ₹500/);
});

test('a post on a site that refuses software is for the person to open, whatever an old reading said', () => {
  const page = ownPage('https://in.linkedin.com/jobs/view/4000000001', 'Acme', { checked: new Map(), owners: {} });
  const entry = { url: 'https://in.linkedin.com/jobs/view/4000000001', state: 'read', at: NOW.toISOString(), opened: NOW.toISOString(), trust: { verdict: 'verified', reasons: [] }, read: { employer_named: true } };
  assert.deepEqual(judge(entry, { company: 'Acme', page, now: NOW }), { verdict: 'check', reasons: ["LinkedIn does not let me read it, so I cannot check it is still open. Open it yourself before you spend time on it"] });
});

test('one very long line is checked as fast as a long post, and to its end', () => {
  const kinds = (post) => postSigns(post, { company: 'Acme' }).map(({ kind }) => kind);
  for (const [part, times] of [['1', 8000], ['12-34 ', 2000], ['a', 40_000], ['<a ', 20_000]]) {
    const started = process.cpuUsage(); // not the clock, which a busy computer slows down
    assert.deepEqual(kinds(part.repeat(times)), []);
    assert.ok(process.cpuUsage(started).user < 2e6, part);
  }
  assert.deepEqual(kinds(`${'x'.repeat(5000)} call 98765 43210 on WhatsApp`), ['whatsapp']);
  assert.deepEqual(kinds(`${'1'.repeat(5000)} write to acme.jobs@gmail.com or jobs@acme-careers.com`), ['mailbox', 'mail']);
});

test('a posting date that is still to come does not make a job new', () => {
  const now = new Date('2026-12-10T20:00:00Z');
  const age = (posted, says_posted) => ageOf({ posted, says_posted }, {}, now);
  assert.deepEqual([age('2026-12-10'), age('2026-12-11'), age('2026-12-01')], [0, 0, 9], 'it is tomorrow already in some places');
  assert.deepEqual([age('2027-02-01'), age(null), age('soon')], [null, null, null]);
  assert.equal(age('2027-02-01', '2026-12-01'), 9, 'the day the post itself gives still counts');
});

test('a job marked as closed without a reason is a closed job, and stops no page', () => {
  assert.equal(judge({ url: 'https://acme.com/jobs/1', state: 'closed' }, { company: 'Acme', page: { own: true }, now: NOW }).verdict, 'closed');
});

test('a board address with a long number in it is read at once', () => {
  assert.equal(siteNames('Fernbank', 'fernbank2024')[0], siteNames('Fernbank', 'fernbank')[0]);
  const began = cpuMs();
  siteNames('Fernbank', `fernbank${'1'.repeat(28)}x`);
  assert.ok(cpuMs() - began < 150);
});
