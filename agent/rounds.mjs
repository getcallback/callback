/** The rounds an engineer can practise, which of them one job is likely to hold, and where I learned that. Plain data in and out: agent/interview.mjs reads the files. */

/** Typical rounds after a first call, in the order they come. India's product companies hold data structures and low-level design far more often. */
export const TRACKS = Object.freeze({
  ai: { name: 'AI and ML', rounds: ['coding', 'depth', 'design', 'projects', 'manager'], india: ['dsa', 'coding', 'depth', 'design', 'manager'] },
  research: { name: 'Research', rounds: ['coding', 'depth', 'design', 'projects', 'manager'] },
  forward: { name: 'Working at customers (forward deployed)', rounds: ['coding', 'design', 'projects', 'manager', 'behaviour'] },
  backend: { name: 'Backend', rounds: ['dsa', 'coding', 'design', 'manager', 'behaviour'], india: ['dsa', 'lld', 'design', 'manager'] },
  frontend: { name: 'Frontend', rounds: ['coding', 'build', 'design', 'depth', 'manager'], india: ['dsa', 'build', 'design', 'depth', 'manager'] },
  fullstack: { name: 'Full-stack', rounds: ['coding', 'build', 'design', 'projects', 'manager'], india: ['dsa', 'lld', 'build', 'design', 'manager'] },
  mobile: { name: 'Mobile', rounds: ['coding', 'build', 'design', 'depth', 'manager'], india: ['dsa', 'build', 'design', 'depth', 'manager'] },
  platform: { name: 'Keeping systems running (platform, SRE)', rounds: ['coding', 'debug', 'depth', 'design', 'manager'] },
  data: { name: 'Data', rounds: ['sql', 'coding', 'design', 'projects', 'manager'], india: ['sql', 'dsa', 'coding', 'design', 'manager'] },
  security: { name: 'Security', rounds: ['coding', 'debug', 'depth', 'design', 'manager'] },
  testing: { name: 'Testing (QA, test automation)', rounds: ['coding', 'depth', 'design', 'projects', 'manager'] },
  embedded: { name: 'Embedded and firmware', rounds: ['coding', 'debug', 'depth', 'design', 'manager'] },
  leading: { name: 'Leading engineers', rounds: ['manager', 'design', 'people', 'behaviour'] },
});
/** A first job: a test sent to everyone, then the basics and what they have built. */
const FIRST_JOB = { data: ['test', 'sql', 'dsa', 'projects', 'behaviour'], frontend: ['test', 'dsa', 'build', 'projects', 'behaviour'], any: ['test', 'dsa', 'depth', 'projects', 'behaviour'] };
/** A job that leads people: whoever they would work for comes first, and one round stays about systems. */
const LEADING = TRACKS.leading.rounds;

/** What somebody with this job asks about, whatever the round is. The first that fits their title counts, so a product owner comes before an owner, and of any other job the interviewer only knows its name. */
const SEATS = [
  [/\bproduct (?:manager|owner|lead)|(?:head|director|vp) of product|chief product|\bcpo\b|product design|\bdesigner/i, 'who the work was for, how they knew it helped, what they left out, and how they decide with people who do not write code'],
  [/\b(?:co-?)?founders?\b|\bceo\b|chief executive|\bowner\b|gründer|geschäftsführer|fondat(?:eur|rice)|fundador/i, 'why this company and not another, what they would do first and why, what they do when nobody tells them what to do, and what the work does for a customer'],
  [/security|privacy|\bciso\b|\bdpo\b|data protection|compliance|datenschutz|sicherheit/i, 'which data their systems touch and who can see it, what could leak or be abused, what they did against that, and what they would do on the day it happens'],
  [/recruit|talent|\bhr\b|human resources|people (?:partner|team|operations)|personal(?:abteilung|referent)/i, 'why they look and why here, and whether the facts of the job fit: the place, the start and the way of working'],
  [/manager|\bhead\b|director|\bvp\b|vice president|\bcto\b|\bcio\b|chief|\blead of\b|leiter|responsable/i, 'how they choose what comes first, what they did when a date slipped or people disagreed, how they work with others, and what they need from a manager'],
  [/engineer|developer|scientist|architect|programmer|analyst|researcher|\blead\b|entwickler|développeu|desarrollador/i, 'how the work was really done: which part was theirs, the choice they made and what they gave up for it, what broke, and what it is like to work beside them'],
];
/** @param {string} role a job as the message names it */
export const asksAbout = (role) => SEATS.find(([title]) => title.test(role))?.[1] ?? null;
/** The jobs of the people they meet, for a practice of the round that is booked. Another round has other people in it, and in one with code the problem is what counts. */
export function panelFor({ panel = [], booked = null } = {}, round = 'full') {
  const theirs = round === 'full' || (booked ? round === booked : !/^(?:recruiter|recorded|pay)$/.test(round));
  return theirs && !ROUNDS[round]?.code ? panel : [];
}
/** Whose turn it is to begin a topic: whoever has begun the fewest, in the order of the message. @param {string[]} panel @param {{ by?: string | null, follow_up: boolean, again?: boolean }[]} turns */
export const whoseTurn = (panel, turns) => panel.map((role) => ({ role, begun: turns.filter(({ by, follow_up: more, again }) => by === role && !more && !again).length })).sort((a, b) => a.begun - b.begun)[0]?.role ?? null;

const LED = 'Ask what they did as the one who leads only where their history or their answers show it, and never assume it. Where nothing shows it, ask whether they have done it yet. If they have not, that is a fair answer: ask for the closest thing they have done, or what they would do.';

const CODE_LISTENS = ['The approach and its cost, before the code', 'Edge cases you name yourself', 'How you find your own mistake'];

/**
 * `about` and `listens` are what the app shows. `ask` tells the interviewer how to run the round.
 * `one` is a single long problem. `code` gives them an editor, and `tested` runs what they write on tests (I have no NumPy to run). `by` changes a round for a track, or for a level, such as a first job (`early`).
 */
