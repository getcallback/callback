/**
 * Nobody works alone: what the person says in one place reaches every step that speaks for them or judges a job for them,
 * and no step that searches the web hears anything about them.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { standIn } from './stand-in.mjs';

const root = mkdtempSync(path.join(os.tmpdir(), 'callback-connected-'));
process.env.CALLBACK_ROOT = root;
test.after(() => rmSync(root, { recursive: true, force: true }));

/** One new fact for each place where a person can tell something. */
const SAID = {
  'an answer on Today': 'cut the nightly rebuild from 95 minutes to 17',
  'an answer on a form': 'ran the pager rota for 6 services at Larkspur',
  'a story they kept': 'moved every tenant off the old cluster',
  'their notes': 'taught 23 colleagues to write test sets',
};

/** A form asked for more than a word, and the interviewer may have read it. */
const LONG_ANSWER = 'I would move the slowest report first, because everyone waits for it. Then I would ask the two people who use it most what they do with the numbers, take out what nobody reads, and only after that make the rest of it faster.';

/** A line they said is not true: every writer hears that, and no check takes it as proof. */
const DENIED = 'Led 31 engineers at Quillstack.';

async function filled() {
  const { makeDemo } = await import('../../agent/demo.mjs');
  await makeDemo(root, { pdfs: false });
  const { saveKit, loadKit } = await import('../../agent/kits.mjs');
  const { loadApplications } = await import('../../agent/applications.mjs');
  writeFileSync(path.join(root, 'data', 'questions.json'), JSON.stringify({ one: { q: { kind: 'result', what: 'What changed because of it?' }, answer: { words: `I ${SAID['an answer on Today']}.` } }, two: { q: { kind: 'line', what: 'Is this true of you?', quote: DENIED }, answer: { value: 'no', say: 'No, take it out' } } }));
  const rows = loadApplications(root);
  const withLetter = rows.find(({ n }) => loadKit(n, root)?.letter);
  const kit = loadKit(withLetter.n, root);
  saveKit(withLetter.n, { answers: [...kit.answers, { question: 'Tell us about on-call work', answer: `I ${SAID['an answer on a form']}.`, needs_you: true, from_you: true }] }, root);
  mkdirSync(path.join(root, 'interview-prep'), { recursive: true });
  writeFileSync(path.join(root, 'interview-prep', 'story-bank.md'), `# Stories\n\n### [Delivery] The old cluster\n**Source:** Practice: system design\n**Provenance:** user-stated 2026-12-01\n**S (Situation):** The old cluster was at its end.\n**T (Task):** Empty it.\n**A (Action):** I ${SAID['a story they kept']}.\n**R (Result):** It was switched off. That saved 73 hours a month.\n**Reflection:** Yours to add.\n**Best for questions about:** ownership\n`);
  writeFileSync(path.join(root, 'article-digest.md'), `# Proof\n\n- Asked: "What are you proud of?" Said by them: I ${SAID['their notes']}.\n`);
  return { rows, n: withLetter.n, kit: loadKit(withLetter.n, root) };
}

