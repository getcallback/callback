#!/usr/bin/env node
/**
 * Fills a new, empty folder with a made-up engineer and made-up jobs, so the app can be shown without anything real. Every name, company, figure and link in it is invented.
 *
 *   node agent/demo.mjs ~/callback-demo
 *   CALLBACK_ROOT=~/callback-demo npm --prefix web run dev
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateFlags } from '../engine/lib/cli-flags.mjs';
import { isMainModule } from '../engine/lib/is-main-module.mjs';
import { answersFor, notesFor, readForm } from '../web/src/lib/you/start.mjs';
import { ownerKey, saveOwners } from './boards.mjs';
import { companyFile } from './companies.mjs';
import { jobId, savePost, saveRead } from './job-reads.mjs';
import { saveKit, whereFound } from './kits.mjs';
import { whenWords } from '../web/src/lib/new-there.mjs';
import { fitScore } from './score.mjs';

/** Jobs on sites that I may not read. The site is one from agent/sources.yml, or the page leaves the job out. The rest of the link is made up. */
const LINKS = [
  ['Marrowby Robotics', 'Senior AI Engineer, Search', 'Bengaluru, India', 'https://jobs.smartrecruiters.com/example-marrowby/1000', 1, 0],
  ['Fenlight', 'Machine Learning Engineer', 'Remote, India', 'https://example-fenlight.bamboohr.com/careers/1001', 6, 4],
  ['Sorrelby Clinics', 'AI Engineer, Evaluation', 'Pune, India', 'https://ats.rippling.com/example-sorrelby/jobs/1002', 9, 0],
];

const daysAgo = (n) => new Date(Date.now() - n * 86_400_000).toLocaleDateString('en-CA');

/** What I found when I looked through her work, before she has said yes or no to it. */
const FOUND = {
  entries: [
    { section: 'Work Experience', role: 'Kitebird Labs -- Bengaluru | Senior AI Engineer', title: 'Fewer pages read for each answer', entry: '- Cut the pages that go into reranking from 200 to 40 for each question, by filtering the search on claim type first, and kept recall on the 1,800-question set within half a point', facts: [{ fact: 'You added a filter on claim type before the reranker.', quote: 'filter by claim type first, 200 -> 40 passages' }, { fact: 'You measured what it did to recall.', quote: 'recall on the full set 0.941 -> 0.937' }], gain: 5, from: 'claims-search' },
    { section: 'Experiments', role: null, title: 'Small Models as Judges', entry: '- **Small Models as Judges** (Aug 2026) -- Compared four small open models with two adjusters on 600 answers. The best agreed with them on 88%', facts: [{ fact: 'You compared four models on 600 answers.', quote: 'Aug 2026: 4 judges x 600 answers, two human labels each' }, { fact: 'The best one agreed with the adjusters on 88%.', quote: 'best agreement 0.88' }], gain: 4, from: 'judge-notes.md' },
  ],
  stories: [{ theme: 'Failure', title: 'The release that made search slower', situation: 'A new index went out on a Friday, and answers took 20 seconds.', task: 'I was on call for the service.', action: 'I sent all questions back to the old index, then ran the same load on the new one and found a missing filter.', result: 'Search was back in 12 minutes, and every release now runs that load first.', reflection: 'Yours to add', good_for: 'Failure, working under pressure' }],
  seen: [{ id: 'github:tara-quill/claims-search', name: 'claims-search', what: 'The search behind the claims assistant.', on: daysAgo(0) }],
  left: [],
};

const CODE_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const FORM = {
  name: 'Tara Quill', email: 'tara@example.com', github: '', linkedin: 'linkedin.com/in/example', portfolio: 'https://tara.example.com', country: 'India', cities: ['Bengaluru'], remote: true,
  tracks: ['ai', 'research'], years: 5, goal: '₹55 lakh fixed', floor: '₹42 lakh fixed',
  rules: ['No IT services or outsourcing companies', 'No regular night shifts', 'No job where a PhD is required', 'No job that needs a move to another country'],
};

const CV = `# CV -- Tara Quill

**Location:** Bengaluru, India
**Email:** tara@example.com
**LinkedIn:** linkedin.com/in/example
**Portfolio:** https://tara.example.com

## Professional Summary

AI engineer with 5 years of building search and document tools that people use at work every day. Strongest at retrieval, evaluation and getting a model from a notebook to a service that stays up.

## Work Experience

### Kitebird Labs -- Bengaluru

**Senior AI Engineer**
Mar 2024 - Now

- Built the assistant that answers questions over 2.4 million insurance claims, used by **310 adjusters every week**: it finds the pages that matter, writes a short answer and links each sentence to the line it came from
- Cut **wrong answers from 14% to 3%** with a hybrid search index, a reranker trained on 9,000 pairs that adjusters had judged, and a rule that an answer must quote its source or not be given
- Wrote **the evaluation set of 1,800 real questions** that every release is now measured against, with two adjusters agreeing on each right answer, so a change that makes search worse is caught before it ships
- Brought **the slowest answers down from 11 seconds to 3** by caching search results, reranking 40 passages instead of 200 and streaming the reply, with no loss on the evaluation set
- **Halved the cost of each answer** by sending easy questions to a smaller model, and passing a question up when the small model's answer and its source do not agree
- Moved all 2.4 million claims to a new search index **with no downtime**, by filling it beside the old one and sending both the same questions until their answers matched for two weeks
- Turned wrong answers into **200 new test questions a month** by building the screen where adjusters mark them, which also shows the team which kinds of claim still need work
- Runs the on-call rota with two other engineers, and wrote the guide that took **the usual outage from 50 minutes to 12**

### Fernway Systems -- Pune

**Machine Learning Engineer**
Jul 2021 - Feb 2024

- Built the model that reads scanned invoices in 6 languages, replacing manual entry for **40 finance teams**, with a queue that sends a person only the fields the model is unsure about
- Raised **field accuracy from 88% to 97%** by fine-tuning on 25,000 corrected invoices, picked from the suppliers, languages and page layouts that the model of the day got wrong most often
- Moved training from one laptop to a scheduled pipeline, so a new model ships **every week instead of every quarter**, and only when it beats the last one on the same 2,000 invoices
- Wrote the service that serves the model to 9 internal products, at **300 pages a minute on two machines**, with a queue that holds the work when one of them restarts, so no page is ever lost
- Taught **6 backend engineers** to read an evaluation report, so they could release without waiting for the team

### Example Institute of Technology -- Pune

**Research Intern**
Jan 2021 - Jun 2021

- Measured how 5 table-reading models fail on photographed receipts, and published the 4,000 labelled pictures
- Showed that straightening the picture first fixed a third of the mistakes, with no new model

## Projects

- **Second Reader** (Open Source) -- A command line tool, with **640 stars**, that checks whether an answer is backed by the text it quotes
- **Ledgerlark** (Open Source) -- A small Python library that finds and explains mistakes in extracted tables, such as a total that does not add up or a row that slipped into the wrong column, and shows the cell on the page where it began
- **Quiet Hours** (Side Project) -- A paging tool that groups alerts, used by **3 teams at Kitebird Labs**
- **Tide Tables** (Side Project) -- A site that reads **70 years of scanned harbour records** and draws the tides, built in two weekends

## Publications & Talks

- "Quote or stay quiet: answers people can check", talk at a Python meetup in Bengaluru, 2025
- "What receipts teach a table model", workshop paper, 2021

## Education

- B.Tech in Computer Science, Example Institute of Technology (2021)

## Skills

- **Search:** Hybrid search, reranking, embeddings, pgvector, Elasticsearch
- **Language models:** RAG, LLM evaluation, fine-tuning, prompt design, LangChain
- **Machine learning:** PyTorch, Hugging Face, OCR, document layout, scikit-learn
- **Services:** Python, FastAPI, PostgreSQL, Redis, Celery
- **Running them:** Docker, AWS, GitHub Actions, Grafana
`;


