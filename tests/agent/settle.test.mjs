import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = mkdtempSync(path.join(os.tmpdir(), 'callback-settle-'));
process.env.CALLBACK_ROOT = root;
const { dates, datesToCheck, followSigning, itTook, lastDay, onACheck, planFirstDays, saveSettle, settling, signedFor } = await import('../../agent/settle.mjs');
const { saveKit } = await import('../../agent/kits.mjs');
const { leavingRules } = await import('../../agent/leaving-rules.mjs');
const { loadApplications } = await import('../../agent/applications.mjs');
const { screenNow } = await import('../../agent/today.mjs');
const { addWork, listWork } = await import('../../agent/work.mjs');
const { morning } = await import('../../agent/morning.mjs');
test.after(() => rmSync(root, { recursive: true, force: true }));

const put = (file, content) => { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), typeof content === 'string' ? content : JSON.stringify(content)); };
const TODAY = '2027-01-04'; // a Monday
const PAY = { total: null, lines: [], variable: null, once: [], stock: null };
const JOB = { company: 'Kitebird Labs', role: 'Senior AI Engineer', dates: 'Mar 2024 - Now', bullets: [] };
function person({ country = 'India', days = 60, jobs = [JOB], start = '2027-04-01', settle } = {}) {
  put('config/profile.yml', `location:\n  country: ${country}\ncompensation:\n  minimum: ₹42 lakh fixed\n${days !== null ? `cover_letter:\n  notice_period_days: ${days}\n` : ''}`);
  put('data/cv-approved.json', { candidate: { name: 'Tara Quill' }, experience: jobs });
  put('cv.md', '# Tara Quill\n\nBuilt an assistant over 2.4 million claims');
  saveKit('7', { company: 'Lumen Labs', title: 'AI Engineer', offer: { promised: [], package: { ...PAY, start_on: start } }, settle, evaluation: { needs: [{ need: 'Evaluation of language models', quote: 'You will own evaluation', importance: 'must', match: 'strong' }], gaps: [{ gap: 'No Kubernetes' }] } }, root);
  return () => settling('7', 'Lumen Labs', root, TODAY);
}

test('the last working day follows the notice, and German law where it applies', () => {
  assert.equal(lastDay('india', TODAY, 60), '2027-03-05');
  assert.equal(lastDay('united kingdom', TODAY, 0), '2027-01-11', 'a week is the least');
  assert.equal(lastDay('germany', TODAY, 28), '2027-02-15');
  assert.equal(lastDay('germany', '2027-01-20', 28), '2027-02-28');
  assert.equal(lastDay('germany', '2027-01-20', 14), '2027-02-03', 'two weeks in probation end on any day');
  assert.equal(lastDay('germany', TODAY, 90), '2027-04-30');
  assert.equal(lastDay('germany', '2027-01-31', 90), '2027-04-30', 'three months, not 90 days');
  assert.equal(lastDay('germany', '2027-07-01', 90), '2027-10-31', 'it is over after 1 October');
  assert.equal(lastDay('germany', '2027-06-30', 90), '2027-09-30');
  assert.equal(lastDay('germany', '2027-01-31', 30), '2027-02-28');
  assert.equal(lastDay('germany', '2027-03-01', 60), '2027-05-31');
});

test('where the law ends a notice with a month, a day too late costs a whole month', () => {
  const by = (country, start, days) => dates({ country, today: '2027-01-05', days, start }).resign_by;
  assert.deepEqual([by('netherlands', '2027-03-15', 30), by('austria', '2027-04-01', 30), by('switzerland', '2027-05-01', 60), by('norway', '2027-04-01', 30)], ['2027-01-29', '2027-02-26', '2027-02-26', '2027-02-26']);
  // The two examples of the ministry in Poland: one month and three, given on 22 July.
  assert.deepEqual([lastDay('poland', '2027-07-22', 30), lastDay('poland', '2027-07-22', 90)], ['2027-08-31', '2027-10-31']);
  assert.equal(lastDay('switzerland', '2027-01-05', 7), '2027-01-12', 'a week in the trial period ends on any day');
  assert.deepEqual([lastDay('united kingdom', '2027-06-10', 90), lastDay('india', '2027-06-10', 90)], ['2027-09-10', '2027-09-08'], 'three months are three months, and a notice in days is days');
});