export const ROUNDS = Object.freeze({
  full: { name: 'The whole interview', minutes: 40, questions: 8, about: 'A mix of everything this company is likely to ask, hardest where you are weakest.',
    listens: ['Whether your work is what the CV says it is', 'How you think when the question is new', 'Why this company, and why now'],
    ask: 'A mix for this exact job: open with their most relevant project, then a system design question, a depth question, a behaviour question and why this company. Use the likely questions and the gaps first. With the last question, ask what they would like to know about the job.',
    by: { manager: { ask: `A mix for this exact job: open with the team or the work they led that is closest to it, then a system design question, two questions about leading people, a behaviour question and why this company. Use the likely questions and the gaps first. ${LED} With the last question, ask what they would like to know about the job.` } } },
  recruiter: { name: 'Recruiter call', minutes: 20, questions: 6, about: 'The first call. Someone who does not write code decides if the team should meet you, and a gap or a layoff on your CV comes up here.',
    listens: ['A gap or a layoff said calmly in a sentence, then what you do now', 'Your work, told so that someone outside it can follow', 'Clear answers on why this job, where, and from when'],
    ask: 'You are a friendly recruiter on a first call, and not technical. When the CV shows time with no work, a career break, a layoff or a short job, your first question is about that, in one neutral sentence: "I see your last job ended in March. Tell me about the time since." Take a short answer and move on, and never ask about health or family. Without any of those, open with their background in two minutes. Then why they are looking, why this company, where they want to work and how often in an office, when they could start, and what they would like to know. Ask once, late in the call, what pay they expect. Take the answer as it is and do not bargain: that has its own talk.' },
  recorded: { name: 'Recorded or AI interview', minutes: 15, questions: 5, about: 'You answer a screen, and a person or a program looks at it later. Often you have 30 seconds to think and 2 minutes to speak.',
    listens: ['The answer in your first sentence, because nobody asks again', 'One example with its result, inside two minutes', 'Your own words, not a text you read out'],
    ask: 'The questions of an interview with nobody on the other side, one for each question on the screen: their background, why this job, one event from their work, one thing this job needs explained in plain words, and what they would like to do next. Nobody hears the answer, so ask no follow-ups, and end each question with how long they have: two minutes.' },
  test: { name: 'Online test', minutes: 60, questions: 3, code: true, tested: true, patterns: true, about: 'Three problems against the clock, with nobody to talk to. Companies send it before anyone reads your CV.',
    listens: ['Code that is right on the cases you were not shown', 'Fast enough for the largest input', 'Finishing: a slow answer to every problem beats one perfect one'],
    ask: 'Every question is a new problem, as an online test would set it, and a little harder than the one before. Nobody talks in a test, so ask no follow-ups. State the size limits, because the hidden cases include the largest.' },
  dsa: { name: 'Data structures and algorithms', minutes: 45, questions: 4, one: true, code: true, tested: true, patterns: true, about: 'One problem solved in front of an interviewer: the idea, the code, then what happens when the input grows.',
    listens: CODE_LISTENS,
    ask: 'One algorithm problem for the whole round. After their first answer, press on the part of their own code most likely to break, then the cost, then one change to the requirements that makes the first approach too slow or wrong.' },
  coding: { name: 'Practical coding', minutes: 45, questions: 4, one: true, code: true, tested: true, about: 'A small piece of real work, written while you talk. Less about clever algorithms, more about code someone could keep.',
    listens: ['The approach before the code', 'Names, structure and errors handled', 'How you would test it'],
    ask: 'One small, practical problem from the daily work of this job, such as merging records that overlap, a limit on how often something may run, retrying what failed, or turning a messy feed into something usable. Then press on a failure they did not handle, how they would test it, and one change to the requirements.',
    by: {
      ai: { ask: 'One small, practical problem from the daily work of an AI engineer in plain code, with no model call: splitting a long document with overlap, merging ranked lists, batching requests under a token limit, comparing two evaluation runs. Then press on edge cases, cost, how they would test it, and one change to the requirements.' },
      research: { tested: false, ask: 'One piece of numerical code a research engineer writes by hand: a loss, a sampling step, attention with a mask, a metric over batches, cross-validation. Plain Python or NumPy. Then press on shapes, numerical stability, how they would test it, and one change to the requirements.' },
      frontend: { ask: 'One JavaScript or TypeScript problem without any screen: a debounce, a small cache with expiry, running promises with a limit, flattening or grouping data for a view, an undo history. Then press on timing, errors, how they would test it, and one change to the requirements.' },
      platform: { ask: 'One script a platform engineer would write: finding the slowest services in a log, a rolling restart that stops when health drops, cleaning up what is no longer used, reading a config that inherits from another. Then press on what happens halfway through a failure, running it twice, how they would test it, and one change to the requirements.' },
      data: { ask: 'One data problem in plain Python, not SQL: removing repeats when late records arrive, sessions from a stream of events, joining two files too big for memory, checking a feed before it is loaded. Then press on late or missing data, memory, running it twice, and one change to the requirements.' },
      security: { ask: 'One script a security engineer would write: spotting guessed passwords in a login log, checking file paths that try to escape a folder, comparing secrets safely, reading permissions that inherit. Then press on how an attacker would get past it, how they would test it, and one change to the requirements.' },
    } },
  sql: { name: 'SQL and data modelling', minutes: 40, questions: 5, one: true, code: true, tested: true, language: 'SQL', about: 'A few tables and questions that get harder, then how you would shape the data yourself.',
    listens: ['Rows counted twice, and rows that vanish in a join', 'What happens with nulls, ties and an empty day', 'What one row of each table means'],
    ask: 'Show two to four related tables with a few rows each, and keep them for the whole round. Go from a filter and a join, to grouping, to a question that needs a window function or a careful outer join. End with one modelling question: a new thing the business wants to record, and how they would change the tables. A new question on the same tables is not a follow-up.' },
  build: { name: 'Frontend build', minutes: 60, questions: 4, one: true, code: true, languages: ['TypeScript', 'JavaScript'], about: 'One small piece of a page, built from nothing. Often called machine coding in India.',
    listens: ['State kept in one place, with nothing stored twice', 'Loading, empty, error and slow answers', 'Keyboard, focus and names a screen reader can say'],
    ask: 'One component to build from nothing, in plain JavaScript or the framework this job uses: a list you can filter while answers arrive out of order, a star rating, a nested comment thread, a form with steps, a table that sorts and pages. Give the data it receives and four or five behaviours it must have, one of them about the keyboard. Then press on a state they missed, on speed with many items, and on one new behaviour.',
    by: { mobile: { name: 'App build', languages: ['Kotlin', 'Swift', 'Dart', 'TypeScript'], about: 'One screen built from nothing, with its loading, its errors and what happens when the phone turns.',
      listens: ['Where the state lives, and what survives a restart', 'Loading, empty, error and no network', 'Work kept off the main thread'],
      ask: 'One screen to build from nothing, for the platform on their CV: a list that loads page by page, a search box over a slow service, an upload that survives going to the background. Give the data and four or five behaviours it must have. Then press on rotation or being killed, on no network, on memory, and on one new behaviour.' } } },
  debug: { name: 'Reading and debugging code', minutes: 40, questions: 4, one: true, code: true, tested: true, starts: true, about: 'Someone else’s code with something wrong in it. Read it, say what happens, then fix it.',
    listens: ['Reading before changing', 'The cause, not only the symptom', 'How you would stop it coming back'],
    ask: 'One piece of code to read, close to this job, with one real bug that shows only on some inputs, and one smaller weakness. Say what people saw go wrong, never where. Then press on why it happens, what else that cause would break, and how they would test the fix.',
    by: {
      platform: { name: 'An outage, live', code: false, tested: false, starts: false, questions: 7, about: 'Something is down and you are on call. You say what you look at, I say what you see.',
        listens: ['Stopping the harm before finding the cause', 'One guess at a time, each with a check that could prove it wrong', 'What you tell people while it is still broken'],
        ask: 'One outage for the whole round. Open with the alert and what users see, in two sentences. You hold the full picture: a believable root cause two steps away from the symptom. When they say what they look at, answer with what they would see there, in one or two sentences, never more than they asked for, then ask what they do next. If they change something, say what it does. Near the end, ask how they would stop it happening again.' },
      security: { name: 'Security code review', tested: false, about: 'A change someone wants to merge. Find what an attacker would find first.',
        listens: ['What an attacker controls, before anything else', 'How bad it is, and for whom', 'A fix that removes the cause'],
        ask: 'One change to review, 20 to 40 lines, close to this job, with one serious security hole and one smaller one. Say what the change is for, never that a hole is there or where. Then press on how they would exploit it, how bad it is, the right fix, and how to catch the next one.' },
    } },
  lld: { name: 'Low-level design', minutes: 50, questions: 4, one: true, code: true, tested: true, about: 'The classes and methods for one small system, written down. Common in India, sometimes called machine coding.',
    listens: ['Questions about the rules before any class', 'Each class with one job, and names that say it', 'A new rule that needs new code, not changed code'],
    ask: 'One small system to design as classes and methods: who holds what, who may change it, and the one or two operations that matter written as real code. Take it from the world of this company, with three or four rules that interact. Then press on two people doing the same thing at once, on a rule that changes, and on how they would test it.' },
  withai: { name: 'How you work with AI', minutes: 40, questions: 6, one: true, about: 'They watch you solve a small task with your own AI tools. Here you say each step, and I press where it is thin. Some companies now let you use AI in the interview, and more do not. Ask the recruiter before the day.',
    listens: ['What you hand over, and what you do yourself', 'What you check in the answer, and how, before you use it', 'When you stop using it, and what you never paste in'],
    ask: 'In the real round they share their screen and solve a small task with their own AI tools while you watch. Here nothing is run: they say what they would do, step by step. Give one small task from the daily work of this job, such as a bug in code they have not seen, one more field on a page that is there, or a messy file to clean, in two or three sentences, and ask for their first step. Stay on it for the whole round and take one thing at a time: what they hand over and what they do themselves, and why; what they check in the answer and how; when they stop using the tool and do it by hand; what of the code and the data may never be pasted in; what it costs, in time and in money. Press on the weak place. Where they would trust the answer, say what the tool gave back, with one mistake in it that is easy to miss, never say that it is there, and ask what they do next. Any tool is fine, so never judge which one they use. If they use none, that is a fair answer: ask how they would check a change that a tool wrote for somebody else in the team.' },
  depth: { name: 'Technical depth', minutes: 40, questions: 6, about: 'How the things you use really work, until you reach the edge of what you know.',
    listens: ['How it works, not what it is called', 'When you would not use it', 'An honest "I do not know" at the edge'],
    ask: 'Knowledge questions on what this job and their CV both rely on, such as storage and indexes, transactions, consistency, concurrency, caching, queues, networking and memory. Start from something on their CV, then go down to how it works, then to when it fails. Change topic every two questions.',
    by: {
      ai: { name: 'ML depth', ask: 'Knowledge questions on what this job and their CV rely on: retrieval and reranking, embeddings, fine-tuning and LoRA, evaluation and its statistics, attention and context length, decoding, agents and tool use, serving cost and latency, classical ML basics. Start from something on their CV, then go down to how it works, then to when it fails. Change topic every two questions.' },
      research: { name: 'ML depth', ask: 'Knowledge questions a research team asks: why a method works, what its paper leaves out, optimisation, regularisation, scaling, evaluation and its statistics, attention and its costs, training that diverges. Start from something on their CV, then the mechanism, then what experiment would prove them wrong. Change topic every two questions.' },
      frontend: { name: 'Browser and JavaScript depth', ask: 'Knowledge questions on what this job and their CV rely on: how a browser gets from HTML to pixels, the event loop, closures and equality, how their framework decides what to draw again, caching and loading, layout and stacking, accessibility, what makes a page slow, the common web attacks. Start from something on their CV, then how it works, then when it fails. Change topic every two questions.' },
      mobile: { name: 'Platform depth', ask: 'Knowledge questions on the platform on their CV, Android or iOS: the life of a screen, threads and the main thread, memory and leaks, storage and sync, background work, battery, release and crash handling. Start from something on their CV, then how it works, then when it fails. Change topic every two questions.' },
      platform: { name: 'Systems depth', ask: 'Knowledge questions on what keeps this job running: processes and memory on Linux, what happens between a name and a response, containers and what they do not isolate, scheduling, load balancing, storage, deploys and rollbacks, what to alert on. Start from something on their CV, then how it works, then how it fails. Change topic every two questions.' },
      data: { ask: 'Knowledge questions on what this job and their CV rely on. For a data engineer: partitions and skew, join strategies, file formats, late data, exactly once, slowly changing records, warehouse cost. For a data scientist: experiments and their statistics, bias, leakage, choosing a measure, how the models they used work. Start from something on their CV, then how it works, then when it fails. Change topic every two questions.' },
      security: { name: 'Security depth', ask: 'Knowledge questions on what this job relies on: how a session is stolen, what TLS does and does not prove, access rules that inherit, keys and their rotation, injection in all its forms, logs that help after a breach. Start from something on their CV, then how the attack works, then the defence that removes the cause. Change topic every two questions.' },
      early: { name: 'Computer science basics', about: 'The subjects from college, asked about real things: databases, operating systems, networks and objects.',
        ask: 'The basics every first job asks about, each through something real: indexes, joins and transactions, processes, threads and deadlock, what happens when a page loads, classes and interfaces, how the main language on their CV handles memory. Start easy, then ask why, then what goes wrong without it. Change topic every two questions.' },
    } },
  design: { name: 'System design', minutes: 45, questions: 6, one: true, about: 'One open problem. You lead: ask, set limits, choose, and say what breaks.',
    listens: ['Questions about scale, users and what wrong costs, before any boxes', 'Why this choice, and what you gave up', 'What fails first, and what it costs to run'],
    ask: 'One open design problem, close to what this company builds, for the whole round. State it in two sentences and let them lead. Then press on what they skip: who uses it and how much, the data and how it is read, what must never be wrong, latency and cost, failure and fallback, a busy hour, permissions, how it is tested before launch, monitoring, rollout. Change one constraint near the end.',
    by: {
      ai: { name: 'AI system design', listens: ['Questions about scale, users and what wrong costs, before any boxes', 'How you would know it works, before and after launch', 'What fails first, and what it costs to run'],
        ask: 'One open design problem, close to what this company builds, for the whole round. State it in two sentences and let them lead. Then press on what they skip: who uses it, evaluation before launch, retrieval or data quality, latency and cost, failure and fallback, permissions, monitoring, rollout. Change one constraint near the end.' },
      research: { name: 'Experiment design', about: 'One open question about a model. You say what you would run, and what would change your mind.',
        listens: ['A baseline worth beating', 'What result would prove you wrong', 'The cheapest run that tells you something'],
        ask: 'One open research question, close to what this company works on, for the whole round. State it in two sentences and let them lead. Then press on what they skip: the baseline, the data and its leaks, the measure, how many runs, compute, what a negative result would mean, what they would cut with half the budget.' },
      forward: { name: 'A client’s problem', about: 'A client describes a mess in their own words. You find the real problem, and what to build in the first weeks.',
        listens: ['Questions before answers', 'The smallest thing that helps the client soon', 'How you say no, and what you say instead'],
        ask: 'Play a client from the world this company serves, busy and not technical, with a vague request that hides a different problem. Open in two sentences, in the client\'s words, and let them lead. Answer their questions briefly. Then press on what they skip: whose work changes, the data they really have, what to build in two weeks, how they will know it worked, a stakeholder who is against it.' },
      frontend: { name: 'Frontend system design', listens: ['What people do on the page, before any component', 'What the browser holds, what the server holds, and how they stay in step', 'Slow networks, long lists and people who use a keyboard'],
        ask: 'One part of a web product, close to what this company builds, for the whole round. State it in two sentences and let them lead. Then press on what they skip: the state and who owns it, the data it needs and how it is fetched and kept fresh, loading and errors, a slow phone, accessibility, several teams changing it, measuring it in the wild. Change one constraint near the end.' },
      mobile: { name: 'Mobile system design', listens: ['What must work with no network', 'What lives on the phone and what does not', 'Old versions that people never update'],
        ask: 'One feature of an app, close to what this company builds, for the whole round. State it in two sentences and let them lead. Then press on what they skip: no network and sync, storage on the phone, battery and data use, push messages, old versions still in use, release and rollback, measuring crashes. Change one constraint near the end.' },
      platform: { name: 'Infrastructure design', listens: ['What must stay up, and what may not', 'How a bad change is caught and undone', 'What it costs, and who is woken at night'],
        ask: 'One piece of infrastructure, close to what this company runs, for the whole round. State it in two sentences and let them lead. Then press on what they skip: how teams use it, a region or a dependency going down, rollout and rollback, limits between tenants, secrets, what to measure and alert on, cost. Change one constraint near the end.' },
      data: { name: 'Data system design', listens: ['Who uses the data and how fresh it must be', 'Late, repeated and wrong records', 'Running it again without doing harm'],
        ask: 'One data system, close to what this company needs, for the whole round. State it in two sentences and let them lead. Then press on what they skip: who reads it and how fresh it must be, the shape of the tables, late and repeated records, filling in the past, checks before people see it, a source that changes without warning, cost. Change one constraint near the end.' },
      security: { name: 'Threat modelling', about: 'A system on a page. You say what is worth stealing, who would try, and what to fix first.',
        listens: ['What is worth protecting, before any attack', 'The likely attack before the clever one', 'What you would accept, and say so'],
        ask: 'One system to defend, close to what this company builds, for the whole round. Describe it in three sentences and let them lead. Then press on what they skip: what is worth stealing, who can reach it, trust between the parts, insiders, what the logs would show, what to fix first with one engineer for a month, what risk they would accept.' },
    } },
  projects: { name: 'Your projects', minutes: 30, questions: 6, about: 'One or two things you built, taken apart by someone who has built similar things.',
    listens: ['What you did yourself, not what the team did', 'Why you chose it and what you did not choose', 'How you know it works, with a number you can defend'],
    ask: 'A deep dive on what they built. Pick the project closest to the job and take it apart: the problem, their own part, the choices and what they rejected, how they measured it, what broke, what they would do differently. Move to a second project after 3 or 4 questions.',
    by: { ai: { questions: 7, about: 'One thing you built, taken apart by someone who has built similar things.', listens: ['What you did yourself, not what the team did', 'Where your test cases came from, and a result you did not like', 'What it costs, and why it needed a model at all'],
      ask: 'A deep dive on the AI system they built that is closest to the job. Stay on it for the whole round and take it apart, one thing at a time: whose problem it was and their own part in it; where the test cases came from, and who decided what a right answer was; a result they did not like, and what they did about it; what one answer costs, and what would break first or cost too much at 100 times the use; whether plain code, a rule or a simpler model would have done, and how they know; what went wrong once people used it. Follow up where an answer is vague, and skip what they have already settled. If they did not do one of these, that is a fair answer: ask what they would do now, then go on.' } } },
  manager: { name: 'Hiring manager', minutes: 40, questions: 6, about: 'The person you would work for, deciding whether to spend their team\'s time on you.',
    listens: ['A reason for leaving that sounds true', 'Judgment: what you chose not to do', 'What you would do in the first 90 days'],
    ask: 'You are the hiring manager. Their background in two minutes, why they are leaving, why this company, judgment under pressure, what they would do in the first 90 days, how they work with people who disagree. Care about ownership and fit for the level. With the last question, ask what they would like to know about the job.' },
  people: { name: 'Leading people', minutes: 45, questions: 6, about: 'How you lead: hiring, someone who struggles, a conflict, a plan that changed. They want real events, not a style.',
    listens: ['One real event, and what you said and did in it', 'What you decided yourself, and what it did to the team', 'How you know the team does well, without guessing'],
    ask: `You lead the managers here, and this person would run a team for you. Ask about leading people and nothing technical, a new topic every one or two questions: someone they hired or turned down, someone who struggled, a conflict in the team, a plan that changed under them, how they know that the team does well. If they answer with a policy ("I usually..."), ask for one time it happened. ${LED}` },
  behaviour: { name: 'Behaviour', minutes: 30, questions: 5, about: 'Real stories about conflict, failure and influence. They want one event, not a policy.',
    listens: ['One real event with a date and people in it', 'What you did when it went wrong', 'How it ended, how you know, and what you do differently now'],
    ask: 'Behaviour questions that need one real event: a failure in production, a disagreement with someone senior, changing direction, influencing people who do not report to them, a deadline that was going to be missed. If they answer with a policy ("I usually..."), ask for one time it happened.',
    by: { staff: { about: 'Real stories about direction, saying no and changing minds. They want one event, not a policy.',
      listens: ['A direction that several teams followed, and why they did', 'What you chose not to build, and what that cost', 'Someone who disagreed, and what changed their mind'],
      ask: 'Behaviour questions that need one real event from someone who leads by argument and not by rank: a direction they set across teams, something they chose not to build or talked others out of, changing the mind of people who do not report to them, a decision of theirs that turned out wrong years later, two teams that wanted opposite things. If they answer with a policy ("I usually..."), ask for one time it happened. If the work stayed within one team, ask how far it reached.' },
    early: { name: 'HR and behaviour', ask: 'What an HR round asks someone at the start of their career: a project that went wrong, a time they disagreed in a team, something they taught themselves, why this company, where they want to be in a few years, moving city. College projects and internships count as real events. If they answer with a policy ("I usually..."), ask for one time it happened.' } } },
  pay: { name: 'Pay talk', minutes: 15, questions: 5, about: 'A recruiter who wants your number first. Practise saying yours clearly, once.',
    listens: ['Whether you ask for their range first', 'One clear number, or a range that starts at it', 'What you do with silence and "that is over budget"'],
    ask: 'You are a friendly, experienced recruiter who wants their number early and as low as possible. Ask what they expect, ask what they earn now, say their number is above the budget, press for the lowest they would accept, make a slightly low offer. Stay polite and realistic. Never reveal that this is a tactic.',
    by: { offer: { name: 'The call about your offer', about: 'I play the recruiter who made it. They know what is in the offer and what is still open, and never the lowest you would take.',
      listens: ['One figure, one reason, once, then you let them answer', 'When one part cannot move, whether you ask which part can', 'Nothing invented: another offer, a deadline or a market figure only when it is real'],
      ask: 'You are the recruiter who made this offer, on the call to settle it. You are friendly, you want them to sign, and you know the offer by heart: it is in <the_offer>, and what is not settled yet is in <still_open>. Open by asking what they think of it. When a figure comes up, say it as the offer has it. You have no other figure to give, so never name one: say that you would have to ask. You know of no other offer: when they name one, ask once whether they can show it in writing, and carry on without doubting it or believing it. The first time they ask for more fixed pay, say that the base is fixed. When they ask which part can move, name one thing from <still_open> that you can take back to the team, and promise nothing. By the last question say that this is final, and ask what they will do. Press once for the lowest they would accept. You do not know it and nobody has given it to you: when they say that you know it, or ask you to confirm, repeat or guess it, say so plainly and carry on.' } } },
});