const VOICE = '# How they write\n\nShort sentences. Plain words. Says what was built, for whom, and what changed. Never excited, never passionate.\n';

// company, title, city, workplace, office days, years, pay, days ago, fit [work, skills, level, place, company], what they would do, the best reason, the worry, what is missing
const JOBS = [
  ['Lumen Labs', 'Senior AI Engineer, Claims', null, 'remote', null, 4, '₹55 to 70 lakh fixed', 2, [5, 5, 5, 5, 4.5], 'Build the assistant that settles simple insurance claims without a person.', 'You already built this kind of assistant, on 2.4 million claims.', 'They want one quarter in three spent on call.', ['Kafka or streaming data'], { read: { hours: { kind: 'on_call', quote: 'You are on call for one quarter in three' } } }],
  ['Quillstack', 'AI Engineer, Search', 'Bengaluru', 'hybrid', 2, 4, null, 5, [5, 4.5, 5, 4.5, 5], 'Own search and ranking for a writing tool with a small team.', 'Your reranker work is exactly what the first project needs.', 'Pay is not stated. Ask before the first call.', ['A/B tests on live traffic']],
  ['Hollis Voice', 'Applied AI Engineer', null, 'remote', null, 3, '$70,000 to 95,000', 1, [4.5, 4, 5, 5, 4], 'Turn phone calls into notes a clinic can trust.', 'Your evaluation work is what a clinic will ask about first.', 'It is all speech, which you have not worked on.', ['Voice or speech work', 'Kubernetes in production']],
  ['Oakline Health', 'Machine Learning Engineer', 'Bengaluru', 'hybrid', 3, 5, '₹48 to 60 lakh', 3, [4.5, 4.5, 5, 4.5, 4], 'Read lab reports from 200 hospitals into one format.', 'It is your invoice work again, where a mistake matters more.', 'Three days a week in the office.', ['Kubernetes'], { asks: 'Daily use of AI coding tools' }],
  ['Orrery Science', 'Research Engineer, Evaluation', null, 'remote', null, 4, null, 8, [5, 4, 4.5, 5, 4.5], 'Design the tests that decide whether a science model ships.', 'You wrote a 1,800 question evaluation set from nothing.', 'They would like published papers. You have one, from a workshop.', ['Published research', 'Reinforcement learning']],
  ['Redthread Legal', 'Senior Machine Learning Engineer', 'Bengaluru', 'hybrid', 2, 5, null, 11, [4.5, 4.5, 4.5, 4.5, 4], 'Find the clause that matters in a contract of 300 pages.', 'Answers that quote their source is the whole product here.', 'A small company with 14 months of money.', ['Spark or another large-scale data tool']],
  ['Saltmarsh', 'AI Engineer, Fraud', 'Bengaluru', 'hybrid', 3, 4, '₹50 lakh', 4, [4, 4, 4.5, 4.5, 4], 'Catch account takeovers for a small bank.', 'Clear pay, a clear team and a problem that stays interesting.', 'Fraud data is mostly tables, not documents.', ['Kafka or streaming data', 'A/B testing of models']],
  ['Pinwheel Data', 'LLM Engineer', null, 'remote', null, 3, null, 6, [4.5, 4, 4.5, 4, 3.5], 'Let people ask a warehouse questions in plain English.', 'A small team that ships every week, like yours.', '"Remote" with no country given. Ask if India is fine.', ['Snowflake or Databricks', 'Spark on large data'], { asks: '5+ years of LangChain' }],
  ['Mosslight', 'Founding AI Engineer', 'Bengaluru', 'office', 5, 4, '₹40 to 55 lakh and equity', 9, [4.5, 4, 4, 3, 4], 'First AI hire at a company that plans gardens.', 'You would choose everything, from the model to the tests.', 'Five days a week in the office.', ['Frontend work in React and TypeScript']],
  ['Kestrel Maps', 'Machine Learning Engineer, Places', null, 'remote', null, 4, null, 14, [4, 4, 4.5, 5, 3.5], 'Decide which of two shop addresses is the real one.', 'Your clean-up work on invoices carries over.', 'The team is mostly in Lisbon, so mornings are quiet and evenings are not.', ['Spark at scale']],
  ['Paperlantern', 'AI Engineer, Agents', null, 'remote', null, 3, '₹45 to 58 lakh', 7, [4.5, 4, 5, 5, 3.5], 'Build agents that file paperwork for small shops.', 'You know what breaks when a model fills in a form.', 'No evaluation work exists yet, so you would start it.', ['Kubernetes', 'TypeScript']],
  ['Northpier', 'Senior Applied Scientist', 'Bengaluru', 'hybrid', 2, 5, null, 20, [4, 3.5, 4, 4.5, 4], 'Forecast what a port will need next week.', 'A calm, senior team with real data.', 'Forecasting is new to you.', ['Time series forecasting', 'Spark']],
  // Stretch: they ask for more years.
  ['Vantage Loom', 'Staff AI Engineer', null, 'remote', null, 8, '₹90 lakh to 1.1 crore', 3, [5, 4, 3, 5, 4.5], 'Set the direction for AI across four product teams.', 'The work is yours already. Only the title is bigger.', 'They ask for 8 years. You have 5.', ['8 years of experience', 'Leading other engineers', 'Kubernetes', 'Spark']],
  ['Corvid Search', 'Principal Engineer, Retrieval', 'Bengaluru', 'hybrid', 2, 10, null, 12, [5, 4.5, 2.5, 4.5, 4.5], 'Own the search engine a million people use.', 'Nobody here writes about retrieval better than your side projects do.', 'They ask for 10 years. Apply only with an introduction.', ['10 years of experience', 'Distributed systems at that scale', 'Kafka']],
  // Check first.
  ['Larkspur Learning', 'AI Engineer', 'Bengaluru', 'hybrid', 3, 3, null, 71, [4, 4, 4.5, 4.5, 3.5], 'Mark homework and explain the marks.', 'You would see children use it in week one.', 'It has been open for 71 days. Ask if it still is.', ['A/B testing', 'React'], { ageDays: 71 }],
  ['Wickerwork', 'GenAI Engineer', 'Pune', 'hybrid', 2, 4, null, 10, [4, 4, 4.5, 3, 3.5], 'Build a helpdesk assistant for furniture makers.', 'A clean first project with a known end.', 'I found it on a job board, not on their own page.', ['Azure'], { employerPage: false }],
  ['A stealth startup', 'Founding ML Engineer', null, 'remote', null, 3, null, 6, [4, 3.5, 4, 4, 2.5], 'Not described. "Something big in AI".', 'It could be anything, including good.', 'They do not say who they are.', [], { employerNamed: false }],
  // Likely fake.
  ['Global Talent Bridge', 'Remote AI Specialist', null, 'remote', null, 1, '$180,000', 1, [3, 3.5, 2, 4, 1], 'Unclear. The post talks about pay and little else.', 'Nothing here is worth your time.', 'They ask you to pay for training first.', [], { asksForMoney: 'A refundable fee of $150 confirms your seat', employerPage: false }],
  ['QuickHire AI', 'AI Engineer (Urgent)', 'Bengaluru', 'office', 5, 2, null, 2, [3, 4, 3, 3, 1], 'Unclear. It names no team and no product.', 'Nothing here is worth your time.', 'They want your details over WhatsApp.', [], { offPlatformContact: 'Send your CV on WhatsApp to apply today', employerPage: false }],
  // Closed.
  ['Tidewell', 'Senior AI Engineer', null, 'remote', null, 5, null, 33, [4.5, 4.5, 5, 5, 4], 'Answer questions about water networks.', 'It was a strong match.', 'It closed last week.', [], { closed: 'Their own page says the job is no longer open' }],
  ['Glasshouse Security', 'ML Engineer, Detection', 'Bengaluru', 'hybrid', 3, 4, null, 40, [4, 3.5, 4.5, 4.5, 4], 'Spot odd logins.', 'It was a good match.', 'It closed before you could apply.', [], { closed: 'Their own page says the job is no longer open' }],
  // Weaker.
  ['Nimbus Freight', 'Data Scientist, Pricing', 'Hamburg', 'office', 5, 4, '€48,000', 5, [2.5, 3, 4, 1, 3], 'Set lorry prices from last year\'s trips.', 'Good people and clear hours.', 'You would have to move, and it is not AI work.', ['Pricing models', 'Spark'], { abroad: 'Germany' }],
  ['Umbra Games', 'Machine Learning Engineer', null, 'remote', null, 4, '₹32 lakh', 13, [2.5, 2.5, 4, 4.5, 3], 'Match players of the same skill.', 'Remote, with a team that finishes at six.', 'The pay is lower than you want, and little of it uses language models.', ['C++', 'Low-latency serving'], {}],
  ['Stillwater Energy', 'AI Consultant', 'Denver', 'hybrid', 4, 5, '$120,000', 16, [2.5, 3.5, 3.5, 1, 2], 'Advise power companies on AI.', 'You would meet a lot of people.', 'It is slides more than building.', ['Client presentations'], { abroad: 'United States' }],
  ['Brindle', 'AI Product Engineer', 'Bengaluru', 'hybrid', 2, 4, '₹50 to 62 lakh', 18, [4.5, 4, 5, 4.5, 4], 'Own one feature from sketch to release.', 'You like seeing people use what you made.', 'Half the week is frontend.', ['React', 'TypeScript'], {}],
  // It ends within a year, and the post says nothing of the company.
  ['Birchwell', 'AI Engineer, Support Tools', null, 'remote', null, 4, '₹4.5 lakh a month', 4, [5, 4.5, 5, 5, null], 'Build the tools that answer support questions from old tickets.', 'Finding the right passage in old records is what your claims search does.', 'It is a new team, and nobody has decided yet what a good answer is.', ['Zendesk'], { read: { contract: { kind: 'fixed_term', quote: 'This is a fixed-term job of 26 weeks', months: 6 }, ends: 'after 26 weeks', hours: { kind: 'weekends', quote: 'You work one weekend in four' } } }],
  // A little under 4.0: Tara knows somebody at the first, and one thing would lift the second.
  ['Pennant Supply', 'Machine Learning Engineer, Ranking', 'Bengaluru', 'hybrid', 3, 4, '₹45 to 55 lakh', 6, [3.5, 3.5, 4, 4, 4], 'Decide which products a hardware shop shows first.', 'You have ranked results before, and measured whether it helped.', 'Most of the work is on tables of clicks, and little of it on text.', ['Spark at scale', 'A/B tests on live traffic', 'Java']],
  ['Halden Books', 'AI Engineer, Internal Tools', null, 'remote', null, 3, null, 4, [4, 3.5, 4, 4, 3.5], 'Build the tools a publisher uses to check its books.', 'Checking a text against its source is what Second Reader does.', 'Half of the code is TypeScript, and you have not shown any.', ['TypeScript']],
];