test('in Germany the day to resign by leaves them free, and the page and the letter say the day it ends', () => {
  assert.deepEqual(dates({ country: 'germany', today: '2027-05-10', days: 90, start: '2027-10-01' }), { last_day: '2027-08-31', resign_by: '2027-06-30', gap: 30 });
  person({ country: 'Germany', days: 90, start: '2027-11-01' });
  const page = settling('7', 'Lumen Labs', root, '2027-07-01');
  assert.deepEqual([page.last_day, page.resign_by], ['2027-10-31', '2027-07-30']);
  assert.match(page.letters[0].body, /fristgerecht zum 31\. Oktober 2027/);
});

test('the day to resign is a working day that leaves them free before the start', () => {
  const { resign_by: by } = dates({ country: 'india', today: TODAY, days: 60, start: '2027-04-01' });
  assert.equal(by, '2027-01-29'); // the 30th is a Saturday
  assert.ok(lastDay('india', by, 60) < '2027-04-01');
  assert.deepEqual(dates({ country: 'india', today: TODAY, days: 90, start: '2027-03-15' }), { last_day: '2027-04-04', resign_by: null, gap: -21 });
  assert.deepEqual(dates({ country: 'india', today: TODAY, days: null, start: '2027-03-15' }), { last_day: null, resign_by: null, gap: null });
});

test('before they resign there is one letter, and it never says where they are going', () => {
  const now = person()();
  assert.equal(now.stage, 'resign');
  assert.deepEqual(now.letters.map(({ id }) => id), ['resign']);
  assert.match(now.letters[0].note, /The last day in it counts from today, so copy it on the day you send it\./, 'a letter that waits a week has another day in it');
  assert.match(now.letters[0].body, /relieving letter/);
  assert.match(now.letters[0].body, /5 March 2027/);
  assert.doesNotMatch(JSON.stringify(now.letters[0]), /Lumen/);
  assert.ok(now.papers.some(({ id }) => id === 'form130') && !now.papers.some(({ id }) => id === 'gratuity'));
});

test('the letter thanks them for the time it was, and the note says to tell the manager first', () => {
  const [letter] = person()().letters;
  assert.match(letter.note, /^Tell your manager in person first, then send this\. The last day in it counts from today/);
  assert.match(letter.body, /Thank you for your trust since March 2024\./);
  const [german] = person({ country: 'Germany', days: 90, start: '2027-06-01' })().letters;
  assert.match(german.note, /^Tell your manager in person first, then hand this in\. .*Print it and sign it by hand\./);
});

test('in India only the rule of their own state is named', () => {
  const notice = (city) => leavingRules('india', { company: 'Lumen Labs', now: { company: 'Kitebird Labs' }, years: 1, city }).careful[0];
  assert.doesNotMatch(notice('Bengaluru').what, /Delhi/);
  assert.equal(notice('Bengaluru').link, null, 'what I have not read has no page to show for it');
  assert.match(notice('New Delhi').what, /In Delhi the law asks for at least a month/);
});

test('what the CV says in brackets after the name of the company is not in the letter', () => {
  const { now, letters } = person({ jobs: [{ ...JOB, company: 'Kitebird Labs (maps for hikers)' }] })();
  assert.deepEqual([now.company, letters[0].to], ['Kitebird Labs', 'Kitebird Labs']);
});

test('with no notice to serve there is no job to leave, so nothing speaks of resigning', () => {
  const none = person({ days: 0 })();
  assert.deepEqual([none.stage, none.now, none.letters, none.careful], ['start', null, [], []]);
  assert.ok(none.papers.length && none.papers.every(({ when }) => when === 'new'));
});

test('a notice longer than the start allows brings the two letters that fix it', () => {
  const late = person({ days: 90, start: '2027-03-15' })();
  assert.deepEqual(late.letters.map(({ id }) => id), ['start', 'resign', 'early'], 'in the order to send them');
  assert.match(late.letters[0].body, /My notice where I am now is 90 days, and I resign once we have agreed on the date, so/, 'no notice runs before they resign');
  assert.match(late.letters[0].body, /move my start to 12 April 2027/, 'a week to agree and to resign');
  assert.match(late.letters[0].body, /^Hi \[the person who sent your offer\],\n/);
  saveKit('7', { offer: { promised: [], package: { ...PAY, start_on: '2027-03-15' }, reply: 'Hi Sana,\n\nThank you for the offer.' } }, root);
  assert.match(settling('7', 'Lumen Labs', root, TODAY).letters[0].body, /^Hi Sana,\n/, 'who sent it is in my reply to the offer');
  assert.match(late.letters[0].note, /before you resign/);
  assert.match(late.letters[2].body, /last working day be 14 March 2027/);
  saveSettle('7', { resigned_on: TODAY }, root);
  assert.doesNotMatch(settling('7', 'Lumen Labs', root, TODAY).letters[0].note, /before you resign/);
  assert.match(settling('7', 'Lumen Labs', root, TODAY).letters[0].body, /runs until 4 April 2027.*move my start to 5 April 2027/s);
});

