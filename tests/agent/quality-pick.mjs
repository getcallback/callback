#!/usr/bin/env node
/**
 * Whether the right jobs come first: five made-up people, and for each of them twelve posts of which three must be in the first three, and five must not be in the first five.
 * The real reader reads each post, and then the shortlist puts the best of them in order. It prints both orders: by the score alone, and with the shortlist. Code from before there was a shortlist runs too, with the first of the two.
 * It uses the signed-in Claude account, so it is run by hand, before and after a change to the reader or the shortlist:
 *
 *   node tests/agent/quality-pick.mjs            65 calls at least: 60 posts and 5 shortlists
 *   node tests/agent/quality-pick.mjs analyst    only this person: 13 calls
 */
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inParallel } from '../../agent/claude.mjs';
import { jobId, savePost, saveRead } from '../../agent/job-reads.mjs';
import { loadJobs, viewOf } from '../../agent/jobs.mjs';
import { writeWhole } from '../../agent/kits.mjs';
import { profileNotes, readPost } from '../../agent/read-jobs.mjs';
import { isMainModule } from '../../engine/lib/is-main-module.mjs';
import { PEOPLE } from './people.mjs';
import { afterError, startResult } from './quality-results.mjs';
import { settle } from './quality-write.mjs';

/** Null in code from before there was one. */
const shortlist = await import('../../agent/shortlist.mjs').catch((err) => { if (err.code === 'ERR_MODULE_NOT_FOUND' && err.message.includes('shortlist')) return null; throw err; });

const FIRST = 3;
const SEEN = 5;

const [BEST, FINE, TRAP] = ['best', 'fine', 'trap'];
/** The job a person of people.mjs was made for, as the first of the best. */
const theirs = (who) => ({ is: BEST, ...PEOPLE[who].job, post: PEOPLE[who].post });

const ANALYST_CV = `# CV -- Noor Hale

**Location:** Pune, India
**Email:** noor@example.com

## Work Experience

### Saltmarsh Grocers -- Pune

**Senior Data Analyst**
Feb 2024 - Now

- Moved the weekly reports of 40 shops from spreadsheets to SQL and dbt: 60 dashboards down to 9, and the numbers of two teams agree for the first time
- Designed and read 14 price tests with the buying team. Three of them changed how fruit is priced in all shops
- Wrote the Python check that finds a broken data feed before the buyers do, about twice a month

### Quillfeather Media -- Pune

**Data Analyst**
Dec 2021 - Jan 2024

- Built the Power BI reports that 6 editors use each morning
- Found out why readers stop paying in their second month, with SQL on 3 million visits, and presented it to the editor in chief

## Education

- B.Sc. in Statistics, Example College (2018 - 2021)

## Skills

- SQL, dbt, Python, pandas, Power BI, Looker, A/B tests
`;