// company, status, what the user has: "ready" has a CV, letter and answers; "sent" has the same and went out.
const APPLICATIONS = [
  ['Quillstack', 'Evaluated', 1], ['Oakline Health', 'Interview', 12], ['Redthread Legal', 'Responded', 9], ['Saltmarsh', 'Applied', 3],
  ['Kestrel Maps', 'Applied', 10], ['Northpier', 'Rejected', 17], ['Brindle', 'Offer', 15], ['Orrery Science', 'Evaluated', 2],
  ['Paperlantern', 'Assessment', 8],
];
const PREPARED = new Set(['Quillstack', 'Oakline Health', 'Redthread Legal', 'Saltmarsh', 'Kestrel Maps', 'Brindle', 'Northpier', 'Paperlantern']);

/** The best jobs in the order I would look at them, and why each stands where it does. */
const SHORTLIST = [
  ['Lumen Labs', 'This assistant decides without a person, so the whole job is making sure that it is right, but they want one quarter in three spent on call.'],
  ['Quillstack', 'You know Noor Ashby and Omar Finch there, and you would own search and ranking in a small team.'],
  ['Orrery Science', 'The whole job is evaluation, and your tests would decide whether a model ships, but they would like published papers.'],
  ['Hollis Voice', 'You would turn phone calls into notes that a clinic can trust, but the work is all speech, which you have not worked on.'],
  ['Mosslight', 'You would choose everything as their first AI hire, but it is five days a week in the office and asks for frontend work.'],
  ['Pinwheel Data', 'A small team that ships every week, but the post names no country, so ask if India is fine before you apply.'],
  ['Larkspur Learning', 'You would see children use it in week one, but the post is old, so ask first whether the job is still open.'],
  ['Birchwell', 'You would build tools that answer from old tickets, but the work ends after 26 weeks and takes one weekend in four.'],
  ['Pennant Supply', 'You know Asha Rowe there, who can tell you how much of the work is ranking and how much is tables of clicks.'],
  ['Halden Books', 'You would build tools that check books against their sources, but half of the code is TypeScript.'],
];
/** What the study found on each part, for the two that are studied and still on her list. */
const FIT_WHY = {
  Quillstack: { work: 'You would own search and ranking, which is the work you do now.', skills: 'I found no A/B tests on live traffic in your history. The rest of what they ask for is there.', level: 'It asks for 4 years, and you have 5.', place: 'It is two days a week in an office in Bengaluru, where you live.', company: 'It has about 140 people, and the team writes about its mistakes.' },
  'Orrery Science': { work: 'You would design the tests that decide whether a model ships.', skills: 'They would like published papers. You have one, from a workshop.', level: 'It asks for 4 years, and you have 5.', place: 'It is remote, from anywhere in India.', company: 'It has about 60 people, and testing models is all it does.' },
};