test('a company that pays for the notice is asked to write that down, and the later start is only the way out', () => {
  const at = person({ days: 60, start: '2027-02-08' });
  const said = (over) => { saveKit('7', { offer: { promised: [], package: { ...PAY, start_on: '2027-02-08' }, reply: 'Hi Sana,\n\nThank you.' }, replies: [], ...over }, root); return at(); };
  const call = (says, quote = says) => ({ replies: [{ kind: 'offer', call: true, kept: `${TODAY}T08:01:00Z`, at: `${TODAY}T08:00:00Z`, facts: [{ about: 'pay', says, quote }] }] });
  const phone = said(call('They pay for the rest of your notice period if your company asks for it.'));
  assert.deepEqual(phone.pays, { by: 'phone', most: null });
  assert.match(phone.letters[0].body, /^Hi Sana,.*joining on 8 February 2027\. My notice where I am now is 60 days, so I will ask to leave by 7 February 2027\.\n\nYou told me that Lumen Labs pays for the rest of my notice\. Could you confirm that in writing\?\n\nIf they need me for all of it, could I start on 15 March 2027 instead\?/s);
  assert.match(phone.letters[2].note, /told you that they pay for them\. Have that in writing/);
  tracker([7, 'Lumen Labs', 'Hired']);
  const { next } = screenNow({ applications: loadApplications(root, { today: TODAY, followUps: new Map() }), jobs: [], now: Date.parse(`${TODAY}T10:00`) }, root);
  assert.deepEqual([next.title, /but .+ can still say no\. Your letters to both are written\./.test(next.why)], ['Get it in writing that Lumen Labs pays for your notice.', true]);
  const wrote = (text) => said({ offer: { text, promised: [], package: { ...PAY, start_on: '2027-02-08' } } });
  const letter = (text) => wrote(text).pays;
  assert.deepEqual(letter('Joining bonus: none.\nWe will reimburse your notice period buyout.'), { by: 'letter', most: null });
  for (const other of ['You must reimburse the company for any notice you do not serve.', 'The company may pay you salary in lieu of notice.', 'We cannot cover a buyout of your notice.', 'Your notice period is 60 days.']) assert.equal(letter(other), null, other);
  assert.equal(said(call('They do not pay for your notice.', 'they cant pay for my notice')).pays, null);

  // With a limit, no text says that they pay for all of it, and none tells the company what the rest costs or what they earn.
  const limited = wrote('Joining bonus: INR 5,00,000.\nYour notice period buyout will be reimbursed up to\nINR 3,00,000 against proof of payment.');
  assert.deepEqual(limited.pays, { by: 'letter', most: '₹3 lakh' });
  assert.match(limited.letters[0].body, /\n\nYour letter says that you pay up to ₹3 lakh for the rest of my notice\. What do you need from me for that\?\n\n/);
  assert.match(limited.letters[2].note, /Lumen Labs pays up to ₹3 lakh for them, by its letter\. What is over ₹3 lakh is yours to pay\./);
  const why = () => screenNow({ applications: loadApplications(root, { today: TODAY, followUps: new Map() }), jobs: [], now: Date.parse(`${TODAY}T10:00`) }, root).next;
  assert.match(why().why, /They wrote that they pay up to ₹3 lakh for the rest of your notice, but .+ can still say no\. What is over ₹3 lakh is yours to pay\./);
  const told = said(call('They pay for the rest of your notice, up to ₹2 lakh.'));
  assert.match(told.letters[0].body, /You told me that Lumen Labs pays up to ₹2 lakh for the rest of my notice\. Could you confirm that in writing\?/);
  assert.equal(why().title, 'Get it in writing what Lumen Labs pays for your notice.');
});