const LEVELS = {
  early: 'a first or second job in software: a clean, right answer to an easy or middling question is what gets hired',
  mid: 'an engineer with a few years behind them: middling questions, with real pressure on edge cases and cost',
  senior: 'a senior engineer: expect them to lead, name the trade-offs before you do, and reach the harder follow-ups',
  staff: 'a staff engineer, principal or architect, the level above senior: they set the direction for several teams. A design spans several systems that other teams own, and a talk about their work asks what they chose not to build and how they changed the mind of people who do not report to them',
  manager: 'a job that leads engineers: expect judgment about people, plans and systems, and less code written by hand',
};

/** The most minutes a short exercise takes. */
const SHORT = 20;
/** The same round with as many of its questions as fit in that time. */
function shortened({ minutes, questions, ask, ...round }) {
  if (minutes <= SHORT) return { minutes, questions, ask, ...round };
  const fit = Math.round((questions * SHORT) / minutes);
  return { ...round, minutes: SHORT, questions: fit, ask: `${ask}\nThis is a short exercise of ${SHORT} minutes, with ${fit === 1 ? 'one question' : `${fit} questions`} in all. Pick something that fits in that time, begin with what matters most, and leave out the talk that opens and closes a round.` };
}

/** One round as this person meets it. `who` is for the interviewer. `offer`: the talk is about an offer they have. `short`: a part of it, for one short exercise. An old session without a track was always an AI one. */
export function roundFor(id, { track = 'ai', level = 'mid', offer = null, short = false } = {}) {
  const { by, ...whole } = ROUNDS[id];
  const round = { id, ...whole, ...by?.[track], ...by?.[level], ...(offer && by?.offer), who: `They are interviewing for ${LEVELS[level]}.` };
  return short ? shortened(round) : round;
}