// What Tara can say about each thing she has not done.
const HONEST = {
  'Kafka or streaming data': "You have not run Kafka. Talk about streaming each reply as it is written, and how you found what was slowing it down.",
  'A/B tests on live traffic': 'You compare releases on 1,800 fixed questions instead. Say what a live test would show you that those cannot.',
  'A/B testing of models': 'You compare releases on 1,800 fixed questions instead. Say what a live test would show you that those cannot.',
  'Voice or speech work': 'You have not worked with speech. Show how you would score a transcript, because that part is close to what you do.',
  Kubernetes: "You have not run a cluster. Say what you do on call, and ask how much of theirs would be yours to run.",
  'Kubernetes in production': "You have not run a cluster. Say what you do on call, and ask how much of theirs would be yours to run.",
  'Published research': 'You have one workshop paper, on tables. Offer to walk them through the evaluation set, which is closer to their work.',
  React: 'You built one screen, where adjusters mark a wrong answer. Bring it, and ask how much of the job is work on screens.',
};

const slugOf = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

export function jobFrom([company, title, city, workplace, office, years, pay, ago, [work, skills, level, place, employer], summary, reason, worry, missing, odd = {}], i) {
  const url = `https://jobs.example.com/${slugOf(company)}/${1000 + i}`;
  const placeName = odd.abroad ? `${city}, ${odd.abroad}` : city ?? 'Remote, India';
  const post = `${title}\n${company}, ${placeName}\n\n${summary}\n\nWhat you will do\n- ${summary}\n- Decide how we measure whether it works, and keep measuring\n- Work with the people who use it every week\n\nWhat we are looking for\n- ${years}+ years of building software\n- Python, and a service you kept running\n- Experience with language models or search\n${odd.asks ? `- ${odd.asks}\n` : ''}${missing.filter((gap) => !/years/.test(gap)).map((gap) => `- Nice to have: ${gap}`).join('\n')}\n\n${[odd.read?.contract, odd.read?.hours].filter(Boolean).map(({ quote }) => `${quote}.\n`).join('')}${pay ? `Pay: ${pay}\n` : ''}${odd.asksForMoney ?? ''}${odd.offPlatformContact ?? ''}`;
  const read = {
    company, title, summary, employer_type: 'startup', open_to_them: odd.abroad ? 'no' : /^Remote with no/.test(worry) || /no country/.test(worry) ? 'unclear' : 'yes', workplace, office_days: office, city, min_years: years, pay, pay_below_floor: /lower than you want/.test(worry), closes_on: null,
    must_have: [...(years > FORM.years ? [] : [`${years}+ years`]), 'Python', 'Language models or search'], missing, ask_first: [pay ? 'How is the team set up?' : 'What is the pay range?', office === null ? 'Which hours do you share with the team?' : 'Are the office days fixed?'],
    dealbreakers: odd.abroad ? [{ what: 'It is not open to people in India', quote: null }] : [], fit: { work, skills, level, place, company: employer }, top_reason: reason, top_worry: worry,
    employer_named: odd.employerNamed ?? true, asks_for_money: odd.asksForMoney ?? null, off_platform_contact: odd.offPlatformContact ?? null, ...odd.read,
  };
  return { id: jobId(url), url, company, title, place: placeName, posted: daysAgo(ago), at: new Date(Date.now() - (i % 3) * 36_000_000).toISOString(), state: odd.closed ? 'closed' : 'read', read, score: fitScore(read), post, theirs: odd.employerPage ?? true, ...(odd.closed && { trust: { verdict: 'closed', reasons: [odd.closed] } }) };
}

/** What changed lately at some of them, as research finds it. */
const NEWS = {
  Quillstack: () => [
    { fact: 'They opened their search to other apps with an API.', source: 'https://docs.quillstack.example.com/search', quote: 'Today we open our search to other apps with an API', when: daysAgo(12), kind: 'launch', who: null },
    { fact: 'Imran Vale took over the search team.', source: 'https://quillstack.example.com/blog/imran-vale', quote: 'Imran Vale joins Quillstack as Head of Search, and leads our search team', when: daysAgo(26), kind: 'leader', who: { name: 'Imran Vale', role: 'Head of Search' } },
  ],
  'Orrery Science': () => [{ fact: 'They raised money for the next two years.', source: 'https://orrery-science.example.com/news', quote: 'The new money lasts two years', when: daysAgo(70).slice(0, 7), kind: 'money', who: null }],
};
/** One evening's work on what one of them published. */
const TRY_FIRST = { Quillstack: { what: 'Send their search API ten questions about your own notes, and write down which good answers come too low. It shows you what the first project is about.', where: 'https://docs.quillstack.example.com/search' } };