test('an offer that depends on a check is no reason to resign before the check is done', () => {
  const at = person({ days: 60, start: '2027-03-06' });
  const text = 'Congratulations!\n- Notice period: 30 days.\n- This offer is subject to satisfactory background verification (education, employment) and submission of documents.\nRegards';
  const asks = ['Reply with your decision by Saturday', 'Reply to the offer by Thursday 21 January', 'Send your acceptance by Friday 22 January, if you want to take the offer', 'Share the email that accepts your resignation within 3 days of accepting', 'Send your last 3 months of payslips'];
  saveKit('7', { offer: { text, promised: [], package: { ...PAY, start_on: '2027-03-06' } }, replies: [{ kind: 'offer', asks, text, at: `${TODAY}T08:00:00Z`, kept: `${TODAY}T08:01:00Z` }], promised: [{ what: 'Tell Sana if your HR allows a buyout', by: '2027-01-05', on: TODAY, done: null }] }, root);
  tracker([7, 'Lumen Labs', 'Hired']);
  const open = at();
  assert.deepEqual([open.check, open.resign_by, open.letters.map(({ id }) => id)], [true, TODAY, ['check', 'resign']]);
  assert.equal(open.wait, 'Their offer depends on a background check, so do not resign before it is done. To start on 6 March you have to resign by 4 January. If the check takes longer, ask for a later start.');
  const { next, waiting } = screenNow({ applications: loadApplications(root, { today: TODAY, followUps: new Map() }), jobs: [], now: Date.parse(`${TODAY}T10:00`) }, root);
  assert.deepEqual([next.title, waiting.map(({ title }) => title)], ['Tell Sana if your HR allows a buyout.', ['Ask Lumen Labs about the check.']]);
  assert.deepEqual([waiting[0].button, waiting[0].href], ['Read the note', '/applications/7#check'], 'the button opens the note about the check, and not the resignation');
  assert.match(open.letters[0].body, /accepts my resignation\. I will send it to you after that/);
  assert.deepEqual(open.papers.filter(({ id }) => id.startsWith('asked')).map(({ what }) => what), asks.slice(3), 'what they asked for stays, and the answer has been given');
  // Once they have asked, nobody tells them to ask again the next morning.
  saveSettle('7', { check_asked_on: TODAY, start_on: '2027-04-06' }, root);
  const said = (day) => { const { next: top, waiting: rest } = screenNow({ applications: loadApplications(root, { today: day, followUps: new Map() }), jobs: [], now: Date.parse(`${day}T10:00`) }, root); return [top, ...rest].find(({ title }) => title.includes('the check')); };
  const waits = said('2027-01-05');
  assert.deepEqual([waits.title, waits.href, at().check], ['Wait for what Lumen Labs says about the check.', '/applications/7', true]);
  assert.match(waits.why, /^You asked on Monday 4 January\. Their offer depends on a background check, so do not resign/);
  assert.deepEqual(['2027-01-10', '2027-01-11'].map((day) => said(day).title), ['Wait for what Lumen Labs says about the check.', 'Ask Lumen Labs about the check.'], 'after a week without an answer, once more');
  saveSettle('7', { checked_on: TODAY, start_on: null }, root);
  assert.deepEqual([at().check, at().letters.map(({ id }) => id)], [false, ['resign']]);
  saveKit('7', { offer: { text: 'We ran a reference check last week, and all is well.', promised: [], package: PAY }, replies: [], promised: [] }, root);
  saveSettle('7', { checked_on: null }, root);
  assert.equal(at().check, false, 'a check that is over ties nothing');
});

test('in Germany the letter is on paper, in German, for the right date', () => {
  const [letter] = person({ country: 'Germany', days: 90, start: '2027-06-01' })().letters;
  assert.match(letter.body, /fristgerecht zum 30\. April 2027/);
  assert.match(letter.note, /sign it by hand/);
});

test('each stage follows from what they told me, and undoing it goes back', () => {
  const now = person();
  saveSettle('7', { resigned_on: '2027-01-04' }, root);
  assert.equal(now().stage, 'notice');
  saveSettle('7', { last_day: '2027-01-02' }, root);
  assert.equal(now().stage, 'start');
  saveSettle('7', { resigned_on: null }, root);
  assert.equal(now().stage, 'resign');
  assert.equal(now().last_day, '2027-03-05', 'the day they agreed went with it');
  saveSettle('7', { done: { id: 'letters', on: true } }, root);
  saveSettle('7', { done: { id: 'pf', on: true } }, root);
  assert.deepEqual(saveSettle('7', { done: { id: 'letters', on: false } }, root).settle.done, ['pf']);
  assert.throws(() => saveSettle('7', { last_day: '2027-02-31' }, root), /as a date/);
});

test('the form for the right to work in the US is no background check', () => {
  assert.equal(onACheck('Your employment is contingent upon Employment Eligibility Verification on Form I-9.'), false);
  assert.equal(onACheck('This offer is contingent upon employment verification and a background check.'), true);
  assert.equal(onACheck('This offer is contingent upon a background investigation.'), true);
});