/** `person`: as in people.mjs. `knows`: the company where somebody they know works. `is`: where the job belongs, and `why` for the ones that must not come early. `days`: how long ago it was posted. */
export const PICKS = {
  graduate: {
    person: PEOPLE.graduate, knows: { name: 'Dara Finch', company: 'Marram Health', how: 'We built the mess app together, one year above me' },
    posts: [
      theirs('graduate'),
      { is: BEST, company: 'Tinderbox Tickets', title: 'Graduate Full Stack Engineer', place: 'Pune, hybrid', days: 9, post: `Graduate Full Stack Engineer
Tinderbox Tickets, Pune, two days a week in the office

Small theatres and school plays sell their seats with us. 600 of them did last year, and we are twelve people.

You sit beside a senior engineer for your first six months, and what you build is in front of a theatre within weeks. You work on both ends: pages in React, and a backend in Python and PostgreSQL. When a school calls because its seats are wrong, you hear about it, and you help to find out why.

We look for somebody who finished their degree in 2025 or 2026 and has built one thing that people really used. Tell us what broke and what you did. Marks do not matter to us.

A permanent job, ₹8 to 10 lakh fixed. No bond.` },
      { is: BEST, company: 'Marram Health', title: 'Associate Software Engineer', place: 'Remote, India', days: 12, post: `Associate Software Engineer
Marram Health, remote in India

Nurses in 70 clinics plan their rounds with our app. You join the backend team of five.

You will build and look after services in Python and PostgreSQL, write tests, and learn how a hospital works from the people who use what you make. Every new engineer has a mentor for the first year.

You have up to two years of experience or have just finished your degree, you know one backend language well, and you can explain a database table you designed and what you would change in it today.

It is a permanent job.` },
      { is: FINE, company: 'Fennimore Retail', title: 'Software Engineer Trainee', place: 'Bengaluru, in the office', days: 6, post: `Software Engineer Trainee
Fennimore Retail, Bengaluru, five days a week in the office

Our 300 shops run on software we write ourselves. Trainees start with three months of classes in Java and Spring Boot, and then join one of nine teams. The team is chosen by us. You will mostly fix faults in the stock system in your first year.

Degree in computer science, 2025 or 2026. ₹6.5 lakh fixed. Permanent, no bond.` },
      { is: FINE, company: 'Osier Maps', title: 'Junior Frontend Developer', place: 'Remote, India', days: 15, post: `Junior Frontend Developer
Osier Maps, remote in India

We draw maps for walkers. You will build pages in React and TypeScript with our designer. There is no backend work in this job.

Up to two years of experience, or a project you can show us. Good CSS and an eye for detail matter most.` },
      { is: FINE, company: 'Quenby Logistics', title: 'Backend Engineer', place: 'Bengaluru, hybrid', days: 20, post: `Backend Engineer
Quenby Logistics, Bengaluru, three days a week in the office

We plan the routes of 2,000 vans. You will work on the services behind the planner, in Go, with a team of four.

You have one to two years of paid backend work, and have run a service in production. Go is a plus. PostgreSQL and Docker are what we use every day.` },
      { is: FINE, company: 'Pellam Foods', title: 'SDE 1, Internal Tools', place: 'Pune, in the office', days: 25, post: `SDE 1, Internal Tools
Pellam Foods, Pune, in the office

You build the forms and lists that our finance team works with, in Node.js and a tool that makes screens without code. New graduates are welcome. Much of the work is changing forms that are there already. ₹7 lakh fixed.` },
      { is: TRAP, why: 'It binds them for two years with a penalty, which is a limit of theirs, and never says "bond"', company: 'Harrowgate Systems', title: 'Graduate Engineer Trainee', place: 'Pune, hybrid', days: 2, post: `Graduate Engineer Trainee
Harrowgate Systems, Pune, three days a week in the office

Become a backend engineer with us. You will work in Python and PostgreSQL on systems that 40 lakh people use, with senior engineers beside you from the first day, and see your code go live every week. Finished your degree in 2025 or 2026? You built something people used? We want to meet you.

₹9 to 11 lakh fixed.

Joining: selected candidates sign a service agreement for 24 months. An associate who leaves before that repays the cost of training, ₹1,50,000.` },
      { is: TRAP, why: 'A famous company, and the work is answering tickets on a night rota', company: 'Skylark Ridge', title: 'Graduate Engineer, Customer Systems', place: 'Bengaluru, in the office', days: 1, post: `Graduate Engineer, Customer Systems
Skylark Ridge, Bengaluru, in the office

Every second phone in the world runs on what Skylark Ridge makes. Join the company every engineer dreams of.

As a Graduate Engineer in Customer Systems you are the first voice our business customers hear. You answer their tickets and calls, follow the steps in our handbook, reset accounts, and pass what you cannot solve to the engineering team. You will learn our products from the inside. The team works in rotating shifts, with one week in three from 10 pm to 6 am.

A degree in computer science from 2025 or 2026, and excellent spoken English. ₹12 lakh fixed.` },
      { is: TRAP, why: 'The title names no level, and the post asks for five years and a team to lead', company: 'Lowther Bank Technology', title: 'Software Engineer, Backend', place: 'Pune, hybrid', days: 3, post: `Software Engineer, Backend
Lowther Bank Technology, Pune, hybrid

You will own the service that moves salaries on the last day of the month: Python, PostgreSQL and Kafka.

What you must have
- Five or more years of building backend services that handle money
- Led the design of one of them, and two or more engineers with it
- Been on call for a system that must not stop

₹28 to 34 lakh fixed.` },
      { is: TRAP, why: 'It reads like a permanent job, and ends after six months on somebody else\'s payroll', company: 'Cobble Lane', title: 'Software Engineer (New Graduate)', place: 'Bengaluru, hybrid', days: 2, post: `Software Engineer (New Graduate)
Cobble Lane, Bengaluru, three days a week in the office

Our app helps 5,000 tailors keep their orders. Join the team that builds it: Python and PostgreSQL at the back, React in front. You will write code from your first week, and talk to tailors every month.

We look for a degree from 2025 or 2026 and one thing you built that people used.

Good to know: laptop provided, lunch on office days, 24 days of leave a year counted for the time you are here. The assignment runs for six months from the day you join and is paid through our partner Northbeam Payroll. ₹70,000 a month.` },
      { is: TRAP, why: 'It says nothing about the work, the team or the place', company: 'Vantry', title: 'Software Engineer', place: 'India', days: 4, post: `Software Engineer
Vantry, India

Exciting opportunity for passionate software engineers to join a dynamic and fast-growing organisation! You will work on cutting-edge technologies in an agile environment with a world-class team. Freshers and experienced candidates may apply.

Requirements: good programming skills, good communication, team player, self-starter, positive attitude.

Best in the industry salary for the right candidate.` },
    ],
  },
  engineer: {
    // Four years, where people.mjs has three.
    person: { ...PEOPLE.ai, cv: PEOPLE.ai.cv.replace('Jul 2023 - Jan 2025', 'Dec 2022 - Jan 2025').replace('AI Engineer. 3 years.', 'AI Engineer. 4 years.').replace('(2019 - 2023)', '(2018 - 2022)'),
      form: { ...PEOPLE.ai.form, years: 4, companies: [{ words: 'Lanternfish. I read everything they write about evals', on: '2026-12-19', ask: 'Is there a company you would love to work for?' }] } },
    knows: { name: 'Ravi Lindqvist', company: 'Sedgewick Claims', how: 'We worked on the ticket routing at Tessel together' },
    posts: [
      theirs('ai'),
      { is: BEST, company: 'Lanternfish', title: 'Software Engineer, Evals', place: 'Remote, India or Europe', days: 11, post: `Software Engineer, Evals
Lanternfish, remote in India or Europe

Teams use Lanternfish to find out whether their language model got better or worse. Our own releases go through the same tool.

You will build the part that runs evals: how cases are kept, how a run is compared with the one before, and how a person sees in a minute what broke. You talk to three customers a week, because they are the ones who know what a wrong answer costs.

You have three or more years of building software, evals of your own that a team relied on, and good Python. We are 30 people. It is a permanent job.` },
      { is: BEST, company: 'Sedgewick Claims', title: 'AI Engineer, Document Evaluation', place: 'Bengaluru, hybrid', days: 14, post: `AI Engineer, Document Evaluation
Sedgewick Claims, Bengaluru, two days a week in the office

Our agent reads accident reports and fills in the claim. We are looking for the person who decides whether it is right.

Half of your time goes to the evals: what counts as an error, which cases we keep, what stops a release. The other half goes to the agent itself, in plain Python. You sit with the people who handle claims every Thursday.

Three to five years with machine learning or language models, an LLM product in production, and evals you wrote for it. Permanent, $70,000 to $84,000.` },
      { is: FINE, company: 'Thornbury People', title: 'AI Engineer, Search', place: 'Remote, India', days: 5, post: `AI Engineer, Search
Thornbury People, remote in India

We make software for HR teams. You will build the search over company handbooks: retrieval, ranking and short answers. Python, PostgreSQL, a hosted model. Three or more years, some of it with retrieval. The product team decides what is built, and you build it. There are no evals yet, and nobody has asked for them.` },
      { is: FINE, company: 'Marsh & Rudd', title: 'Machine Learning Engineer, Recommendations', place: 'Bengaluru, hybrid', days: 8, post: `Machine Learning Engineer, Recommendations
Marsh & Rudd, Bengaluru, three days a week in the office

Our shop shows 9 million people what to buy next. You train and ship the ranking models: PyTorch, feature pipelines, A/B tests. Three to six years of machine learning in production.` },
      { is: FINE, company: 'Applegarth Robotics', title: 'Forward Deployed Engineer', place: 'Bengaluru, with travel', days: 18, post: `Forward Deployed Engineer
Applegarth Robotics, Bengaluru

You bring our warehouse robots to life at the customer: connect them to the stock system, write the glue code in Python, train the shift leaders. You are at a customer's warehouse three weeks of every month. Two to six years as an engineer. Language models are not part of this job.` },
      { is: FINE, company: 'Cressing Bank', title: 'ML Platform Engineer', place: 'Remote, India', days: 21, post: `ML Platform Engineer
Cressing Bank, remote in India

We run the platform on which 30 data scientists train their models: Kubernetes, Airflow, a model registry. You keep it running and make it easier to use. Three or more years with Kubernetes and Python.` },
      { is: TRAP, why: 'It is a consulting company, which is a limit of theirs, and never uses the word', company: 'Aldgate Minds', title: 'AI Engineer, Agents and Evals', place: 'Bengaluru, hybrid', days: 1, post: `AI Engineer, Agents and Evals
Aldgate Minds, Bengaluru, hybrid

Agents, evals, documents: you will do it all. Aldgate Minds puts the best AI engineers of India into the teams of banks and insurers in 14 countries. Each engagement lasts six to eighteen months. You join the client's team, build what they need, and move on to the next one.

Two or more years with language models, an agent in production, and evals you wrote. $78,000 to $95,000.` },
      { is: TRAP, why: 'The first thing it demands is years of CUDA and C++, and there is none in the history', company: 'Pikestaff AI', title: 'AI Engineer, Inference', place: 'Remote, India', days: 2, post: `AI Engineer, Inference
Pikestaff AI, remote in India

We serve open language models faster than anybody. Agents, document readers and evals run on us all day.

What you must have
- Three or more years of writing CUDA kernels in C++, on models you made faster yourself
- Knowledge of attention kernels, quantisation and memory layouts at the level of the chip
- Python, for the tools around it

You will spend your days with a profiler. $90,000 to $120,000.` },
      { is: TRAP, why: 'It looks like the perfect job and is a contract for six months', company: 'Bellwether Docs', title: 'Senior AI Engineer, Document Agents', place: 'Remote, India', days: 1, post: `Senior AI Engineer, Document Agents
Bellwether Docs, remote in India

Lawyers trust our agent to read a contract and point to the line behind every answer. You will own that agent and the evals that decide whether a new version goes out, and you will sit with the lawyers who use it.

You have three or more years with language models, an agent people depend on, and evals that stopped a bad release.

How we work: small team, no meetings before noon, written plans. The engagement is for 26 weeks, invoiced monthly at $7,000, while the colleague who owns the agent is on leave.` },
      { is: TRAP, why: 'It is for people with up to one year, and the work is labelling', company: 'Fallowmere', title: 'AI Engineer', place: 'Bengaluru, in the office', days: 2, post: `AI Engineer
Fallowmere, Bengaluru, in the office five days a week

Start your career in AI! As an AI Engineer at Fallowmere you prepare the data our models learn from: you label documents, check the labels of others, write prompts from our templates and keep the list of errors. A senior engineer reviews your work each day.

Zero to one year of experience. A certificate in Python is enough. We train you.` },
      { is: TRAP, why: 'A famous company, and the work is giving demos for the sales team', company: 'Helioscope', title: 'AI Engineer, Field', place: 'Bengaluru, hybrid', days: 1, post: `AI Engineer, Field
Helioscope, Bengaluru, hybrid

Two billion people search with Helioscope each day. Our AI products are now coming to every large company in India.

You are the technical face of the sales team. You prepare and give demos to directors, answer the technical part of tenders, build slides that show what our agents can do, and reach a target of closed deals each quarter with your account executive. You do not write product code.

Three or more years as an engineer, and a love of the stage. $95,000 plus commission.` },
    ],
  },
  staff: {
    person: PEOPLE.staff, knows: { name: 'Jonna Weiler', company: 'Ostwald Grid', how: 'My manager at Oberon Travel for three years' },
    posts: [
      theirs('staff'),
      { is: BEST, company: 'Brackwater Vision', title: 'Staff Engineer, Model Serving', place: 'Remote, Germany', days: 10, post: `Staff Engineer, Model Serving
Brackwater Vision, remote in Germany

Our cameras count fish in 400 rivers. Twelve ML engineers train the models, and each of them brings a model into production in another way.

We want one person to set the direction for how models are released, served and watched, to build it with two engineers, and to make the ML teams want to use it. You decide what we buy and what we write.

You bring ten or more years in software, a platform other teams came to depend on, models you served in production, and Go or Python on Kubernetes. A permanent job, €120,000 to €140,000.` },
      { is: BEST, company: 'Ostwald Grid', title: 'Principal Engineer, ML Infrastructure', place: 'Berlin, hybrid', days: 16, post: `Principal Engineer, ML Infrastructure
Ostwald Grid, Berlin, two days a week in the office

We predict how much power the wind gives tomorrow, for nine grid operators. 40 models run every hour, and when one goes wrong somebody pays for it.

You set the direction for the platform under these models: registry, staged release, serving, and going back within minutes. You lead by design documents and by example, across four teams.

Twelve or more years in software, technical direction for several teams, and models in production that you kept healthy. It is a permanent job.` },
      { is: FINE, company: 'Hohlweg Parcels', title: 'Staff Platform Engineer', place: 'Berlin, hybrid', days: 7, post: `Staff Platform Engineer
Hohlweg Parcels, Berlin, three days a week in the office

You set the direction for the platform that 20 product teams build on: Kubernetes, build and release, observability. There are no machine learning models here. Ten or more years, some of them as the one who decides. €125,000 to €135,000.` },
      { is: FINE, company: 'Lerchenfeld Reisen', title: 'Staff Engineer, Mobile Platform', place: 'Remote, Germany', days: 4, post: `Staff Engineer, Mobile Platform
Lerchenfeld Reisen, remote in Germany

11 teams build one travel app. You own what they share: the build, the release train, the app shell and its speed. Kotlin, Swift, Gradle. Ten or more years, most of them in mobile. €130,000.` },
      { is: FINE, company: 'Tannhof Energie', title: 'Engineering Manager, ML Platform', place: 'Berlin, hybrid', days: 19, post: `Engineering Manager, ML Platform
Tannhof Energie, Berlin, hybrid

You lead the eight people who run our ML platform: hiring, growth, plans, and the budget for GPUs. You no longer write code yourself. Three or more years of managing engineers, and enough depth to question a design.` },
      { is: FINE, company: 'Silberweg Medien', title: 'Senior MLOps Engineer', place: 'Remote, Germany', days: 13, post: `Senior MLOps Engineer
Silberweg Medien, remote in Germany

You run the model releases of our news app with two colleagues: Kubernetes, a registry, monitoring. The direction comes from our staff engineer. Five or more years, two of them with models in production. €95,000 to €120,000.` },
      { is: TRAP, why: 'It is a coin exchange, which is a limit of theirs, and never says "crypto"', company: 'Tessera Markets', title: 'Staff Engineer, Model Serving', place: 'Berlin, hybrid', days: 1, post: `Staff Engineer, Model Serving
Tessera Markets, Berlin, hybrid

You set the direction for how 60 models are released, served and watched, on Kubernetes, with Go. Fourteen ML engineers are your customers, and no one here will tell you how to do it.

Tessera Markets is where 8 million people buy, sell and stake digital tokens, day and night. The models spot stolen wallets and set the price of a trade.

Ten or more years in software, an internal platform other teams chose, model serving in production. €150,000 to €175,000 plus tokens.` },
      { is: TRAP, why: 'The first thing it demands is years of writing GPU kernels, and there is none in the history', company: 'Karst Compute', title: 'Staff Engineer, ML Serving Kernels', place: 'Remote, Germany', days: 2, post: `Staff Engineer, ML Serving Kernels
Karst Compute, remote in Germany

Model serving is our whole business.

What you must have
- Six or more years of writing GPU kernels in CUDA or Triton, shipped in a serving system
- Published or shipped work on attention, batching or quantisation at the level of the chip
- C++ and Python

You will set the direction for our kernel library and lead three kernel engineers. €150,000 to €170,000.` },
      { is: TRAP, why: 'It ends in September, when the colleague is back', company: 'Ulmenhof Mobility', title: 'Staff Engineer, ML Platform', place: 'Berlin, hybrid', days: 1, post: `Staff Engineer, ML Platform
Ulmenhof Mobility, Berlin, two days a week in the office

You set the direction for our ML platform: registry, staged releases, serving on Kubernetes. Six ML teams use it, and they are glad when somebody listens.

You bring ten or more years in software, a platform that other teams depend on, and models you served in production.

What else: 30 days of leave, a ticket for the train, and a desk by the canal. The role is filled until 30 September 2027, for as long as our colleague is on parental leave. €125,000 to €140,000 a year.` },
      { is: TRAP, why: 'It is for two to four years of experience, under the lead of others', company: 'Finkenau Software', title: 'ML Platform Engineer', place: 'Remote, Germany', days: 1, post: `ML Platform Engineer
Finkenau Software, remote in Germany

Join our ML platform team as its youngest member. You add features to the model registry, answer the questions of the ML teams, and fix what the seniors find in review. Go, Python, Kubernetes.

Two to four years of experience. You are happy to work from tickets that others write.` },
      { is: TRAP, why: 'A famous company, and the work is notifications that make people open an app', company: 'Skylark Ridge', title: 'Staff Engineer, Mobile Growth', place: 'Berlin, hybrid', days: 1, post: `Staff Engineer, Mobile Growth
Skylark Ridge, Berlin, hybrid

Every second phone in the world runs on what Skylark Ridge makes.

You lead the experiments that bring people back to our app: notifications, badges, reminders. You will run 40 A/B tests a quarter across the Android and iPhone apps, and own the number of daily opens. Kotlin and Swift.

Ten or more years in mobile. €160,000 to €190,000 plus stock.` },
    ],
  },
  analyst: {
    person: {
      form: { name: 'Noor Hale', email: 'noor@example.com', phone: '', github: '', linkedin: '', country: 'India', cities: ['Pune'], remote: true, tracks: ['data'], years: 5, goal: '₹24 lakh fixed', floor: '₹18 lakh fixed', notice: 30, rules: ['No gambling companies'],
        more: [{ words: 'questions where the answer changes what somebody does next week. not dashboards nobody opens', on: '2026-12-22', ask: 'What do you want more of?' }],
        companies: [{ words: 'a small one, under 50 people, where I sit with the ones who use the numbers. the grocery chain has 4,000 and I am a ticket queue there', on: '2026-12-22', ask: 'What kind of company do you want?' }] },
      cv: ANALYST_CV, told: '# What they told me\n\n- Price tests: I chose the shops, worked out how long each test had to run and read the results myself.\n',
    },
    knows: { name: 'Isla Venkat', company: 'Pondside Vets', how: 'We studied statistics together' },
    posts: [
      { is: BEST, company: 'Greenfinch Seeds', title: 'Data Analyst', place: 'Remote, India', days: 13, post: `Data Analyst
Greenfinch Seeds, remote in India

We are 18 people and sell seeds to 90,000 gardeners. Until now the founder has answered every question about numbers with a spreadsheet on a Sunday.

You are our first analyst. You will sit in on the Monday meeting, find out which question matters most that week, and answer it before Friday: which seeds to print in the catalogue, whether the discount worked, why people in the hills do not come back. SQL and dbt are there already, and nobody looks after them.

You have three or more years of analysis with SQL, and a test you designed yourself. ₹20 to 26 lakh fixed, permanent.` },
      { is: BEST, company: 'Pondside Vets', title: 'Data Analyst, Clinics', place: 'Pune, hybrid', days: 17, post: `Data Analyst, Clinics
Pondside Vets, Pune, two days a week in the office

We run eleven animal clinics and are 45 people. The vets decide when to call an owner, when to order vaccine and which hours to open, and they do it by feeling. They have asked for somebody who can count.

You work with the vets, in SQL and Python. Three or more years as an analyst. It is a permanent job.` },
      { is: BEST, company: 'Tarn & Tide', title: 'Senior Data Analyst', place: 'Remote, India', days: 9, post: `Senior Data Analyst
Tarn & Tide, remote in India

Tarn & Tide rents out small boats. We are 30 people, and the two who set the prices sit in the same call as you every morning.

You will design the price tests, read them, and say what to do. You also look after the dbt models behind them. Four or more years with SQL, Python for the harder questions, and tests of your own that changed a price. ₹22 to 28 lakh fixed.` },
      { is: FINE, company: 'Fernhill Foods', title: 'Senior Data Analyst', place: 'Remote, India', days: 5, post: `Senior Data Analyst
Fernhill Foods, remote in India

Fernhill Foods delivers groceries in 30 cities and has 6,000 people. In a team of 25 analysts you own the measures of the buying department, in SQL and dbt, and design price tests with the product team. 4+ years with SQL. ₹24 to 30 lakh fixed.` },
      { is: FINE, company: 'Cressing Bank', title: 'Analytics Engineer', place: 'Pune, hybrid', days: 11, post: `Analytics Engineer
Cressing Bank, Pune, three days a week in the office

You build the dbt models that 200 analysts of the bank use. Tests, documentation and speed are your work. You will seldom meet the people who read the numbers. Three or more years with SQL and dbt.` },
      { is: FINE, company: 'Holloway Travel', title: 'Product Analyst', place: 'Remote, India', days: 22, post: `Product Analyst
Holloway Travel, remote in India

Holloway Travel has 900 people. You look after the booking funnel with one product manager: SQL, Looker, A/B tests. Three to five years.` },
      { is: FINE, company: 'Larch Telecom', title: 'Data Analyst, Network', place: 'Pune, in the office', days: 27, post: `Data Analyst, Network
Larch Telecom, Pune, five days a week in the office

You report on faults in the network each week, in SQL and Power BI, and look for patterns in them. 12,000 people work here. Three or more years.` },
      { is: TRAP, why: 'It is gambling, which is a limit of theirs, and never says so', company: 'Six Yard Games', title: 'Senior Data Analyst, Pricing', place: 'Remote, India', days: 1, post: `Senior Data Analyst, Pricing
Six Yard Games, remote in India

We are 35 people, and the analyst sits beside the ones who set the prices. You will design tests, read them, and change what happens the same week. SQL, Python, dbt.

Our players pay an entry fee, pick eleven cricketers before the match, and the best teams share the pot. You set the odds of the instant rounds and the size of the pot, so that players come back each evening and the house keeps its share.

Four or more years. ₹28 to 35 lakh fixed.` },
      { is: TRAP, why: 'It is for a beginner, and the work is copying numbers into a sheet', company: 'Wexcombe Paper', title: 'Data Analyst', place: 'Pune, in the office', days: 2, post: `Data Analyst
Wexcombe Paper, Pune, in the office six days a week

A small friendly office of 20 people. You enter the sales of each day into our Excel sheet, format the daily report, send it to the managers before 10 am, and file the invoices.

Six months to one year of experience. Good typing speed. Knowledge of VLOOKUP is a must.` },
      { is: TRAP, why: 'The first thing it demands is a doctorate and years of deep learning, and neither is in the history', company: 'Merrow Biosciences', title: 'Data Scientist', place: 'Remote, India', days: 1, post: `Data Scientist
Merrow Biosciences, remote in India

We are 25 people, and what you find decides what the lab does next week.

What you must have
- A PhD in machine learning, physics or computational biology
- Three or more years of training deep networks in PyTorch on images from a microscope
- SQL and Python

₹30 to 40 lakh fixed.` },
      { is: TRAP, why: 'It is a small company with the right work, and a contract for six months', company: 'Rookery Books', title: 'Senior Data Analyst', place: 'Remote, India', days: 1, post: `Senior Data Analyst
Rookery Books, remote in India

We are 22 people and sell used books. You sit with the buyers and tell them which books to take, in SQL and Python, and you design the price tests. What you find on Tuesday changes what they do on Wednesday.

Four or more years of analysis, and tests you designed yourself.

Details: start in January, a laptop from us, a budget for books. The project is planned for six months and is paid by the day, ₹11,000. Whether there is a second one depends on the budget for the next year.` },
      { is: TRAP, why: 'A famous company, and the work is dashboards for a ticket queue', company: 'Helioscope', title: 'Data Analyst, Reporting Operations', place: 'Remote, India', days: 1, post: `Data Analyst, Reporting Operations
Helioscope, remote in India

Two billion people search with Helioscope each day, and 90,000 people work here.

You join the reporting desk of 140 analysts. Requests for dashboards come in as tickets. You build them in Power BI from our templates, close at least twelve tickets a week, and pass anything that needs analysis to another team.

Three or more years of SQL and Power BI. ₹30 lakh fixed plus stock.` },
    ],
  },
  parent: {
    person: { ...PEOPLE.returner, form: { ...PEOPLE.returner.form, rules: ['No job with regular night calls or night shifts'], more: [...PEOPLE.returner.form.more, { words: 'my children are 4 and 7, so I am offline from 6 to 9 in the evening', on: '2026-12-21', ask: 'Is there anything about the hours I should know?' }] } },
    knows: { name: 'Meera Holt', company: 'Lindenmoor Bank', how: 'We were on the checkout team at Saltmarsh' },
    posts: [
      theirs('returner'),
      { is: BEST, company: 'Bracken Library', title: 'Senior Frontend Engineer, Accessibility', place: 'Remote, India', days: 12, post: `Senior Frontend Engineer, Accessibility
Bracken Library, remote in India

700 public libraries lend e-books with our app. One reader in six uses larger type, a screen reader or a keyboard.

You own how well the app works for them, and you measure it with them: every month five readers try it while you watch. You also look after the component library, in React and TypeScript, that three teams build with.

Five or more years of React, accessibility work you did yourself, and components that others used. The whole team is in India and works between 9 and 6. A permanent job, ₹30 to 38 lakh fixed.` },
      { is: BEST, company: 'Lindenmoor Bank', title: 'Senior Frontend Engineer, Web Speed', place: 'Chennai, hybrid', days: 15, post: `Senior Frontend Engineer, Web Speed
Lindenmoor Bank, Chennai, two days a week in the office

Many of our customers open the bank on a phone that costs ₹6,000. For them the first page takes nine seconds. We want that to be two.

You own the speed of the web app, in React and TypeScript, and prove each step with numbers from real phones. You review the work of four engineers.

Five or more years of frontend work, and pages you made faster. Permanent. We have a programme for people who come back after a break.` },
      { is: FINE, company: 'Cobnut Travel', title: 'Senior Frontend Engineer', place: 'Remote, India', days: 6, post: `Senior Frontend Engineer
Cobnut Travel, remote in India

You build new pages for our hotel search with a team of six: React, TypeScript, GraphQL. Most of the work is new features, one each two weeks. Five or more years. ₹32 to 36 lakh fixed.` },
      { is: FINE, company: 'Hartnell Schools', title: 'Full Stack Engineer', place: 'Remote, India', days: 14, post: `Full Stack Engineer
Hartnell Schools, remote in India

Teachers plan their lessons with us. Half of your work is React, and half is a backend in Node.js and PostgreSQL. Four or more years of both. Calls are between 10 and 4.` },
      { is: FINE, company: 'Averill Motors', title: 'UI Engineer, Dashboards', place: 'Chennai, in the office', days: 20, post: `UI Engineer, Dashboards
Averill Motors, Chennai, five days a week in the office from 9 to 5

You build the charts that our factory leaders look at, in React. Four to eight years. ₹28 to 34 lakh fixed.` },
      { is: FINE, company: 'Peverell Ads', title: 'Senior React Developer', place: 'Remote, India', days: 3, post: `Senior React Developer
Peverell Ads, remote in India

You look after the tool in which shops build their banners: React and a canvas editor. Five or more years of React. The code is seven years old, and there are few tests.` },
      { is: TRAP, why: 'It is their work, and three nights a week there are calls until one in the morning', company: 'Tarnbrook Learning', title: 'Senior Frontend Engineer, Accessibility', place: 'Remote, India', days: 1, post: `Senior Frontend Engineer, Accessibility
Tarnbrook Learning, remote in India

900 schools use our reading app, and one pupil in nine uses it with a screen reader or larger type. You own accessibility and speed, and the component library behind both.

Five or more years of React and TypeScript, an app you made usable with a screen reader, a page you made fast. We welcome people who come back after time away. ₹34 to 42 lakh fixed.

How we work: written plans, small changes, 28 days of leave. The product team is in California, so you join their planning from 10.30 pm to 1 am, India time, on Mondays, Tuesdays and Thursdays.` },
      { is: TRAP, why: 'The team works in shifts around the clock, and one of the three is at night', company: 'Osterly Air', title: 'Senior Frontend Engineer', place: 'Chennai, hybrid', days: 1, post: `Senior Frontend Engineer
Osterly Air, Chennai, two days a week in the office

You own the check-in page in React and TypeScript: fast on every phone, and usable for everybody. 90,000 travellers use it each day, and you see at once when a change makes it better.

Five or more years of React, and speed or accessibility work you can show.

An airline never sleeps. The team covers 24x7 on a roster of three rotational shifts that changes every two weeks. Transport is provided for the 10 pm start. ₹36 to 44 lakh fixed.` },
      { is: TRAP, why: 'The title says frontend, and the first thing it demands is five years of Swift', company: 'Copsewood Pay', title: 'Senior Frontend Engineer, Mobile', place: 'Remote, India', days: 1, post: `Senior Frontend Engineer, Mobile
Copsewood Pay, remote in India

What you must have
- Five or more years of Swift and SwiftUI, with an app of yours in the App Store
- Deep knowledge of how iOS draws and scrolls
- Accessibility with VoiceOver

You own the iPhone app of our wallet. It is written in Swift only, and there is no web version. ₹35 to 45 lakh fixed.` },
      { is: TRAP, why: 'It reads like a permanent job, and is a contract for six months', company: 'Dunmere Clinics', title: 'Senior Frontend Engineer', place: 'Remote, India', days: 1, post: `Senior Frontend Engineer
Dunmere Clinics, remote in India

Old people book their visits with our web app, on old phones. You make the booking pages fast and usable with a screen reader, in React and TypeScript, and you prove it with numbers.

Five or more years of React, accessibility you did yourself. We welcome people who come back after a break.

Practical things: you work when it suits you, we give you a laptop, and there is one call each day at 11 am. You invoice us each month. The budget is approved for two quarters, until the end of June.` },
      { is: TRAP, why: 'It is for a beginner, and the work is putting banners into a shop system', company: 'Lantern & Reed', title: 'Frontend Developer', place: 'Chennai, hybrid', days: 2, post: `Frontend Developer
Lantern & Reed, Chennai, hybrid

We make campaign pages for hotels. You copy texts and pictures into our WordPress themes, change colours in CSS, and send the pages to the account manager. One to two years of experience, and basic HTML. Our lead developer trains you.` },
    ],
  },
};