test('one new fact reaches every step that needs it, and never a web search', async (t) => {
  const claude = standIn(t);
  const { rows, n, kit } = await filled();
  const { loadPost } = await import('../../agent/job-reads.mjs');
  const { loadJobs } = await import('../../agent/jobs.mjs');
  const { loadKit, saveKit } = await import('../../agent/kits.mjs');
  const interview = await import('../../agent/interview.mjs');
  const ai = await import('../../agent/interview-ai.mjs');
  const post = loadPost(kit.job_id, root) ?? 'Build assistants.';
  const job = loadJobs(root, { years: 5 }).find(({ id }) => id === kit.job_id);
  const about = { job, post, evaluation: kit.evaluation, research: kit.research };
  const tested = rows.find((row) => loadKit(row.n, root)?.test);
  const practice = (round) => interview.startPractice({ round, n }, root);
  const steps = {
    'the study of a job': async () => (await import('../../agent/evaluate.mjs')).evaluateJob?.({ job, post, research: kit.research }),
    'the CV': async () => (await import('../../agent/cv.mjs')).writeCv({ number: '900', ...about }),
    'the letter': async () => (await import('../../agent/application.mjs')).writeApplication({ ...about }),
    'answers on a form': async () => (await import('../../agent/application.mjs')).writeAnswers({ kit, post, questions: [{ question: 'Why us?', options: [] }] }),
    'a message': async () => (await import('../../agent/message.mjs')).writeMessage({ job, post, purpose: 'intro', channel: 'Email' }),
    'a note to someone they know': async () => (await import('../../agent/ask.mjs')).writeAsk({ company: 'Quillstack', name: 'Noor Ashby', how: 'We worked on search together in 2021.' }, root),
    'a job that is not posted': async () => (await import('../../agent/pitch.mjs')).writePitch({ company: { name: 'Fernbank', what: 'Water maps', signals: [], people: [] }, research: kit.research, root }),
    'the plan for a test': async () => (await import('../../agent/test-task.mjs')).planTest({ n: tested.n, kit: loadKit(tested.n, root), root }),
    'the coach after an answer': async () => { const { id } = await practice('manager'); await interview.change(id, (s) => ({ turns: [interview.freshTurn({ question: 'What was hard?', tests: 'depth', follow_up: false })], wants_next: false }), root); await interview.saveAnswer(id, { text: 'The old cluster was hard to empty.' }, root); return ai.judgeAnswer(id, root); },
    'the first days': async () => { saveKit(n, { offer: { promised: [{ state: 'open', promise: 'A budget for books' }] } }, root); return (await import('../../agent/settle.mjs')).planFirstDays(n, { root }).finally(() => saveKit(n, { offer: null }, root)); },
    'other job titles': async () => (await import('../../agent/grow.mjs')).suggestTitles(['AI engineer'], root),
  };
  const elsewhere = rows.map((row) => loadKit(row.n, root)).filter((other) => other?.letter && other.company !== kit.company).map((other) => other.letter.split('\n')[0]);
  assert.ok(elsewhere.length);
  for (const [step, run] of Object.entries(steps)) {
    claude.now('refuses');
    await run().catch((err) => assert.match(err.message, /safety checks/, step)); // an interview keeps the reason in its session
    const [told] = claude.told();
    assert.ok(told, `${step} asked nothing`);
    assert.equal(told.web, false, step);
    for (const [place, words] of Object.entries(SAID)) assert.ok(`${told.system}\n${told.prompt}`.includes(words), `${step} does not know ${place}`);
    assert.ok(`${told.system}\n${told.prompt}`.includes(`Not true of them: "${DENIED}"`), `${step} does not know what they said is not true`);
    assert.ok(!`${told.system}\n${told.prompt}`.includes('73 hours'), `${step} was told a number nobody has confirmed`);
    // Another company never reads that letter, and a writer who sees it says a good fact in worse words the second time.
    if (/letter|form/.test(step)) assert.ok(!elsewhere.some((letter) => told.prompt.includes(letter)), `${step} was shown a letter to another company`);
  }

  // An interviewer has the page and the letter of this job in front of them, and what its first reader doubted. The letter is written beside that page.
  const page = JSON.parse(readFileSync(path.join(root, 'data', 'cv-approved.json'), 'utf8'));
  page.experience[0].bullets[0] = 'Built the tide table for harbour pilots.';
  writeFileSync(path.join(root, 'data', 'page.json'), JSON.stringify(page));
  saveKit(n, (now) => ({ answers: [...now.answers, { question: 'What would you do first?', answer: LONG_ANSWER }], cv: { json: 'data/page.json', review: { first_question: 'Who used the tide table?', doubts: [{ doubt: 'No scale is given for it.', needs_fact: true }] } } }), root);
  claude.now('refuses');
  await ai.thinkOfQuestion((await practice('manager')).id, root);
  const [asked] = claude.told();
  for (const words of [LONG_ANSWER, 'Built the tide table for harbour pilots.', 'Who used the tide table?', 'No scale is given for it.', kit.letter.split('\n')[0]]) assert.ok(asked.system.includes(words), `the interviewer does not have "${words}"`);
  claude.now('refuses');
  await assert.rejects((await import('../../agent/application.mjs')).writeAnswers({ kit: loadKit(n, root), post, questions: [{ question: 'Why us?', options: [] }] }), /safety checks/);
  assert.ok(claude.told()[0].prompt.includes('Built the tide table for harbour pilots.'), 'form answers are written beside the page');

  // What they say is not true leaves the letter with the CV, and the CV is only saved once both are right.
  const { letterWithout } = await import('../../agent/tasks.mjs');
  const mine = { question: 'Tell us about on-call work', answer: 'I typed this myself.', needs_you: true, from_you: true };
  const was = loadKit(n, root);
  const before = saveKit(n, { letter: `I built the search.\n\n${DENIED}`, letter_before: { letter: DENIED }, answers: [mine] }, root);
  const denied = () => letterWithout([{ line: DENIED, instead: null }], { ...before, n, job, post }, () => {});
  claude.now('refuses');
  await assert.rejects(denied(), /safety checks/);
  const [{ prompt }] = claude.told();
  assert.ok(prompt.includes(`They say this line is not true: "${DENIED}"`) && prompt.includes('Everything else stays word for word.'));
  const asks = prompt.match(/<questions>\n([\s\S]*?)\n<\/questions>/)[1].split('\n').filter((line) => /^\d+\./.test(line)).length;
  const wrote = (letter) => ({ letter, answers: Array.from({ length: asks }, () => ({ question: 'x', answer: '', needs_you: true })), left_out: [] });
  claude.now('answers', [wrote(before.letter), wrote('I built the search.')]);
  await denied();
  const { letter, letter_before: older, answers } = loadKit(n, root);
  assert.deepEqual([claude.told().length, letter, older], [2, 'I built the search.', undefined], 'a letter that still says it is sent back, and the old one does not come back');
  assert.ok(answers.some((a) => a.answer === mine.answer), 'what they typed stays');
  saveKit(n, { letter: was.letter, answers: was.answers }, root);

  const { knownOf, theirWords } = await import('../../agent/told.mjs');
  const proof = theirWords(knownOf(root));
  for (const words of Object.values(SAID)) assert.ok(proof.includes(words), `"${words}" is no proof`);
  assert.ok(!proof.includes(DENIED), 'a line they called untrue proves nothing');

  const web = {
    'a company': async () => (await import('../../agent/research.mjs')).researchCompany({ company: 'Fernbank' }, { root, again: true }),
    'what a job pays': async () => (await import('../../agent/pay-range.mjs')).findPay(kit, { root, post, fetchPage: async () => { throw new Error('none'); }, listBoard: async () => [] }),
    'courses': async () => (await import('../../agent/grow.mjs')).findCourses(['Kubernetes']),
  };
  const theirs = [...Object.values(SAID), DENIED, 'Tara Quill', 'tara@example.com', ...readFileSync(path.join(root, 'cv.md'), 'utf8').match(/^- .{40}/gm)];
  for (const [step, run] of Object.entries(web)) {
    claude.now('refuses');
    await run().catch(() => {});
    const asked = claude.told();
    assert.ok(asked.length && asked.every((told) => told.web), step);
    for (const told of asked) for (const words of theirs) assert.ok(!`${told.system}\n${told.prompt}`.includes(words), `${step} hears "${words}"`);
  }
});