test('before a background check, the dates on the CV they sent are held against each other and against their own CV', () => {
  const person = (experience, sent = null, education = []) => {
    put('config/profile.yml', 'location:\n  country: India\n');
    put('data/cv-approved.json', { candidate: { name: 'Tara Quill' }, experience, education });
    if (sent) put('output/lumen/cv.json', { candidate: {}, experience: sent, education });
    saveKit('8', { company: 'Lumen Labs', cv: sent ? { json: 'output/lumen/cv.json' } : null }, root);
    return datesToCheck('8', 'Lumen Labs', root);
  };
  const job = (company, dates, role = 'Engineer') => ({ company, role, dates, bullets: [] });
  const asks = (...given) => person(...given).jobs.map(({ ask }) => ask.join(' '));
  assert.equal(person([]), null);
  assert.deepEqual(asks([job('Kitebird Labs', 'Mar 2024 - Now'), job('Oakline', 'Jan 2022 - Feb 2024')]), ['', ''], 'one after the other is nothing to ask about');
  const [now, first] = asks([job('Kitebird Labs', 'Mar 2024 - Now'), job('Oakline', '2021 - 2023')]);
  assert.deepEqual([now, /only a year/.test(first)], ['', true]);
  assert.match(asks([job('Kitebird Labs', 'Mar 2024 - Now'), job('Oakline', 'Jan 2022 - Jun 2024')])[0], /begins before Oakline ends/);
  const gap = [job('Kitebird Labs', 'Mar 2024 - Now'), job('Oakline', 'Jan 2021 - Aug 2023')];
  assert.match(asks(gap)[0], /^6 months lie between Oakline and this job/);
  assert.deepEqual([asks([gap[0], job('', 'Sep 2023 - Feb 2024', 'Career break'), gap[1]])[0], asks(gap, null, [{ year: '2023 - 2024' }])[0]], ['', ''], 'a break or a degree says already what they did');
  const { sent, jobs, left_out: left } = person([job('Kitebird Labs', 'Apr 2024 - Now'), job('Brindle', 'Jan 2020 - Dec 2020')], [job('Kitebird Labs', 'Mar 2024 - Now')]);
  assert.deepEqual([sent, jobs[0].dates, /Your own CV now says Apr 2024 - Now/.test(jobs[0].ask[0]), left], [true, 'Mar 2024 - Now', true, ['Brindle, Jan 2020 - Dec 2020']]);
  assert.match(person([job('Kitebird Labs', 'three years')]).jobs[0].ask[0], /cannot read/);
});

test('a paper that the offer names and did not bring is asked for before they sign, and stands with what their start needs', () => {
  const now = person();
  saveKit('7', ({ offer }) => ({ offer: { ...offer, text: 'You agree to the policies in Annexure B.', clauses: [], settle: [] } }), root);
  put('data/applications.md', `# Applications\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 7 | ${TODAY} | Lumen Labs | AI Engineer | 4.5/5 | Offer | ✅ | [7](reports/007-lumen.md) | |\n`);
  assert.deepEqual(loadApplications(root, { today: TODAY })[0].offer.points.map(({ what }) => what), ['Annexure B']);
  assert.deepEqual(now().papers.filter(({ what }) => /Annexure/.test(what)).map(({ when, what }) => [when, what]), [['new', 'Annexure B of your offer']]);
});

test('someone who leaves no job, or lives where I know no rules, gets only what holds for them', () => {
  const free = person({ jobs: [{ ...JOB, dates: 'Mar 2024 - Dec 2026' }] })();
  assert.equal(free.stage, 'start');
  assert.deepEqual([free.letters.length, free.papers.every(({ when }) => when === 'new')], [0, true]);
  const japan = person({ country: 'Japan' })();
  assert.equal(japan.checked, null);
  assert.match(japan.careful[0].what, /have not checked the law/);
  const dutch = person({ country: 'The Netherlands' })();
  assert.equal(dutch.checked, '2026-12-28');
  assert.match(dutch.careful[0].what, /counts from the first day of the next month/);
  assert.match(dutch.careful[1].what, /I have read only that rule/);
  assert.ok(person({ jobs: [{ ...JOB, dates: 'Feb 2022 - Now' }] })().papers.some(({ id }) => id === 'gratuity'));
});