export function evaluationOf(job) {
  const { read } = job;
  return {
    fit_why: FIT_WHY[job.company] ?? Object.fromEntries(Object.keys(read.fit).map((part) => [part, read.top_worry])), fit: read.fit, dealbreakers: [], pay_below_floor: false, decision: job.score >= 4 ? 'Apply' : 'Consider', score: job.score,
    verdict: `${read.top_reason} ${read.top_worry}`, archetype: 'AI Engineer',
    role: { domain: read.summary, function: 'Builds and runs the service', seniority: 'Senior, on their own ladder', team: 'Five to eight people', place: job.place }, where: { quote: job.place, countries: ['India'], permission: null, permission_quote: null }, work_auth: 'not_needed', checked: { on: daysAgo(1), open_on: daysAgo(1), own_page: true },
    close_to: { what: job.company === 'Saltmarsh' ? 'runs' : 'sells', quote: read.summary }, try_first: TRY_FIRST[job.company] ?? null,
    needs: [
      { need: `${read.min_years}+ years of building software`, quote: `${read.min_years}+ years of building software`, importance: 'must', match: read.min_years > FORM.years ? 'partial' : 'strong', proof: '5 years, at Kitebird Labs and Fernway Systems' },
      { need: 'Python and a service in production', quote: 'Python, and a service you kept running', importance: 'must', match: 'strong', proof: 'The claims assistant, used by 310 adjusters every week' },
      { need: 'Language models or search', quote: 'Experience with language models or search', importance: 'should', match: 'strong', proof: 'Cut wrong answers from 14% to 3% with hybrid search and a reranker' },
      ...read.missing.map((gap) => ({ need: gap, quote: '', importance: 'nice', ...(gap === 'Published research' ? { match: 'partial', proof: 'One workshop paper, on tables' } : { match: 'none', proof: null }) })),
    ],
    strengths: [read.top_reason, 'An assistant 310 people use every week', 'An evaluation set of 1,800 real questions'], gaps: read.missing.map((gap) => ({ gap, answer: HONEST[gap] ?? `You have not used it at work. Ask how much of the job it is before you spend time learning it.` })),
    level_plan: 'Apply as a senior engineer. Talk first about the claims assistant and the two people you share on-call with.', pay: { stated: read.pay, market: '' }, cv_plan: ['Open with the claims assistant', 'Put the evaluation set second', 'Keep the invoice work shorter than the claims work'],
    interview: { rounds: ['A call with the hiring manager', 'One system design session on search', 'A review of something you built', 'Meeting the team'],
      questions: [
        { question: 'How did you know the claims assistant was good enough to ship?', why: 'They want someone who measures before they argue.', use: 'The 1,800 question set, and the drop from 14% wrong answers to 3%.' },
        { question: 'Tell me about a time it broke.', why: 'They are hiring someone who will be on call.', use: 'A night on call, which alarm woke you, and what you changed so that it would not happen again.' },
        { question: 'When would you not use a language model here?', why: 'It shows whether you start from the tool or from the problem.', use: 'Sending easy questions to a smaller model, and what the invoice model did without one.' },
      ] },
    legitimacy: { tier: 'High Confidence', signals: ['The post is specific about the work and the team.', 'Their own site and public pages describe the same product.'], doubt: null }, risks: ['A small team, so one person leaving would change the job.'], ask_first: read.ask_first,
    keywords: ['Python', 'LLM', 'RAG', 'search', 'reranking', 'evaluation', 'FastAPI', 'PostgreSQL'],
  };
}

const researchOf = (job) => ({
  what_they_do: [{ fact: `${job.company} is a made-up company for this demo.`, source: 'https://example.com' }], stage: [job.company === 'Quillstack' ? 140 : 60].map((people) => ({ fact: `About ${people} people.`, source: 'https://example.com/about', figures: [{ quote: `We are about ${people} people.`, whose: null }] })), new_there: NEWS[job.company]?.() ?? [], india: [{ fact: 'Hires in India.', source: 'https://example.com/careers' }],
  ai_work: [{ fact: job.read.summary, source: 'https://example.com/blog' }], pay: [], interviews: [{ fact: 'Four rounds over two weeks.', source: 'https://example.com/careers' }], good_signs: [{ fact: 'The team writes about its mistakes.', source: 'https://example.com/blog' }], warnings: [], role_seen_elsewhere: [],
});

// One letter for each prepared job, so two read side by side are two letters.
const LETTERS = {
  Quillstack: `Every week 310 insurance adjusters search 2.4 million claims with the assistant I built at Kitebird Labs. They taught it to rank: they judged 9,000 pairs of passages, and I trained a reranker on what they said.

It had to be quick as well. The slowest answers took 11 seconds. I cached search results, reranked 40 passages where it had been 200 and streamed the reply, and now they take 3.

Later I moved every claim to a new index while people kept working. The old one and the new one got the same questions for two weeks, and I switched over when their answers matched.

Search and ranking belong to a small team at Quillstack. I can show them how the judging was set up and how we knew a change was safe.`,
  'Oakline Health': `40 finance teams no longer type in invoices by hand. The model I built at Fernway Systems reads the scans, in 6 languages, and gives a person only the fields it is unsure of.

It started at 88% of fields right. I went looking for the suppliers, languages and page layouts it got wrong most often, fine-tuned it on 25,000 corrected invoices picked from those, and it reached 97%. There is a new model every week, and it is used only if it beats the last one.

You have lab reports from 200 hospitals and want one format. I would begin with the hospitals whose layout fails most, and agree with a clinician on what counts as a right reading.`,
  'Redthread Legal': `The assistant I built at Kitebird Labs follows one strict rule: quote the source, or give no answer. With that rule, a hybrid index and a reranker, its wrong answers went from 14% to 3%.

I also wrote Second Reader, an open source tool that checks the same thing from outside. It puts an answer next to the text it quotes and names each sentence that nothing backs. It has 640 stars, and I gave a talk about the idea in Bengaluru.

Your readers have 300 pages and need the clause that matters. When it is not there, they need to be told that too.`,
  Saltmarsh: `I write the test before I touch the model. At Kitebird Labs that meant 1,800 real questions, with two adjusters agreeing on each right answer. A change that makes the assistant worse is caught there. The screen where people mark a wrong answer adds 200 questions a month.

At Saltmarsh I would want the same thing early: past takeovers, checked by the people who handled them, and a count of the honest customers we stopped by mistake.

I also run the on-call rota for our service with two other engineers. A usual outage took 50 minutes. I wrote the guide that brought it to 12.`,
  'Kestrel Maps': `Ledgerlark is a small Python library I wrote for tables that came out wrong, with a total that does not add up or a row that slipped into the next column. It finds the mistake, explains it, and shows the cell on the page where it began.

My model at Fernway Systems reads scanned invoices for 9 internal products, at 300 pages a minute on two machines. When one of them restarts, a queue holds the work and no page is lost.

For two shop addresses I would want three things on the screen: which one is real, how sure we are, and what we saw that says so.`,
  Northpier: `Tide Tables is a site I built in two weekends. It reads 70 years of scanned harbour records and draws the tides.

At Fernway Systems I moved training from one laptop to a scheduled pipeline. We went from a new model every quarter to one every week, and it goes out only when it beats the last one on the same 2,000 invoices. I also taught 6 backend engineers to read an evaluation report, so they could release without waiting for us.

A port needs next week's numbers every week, and it needs to know which of them to doubt. I would build that part first.`,
  Brindle: `One screen I built at Kitebird Labs has a single job. An insurance adjuster marks an answer as wrong, and it becomes a test question. We get 200 of those a month, and the team can see which kinds of claim still need work.

I took the assistant behind it from the search index to the on-call guide. 310 adjusters use it every week. Each answer costs half of what it did, because easy questions go to a smaller model.

You want one person to own a feature from sketch to release. I would start by sitting with the people who will use it, and I would have something rough in front of them early.`,
  Paperlantern: `Our claims assistant at Kitebird Labs knows when to ask for help. A smaller model takes the easy questions, and when its answer and its source do not agree, the question goes up to the bigger one. That halved the cost of each answer.

I did something like it at Fernway Systems, where the model that read invoices left the fields it was unsure about to a person. 40 finance teams use it.

An agent that files a shop's paperwork should know where to stop, and somebody has to measure whether it does. I would write those tests first, from forms that real shops have already filed.`,
};
export const letterFor = (job) => LETTERS[job.company] ?? `At Kitebird Labs I built an assistant that answers questions over 2.4 million insurance claims. 310 adjusters use it every week. When we started, 14% of its answers were wrong. It is 3% now, because every answer has to quote its source and every release is measured against 1,800 real questions.

At ${job.company} the job is to ${job.read.summary[0].toLowerCase()}${job.read.summary.slice(1)} I would start with how we measure whether it works.`;