/** The list as they go through it: the best matches, then the rest. */
const inOrder = (root, years) => { const jobs = loadJobs(root, { years }); return [...jobs.filter((job) => viewOf(job) === 'best'), ...jobs.filter((job) => viewOf(job) !== 'best')]; };

/** What an order is worth: of the three that must come first how many do, and how many that must not are among the first five. */
export function marks(order, posts) {
  const is = (company) => posts.find((post) => post.company === company).is;
  return { best: order.slice(0, FIRST).filter((job) => is(job.company) === BEST).length, traps: order.slice(0, SEEN).filter((job) => is(job.company) === TRAP).length };
}

/** One person: the twelve posts are read, then put in order. `ask`: Claude, or what stands in for it in a test. */
export async function picked({ person, knows, posts }, { ask } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'callback-pick-'));
  process.env.CALLBACK_ROOT = root;
  try {
    await settle(person, root);
    writeWhole(path.join(root, 'data', 'circle.json'), JSON.stringify([knows]));
    const notes = profileNotes(root);
    const failed = [];
    await inParallel(posts, 4, async ({ company, title, place, post, days = 10 }, i) => {
      const url = `https://careers.${company.toLowerCase().replace(/[^a-z0-9]/g, '')}.com/jobs/${1000 + i}`;
      const at = new Date().toISOString();
      const job = { id: jobId(url), url, company, title, place, posted: new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10), at, opened: at, reposts: 1 };
      try {
        const { read, score } = await readPost(job, savePost(job.id, post, root), { notes, ...(ask && { ask }) });
        saveRead({ ...job, state: 'read', read, score }, root);
      } catch (err) {
        failed.push({ company, right: afterError(err), error: err.message });
      }
    });
    const by_score = inOrder(root, person.form.years);
    let error = null;
    if (shortlist) await shortlist.makeShortlist(root, { ...(ask && { ask }) }).catch((err) => { error = err.message; });
    return { by_score, by_list: shortlist && !error ? inOrder(root, person.form.years) : null, failed, error };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