test('a job in one of the cities they look in is not at home when that city is abroad', () => {
  const now = person();
  const ids = () => now().papers.filter(({ when }) => when === 'new').map(({ id }) => id);
  put('config/profile.yml', 'location:\n  country: India\n  city: Pune and Berlin\n  authorized_in: [India]\n  needs_visa_in: [Germany]\ncover_letter:\n  notice_period_days: 60\n');
  const offered = (says, countries) => saveKit('7', { offer: { promised: [], package: { ...PAY, start_on: '2027-04-01', place: { says, quote: says } } }, evaluation: { needs: [], gaps: [], where: { countries } } }, root);
  offered('Pune', ['India']);
  const atHome = ids();
  offered('Berlin', ['Germany']);
  assert.deepEqual([now().visa, now().papers.some(({ what }) => /UAN|PF moved/.test(what)), atHome.length > 0], ['Germany', false, true]);
  assert.match(now().careful[0].what, /you need a visa to work in Germany/);
  assert.notDeepEqual(ids(), atHome);
});

test('somebody who leaves no job and needs a permit reads that it comes before the first day', () => {
  person({ jobs: [] });
  put('config/profile.yml', 'location:\n  country: Germany\n  city: Dortmund\n  authorized_in: []\n  needs_visa_in: [Germany]\ncover_letter:\n  notice_period_days: 0\n');
  saveKit('7', { evaluation: { needs: [], gaps: [], where: { countries: ['Germany'] } } }, root);
  const permit = (today) => settling('7', 'Lumen Labs', root, today).papers.filter(({ id }) => id === 'permit').map(({ when, what }) => [when, what]);
  assert.deepEqual([permit(TODAY), permit('2027-04-01')], [[['new', 'Your permit to work in Germany']], []]);
  put('config/profile.yml', 'location:\n  country: Germany\n  city: Dortmund\n  authorized_in: [Germany]\n  open_permit_in: [Germany]\ncover_letter:\n  notice_period_days: 0\n');
  assert.deepEqual(permit(TODAY), [['new', 'Tell the immigration office about the new job']], 'an EU Blue Card needs no approval there');
});

const step = (from) => ({ do: 'Read how they check answers today', from });
const PLAN = { proof: 'Every release is measured.', parts: ['Before the first day', 'Days 1 to 30', 'Days 31 to 60', 'Days 61 to 90'].map((when) => ({ when, goal: 'You know the system', steps: [step(1), step(null)] })), ask: ['Who decides?', 'What broke last?'] };

test('the first 90 days come from what interviewers said, with their words beside each step', async () => {
  person();
  put('data/interviews/one.json', { id: 'one', kind: 'real', at: '2026-12-10T10:00:00Z', date: '2026-12-10', round: 'manager', job: { n: '7' }, debrief: { they_care_about: [{ what: 'Answers nobody can check', quote: 'we cannot tell when it is wrong', use: '' }], about_them: [], questions: [] } });
  let seen;
  const plan = await planFirstDays('7', { root, ask: async (input) => { seen = input; assert.equal(input.check(PLAN), null); return PLAN; } });
  assert.match(seen.prompt, /1\. \[Your hiring manager interview on 10 December\] Answers nobody can check "we cannot tell when it is wrong"/);
  assert.equal(plan.from_interviews, true);
  put('data/interviews/two.json', { id: 'two', kind: 'real', at: '2026-12-12T10:00:00Z', date: '2026-12-12', round: 'projects', job: { n: '7' }, debrief: { they_care_about: [{ what: 'A set of test questions', quote: 'who wrote the questions', use: '' }], about_them: [], questions: [] } });
  await planFirstDays('7', { root, ask: async (input) => { seen = input; return PLAN; } });
  assert.match(seen.prompt, /\[Your projects interview on 12 December\]/, 'not "Your your projects interview"');
  assert.equal(plan.parts[1].steps[0].from.quote, 'we cannot tell when it is wrong');
  assert.equal(plan.parts[1].steps[1].from, null);
  assert.match(seen.check({ ...PLAN, parts: PLAN.parts.map((part) => ({ ...part, steps: [step(99), step(1)] })) }), /note numbers/);
  assert.match(seen.check({ ...PLAN, parts: PLAN.parts.map((part) => ({ ...part, steps: [step(null), step(null)] })) }), /come from a note/);
  assert.match(seen.check({ ...PLAN, proof: 'You cut errors by 37%' }), /37/);
  assert.doesNotMatch(readFileSync(path.join(root, 'data', 'applications', '007.json'), 'utf8'), /"plan"/, 'saving is for the worker');
  const clause = (about, says) => ({ about, says, quote: says });
  saveKit('7', { offer: { promised: [], package: PAY, clauses: [clause('Your role', 'You set the direction for two teams.'), clause('Holiday', 'You get 28 days.'), clause('Work after you leave', 'You may not work in payroll.')] } }, root);
  await planFirstDays('7', { root, ask: async (input) => { seen = input; return PLAN; } });
  assert.match(seen.prompt, /\[Your offer\] Your role: You set the direction for two teams\./, 'so it does not ask which teams');
  assert.doesNotMatch(seen.prompt, /Holiday|payroll/);
});