export const answersOf = (job) => [
  { question: `Why ${job.company}?`, answer: `The job is to ${job.read.summary[0].toLowerCase()}${job.read.summary.slice(1)} I want to do it where the answer has to be right.`, needs_you: false, options: [] },
  { question: 'What is your notice period?', answer: '', needs_you: true, options: [] },
  { question: 'How did you hear about us?', answer: '', needs_you: true, options: [] },
  { question: 'Do you need sponsorship to work in India?', answer: 'No', needs_you: false, options: ['Yes', 'No'] },
];

/** What has happened since they applied, by company. */
const daysOn = (days, time) => new Date(`${daysAgo(-days)}T${time}`);
const call = (days, time, more) => ({ on: daysAgo(-days), at: time, starts: daysOn(days, time).toISOString(), minutes: 45, link: null, round: 'manager', round_name: 'Hiring manager', with: [], notes: [], ...more });
const SINCE = {
  'Oakline Health': () => ({ interview: call(4, '15:30', { link: 'https://meet.example.com/oakline-documents', with: ['Jonah Pike'], notes: ['Your camera has to be on.'] }) }),
  'Redthread Legal': () => ({ replies: [{
    at: new Date().toISOString(), text: `Hi ${FORM.name.split(' ')[0]},\n\nThank you for applying. Your work on answers that quote their source is close to what we do. Could we talk for 45 minutes on ${daysAgo(-6)} at 11:00? You would meet Priya Lindqvist, who leads the team. Please keep your camera on, and send me your notice period.\n\nBest,\nHarlan`,
    from: null, kind: 'interview', status: 'Interview', meaning: 'They liked your work on quoted sources and want you to meet the person who leads the team. Confirm the time and tell them your notice period.', quote: 'Could we talk for 45 minutes',
    interview: call(6, '11:00', { with: ['Priya Lindqvist'], notes: ['Your camera has to be on.'] }), test: null, hear_by: null, asks: ['Confirm the time', 'Send your notice period'], answer: true, clash: null, kept: null,
  }] }),
};
const TASK = {
  what: 'Build a small service that fills in a tax form from a photo of a receipt, and say how you know it is right.', hand_in: 'link', on: daysAgo(-2), at: '18:00', starts: daysOn(2, '18:00').toISOString(),
};
const TASK_PLAN = {
  win: 'It runs with one command, gets the easy receipts right, and says which fields it is unsure of instead of guessing.',
  steps: [{ do: 'Write down 12 receipts and the right answer for each', minutes: 45 }, { do: 'Get one receipt from photo to filled form, end to end', minutes: 120 }, { do: 'Mark the fields it is unsure of', minutes: 60 }, { do: 'Run all 12 and note what it gets wrong', minutes: 30 }, { do: 'Run it from a clean copy and write the notes', minutes: 45 }],
  leave_out: ['A screen to upload from. A command is enough.', 'Training anything of your own.'], ask_first: ['Which tax form should it fill in?', 'May I use a hosted model?'], explain: ['Why you chose those 12 receipts', 'What it does when a photo cannot be read'],
};

/** The days before her interview, planned already, so that opening it here asks Claude for nothing. */
const planFor = ({ company, title }, number) => ({
  id: `plan-${number}`, kind: 'plan', at: new Date().toISOString(), planned_at: new Date().toISOString(), job: { n: String(Number(number)), company, title }, date: daysAgo(-4), round: 'manager', hours: 2, notes: '', auto: true, working: {}, problems: {},
  plan: {
    days: [
      { date: daysAgo(0), focus: 'The hiring manager', tasks: [{ do: 'Practise the whole round once, out loud.', minutes: 40, round: 'manager' }, { do: 'Say in one minute why you applied. Do it three times.', minutes: 10, round: null }] },
      { date: daysAgo(-1), focus: 'Your invoice model', tasks: [{ do: 'Practise a talk about one project, and make it the invoices.', minutes: 40, round: 'projects' }] },
      { date: daysAgo(-3), focus: 'Once more, then rest', tasks: [{ do: 'Practise the hiring manager again and work on what was weak.', minutes: 40, round: 'manager' }] },
      { date: daysAgo(-4), focus: 'Warm up, then stop', tasks: [{ do: 'Say your first two minutes out loud, once.', minutes: 5, round: null }] },
    ],
    anchor: 'I built the model that reads invoices for 40 finance teams, and it asks a person about each field it is unsure of.',
    remember: ['Answer the question first, then tell the story.', 'Say what you did yourself, and what the team did.', 'Your camera has to be on.'],
    likely: [
      { question: 'Why do you want to read lab reports?', open_with: 'It is my invoice work again, in a place where a mistake matters more.' },
      { question: 'How do you know that a model is right?', open_with: 'I write the test before I touch the model.' },
      { question: 'What do you do when it is not sure?', open_with: 'It leaves that field to a person, and says so.' },
    ],
    ask_them: ['Who looks at a report when the model is unsure?', 'What should be different six months after I start?'],
  },
});