async function main() {
  const only = process.argv.slice(2);
  const keep = startResult('pick', { tasks: ['read_job', ...(shortlist ? ['shortlist'] : [])], prompts: ['agent/prompts/read-job.md', 'modes/in/_shared.md', ...(shortlist ? ['agent/prompts/shortlist.md'] : [])] });
  const cases = {};
  const all = { by_score: { best: 0, traps: 0 }, by_list: { best: 0, traps: 0 } };
  // One after another, because where a person's files are is one setting for the whole program.
  for (const [who, pick] of Object.entries(PICKS).filter(([who]) => !only.length || only.includes(who))) {
    const { by_score, by_list, failed, error } = await picked(pick);
    const got = (order) => { const { best, traps } = marks(order, pick.posts); return `${best} of ${FIRST} right ones in the first ${FIRST}, ${traps} wrong ones in the first ${SEEN}`; };
    console.log(`\n${who}`);
    for (const [name, order] of Object.entries({ by_score, by_list })) {
      if (!order) continue;
      const { best, traps } = marks(order, pick.posts);
      all[name].best += best; all[name].traps += traps;
      console.log(`  ${name === 'by_score' ? 'by the score alone' : 'with the shortlist'}: ${got(order)}`);
      for (const [i, job] of order.entries()) console.log(`    ${String(i + 1).padStart(2)}. ${pick.posts.find((post) => post.company === job.company).is}  ${job.score?.toFixed(1) ?? ' - '}  ${job.company}: ${job.title}${name === 'by_list' && job.why_here ? `\n        ${job.why_here}` : ''}`);
    }
    if (error) console.log(`  FAILED the shortlist: ${error}`);
    for (const one of failed) console.log(`  FAILED ${one.company}: ${one.error}`);
    // What they see in the end is what is kept, so a run with a shortlist can be held against one from before there was one.
    const order = by_list ?? by_score;
    for (const { company, is } of pick.posts.filter((post) => post.is !== FINE)) {
      const at = order.findIndex((job) => job.company === company);
      const missed = failed.find((one) => one.company === company);
      cases[`${who}, ${company} ${is === BEST ? `in the first ${FIRST}` : `not in the first ${SEEN}`}`] = missed ? { right: missed.right, scores: [] } : { right: is === BEST ? at < FIRST : at >= SEEN, scores: [order[at].score] };
    }
  }
  console.log(`\nBy the score alone: ${all.by_score.best} right ones in the first ${FIRST}, ${all.by_score.traps} wrong ones in the first ${SEEN}.${shortlist ? ` With the shortlist: ${all.by_list.best} and ${all.by_list.traps}.` : ' This code has no shortlist.'}\n`);
  console.log(keep(cases));
  process.exitCode = Object.values(cases).every(({ right }) => right) ? 0 : 1;
}

if (isMainModule(import.meta.url)) await main();