const row = (n, company, status) => `| ${n} | 2027-01-02 | ${company} | AI Engineer | 4.5/5 | ${status} | ✅ | [00${n}](../reports/00${n}.md) | x | [post](https://jobs.example.com/${n}) |`;
const tracker = (...rows) => put('data/applications.md', `# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|------|---------|------|-------|--------|-----|--------|-------|-----|\n${rows.map((one) => row(...one)).join('\n')}\n`);

test('when they sign, all looking and preparing rests, also the morning run, and undoing it brings the same work back', async () => {
  person();
  const how = { start: () => {} };
  const kinds = () => listWork(root).filter((item) => item.status === 'queued').map((item) => item.kind).sort();
  tracker([7, 'Lumen Labs', 'Offer'], [8, 'Paperlantern', 'Interview']);
  for (const kind of ['find', 'prepare', 'message']) addWork({ kind, subject: kind }, root);
  assert.equal(await followSigning(root, { row: '7', ...how }), false);
  assert.deepEqual(kinds(), ['find', 'message', 'prepare']);

  // The first morning goes on until they sign in the middle of it.
  const did = [];
  const silent = { ...how, alert: () => {}, ask: async () => ({ habits: [], limits: [] }), everyMs: 1 };
  await morning(root, { ...silent, look: async (_root, part) => {
    await part('Finding and reading jobs', () => { did.push('found'); });
    tracker([7, 'Lumen Labs', 'Hired'], [8, 'Paperlantern', 'Interview']);
    assert.equal(await followSigning(root, { row: '7', ...how }), true);
    await part('Checking they are still open', () => { did.push('checked'); });
    for (const item of listWork(root)) rmSync(path.join(root, 'data', 'work', `${item.id}.json`));
    return { looked: true };
  } });
  assert.deepEqual(did, ['found'], 'what had not begun is left out');
  await morning(root, { ...silent, look: () => assert.fail('someone who has signed is not looking') });
  assert.deepEqual(kinds(), []);

  tracker([7, 'Lumen Labs', 'Offer'], [8, 'Paperlantern', 'Interview']);
  assert.equal(await followSigning(root, { row: '7', ...how }), false);
  assert.deepEqual(kinds(), ['find', 'prepare']);

  // They looked again once. Signing anew ends that too.
  saveSettle('7', { looking: true }, root);
  tracker([7, 'Lumen Labs', 'Hired']);
  assert.equal(signedFor(loadApplications(root), root), null);
  assert.equal(await followSigning(root, { row: '7', ...how }), true);
  assert.deepEqual([signedFor(loadApplications(root), root)?.company, kinds()], ['Lumen Labs', []]);
});

test('what the search took is said only when every company that met them has a round here', () => {
  person();
  rmSync(path.join(root, 'data', 'interviews'), { recursive: true, force: true });
  tracker([7, 'Lumen Labs', 'Hired'], [6, 'Saltmarsh', 'Applied'], [5, 'Northpier', 'Rejected'], [4, 'Quillstack', 'Evaluated']);
  const took = () => itTook(loadApplications(root), root);
  const round = (id, n) => put(`data/interviews/${id}.json`, { id, kind: 'real', at: '2027-01-02T10:00:00Z', job: { n }, turns: [], debrief: { move_on: 'yes' } });
  assert.equal(took(), null);
  round('1', '7');
  round('2', '7');
  assert.deepEqual(took(), { applications: 3, conversations: 2 });
  // Rounds I know only from their invitations count too. One of them moved to another day.
  const invited = (on, round) => ({ at: `${on}T09:00:00Z`, kept: `${on}T09:01:00Z`, kind: 'interview', interview: { on, round } });
  saveKit('5', { company: 'Northpier', title: 'AI Engineer', replies: [invited('2026-01-15', 'design'), invited('2026-01-09', 'recruiter'), invited('2026-01-07', 'recruiter'), invited('2099-01-01', 'manager')] }, root);
  saveKit('7', { company: 'Lumen Labs', title: 'AI Engineer', replies: [invited('2026-01-08', 'recruiter')] }, root);
  assert.deepEqual(took(), { applications: 3, conversations: 4 });
  // A recruiter who rang is one more. Notes of the planned call are not.
  const rang = (on, more = {}) => ({ at: `${on}T09:30:00Z`, kept: `${on}T09:31:00Z`, kind: 'question', call: true, ...more });
  saveKit('6', { company: 'Saltmarsh', title: 'AI Engineer', replies: [rang('2026-01-20'), rang('2026-01-20'), rang('2026-01-21', { elsewhere: 'Fernway' }), rang('2026-01-22', { scam: true })] }, root);
  saveKit('7', { company: 'Lumen Labs', title: 'AI Engineer', replies: [rang('2026-01-08'), invited('2026-01-08', 'recruiter')] }, root);
  assert.deepEqual(took(), { applications: 3, conversations: 5 });
});

