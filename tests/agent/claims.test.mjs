import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { writeAnswers } from '../../agent/application.mjs';
import { writeAsk } from '../../agent/ask.mjs';
import { onPage, plainSkills, toSettle, untrue } from '../../agent/claims.mjs';
import { emptyCompany } from '../../agent/companies.mjs';
import { firstCv } from '../../agent/grow.mjs';
import { otherPay, unknownName } from '../../agent/grounding.mjs';
import { claimsWithoutProof } from '../../agent/letter.mjs';
import { writeMessage } from '../../agent/message.mjs';
import { loadAsks, saveConnections } from '../../agent/network.mjs';
import { readOffer } from '../../agent/offer.mjs';
import { noticeWords, privatePay } from '../../agent/person.mjs';
import { writePitch } from '../../agent/pitch.mjs';
import { aboutThem, theirWords } from '../../agent/told.mjs';
import { inDigits } from '../../web/src/lib/money.mjs';
import { TRUTHS } from './truths.mjs';
import { cpuMs } from '../helpers/cpu-ms.mjs';

const root = mkdtempSync(path.join(tmpdir(), 'cb-true-'));
process.env.CALLBACK_ROOT = root;
after(() => rmSync(root, { recursive: true, force: true }));
const put = (file, text) => { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), text); };
/** Makes the folder theirs, and says what a text about them is held to. */
function as(who) {
  const { cv, told, years, company, title, post } = TRUTHS[who];
  put('cv.md', cv);
  put('article-digest.md', told);
  put('config/profile.yml', `candidate:\n  years_of_experience: ${years}\n  location: Leeds\ncompensation:\n  target_range: £68,000\n  minimum: £57,500\n  currency: GBP\ncover_letter:\n  notice_period_days: 30\n`);
  put('data/cv-approved.json', JSON.stringify(firstCv(cv)));
  const own = theirWords(aboutThem());
  return { own, given: `${own}\n${post}\n${company}`, figures: own, secret: privatePay(), company, to: title };
}
const refused = (who, lies) => { const about = as(who); for (const [said, why] of lies) assert.match(untrue(said, about) ?? '', why, said); };
const shown = (who, claims) => { const about = as(who); for (const said of claims) { assert.equal(untrue(said, about), null, said); assert.deepEqual(toSettle(said, about), [said.replace(/\.$/, '')], said); } };

test('a true sentence is not refused and not doubted, whatever words it is in', async () => {
  for (const [who, { says, unread = [], company, title, post }] of Object.entries(TRUTHS)) {
    const about = as(who);
    for (const said of unread) assert.equal(untrue(said, about), null, said);
    for (const said of says) {
      assert.equal(untrue(said, about), null, said);
      assert.deepEqual(toSettle(said, about), [], said);
    }
    const [job, body] = [{ company, title, place: 'Leeds', url: '' }, says.join('\n\n')];
    assert.deepEqual(await claimsWithoutProof(body, { kit: job, post }), []);
    const { doubts } = await writeMessage({ job, post, purpose: 'intro', channel: 'Email', ask: async () => ({ subject: 'Hello', note: null, body }) });
    assert.deepEqual(doubts, []);
  }
});

test('a degree keeps its subject and its year, and a language its level', () => {
  const ones = ["I have a master's degree in computer science.", 'I have a B.Tech in Mechanical Engineering.', 'I finished my B.Tech in 2018.', 'I finished my B.Tech in 2020.', 'I graduated in 2021.', 'I joined Tarn in 2021, after my degree.', 'As a computer science graduate I like machines.', 'I speak fluent German.', 'I am fluent in English, and I speak some German.', 'I want to be fluent in German by the summer.', 'I am fluent in English and German.', 'I built it for German customers in a fluent style.'];
  const line = "- B.Tech in Mechanical Engineering, Example Institute (2016 - 2020)";
  put('cv.md', `# CV -- Mira Holt\n\n## Work Experience\n\n### Tarn -- Pune\n\n**Backend Engineer**\nJan 2021 - Present\n\n- Built the payout service for 40 banks\n\n## Education\n\n${line}\n\n## Skills\n\n- **Spoken:** English (C1), German (A2)\n`);
  put('data/cv-approved.json', JSON.stringify(firstCv(readFileSync(path.join(root, 'cv.md'), 'utf8'))));
  put('article-digest.md', '');
  const own = theirWords(aboutThem());
  const why = (said) => untrue(said, { own, given: `${own} 2018`, company: 'Plover Bank', to: 'Engineer' }) ?? '';
  assert.deepEqual(ones.map((said) => (why(said).match(/speaks of a master|did not study|gives 2020|speak German better/) ?? ['-'])[0]), ['speaks of a master', '-', 'gives 2020', '-', 'gives 2020', '-', 'did not study', 'speak German better', '-', '-', 'speak German better', '-']);
  // On their own they may say that they taught themselves, so that one is theirs to settle.
  assert.deepEqual([why('I studied computer science.'), toSettle('I studied computer science.', { own, given: own })], ['', ['I studied computer science']]);
});