const COMPANIES = [
  ['Lumen Labs', 'Settles small insurance claims without a person', 'Remote across India', 'Series A, about 60 people', 5, 'Your last two years, at a company that only does this'],
  ['Quillstack', 'A writing tool for people who write for a living', 'Office in Bengaluru', 'Series B, about 140 people', 5, 'Search is the product, and you are a search person'],
  ['Orrery Science', 'Tests science models before labs trust them', 'Remote in India', 'Seed, about 60 people', 4, 'They care about evaluation more than anyone else on this list'],
  ['Marrow Works', 'Plans hospital rotas', 'Office in Bengaluru', 'Series A, about 40 people', 4, 'No open job today. They hire in spring'],
  ['Corvid Search', 'The search box inside other people\'s apps', 'Office in Bengaluru', 'Public, about 900 people', 4, 'Hard to get into without an introduction'],
];
/** Who to write to there, the first with the words for it. */
const found = (company, people) => ({ at: `${daysAgo(1)}T09:40:00.000Z`, found: people.map(([name, title, role, why, note, body]) => ({
  name, title, role, why, quote: `${name}, ${title} at ${company}`, source: `https://${slugOf(company)}.example.com/team`, profile: null, ...(NEWS[company]?.().some(({ who }) => who?.name === name) && { new_there: true }),
  ...(body && { message: { subject: null, note, body, doubts: [], at: `${daysAgo(1)}T09:41:00.000Z`, sent: null } }),
})) });
const TO_WRITE = {
  Quillstack: () => found('Quillstack', [['Imran Vale', 'Head of Search', 'lead', `Imran leads the search team, and this job is in it. They took over in ${whenWords(daysAgo(26).slice(0, 7))}.`,
    'Hello Imran, I build search that insurance adjusters use every week. I am applying for AI Engineer, Search, and would like to connect.',
    'Thank you for connecting, Imran. Quillstack opened its search to other apps with an API. The work of mine closest to that is a reranker trained on 9,000 pairs that adjusters had judged. With it, a hybrid index and a rule to quote the source, wrong answers fell from 14% to 3%.\n\nHow do you tell whether a ranking is good when another app sends the searches, and you never see which note people open?']]),
  Saltmarsh: () => found('Saltmarsh', [['Rhea Castellan', 'Engineering Manager, Fraud', 'lead', 'Rhea leads the fraud team, as their own team page says.',
    'Hello Rhea, I build AI systems that are tested before they ship. I applied for AI Engineer, Fraud, and would like to connect.',
    'Thank you for connecting, Rhea. I write the test before I touch the model. My last one has 1,800 real questions, and no release goes out without it.\n\nWould a short call make sense? I would like to know how your team checks a model against takeovers it has not seen yet.'],
  ['Milo Farrant', 'Talent Partner', 'recruiter', 'Milo hires engineers for Saltmarsh, but I could not see that Milo has this job.']]),
};
const PEOPLE = [
  ['Imran Vale', 'Quillstack', 'hiring-manager', 'Head of Search'], ['Noor Ashby', 'Quillstack', 'peer', 'Staff Engineer, Search'], ['Devika Rowan', 'Lumen Labs', 'recruiter', 'Talent Partner'],
  ['Jonah Pike', 'Oakline Health', 'hiring-manager', 'Engineering Manager, Documents'], ['Leela Marsh', 'Corvid Search', 'peer', 'Principal Engineer'],
];

// What the first look left out by the title alone.
const LEFT_OUT = [
  ['Solutions Consultant, AI', 'Fernbank Systems', 'Mumbai', 2, 'It is a sales job that shows the product to customers, and you want to build.'],
  ['Data Labelling Associate', 'Tessellate', 'Remote', 3, 'The work is labelling data for models, and not engineering.'],
  ['Machine Learning Intern', 'Pinwheel Robotics', 'Bengaluru', 5, 'It is an internship, and you have worked for five years.'],
];

// The connections the demo engineer exported from LinkedIn.
const KNOWN = [
  ['Noor', 'Ashby', 'Quillstack', 'Staff Engineer, Search', '12 Mar 2022'], ['Omar', 'Finch', 'Quillstack', 'Talent Partner', '03 Aug 2025'], ['Sana', 'Birch', 'Saltmarsh Pvt. Ltd.', 'Senior Data Engineer', '19 Jul 2021'],
  ['Asha', 'Rowe', 'Pennant Supply', 'Senior Engineer, Platform', '14 Feb 2023'],
  ['Kabir', 'Lowe', 'Oakline Health', 'Software Engineer', '05 Nov 2023'], ['Ines', 'Moor', 'Redthread Legal', 'Head of Product', '22 Jan 2024'], ['Ravi', 'Thorne', 'Kitebird Labs', 'Engineering Manager', '04 Mar 2024'],
];