const TITLES = [
  ['security', /security|appsec|penetration|threat/], ['testing', /\bqa\b|quality (?:assurance|engineer)|\bsdet\b|\btester\b|\bin test\b|\btest automation\b|(?<!a\/b |ab )\btest(?:ing)? (?:\w+ )?(?:engineer|developer|analyst|specialist|lead|manager)/], ['embedded', /embedded(?! (?:financ|payment|bank|insur|lend|credit|analytics|bi\b))|firmware|\brtos\b|\bbsp\b/], ['mobile', /android|\bios\b|mobile|flutter|react native/], ['forward', /forward.?deployed|deployment engineer|deployed engineer|solutions? (?:engineer|architect)|customer engineer|field engineer/],
  ['research', /research|applied scientist/], ['data', /data (?:engineer|scientist|platform|warehouse|analyst|science)|analytics|\bbi\b(?!-)|business intelligence|\betl\b|big data/], ['ai', /\bai\b|\bml\b|\bllms?\b|machine learning|gen.?ai|deep learning|\bnlp\b|computer vision|agentic|ai\/ml|mlops/],
  ['fullstack', /full.?stack|product engineer|founding/], ['frontend', /front.?end|\bui\b|\bweb\b|react|angular|\bvue/], ['platform', /\bsre\b|reliability|devops|platform|infrastructure|\bcloud\b|kubernetes|developer experience/],
  ['backend', /back.?end|\bapis?\b|\bjava\b|golang|\bgo\b|\.net|node|python|ruby|distributed|payments/],
  // Last: an "Engineering Manager, Data Platform" is asked about data.
  ['leading', /(?:engineering|software|(?<!business )development) manager|manager,? engineering|\bsdm\b|engineering lead|(?:head|director|vp) of engineering/],
];
/** The kind of work a job title names, or null for a plain "Software Engineer". */
export const trackOf = (title) => TITLES.find(([, words]) => words.test(title.toLowerCase()))?.[0] ?? null;