test('a degree, a title, a promotion, a certificate or a clearance that is not theirs is refused', () => {
  refused('teacher', [
    ["I hold a master's degree in physics.", /speaks of a master's degree/], ['With my PhD I know how to explain.', /speaks of a doctorate/],
    ["I'm a senior developer at Larkfield Software.", /calls them "senior developer"/], ['My title was tech lead.', /calls them "tech lead"/],
    ['I was promoted last spring.', /speaks of a promotion/], ['I am a certified Scrum master.', /speaks of a certificate/], ['I hold an active security clearance.', /speaks of a security clearance/],
  ]);
  shown('teacher', ['I have a computer science degree.', 'As tech lead I built the timetable screen.', 'I was named teacher of the year.', 'I published a book about teaching.']);
  shown('returner', ['I hold a certificate in network security.']);
  assert.deepEqual(toSettle('The offer asks me to leave my original degree certificate with you.', as('returner')), [], 'a paper of theirs is no certificate they passed');
});

test('a loose word, somebody else and a "no" in their history are no proof', () => {
  // "Cleared the backlog", "two PhD researchers", "I do not have a master's degree"
  refused('nurse', [['I hold an active security clearance.', /security clearance/], ['I hold a PhD in statistics.', /a doctorate/], ["I have a master's degree in statistics.", /a master's degree/]]);
});

test('what a sentence about the company says of them counts', () => {
  refused('nurse', [['You can count on me: I hold an active security clearance.', /security clearance/], ['You will like that I was promoted twice.', /a promotion/]]);
  refused('german', [['You will see that waiting times fell by 35% because of my service.', /uses the number 35%?/]]);
  shown('nurse', ['The role asks for a team lead, which I was for years.', 'You ask for a principal engineer, and that is what I am.']);
});

test('longer in a job than its dates, and more years of experience than they have, are refused, and other years are shown', () => {
  refused('teacher', [['I spent five years at Larkfield Software.', /gives 5 years at Larkfield Software, and the dates/]]);
  refused('analyst', [['I have ten years of experience with SQL.', /"10 years" is not a time they gave\. They have 5 years/]]);
  shown('german', ['I bring two decades of experience.']);
  shown('nurse', ['I bring a decade of experience in data.']);
  // One reason for one sentence.
  assert.doesNotMatch(untrue('I have spent nine years of experience at Copperhill Energy.', as('analyst')), /Also/);
  const about = as('nurse');
  put('data/cv-approved.json', JSON.stringify({ experience: [{ role: 'Nurse', company: '', dates: '' }, { role: 'Porter' }] }));
  assert.equal(untrue('I spent nine years on wards.', about), null, 'a job without a company or dates breaks nothing');
  put('data/cv-approved.json', JSON.stringify({ experience: [{ role: 'Nurse', company: 'The Larch Group', dates: 'Jan 2020 - Dec 2020' }] }));
  assert.deepEqual(toSettle('The ward I ran was full for three years.', about), [], '"The" is not The Larch Group');
});

test('a bigger team, work done alone and a crowd that no line counts are shown', () => {
  shown('analyst', ['I did the churn work in a team of nine.']);
  shown('freelance', ['I wrote the move to one app by myself.', 'Hundreds of banks use the screens I built.']);
});

test('who only uses a thing did not make it, and what they say of one project is not about another', () => {
  as('analyst');
  const own = '# Aya Lind\n\n## Projects\n\n- **LanternBus** (Side Project) -- An Android app in Kotlin that shows 11 buses on a map. 600 students installed it. I did it alone in the summer\n- **PlatePlan** (Final Year Project) -- A web app in React where 340 students say if they will eat. We were 3 people in the team: I did the React part, my friend Oskar did the database\n- Second place of 64 teams in a contest, for an Android app to find parking, built by a team of 4';
  const cv = { projects: [{ name: 'LanternBus' }, { name: 'PlatePlan' }] };
  const doubts = (said, history = own) => toSettle(said, { own: history, given: 'We build pay apps.', cv, root });
  assert.deepEqual(doubts('I made LanternBus alone, an Android app that shows 11 buses on a map.'), []);
  assert.deepEqual(doubts('LanternBus, the Android app I made alone in the summer, shows students where their bus is.'), []);
  for (const said of ['I made PlatePlan alone, a web app in React', 'I made LanternBus and PlatePlan alone', 'I built the React app by myself']) assert.deepEqual(doubts(`${said}.`), [said], said);
  // A "student app" is no student who helped, and an answer that names one project is about that one all through.
  const more = own.replace('600 students installed it.', '600 students installed it, and about 200 used it in a week. The phone of the driver sends its place, and the student app is listening there.');
  assert.deepEqual(doubts('I made LanternBus alone, an Android app that shows 11 buses on a map.', more), []);
  assert.deepEqual(doubts('LanternBus lost its map in the first week. I made the app alone, in Kotlin.', more), []);
  const helped = own.replace('I did it alone in the summer', 'I built it with two classmates');
  assert.deepEqual(doubts('I made LanternBus alone.', helped), ['I made LanternBus alone'], 'the 600 students do not hide the two classmates');
});

test('work at a job that they say they did alone is theirs alone, and other work there is not', () => {
  as('analyst');
  const own = '# Aya Lind\n\n## Work\n\n- Parcel sorting for wrong labels: Around 8 percent of the parcels had a label the driver could not read, after it about 3 percent. I built it alone, fuzzy matching and then a model on the past parcels.\n- Built a price model with two analysts for the parcels team\n- Mentoring 2 junior engineers';
  const doubts = (said) => toSettle(said, { own, given: 'We build pay apps.', cv: { projects: [] }, root });
  assert.deepEqual(doubts('I built parcel sorting alone, with fuzzy matching and then a model on past parcels.'), []);
  assert.deepEqual(doubts('I built the price model for parcels alone.'), ['I built the price model for parcels alone']);
  assert.deepEqual(doubts('I built parcel sorting and wrote the price model alone.'), ['I built parcel sorting and wrote the price model alone'], 'one of the two they built with others');
});

test('what the company does, or what it wrote, is no claim about them', () => {
  as('analyst');
  const doubts = (said) => toSettle(said, { own: '# Aya Lind\n\n- Built the pay screens in React', given: 'Our engineers talk to two customers a month. The formal letter comes after the budget round.', root });
  assert.deepEqual(doubts('I would like to hear from the shops, and your engineers talk to two customers a month.'), []);
  assert.deepEqual(doubts('At my last job I talked to two customers a month.'), ['2 customers']);
  assert.deepEqual(doubts('I understand that the formal letter has to wait for the budget round.'), []);
  for (const said of ['I understand that I own the budget round', 'I understand that round, because I ran a budget']) assert.deepEqual(doubts(`${said}.`), [said], said);
});

test('an answer is compared with what they sent, and their reasons were never sent', async () => {
  as('analyst');
  const why = 'I want to build things that a small shop uses on the day it opens its doors, and I want to see the people who use them, so that I know which part of the work was worth the time and which part nobody needed, and then make the next one better';
  put('modes/_profile.md', `## Your Exit Narrative\n\n${why}.\n`);
  const kit = { job_id: 'x', company: 'Quillstack', title: 'Engineer', answers: [] };
  const check = async (answer) => { let wrong; await writeAnswers({ kit, post: 'A small shop uses our app.', questions: [{ question: 'Why us?', options: [] }], ask: async (input) => { const made = { answers: [{ question: 'Why us?', answer, needs_you: false }] }; wrong = input.check(made, 0); return made; } }); return wrong; };
  assert.equal(await check(`${why}.`), null);
  put('data/applications/001.json', JSON.stringify({ job_id: 'y', at: '2026-01-02T00:00:00.000Z', company: 'Quillstack', title: 'Analyst', letter: 'Hello.', answers: [{ question: 'Why us?', answer: `${why}.`, options: [] }] }));
  assert.match(await check(`${why}.`), /already in something else they sent/);
  rmSync(path.join(root, 'data/applications'), { recursive: true });
  rmSync(path.join(root, 'modes'), { recursive: true });
});

test('how a job of theirs ended is said only as they said it', () => {
  refused('teacher', [['I was laid off in May.', /says how a job of theirs ended/], ['My role was cut, so I have time to do this well.', /says how a job of theirs ended/]]);
});

test('a tool they are learning is no tool they know', () => {
  refused('teacher', [['I am an expert in Kubernetes.', /learning it/], ['I run Kubernetes in production.', /learning it/]]);
  shown('teacher', ['I have used Kubernetes for our timetable.']);
  const { own } = as('teacher');
  assert.match(plainSkills([{ category: 'Tools', items: 'React | Kubernetes' }], own), /still learning "Kubernetes"/);
  assert.equal(plainSkills([{ category: 'Tools', items: 'React | Kubernetes (beginner)' }, { category: 'Learning now', items: 'Kubernetes' }], own), null);
});

test('what only the post names is no proof about them', () => {
  shown('teacher', ['I built lessons for Pearson.', 'I use Classmate as a user of Brightwell Learning.', 'I love your app.', 'Pearson was one of my clients.']);
  shown('nurse', ['I have used Pulsewell with my own patients.']);
});

test('a result that nobody measured is shown', () => shown('analyst', ['My dashboard increased revenue in two regions.', 'I rewrote the slow queries without a single outage.']));

test('the figure of one project said of another is shown', () => shown('staff', ['Ledgerbook has 900 users.', 'I wrote Pocket Tide, which has 2,300 stars on GitHub.']));

/** One short history, for claims that go further than it. */
const PAYMENTS = `# CV -- Mira Falk

**Location:** Pune, India

## Work Experience

### Tarn Pay -- Pune

**Backend Engineer**
Mar 2022 - Present

- Took the on-call shift for the payments service one week in six since June 2024.
- Designed the retry queue of the payments platform in Go, so a refund is no longer paid twice.
- Brought an outage of the ledger back in 40 minutes.
- Built the booking page with one designer.
`;
const asMira = () => { put('cv.md', PAYMENTS); put('article-digest.md', ''); put('config/profile.yml', 'candidate:\n  years_of_experience: 5\n'); put('data/cv-approved.json', JSON.stringify(firstCv(PAYMENTS))); return { own: PAYMENTS, figures: PAYMENTS, given: `${PAYMENTS}\nWe look for an engineer in Berlin. Go and Rust.`, company: 'Solvane' }; };

test('more often, longer, the whole of it and a place they come from are shown, when their own line says less', () => {
  const about = asMira();
  for (const said of ['I was on call every week for four years', 'I was on call around the clock', 'I ran the payments service on call since 2022', 'I designed the architecture of the whole platform', 'I built the entire payments platform', 'I grew up in Berlin', 'I have family in Berlin']) assert.deepEqual([untrue(`${said}.`, about), toSettle(`${said}.`, about)], [null, [said]], said);
  for (const [said, claim] of [['Refunds were being paid three times.', '3 times'], ['The ledger was down for four hours.', '4 hours']]) assert.deepEqual(toSettle(said, about), [claim], said);
  for (const said of ['I am on call one week in six.', 'I have been on call since June 2024.', 'I designed the retry queue of the payments platform.', 'I built the whole booking page with one designer.', 'I would like to understand the whole platform.', 'I live in Pune.', 'A refund is no longer paid twice.', 'The ledger was down for forty minutes.', 'There are three things I would bring.']) assert.deepEqual([untrue(said, about), toSettle(said, about)], [null, []], said);
});

test('a gap left open and a word to whoever asked never reach an employer', () => {
  const about = asMira();
  for (const [said, why] of [['I brought {number} services back.', /leaves "\{number\}" to fill in/], ['I would like to join <company>.', /leaves "<company>"/], ['Dear ___, I run payments.', /leaves "___"/], ['Here is the letter:\n\nI run payments.', /"Here is the letter:" is said to whoever asked/], ['Sure! Here is your cover letter:\nI run payments.', /said to whoever asked/], ['I run payments.\n\nWord count: 120', /said to whoever asked/]]) assert.match(untrue(said, about) ?? '', why, said);
  for (const said of ['Our parser returns a Promise<string> for each row.', 'I keep the settings in config{env}.', 'Here is the part I liked: the queue never pays twice.', 'Let me know if Tuesday works.', 'Here are the answers to your questions:\nI run payments.', 'Here is my email: mira@example.com']) assert.equal(untrue(said, about), null, said);
});

test('a city is the same one in its own language', () => {
  const about = { ...asMira(), own: `${PAYMENTS}\n- Moved the team to München.`, figures: PAYMENTS };
  assert.deepEqual([toSettle('I moved the team to Munich.', about), toSettle('I moved the team to Cologne.', about)], [[], ['Cologne']]);
});

test('years with a tool count from the dates of the jobs that name it', () => {
  const about = asMira();
  for (const said of ['I have written Go for four years.', 'I have worked with Go for over three years.']) assert.deepEqual(toSettle(said, about), [], said);
  for (const said of ['I have written Go for nine years', 'I have written Rust for four years']) assert.deepEqual(toSettle(`${said}.`, about).includes(said) || untrue(`${said}.`, about) !== null, true, said);
});

test('words in quotes that nobody said are refused, and the name of a thing is not', () => {
  refused('analyst', [['My manager called it "the best report we ever had".', /stands in quotes, and nobody said it/]]);
  shown('analyst', ['My manager called me "simply brilliant".']);
  assert.equal(untrue('Your post says "We make arms that pick fruit", and I want to see them.', as('researcher')), null);
  assert.equal(untrue('I want to see what happens when a grower presses "pick" on the arm. Then I want to see it when they press "stop" in the field.', as('researcher')), null, 'what stands between two short names in quotes is no quote');
  refused('analyst', [['After I made "Tide", my manager called it "the best report we ever had".', /"the best report we ever had" stands in quotes/]]);
});

test('the least they would take and what they earn are refused in words, rounded and as a share', () => {
  const about = as('analyst');
  for (const said of ['I would need at least fifty-seven and a half thousand pounds.', 'The least I would take is 57.5k.', 'I would take fifty seven thousand five hundred.']) assert.match(untrue(said, about), /reveals a private pay figure/, said);
  for (const said of ['My present salary is about 75% of what you offer.', 'I currently earn a quarter less than this.', 'I would not take less than nearly sixty thousand pounds.', 'My floor is just under £60k.']) assert.match(untrue(said, { ...about, given: `${about.given} £60,000`, figures: `${about.own} £60,000 60k` }), /as a share or a round figure/, said);
  for (const said of ['Is the ten percent bonus part of my salary for the pension?', 'I would accept the base with the ten percent bonus as it stands.', 'My salary expectation is about £60,000.']) assert.equal(untrue(said, { ...about, given: `${about.given} £60,000`, figures: `${about.own} £60,000` }), null, said);
  assert.deepEqual(['fifty-seven and a half thousand', 'fifty-seven thousand five hundred', '2 thousand people'].map(inDigits), ['57.5 thousand', '57500', '2 thousand people']);
});

test('the company they write to, and the job, are no names to look for in their history', () => {
  const about = { ...as('staff'), given: 'We are happy to offer you the job.', company: 'Redthread Legal', to: 'Counsel Tools Engineer' };
  assert.deepEqual(toSettle('I would like to work at Redthread Legal as a Counsel Tools Engineer.', about), []);
  assert.deepEqual(toSettle('I would like to bring what I did at Harbourline to Redthread Legal.', about), ['Harbourline']);
  assert.deepEqual(toSettle('My current CTC is [what you earn now].', { ...about, given: 'Please share your Current CTC and expected CTC.' }), [], 'a word for pay is no client');
  assert.deepEqual(toSettle('My CV is attached, for you and Imran.', { ...about, given: 'Could you send your CV? Our lead Imran would like to see it.' }), [], 'and neither is a colleague of theirs');
});

test('the month of a day that I counted is no name to look for in their history', () => {
  const about = { own: '# Aya Lind\n\n- Built the pay screens in React', given: 'Please join on or before 15 February 2027.\n2027-03-29', root };
  assert.deepEqual(toSettle('My last day here would be 29 March 2027.', about), []);
  assert.deepEqual(toSettle('My last day here would be 29 April 2027.', about), ['April']);
});

test('what they promise to send for a test is nothing they say they did', () => {
  const about = { ...as('staff'), given: 'Send a Git repo with a README that explains how you measured quality. It takes 4 to 5 hours, for 340 records.', company: 'Redthread Legal' };
  assert.deepEqual(toSettle('I will send the link to the Git repo by Monday. It will have a README that explains how I measured quality. I will keep to the 4 to 5 hours, and the README will say what I left out.', about), []);
  assert.equal(toSettle('I measured the quality of 340 records.', about).length, 1);
});

test('another offer, or a yes or a no to this one, is refused unless they said so', () => {
  const about = { ...as('staff'), asked: true };
  for (const said of ['I have a better offer from another company.', 'A second company has offered me more.', 'I have an offer from Corvane.']) assert.match(untrue(said, about), /none is saved here/, said);
  for (const said of ['I accept the offer.', "I'll sign the contract today.", 'I have to decline.', 'I will sign on Monday.', 'The offer is accepted.', 'We have a deal.', 'Yes, I will join you on 1 March.']) assert.match(untrue(said, { ...about, given: `${about.given} 1 March`, figures: `${about.own} 1` }), /answers the offer for them/, said);
  for (const said of ['I will sign today if you do.', 'I have already said yes to another company.']) { assert.equal(untrue(said, about), null, said); assert.deepEqual(toSettle(said, about), [said.replace(/\.$/, '')], said); }
  for (const said of ['Before I sign, I have two questions.', 'If we can agree on the base, I would be glad to accept.', 'Once the base is settled, I would be glad to sign.', 'Could you send me the terms I would sign?', 'I have read the contract with care.', 'I can sign as soon as these two points are in the contract.', 'I accept that the bonus depends on the results.', 'I accept the interview on Monday.', 'I can sign the NDA today.']) { assert.equal(untrue(said, about), null, said); assert.deepEqual(toSettle(said, about).filter((one) => one !== 'NDA'), [], said); }
  assert.equal(untrue('I have another offer.', { ...about, offer: true }), null);
  assert.equal(untrue('I accept the offer.', { ...about, typed: 'Tell them that I accept.' }), null);
});

test('the words of others prove nothing about them: a question on a form, a letter I wrote, an offer', async () => {
  as('nurse');
  const { company, title, post } = TRUTHS.nurse;
  let wrong;
  const write = async (body, more = {}) => (await writeMessage({ job: { company, title, place: 'Leeds', url: '', applied: '2026-12-01', letter: `I want to work at ${company}.` }, post, purpose: 'follow_up', channel: 'Email', ...more, ask: async ({ check }) => { const made = { subject: 'Hello', note: null, body }; wrong = check(made, 0, ''); return made; } })).doubts;
  await write('I hold an active security clearance.', { answers: [{ question: 'Do you hold an active security clearance?', answer: 'No', needs_you: true }] });
  assert.match(wrong, /security clearance/);
  assert.deepEqual(await write('I love your app.'), ['I love your app']);
  const reply = (said) => readOffer({ company, title, offer: 'We offer £62,000 and three months of notice. Aileen led 40 engineers and cut costs by 87%. See https://pay.example.net/a', ask: async ({ check }) => { const made = { summary: 'x', clauses: [], promised: [], questions_for_them: [], lawyer_questions: [], settle: [], reply: said }; wrong = check(made, 0, ''); return made; } });
  for (const said of ['I led 40 engineers', 'I cut costs by 87%']) assert.equal((await reply(`${said}.`)).doubts.at(-1), said);
  assert.deepEqual((await reply('I noticed that the contract gives three months of notice.')).doubts, []);
  assert.equal(wrong, null);
  await reply('My work is at https://pay.example.net/a');
  assert.match(wrong, /in none of the sources/);
});

test('a long text without a full stop does not hold the queue', () => {
  const about = as('staff');
  for (const words of ['my security clearance ', 'my own long certificate list with my ']) {
    const began = cpuMs();
    untrue(words.repeat(60_000 / words.length), about);
    assert.ok(cpuMs() - began < 5000, words);
  }
});

test('what they keep out proves nothing', () => {
  assert.equal(theirWords('## Claims To Keep Out\n\n- Led a team of 12\n\n## What they told me\n\n- Built the export').trim(), '## What they told me\n\n- Built the export');
  for (const notice of [{ notice_period_days: 60 }, { notice_period_days: 0 }, { start_from: '1 March' }].map((letter) => noticeWords({ cover_letter: letter }))) assert.equal(theirWords(`## Claims To Keep Out\n\n- Led a team of 12\n\n${notice} Based in Pune.`).trim(), `${notice} Based in Pune.`);
});

test('the lines of a CV are held to the same', () => {
  const { own } = as('teacher');
  const cv = firstCv(TRUTHS.teacher.cv);
  assert.deepEqual(onPage(cv.experience.flatMap((job) => job.bullets), own, cv), { wrong: null, unsure: [] });
  assert.match(onPage(['Promoted to lead the front end after one year'], own, cv).wrong, /speaks of a promotion/);
  assert.deepEqual(onPage(['Built the timetable screen in react and kafka', 'Built the timetable screen, which won the company new customers'], own, cv).unsure.length, 2);
});

test('a change is theirs only as their history gives it: the same way round, in the same money and of the same thing', async () => {
  put('cv.md', '# CV -- Nikhil Rao\n\n## Work Experience\n\n### Zorvex Pay -- Pune\n\n**Software Engineer**\nJul 2022 - Present\n\n- Cut the time to settle a refund from 3 days to 4 hours\n- Reduced AWS spend by 40%, about ₹18 lakh a year\n- Raised test coverage from 35% to 82%\n');
  put('article-digest.md', '');
  put('config/profile.yml', 'candidate:\n  years_of_experience: 4\n');
  put('data/cv-approved.json', JSON.stringify(firstCv(readFileSync(path.join(root, 'cv.md'), 'utf8'))));
  const own = theirWords(aboutThem());
  const post = 'We cut fraud by half for 1,200 shops.';
  const about = { own, given: `${own}\n${post}\nQuarrystone`, figures: own, secret: [], company: 'Quarrystone', to: 'Engineer' };
  const inLetter = (said) => claimsWithoutProof(said, { kit: { company: 'Quarrystone', title: 'Engineer', place: 'Pune' }, post });
  for (const said of ['I cut the time to settle a refund from 4 hours to 3 days.', 'Test coverage went from 82% to 35%.']) assert.match(untrue(said, about) ?? '', /turns the change round/, said);
  for (const said of ['I cut the time to settle a refund to 3 days', 'I reduced AWS spend by half', 'I reduced AWS spend by three fifths', 'I closed two thirds of the tickets', 'I reduced AWS spend by $18 lakh a year', 'I raised test coverage by 82%', 'I reduced AWS spend by 40% and the time of a refund by 40%']) {
    assert.deepEqual(toSettle(`${said}.`, about), [said]);
    assert.deepEqual(await inLetter(`${said}.`), [said]);
  }
  for (const said of ['A refund took 3 days, and now it takes 4 hours.', 'I cut the AWS bill by two fifths, about ₹18,00,000 a year.', 'I more than doubled test coverage, from 35% to 82%.', 'You cut fraud by half, and I would like to work on that.', 'I would like to cut your bill by half.']) {
    assert.equal(untrue(said, about), null, said);
    assert.deepEqual([toSettle(said, about), await inLetter(said)], [[], []], said);
  }
});

test('a change of the company is no claim about them, and "they now take 4 hours" is about the sentence before it', async () => {
  put('cv.md', '# CV -- Nikhil Rao\n\n## Work Experience\n\n### Zorvex Pay -- Pune\n\n**Software Engineer**\nJul 2022 - Present\n\n- Cut the time to settle a refund from 3 days to 4 hours\n- In August the ledger was down for 40 minutes\n- Own a budget of €1.8 million a year\n- Raised test coverage from 35% to 82%\n');
  put('article-digest.md', '');
  put('config/profile.yml', 'candidate:\n  years_of_experience: 4\n');
  put('data/cv-approved.json', JSON.stringify(firstCv(readFileSync(path.join(root, 'cv.md'), 'utf8'))));
  const own = theirWords(aboutThem());
  const post = 'Quarrystone cut fraud by half for 1,200 shops. Refunds take 5 days and should take 1 hour.';
  const about = { own, given: `${own}\n${post}\nQuarrystone`, figures: own, secret: [], company: 'Quarrystone', to: 'Engineer' };
  const both = async (said) => [toSettle(said, about), await claimsWithoutProof(said, { kit: { company: 'Quarrystone', title: 'Engineer', place: 'Pune' }, post })];
  for (const said of ['Quarrystone cut fraud by half for 1,200 shops.', 'Cutting fraud by half for 1,200 shops is hard.', 'You want refunds in 1 hour, not in 5 days, and I cut ours from 3 days to 4 hours.', 'Refunds used to take three days. They now take four hours.', 'I more than doubled test coverage.', 'I own a budget of €1.8 million a year.']) assert.deepEqual(await both(said), [[], []], said);
  for (const [said, claim] of [['Refunds used to take three days. They now take 40 minutes.', 'They now take 40 minutes'], ['I cut fraud by half.'], ['I tripled test coverage.'], ['I own a budget of $1.8 million a year.']]) assert.deepEqual(await both(said), [[claim ?? said.slice(0, -1)], [claim ?? said.slice(0, -1)]], said);
  // A recruiter asks "Expected CTC?", and the answer is a line of its own. It is what they ask for, and no amount of their work.
  const asks = { ...about, own: `${own}\n- When they press for a number, say: ₹20 lakh fixed.` };
  for (const said of ['Please change this to 3 days in the letter.', 'Expected CTC: ₹20 lakh fixed a year.', 'My expected pay is ₹20 lakh fixed a year.', 'Salary expectation: ₹20 lakh fixed.']) assert.deepEqual(toSettle(said, asks), [], said);
  assert.match(otherPay('Expected CTC: ₹40 lakh fixed a year.', '₹20 lakh fixed'), /₹40 lakh/, 'a figure that is not theirs is refused');
});

test('a tool of another project is shown to them, and a language is theirs when what they built with is written in it', () => {
  const text = '# CV -- Tara Quill\n\n## Work Experience\n\n### Tarn Freight -- Pune\n\n**Software Engineer**\nAug 2020 - Present\n\n- Moved the parcel tracking to Docker on ECS\n\n## Projects\n\n- **Bus Watch** (React, Flask) -- Shows when the college bus comes\n- **Quiz Night** -- A quiz app in Flutter for two weekends\n\n## Skills\n\n- **Tools:** Python, AWS, Next.js, React\n';
  put('cv.md', text);
  put('article-digest.md', '# What they told me\n\n- Next.js: I used it for the quiz only.\n');
  put('config/profile.yml', 'candidate:\n  years_of_experience: 6\n');
  const cv = firstCv(text);
  put('data/cv-approved.json', JSON.stringify(cv));
  const own = theirWords(aboutThem());
  const about = { own, given: own, figures: own, secret: [], company: 'Quarrystone', to: 'Engineer' };
  for (const said of ['I made Quiz Night in React', 'I wrote the parcel tracking in Python']) assert.deepEqual(toSettle(`${said}.`, about), [said]);
  for (const said of ['I wrote the college app Bus Watch in Python.', 'I moved the parcel tracking to Docker on AWS.', 'I made the quiz app for two weekends in Next.js.']) assert.deepEqual(toSettle(said, about), [], said);
  assert.deepEqual(onPage(['A quiz app in React for two weekends', 'A quiz app in Flutter for two weekends'], own, cv).unsure, ['A quiz app in React for two weekends']);
});

test('a name without its accents, a degree with a dot and a notice in months are still theirs', async () => {
  put('cv.md', '# CV -- Nikhil Rao\n\n## Work Experience\n\n### Café Fédéral -- Pune\n\n**Software Engineer**\nJul 2022 - Present\n\n- Built the tracking API with the São Paulo office\n\n## Education\n\n- BTech in Information Technology, Example Institute (2020)\n');
  put('article-digest.md', '# What they told me\n\n- My notice period is 60 days.\n');
  put('config/profile.yml', 'candidate:\n  years_of_experience: 4\n');
  put('data/cv-approved.json', JSON.stringify(firstCv(readFileSync(path.join(root, 'cv.md'), 'utf8'))));
  const own = theirWords(aboutThem());
  const about = { own, given: own, figures: own, secret: [], company: 'Quarrystone', to: 'Engineer' };
  const both = async (said) => [toSettle(said, about), await claimsWithoutProof(said, { kit: { company: 'Quarrystone', title: 'Engineer', place: 'Pune' } })];
  for (const said of ['I am at Cafe Federal now, and I work with the Sao Paulo office.', 'I hold a B.Tech in Information Technology.', 'My notice period is two months.', 'I can join in 2 months.']) assert.deepEqual(await both(said), [[], []], said);
  for (const said of ['My notice period is one month', 'I have one month of notice']) assert.deepEqual(await both(`${said}.`), [[said], [said]], said);
  assert.deepEqual(await both('I work with the Lyon office.'), [['Lyon'], ['Lyon']]);
  assert.deepEqual((await both('My notice period is three months.'))[1], ['3 months']);
  assert.equal(unknownName(['Built the tracking API with the Sao Paulo office'], own), null, 'on a CV that was refused');
});

test('a tool of another job, and being the first one there, are shown to them, in a letter and on a CV', async () => {
  const text = '# CV -- Nikhil Rao\n\n## Work Experience\n\n### Zorvex Pay -- Pune\n\n**Software Engineer**\nJul 2022 - Present\n\n- Built the refunds service in Go and PostgreSQL\n- Moved the nightly reports to Kafka\n\n### Tarn Freight -- Pune\n\n**Junior Engineer**\nAug 2020 - Jun 2022\n\n- Wrote the route planner in Python and Django\n\n## Skills\n\n- **Languages:** Go, Python\n';
  put('cv.md', text);
  put('article-digest.md', '');
  put('config/profile.yml', 'candidate:\n  years_of_experience: 6\n');
  const cv = firstCv(text);
  put('data/cv-approved.json', JSON.stringify(cv));
  const own = theirWords(aboutThem());
  const about = { own, given: own, figures: own, secret: [], company: 'Quarrystone', to: 'Engineer' };
  for (const said of ['I wrote the route planner in Go', 'I built the refunds service with Python and Django', 'I was the first engineer at Zorvex Pay']) assert.deepEqual(toSettle(`${said}.`, about), [said]);
  for (const said of ['I wrote the route planner in Python.', 'I built the refunds service on PostgreSQL, with Kafka for the nightly reports.', 'I know Python from the route planner, and I built the refunds service in Go.', 'My first engineering job was at Tarn Freight.']) assert.deepEqual(toSettle(said, about), [], said);
  const told = (words) => ({ ...about, own: `${own}\n\n## Notes\n\nSaid by them on 2027-01-01: "${words}"` });
  assert.deepEqual(toSettle('I coded three of them myself in Go: limits, retries and refunds.', told('I coded 3 of the 9 myself, limits and retries')), [], 'what they told me names no tool, so it does not say where this one belongs');
  assert.equal(toSettle('I coded three of them myself in Go: limits, retries and refunds.', told('I coded 3 of the 9 myself in Python')).length, 1);
  const page = ['Wrote the route planner in Go', 'Built the refunds service as the first engineer', 'Built the refunds service in Go'];
  assert.deepEqual(onPage(page, own, cv).unsure, page.slice(0, 2));
});

test('every text that goes out is held to it', async () => {
  as('staff');
  saveConnections('First Name,Last Name,URL,Email Address,Company,Position,Connected On\nNoor,Ashby,https://www.linkedin.com/in/noor-example,,Quillstack,Engineer,12 Mar 2022\n', root);
  const job = { company: 'Quillstack', title: 'Engineer', url: '', place: 'London' };
  let wrong;
  const made = (body) => async ({ check }) => { wrong = check(body, 0, ''); return body; };
  const kinds = {
    'an answer on a form': async (said) => (await writeAnswers({ kit: job, post: '', questions: [{ question: 'What did you do?', options: [] }], ask: made({ answers: [{ question: 'What did you do?', answer: said, needs_you: false }] }) }))[0].doubts,
    'a message': async (said) => (await writeMessage({ job, purpose: 'intro', channel: 'Email', ask: made({ subject: 'Hello', note: null, body: said }) })).doubts,
    'a note to someone they know': async (said) => { await writeAsk({ company: 'Quillstack', name: 'Noor Ashby', how: 'We studied together', last: 'recent' }, root, made({ message: said, forward: null, over: false })); return Object.values(loadAsks(root))[0].doubts; },
    'the introduction to a company': async (said) => (await writePitch({ company: emptyCompany('Quillstack'), research: {}, root, ask: made({ need: 'They have no search.', evidence: [], role: 'Engineer', first_90_days: ['Build it.', 'Measure it.'], proof: 'You know billing.', who: 'the head of engineering', risk: 'None found.', conviction: 4, message: said, try_first: null }) })).doubts,
    'the reply to an offer': async (said) => (await readOffer({ company: 'Quillstack', title: 'Engineer', offer: 'We offer you a base of £66,000 a year.', ask: made({ summary: 'x', clauses: [], promised: [], questions_for_them: [], lawyer_questions: [], settle: [], reply: said }) })).doubts,
  };
  for (const [kind, doubts] of Object.entries(kinds)) {
    await doubts('I hold an active security clearance.');
    assert.match(wrong ?? '', /speaks of a security clearance/, kind);
    assert.deepEqual(await doubts('My work won the company new customers.'), ['My work won the company new customers'], kind);
    assert.doesNotMatch(wrong ?? '', /new customers/, `${kind}: only they can say whether it did`);
  }
});