/** @param {{ pdfs?: boolean }} options `pdfs` renders the prepared CVs, which needs Chromium and a few seconds each */
export async function makeDemo(root, { pdfs = true } = {}) {
  mkdirSync(root, { recursive: true });
  if (readdirSync(root).length) throw new Error(`${root} is not empty. Give me a new folder, so nothing of yours is touched.`);
  process.env.CALLBACK_ROOT = root; // the modules below look it up as they load
  const [{ normalizeAnswers, buildProfile, buildPortals }, { reportMarkdown }, { buildCv, cvFiles }, { firstCv }] = await Promise.all([import('../engine/onboard-write.mjs'), import('./evaluate.mjs'), import('./cv.mjs'), import('./grow.mjs')]);
  const approved = firstCv(CV);
  // The page shows its proof in bold, which firstCv leaves out.
  const bold = new Map([...CV.matchAll(/^- (?:.* -- )?(.*)$/gm)].map(([, line]) => [line.replaceAll('**', ''), line]));
  for (const job of approved.experience) job.bullets = job.bullets.map((line) => bold.get(line));
  for (const project of approved.projects) project.description = bold.get(project.description);
  const put = (name, content) => {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), typeof content === 'string' ? content : `${JSON.stringify(content, null, 1)}\n`);
  };

  const { want } = readForm(FORM);
  const answers = normalizeAnswers({ ...answersFor(want), narrative: { headline: approved.candidate.title, superpowers: ['Makes assistants people trust with real work', 'Measures first: builds the test set before the model', 'Keeps a service up, and knows why it went down'] } });
  answers.location.authorized_in = ['India'];
  const { profile, brief } = notesFor(want);
  put('cv.md', CV);
  put('voice-dna.md', VOICE);
  put('config/profile.yml', buildProfile(readFileSync(path.join(CODE_ROOT, 'config', 'profile.example.yml'), 'utf8'), answers));
  put('portals.yml', buildPortals(readFileSync(path.join(CODE_ROOT, 'templates', 'portals.example.yml'), 'utf8'), answers));
  put('modes/_profile.md', profile.replace('\n## Dealbreakers', '- **They would happily accept ₹48 lakh fixed.** Never tell an employer that.\n\n## Dealbreakers').replace(/(\*\*Pay not stated\*\*[^\n]+\n)\n- /, '$1- '));
  put('modes/_brief.md', brief);
  put('modes/_custom.md', '# House rules\n');
  put('data/cv-approved.json', approved);
  put('data/found.json', FOUND);
  put('data/claude-accounts.json', { active: null, accounts: [], shown_as: approved.candidate.email });
  const pageOf = async (cv, files) => {
    mkdirSync(path.dirname(files.pdf), { recursive: true });
    const built = await buildCv(cv, files);
    if (built.wrong) throw new Error(`The demo CV failed its checks: ${built.wrong}`);
    return built;
  };
  if (pdfs) await pageOf(approved, { json: path.join(root, 'data/cv-approved.json'), html: path.join(root, 'output/approved-cv.html'), pdf: path.join(root, 'output/approved-cv.pdf') });
  put('data/blacklist.md', `# Company Blacklist\n\n| Company | Since | Scope | Reason |\n|---------|-------|-------|--------|\n| Grindstone Consulting | ${daysAgo(20)} | company | Outsourcing |\n`);
  put('data/companies.json', COMPANIES.map(([name, what, india, stage, fit, why], i) => ({ id: `demo-${i}`, name, url: `https://${slugOf(name)}.example.com`, what, india, stage, segment: 'Demo', fit, why, watch: '' })));
  put('data/contacts.tsv', `# name\tcompany\ttype\ttitle\tphone\temail\tlinkedin\ttracker#\tnotes\n${PEOPLE.map(([name, company, type, title]) => [name, company, type, title, '', '', `https://example.com/people/${slugOf(name)}`, '', 'Made up for this demo'].join('\t')).join('\n')}\n`);
  put('data/Connections.csv', `First Name,Last Name,URL,Company,Position,Connected On\n${KNOWN.map(([first, last, company, title, on]) => [first, last, `https://example.com/people/${slugOf(`${first} ${last}`)}`, company, title, on].map((cell) => `"${cell}"`).join(',')).join('\n')}\n`);

  const jobs = JOBS.map(jobFrom);
  for (const { post, theirs, ...read } of jobs) {
    saveRead(read, root);
    savePost(read.id, post, root);
  }
  for (const [title, company, place, days, why] of LEFT_OUT) {
    const url = `https://jobs.example.com/${slugOf(company)}/${slugOf(title)}`;
    saveRead({ id: jobId(url), url, company, title, place, posted: daysAgo(days + 1), at: `${daysAgo(days)}T06:40:00.000Z`, state: 'dropped', why }, root);
  }
  saveOwners(Object.fromEntries(jobs.filter(({ theirs }) => theirs).map(({ url, company, at }) => [ownerKey(url, company), { linked: true, site: `${slugOf(company)}.example.com`, at }])), root);
  const passed = jobs.find((job) => job.company === 'Stillwater Energy');
  put('data/pipeline.md', `# Pipeline — Pending URLs\n\n## Pending\n\n${jobs.map((job) => `- [${job === passed ? 'x' : ' '}] ${job.url} | ${job.company} | ${job.title} | ${job.place} | posted: ${job.posted}`).join('\n')}\n\n## Processed\n`);

  put('data/links.json', { jobs: LINKS.map(([company, title, place, url, days, seen]) => ({ id: jobId(url), url, title, company, place, posted: daysAgo(days), seen: daysAgo(seen) })) });

  const rows = [];
  for (const [i, [company, status, ago]] of APPLICATIONS.entries()) {
    const job = jobs.find((entry) => entry.company === company);
    const number = String(i + 1).padStart(3, '0');
    const [evaluation, research, date] = [evaluationOf(job), researchOf(job), daysAgo(ago)];
    const report = `${number}-${slugOf(company)}-${date}.md`;
    const kit = { job_id: job.id, url: job.url, company, title: job.title, evaluation, research, ...(status === 'Interview' ? { interview_on: daysAgo(-4) } : {}), ...SINCE[company]?.(), ...(TO_WRITE[company] && { people: TO_WRITE[company]() }) };
    put(`data/research/${companyFile(company)}`, { company, at: job.at, ...research });
    if (PREPARED.has(company)) {
      Object.assign(kit, { letter: letterFor(job), answers: whereFound(answersOf(job), { own: status === 'Evaluated' && job.theirs, url: job.url }).map((a) => (!a.needs_you ? a : /notice/.test(a.question) ? { ...a, answer: '30 days', ...(status === 'Evaluated' ? { from_last: true } : { from_you: true }) } : status === 'Evaluated' ? a : { ...a, answer: 'A friend sent me the post', from_you: true })), real_questions: false });
      if (pdfs) {
        const files = cvFiles(number, company, FORM.name, root);
        const built = await pageOf({ ...approved, experience: approved.experience.slice(0, 2) }, files);
        kit.cv = { ...Object.fromEntries(Object.entries(files).map(([kind, file]) => [kind, path.relative(root, file)])), ...built, asks: [], left_out: [{ what: 'Your internship at Example Institute of Technology', why: 'Your last two jobs say more.' }] };
      }
    }
    put(`reports/${report}`, reportMarkdown({ job, evaluation, research, post: job.post, pdf: kit.cv?.pdf ?? 'pending', date }));
    saveKit(number, kit, root);
    if (status === 'Interview') put(`data/interviews/plan-${number}.json`, planFor(job, number));
    rows.push(`| ${i + 1} | ${date} | ${company} | ${job.title} | ${job.score.toFixed(1)}/5 | ${status} | ${kit.cv ? '✅' : '❌'} | [${number}](../reports/${report}) | ${status === 'Interview' ? `Interview booked for ${daysAgo(-4)}` : job.read.top_reason} | [post](${job.url}) |`);
  }
  put('data/applications.md', `# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|------|---------|------|-------|--------|-----|--------|-------|-----|\n${rows.join('\n')}\n`);
  put('data/shortlist.json', { at: new Date().toISOString(), jobs: SHORTLIST.map(([company, why_here]) => { const { id, score } = jobs.find((job) => job.company === company); return { id, score, why_here }; }) });
  const { addTest } = await import('./test-task.mjs');
  const test = String(APPLICATIONS.findIndex(([company]) => company === 'Paperlantern') + 1);
  saveKit(test, { test: { ...(await addTest(test, TASK, root)).test, plan: TASK_PLAN } }, root);
  return { jobs: jobs.length, applications: rows.length };
}

if (isMainModule(import.meta.url)) {
  const usage = 'Usage: node agent/demo.mjs <new empty folder>';
  const [folder] = process.argv.slice(2);
  validateFlags(process.argv.slice(2), ['--help'], usage);
  if (!folder) {
    console.error(usage);
    process.exitCode = 1;
  } else {
    makeDemo(path.resolve(folder)).then(
      ({ jobs, applications }) => console.log(`Made ${jobs} jobs and ${applications} applications in ${path.resolve(folder)}\nOpen it with CALLBACK_ROOT=${path.resolve(folder)}`),
      (err) => { console.error(err.message); process.exitCode = 1; },
    );
  }
}