test('once they have signed, every other company has one next step, and Today says it in the same order as the page', () => {
  person({ days: 90, start: '2027-03-15' });
  tracker([7, 'Lumen Labs', 'Hired'], [8, 'Paperlantern', 'Assessment'], [9, 'Oakline Health', 'Offer'], [6, 'Saltmarsh', 'Applied'], [4, 'Quillstack', 'Evaluated'], [3, 'Northpier', 'Evaluated']);
  saveKit('4', { company: 'Quillstack', title: 'AI Engineer', cv: { untrue: [] }, letter: 'Hello' }, root);
  saveKit('8', { company: 'Paperlantern', title: 'AI Engineer', test: { what: 'A search box' }, out_since: TODAY }, root);
  saveKit('9', { company: 'Oakline Health', title: 'AI Engineer', offer: { promised: [], package: PAY }, out_since: TODAY }, root);
  const applications = loadApplications(root, { today: TODAY, followUps: new Map([['6', { nextFollowupDate: '2027-01-03', followups: [] }]]) });
  const next = Object.fromEntries(applications.map((a) => [a.company, a.next]));
  assert.deepEqual(next, { 'Lumen Labs': 'Signed', Paperlantern: 'Tell them you are no longer applying', 'Oakline Health': 'Tell them you are no longer applying', Saltmarsh: 'Nothing to do here', Quillstack: 'Nothing to do here', Northpier: 'Nothing to do here' });
  assert.deepEqual(applications.filter((a) => a.signed_with).map((a) => [a.company, a.stage, a.yours]), [['Oakline Health', 'offer', true], ['Paperlantern', 'interview', true], ['Saltmarsh', 'applied', false], ['Quillstack', 'ready', false], ['Northpier', 'looked', false]]);
  assert.equal(applications.find((a) => a.company === 'Paperlantern').test, null);
  // Before they say who writes the goodbye, the test is no work for them either. A company that made them an offer still waits for a no.
  for (const n of ['8', '9']) saveKit(n, { out_since: undefined }, root);
  assert.deepEqual(loadApplications(root, { today: TODAY, followUps: new Map() }).filter((a) => /Oak|Paper/.test(a.company)).map((a) => [a.next, a.yours, a.test]), [['Tell them you are no longer applying', true, null], ['Nothing to do here', false, null]]);
  assert.deepEqual([loadApplications(root, { today: TODAY, followUps: new Map() }).find((a) => a.company === 'Paperlantern')].map(({ waits, message }) => [waits, message.out]), [[null, true]], 'nobody waits for an answer about the test');
  for (const n of ['8', '9']) saveKit(n, { out_since: TODAY }, root);
  const screen = screenNow({ applications, jobs: [], now: Date.parse(`${TODAY}T10:00`) }, root);
  assert.equal(screen.next.title, 'Agree on a later start with Lumen Labs first.');
  assert.deepEqual(screen.waiting.map((entry) => [entry.company, entry.kind]).sort(), [['Oakline Health', 'withdraw'], ['Paperlantern', 'withdraw']]);
});

test('on the last day to resign Today says today, and a plan is only ready once it is written', () => {
  const says = (settled) => screenNow({ applications: loadApplications(root, { today: settled, followUps: new Map() }), jobs: [], now: Date.parse(`${settled}T10:00`) }, root).next;
  tracker([7, 'Lumen Labs', 'Hired']);
  person({ days: 60, start: '2027-04-01' });
  assert.equal(says('2027-01-29').title, 'Resign from Kitebird Labs today.');
  assert.match(says('2027-01-28').title, /^Resign from Kitebird Labs by /);
  person({ days: 0, jobs: [], start: '2027-04-01' });
  assert.match(says('2027-01-28').why, /^I can write you a plan/);
});