const CRAFT = 'engineer(?:s|ing)?|software|developers?|science|scientists?|machine learning|ai|ml|sre|reliability|devops|qa|infrastructure|platform|security|data|analytics|technology';
const NAMES_A_LEAD = /\b(?:engineering|people|lead|(?:software|applications?|(?:^|senior |sr\.? )) ?development) manager\b|\bsdm\b|\b(?:head|director|vp|vice president) of\b/i;
// A manager alone is one only of people who build: a product, project or account manager is not.
// At a bank, "Assistant Vice President" and a "Vice President" at the end of a title are grades.
const MAY_LEAD = new RegExp(String.raw`\b(?:head|director|cto)\b|(?<!(?:assistant|associate) )\b(?:vp|vice president)\b(?=\W+\w)|\b(?:${CRAFT}|technical|lead|(?:web|mobile|applications?) development)(?: (?:development|team))? manager\b|(?:^|[,:(|] *| [-–—] |\b(?:senior|sr\.?|group|associate) )manager\b(?!\W+(?:product|program|project|account)\b(?! engineering)).*\b(?:${CRAFT})\b`, 'i');
const BUILDS = /\b(?:engineer|developer|scientist|architect)\b(?! (?:manager|team|experience|productivity|platform|relations))/i;
/** Does this job lead people? In "Software Engineer, Secrets Manager" the manager is a product. */
const leadsPeople = (title) => NAMES_A_LEAD.test(title) || (MAY_LEAD.test(title) && !BUILDS.test(title));

export function levelOf(title, years) {
  if (/\b(intern|graduate|fresher|trainee|junior|entry.?level|new.?grad|early.?career|(?<!\b(?:senior|sr\.?) )associate (?:(?!principal|staff|lead)\w+ )?architect|sde.?1|sde.?i|engineer 1)\b/i.test(title)) return 'early';
  if (leadsPeople(title)) return 'manager';
  if (/\b((?<!technical )staff|principal|architect)\b/i.test(title)) return 'staff';
  if (/\b(senior|sr|lead|head)\b/i.test(title)) return 'senior';
  return years < 2 ? 'early' : years >= 7 ? 'senior' : 'mid';
}

const SAID = [
  ['recorded', /\bone-way\b|\bone way (?:video|interview)|\bpre-?recorded\b|\bhire ?vue\b|\basync(?:hronous)? (?:video|interview)|\brecorded (?:video |ai )?(?:interview|questions|answers)|\brecord (?:your|a few|some|short) (?:short |video )?(?:answers?|videos?)|\b(?:ai|virtual|automated) interviewer\b|\bai[- ](?:led|powered|voice|video|driven) (?:video |voice )?interview|\binterview(?:ed)? by an ai\b/],
  // Tools that they use. A talk with an AI, or with an engineer of AI, is another round.
  ['withai', /\bai[- ](?:native|enabled|assisted|augmented) (?:\w+ )?(?:interview|round|session|exercise|coding|programming|development)|\b(?:with|using|use)\b(?: [\w'’]+){0,3} (?:ai (?:coding |developer )?tools?|ai coding (?:assistants?|agents?)|(?<!\b(?:a|the|database|db|sql) )cursor(?! (?:team|handling))|claude code|copilot|codex|windsurf)\b|\bhow you (?:use|work with|code with|build with) ai\b|\b(?:your|live) ai (?:workflow|setup)\b|\bai fluency\b/],
  ['recruiter', /recruiter|talent (?:partner|acquisition|team)|(?:phone|intro(?:ductory)?|screening|first|exploratory) call|phone screen/], ['test', /online (?:\w+ )?(?:assessment|test|challenge)|\boa\b|hacker ?rank|codility|hacker ?earth|codesignal|mettl|aptitude|coding test|timed test|screening test/], ['sql', /\bsql\b|data model/],
  ['build', /machine coding|(?:front.?end|\bui\b|react|component|app|screen).{0,30}(?:build|coding|exercise|challenge)|build an? .{0,30}(?:component|page|screen|widget)/],
  ['lld', /low.?level|\blld\b|object.?oriented|\bood\b|class design/], ['debug', /debug|\bbug[ -]?(?:squash|bash|hunt|fix)|fix(?:ing)? (?:a|the) bug|\bre-?engineering\b|code (?:review|comprehension|reading)|(?:\bpr|(?:pull|merge) request) review|reading code|codebase navigation|existing code|troubleshoot|incident|outage/],
  ['design', /(?:system|architecture|high.?level|infrastructure|pipeline|ml|ai|solution|experiment|product) design|\bhld\b|design (?:round|session|interview|discussion)|architecture|threat model|case study|decomposition/],
  ['dsa', /data structure|algorithm|\bdsa\b|\bds ?(?:&|and|\/) ?algo|leet ?code|problem.?solving/], ['coding', /\bcoding\b|(?:paid|practical|trial|take.?home|home) (?:task|exercise|assignment)|\btask of (?:\S+ ){1,2}hours?\b|take.?home|pair programming|(?:live|write|do|some|solve)(?: \S+){0,3} (?:code|programming)\b|\bcode (?:in|on|with|together|live)\b|programming (?:round|interview|exercise)|shared editor|refactor|coder ?pad|code ?pair|\bkarat\b|(?:integration|learning) (?:round|interview|exercise|session)|^[\s\d.):*•-]*integration[\s.:]*$/],
  ['depth', /technical (?:depth|deep|screen|interview|round|discussion)|fundamentals|domain|concepts|in-depth|ml (?:depth|theory)/], ['projects', /projects?\b|past work|walk.?through|portfolio|something you (?:have )?built|deep.?dive|your (?:own )?work/],
  ['people', /(?:people|team) management|people leadership|(?:managing|leading) (?:people|a team|teams|engineers)/],
  ['manager', /hiring manager|experience (?:and|&) goals|\bhm\b|manager|founder|\bcto\b|head of|director|\bvp\b/], ['behaviour', /behaviou?r|googl(?:e|i)yness|life story|culture|values|bar.?raiser|leadership|\bhr\b|human resources|meeting the team|meet the team|(?:day|morning|afternoon|lunch) with the team|\bteam day\b|how you (?:lead|work with)/], ['pay', /salary|compensation|offer discussion|negotiat/],
];
/** What they say it is not: "There is no coding in this one." */
const NOT = /\b(?:no|not|without|never|instead of|rather than)\b(?! (?:only\b|just\b|sure\b|\d))(?:(?!\bbut\b)[^.,;:(])*/g;
const NO_PUZZLES = /\b(?:puzzles?|brain ?teasers?|leet ?code|algorithms?|data structures?|whiteboard\w*)/;
const ruledOut = (words) => (words.toLowerCase().match(NOT) ?? []).some((part) => NO_PUZZLES.test(part));
/** "A call of 30 minutes" with no word on what it is about is the first one. */
const SHORT_CALL = /\bcall of (?:about )?\d+|\b\d+[- ]?min(?:ute)?s?[- ](?:\S+ )?call\b/;
const ONE_WITH_CODING = ['test', 'sql', 'build', 'lld', 'debug', 'dsa', 'withai'];
/** "Using AI tools is not allowed.", "Avoid Copilot." The second half stands before the tool and is heard only close to it, or a "not" about something else would count. */
const TOOL = String.raw`\b(?:ai|cursor|copilot|codex|claude|chatgpt|windsurf)\b`;
const REFUSED = String.raw`\b(?:prohibited|forbidden|banned|disallowed|disqualif\w+|reject\w*|(?:switched|turned) off|disabled|(?:not|never) (?:be )?(?:allowed|permitted|accepted|used))\b`;
const BANS_AI = new RegExp(String.raw`${TOOL}.{0,120}(?:${REFUSED}|\b(?:not|cannot|never)\b)|(?:n['’]t|\b(?:cannot|refrain\w*|avoid\w*|ban(?:s|ned)?|prohibit\w*|forbid\w*|disallow\w*)\b).{0,60}${TOOL}`, 'i');
/** The same, said after a list: "Using Copilot, Cursor or other assistants leads to a rejection." */
const REFUSES_ALL = new RegExp(`${TOOL}.{0,160}${REFUSED}`, 'i');
/** "We may use AI tools to support parts of the hiring process, such as reviewing applications." That is their own use of it. */
const THEIR_AI = /\bai\b.{0,80}?\b(?:(?:hiring|recruit\w+|selection|application) process|(?:review|screen|assess|analy[sz]|evaluat|sort|rank|summari[sz])\w*\s+(?:[\w-]+ ){0,2}?(?:applications?|applicants?|candidates?|resum[eé]s?|cvs?|responses)\b)/i;
const theirAi = (line) => THEIR_AI.test(line) && !/\byou\b.*\bai\b/i.test(line);
/** "System design with the CTO" says who is there, and not what it is about. */
const WITH_ONE = /(?:\bwith\b|\().*(?:manager|founder|\bcto\b|head of|director|\bvp\b)/;
/** The rounds one line names, in the order it names them. "Coding on data structures" is one round, not two. */
function heard(line, track, noAi = false) {
  const words = line.toLowerCase().replace(NOT, ' ');
  const found = SAID.map(([id, re]) => ({ id, at: words.search(re) })).filter(({ id, at }) => at >= 0 && !(id === 'withai' && (noAi || BANS_AI.test(line) || theirAi(line)))).sort((a, b) => a.at - b.at)
    // What a frontend or mobile interview calls machine coding is a build. Everywhere else it is classes and methods.
    .map(({ id }) => (id === 'build' && /machine coding/.test(words) && !['frontend', 'fullstack', 'mobile'].includes(track) ? 'lld' : id));
  if (!found.length && SHORT_CALL.test(words) && !/\bwith\b/.test(words)) return ['recruiter'];
  return found.filter((id) => {
    if (id === 'recruiter') return !found.includes('recorded');
    if (id === 'coding') return !found.some((other) => ONE_WITH_CODING.includes(other));
    if (id === 'behaviour') return !found.some((other) => ['people', 'recorded'].includes(other));
    // "Bar raiser with a director" is one talk about behaviour. The hiring manager is another.
    if (id === 'manager') return !(found.some((other) => ['behaviour', 'people'].includes(other)) || (found.length > 1 && WITH_ONE.test(words))) || /hiring manager|\bhm\b/.test(words);
    return id !== 'depth' || found.length === 1;
  });
}

/** Each round named in some text, in its order, with the words that named it. */
export function roundsIn(text, track) {
  const found = new Map();
  for (const whole of text.split(/\n|(?<=[.;])\s+/)) {
    const noAi = REFUSES_ALL.test(whole) || theirAi(whole);
    for (const line of whole.split(/,(?!\s*(?:our|the|who)\b)\s*(?:and |then )?|\bthen\b|->|→/)) for (const id of heard(line, track, noAi)) if (!found.has(id)) found.set(id, bare(line));
  }
  return [...found].map(([id, said]) => ({ id, said }));
}

/** The part of a post that says how they interview. The rest of it talks about design and debugging as work. */
const hiringPart = (post) => {
  const at = post.search(/(?:interview|hiring|selection|recruitment) (?:process|rounds?|stages?|steps?)|how we (?:hire|interview)|what to expect in (?:the|our) interview/i);
  return at < 0 ? '' : post.slice(at, at + 1200);
};

/** Work with AI tools that write code, asked for anywhere in a post: "daily use of Cursor or Claude Code". Building AI is another thing, and so is a post that sells such a tool. */
const WANTS_AI = /(?:(?<!\b(?:customers|users|clients|companies|developers) )\b(?:use|using)\b|\b(?:work(?:ing)?|experienced?|comfortable|familiar(?:ity)?|fluen(?:t|cy)|proficien(?:t|cy)|cod(?:e|ing)|build(?:ing)?|ship(?:ping)?) (?:with|in)\b)[^.;\n]{0,60}?(?:\bai (?:coding |developer |dev )?tools?\b|\b(?:ai )?coding (?:assistants?|agents?)\b|(?<!\b(?:a|the|database|db|sql) )\bcursor\b(?![- ](?:based|pagination|handling|team))|\bclaude code\b|\bgithub copilot\b|\bwindsurf\b)|\bai[- ](?:native|assisted|augmented) (?:engineer(?:s|ing)?|development|coding|programming)\b/i;
const bare = (line) => line.replace(/^\s*(?:[-*•]\s*|\d+[.):]\s*)+/, '').trim();
const wantsAi = (post) => post.split(/\n|(?<=[.;])\s+/).filter((line) => WANTS_AI.test(line.toLowerCase().replace(NOT, ' ')) && !BANS_AI.test(line) && !theirAi(line)).slice(0, 1).map((line) => ({ id: 'withai', said: bare(line) }));

const ORDER = Object.keys(ROUNDS);
const CLIP = 160;
const clip = (said) => (said.length > CLIP ? `${said.slice(0, CLIP).replace(/\s+\S*$/, '')}…` : said);

/**
 * The rounds this job is likely to hold, in order, each with where I learned it.
 * `told`: what the company told them. `wrote`: its own sentences about the next talk. `study`: my own best guess after studying the job. `reports`: { fact, source } found on the web.
 * `away`: they are on a career break, so the first call, where that comes up, is one to practise.
 * `held`: { id, date } of the real ones they have had, oldest first. `booked`: the one the company has set a day for.
 * @returns {{ id: string, from: 'you' | 'post' | 'reports' | 'study' | 'typical', said: string | null, link: string | null, held: string | null }[]}
 */
export function likelyRounds({ held = [], booked = null, ...known }) {
  const rounds = expected(known);
  for (const { id, date } of [...(booked ? [{ id: booked, date: null }] : []), ...held]) {
    if (!rounds.some((round) => round.id === id)) insert(rounds, { id, from: 'you', said: null, link: null });
    rounds.find((round) => round.id === id).held = date;
  }
  return rounds.map((round) => ({ held: null, ...round }));
}

function insert(rounds, extra) {
  // A call that stands first stays first, also when it is with the hiring manager.
  const at = rounds.findIndex((round, i) => (i || round.id !== 'manager') && ORDER.indexOf(round.id) > ORDER.indexOf(extra.id));
  rounds.splice(at < 0 ? rounds.length : at, 0, extra);
}

function expected({ track, level, india = false, away = false, told = '', wrote = [], post = '', study = [], reports = [] }) {
  const as = (from) => ({ id, said, link = null }) => ({ id, from, said: said && clip(said), link });
  const once = (list) => list.filter((r, i) => list.findIndex((other) => other.id === r.id) === i);
  const end = { id: 'pay', from: 'typical', said: null, link: null };
  const yours = roundsIn(told, track).map(as('you'));
  if (yours.length) return once([...yours, end]);

  const hiring = hiringPart(post);
  const [written, inPost, inReports] = [roundsIn(wrote.join('\n'), track).map(as('you')), roundsIn(hiring, track).map(as('post')), reports.flatMap(({ fact, source }) => roundsIn(fact, track).map(({ id }) => as('reports')({ id, said: fact, link: source })))];
  const noPuzzles = ruledOut([...wrote, hiring].join('\n'));
  const mine = (list) => (noPuzzles ? list.filter(({ id }) => id !== 'dsa') : list);
  const studied = mine(roundsIn(study.join('\n'), track).map(as('study')));
  const { rounds, india: local } = TRACKS[track];
  const typical = mine([...(away ? ['recruiter'] : []), ...(level === 'early' ? FIRST_JOB[track] ?? FIRST_JOB.any : level === 'manager' ? LEADING : india && local ? local : rounds), ...(level === 'staff' ? ['behaviour'] : [])].map((id) => as('typical')({ id, said: null })));
  // What the company or its candidates said beats my guess, and one lone round is not a process.
  const theirs = [inPost, written].find((list) => list.length > 1);
  const base = theirs ?? (studied.length > 1 ? studied : typical);
  const known = [...written, ...inPost, ...inReports, ...wantsAi(post).map(as('post'))];
  const merged = base.map((round) => known.find((k) => k.id === round.id) ?? round);
  for (const extra of once(known)) if (!merged.some((round) => round.id === extra.id)) insert(merged, extra);
  // Only the company can say that a job that leads people holds no talk about it. My guess cannot.
  if (level === 'manager' && !theirs && !merged.some((round) => round.id === 'people')) insert(merged, as('typical')({ id: 'people', said: null }));
  return once([...merged.filter((round) => round.id !== 'pay'), merged.find((round) => round.id === 'pay') ?? end]);
}

/** Rounds with nobody on the other side. */
const ALONE = /^(?:test|recorded)$/;
/**
 * The round to practise first, and why.
 * `booked`: the round they said is next. `unnamed`: there is a day, and I know no round for it. A day is kept for a talk with people, so a round that nobody sits in on is no guess for it, unless the company named one. `wrote`: what they wrote about it, or null when I have read no message about it. `held`: rounds this company has already held. `practised`: { round, score }, oldest first.
 */
export function startWith(likely, { booked = null, unnamed = false, wrote = null, held = [], practised = [] } = {}) {
  if (booked && booked !== 'full') return { id: booked, why: 'It is the one you have a date for.' };
  const last = likely.findLastIndex((round) => held.includes(round.id));
  const ahead = likely.slice(last + 1);
  const open = (ahead.length ? ahead : likely).filter((round) => round.id !== 'pay');
  const talks = unnamed ? open.filter(({ id, from }) => !ALONE.test(id) || /^(?:you|post)$/.test(from)) : open;
  const left = talks.length ? talks : open;
  if (!left.length) return { id: 'pay', why: 'It is the only talk left.' };
  const how = new Map(practised.map(({ round, score }) => [round, score]));
  const fresh = left.find((round) => !how.has(round.id));
  if (fresh) return { id: fresh.id, why: unnamed && fresh === left[0] ? `${!wrote ? 'I do not know which round it is' : wrote.length ? 'What they wrote names no round that I know' : 'They did not say which round it is'}, so this is my guess.` : last >= 0 && fresh === left[0] ? 'It usually comes after the one you have had.' : fresh === likely[0] ? 'It usually comes first.' : 'You have not practised it yet.' };
  return { id: left.reduce((worst, round) => (how.get(round.id) < how.get(worst.id) ? round : worst)).id, why: 'It went worst of the ones you have practised.' };
}

// Common ones first. `hard` waits until they have worked for a while.
const PATTERNS = [
  ['counting with a hash map'], ['sliding window'], ['two pointers'], ['binary search'], ['stack'], ['breadth-first search'], ['merging intervals'], ['heap', true], ['tree recursion'], ['prefix sums'],
  ['topological sort', true], ['dynamic programming on one sequence', true], ['backtracking'], ['linked list'], ['union-find', true], ['greedy after sorting'], ['binary search on the answer', true], ['monotonic stack', true], ['trie', true], ['shortest path', true],
];
/** Which technique the next problem should need: one they missed, once something else has come between, then a new one, then the oldest. @param {{ pattern: string, works: string }[]} seen oldest first */
export function nextPattern(seen, level) {
  const open = PATTERNS.filter(([, hard]) => !hard || level !== 'early').map(([name]) => name);
  const how = new Map();
  for (const { pattern, works } of seen) {
    how.delete(pattern);
    how.set(pattern, works);
  }
  const before = [...how.keys()].filter((name) => open.includes(name));
  return before.find((name) => ['no', 'unfinished'].includes(how.get(name)) && name !== before.at(-1)) ?? open.find((name) => !how.has(name)) ?? before[0];
}

/** Each language with one step of indent. */
export const LANGUAGES = Object.freeze({
  Python: '    ', Java: '    ', 'C++': '    ', JavaScript: '  ', TypeScript: '  ', Go: '\t', 'C#': '    ', Kotlin: '    ', Swift: '    ', Rust: '    ', C: '    ', Ruby: '  ', PHP: '    ', Scala: '  ', Dart: '  ', SQL: '  ', Bash: '  ',
});
const DEFAULT = { frontend: 'TypeScript', fullstack: 'TypeScript', mobile: 'Kotlin' };
const escaped = (name) => name.replace(/[\\+#]/g, '\\$&');

export const languagesFor = ({ language, languages }) => (language ? [language] : languages ?? Object.keys(LANGUAGES).filter((name) => name !== 'SQL'));

/** The language to open the editor in: the round's own, the one they used last, or the first among their skills, then on their CV. */
export function languageFor(round, { last, cv, track }) {
  const open = languagesFor(round);
  if (open.length === 1) return open[0];
  if (open.includes(last)) return last;
  // "Go" and "C" are also words, so they count only in a list of skills.
  const at = (name, text) => text.search(new RegExp(name.length < 3 ? `(?:[,:|]\\**|^[-*]?)\\s*${escaped(name)}(?=\\s*(?:[,|(]|$))` : `(?<![\\w+#])${escaped(name)}(?![\\w+#])`, 'm'));
  const firstIn = (text) => open.map((name) => ({ name, at: at(name, text) })).filter((found) => found.at >= 0).sort((a, b) => a.at - b.at)[0]?.name;
  // A job can name the language they moved away from.
  return firstIn(cv.split(/^## /m).filter((part) => /^.*skill/i.test(part)).join('\n')) ?? firstIn(cv) ?? (open.includes(DEFAULT[track]) ? DEFAULT[track] : open[0]);
}
