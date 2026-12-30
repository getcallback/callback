import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { tooManyYears } from '../../agent/grow.mjs';
import { savePost, saveRead } from '../../agent/job-reads.mjs';
import { loadJobs } from '../../agent/jobs.mjs';
import { writeWhole } from '../../agent/kits.mjs';
import { readPost } from '../../agent/read-jobs.mjs';
import { nobodyHas, noteOn, possible } from '../../agent/too-new.mjs';

const TODAY = '2026-12-31';
const found = (text, today = TODAY) => nobodyHas(text, today).map(({ tool, years }) => `${years} ${tool}`);

test('each tool has the month that its own makers give', () => {
  // langchain.com/blog/three-years-langchain. llamaindex.ai/blog/llamaindex-turns-1-f69dcdd45fe3 (as GPT Index). openai.com/index/chatgpt, and its article on Wikipedia for the day, 30 November. vllm.ai/blog/2023-06-20-vllm.
  // langchain.com/blog/langgraph (17 January). anthropic.com/news/model-context-protocol (25 November). github.blog/2021-06-29-introducing-github-copilot-ai-pair-programmer. anthropic.com/news/claude-3-7-sonnet (Claude Code, 24 February).
  const out = { 'GitHub Copilot': 'June 2021', LangChain: 'October 2022', LlamaIndex: 'November 2022', ChatGPT: 'November 2022', vLLM: 'June 2023', LangGraph: 'January 2024', 'the Model Context Protocol': 'November 2024', 'Claude Code': 'February 2025' };
  assert.deepEqual(Object.fromEntries(Object.keys(out).map((tool) => [tool, nobodyHas(`9 years of ${tool}`, TODAY)[0].since])), out);
});

test('years count as too many only when the tool is younger than that, and only when they are asked of that tool', () => {
  assert.deepEqual([found('5+ years of LangChain', '2027-10-01'), found('5+ years of LangChain', '2027-09-30')], [[], ['5 LangChain']], 'five years after it came out somebody can have them');
  for (const asks of ['5+ years of hands-on experience with LangChain.', 'At least five years working with LangChain', '5-7 yrs LangChain', '- LangChain: 5+ years', '- LangChain experience (5+ years)', '5 years’ experience in LangChain, and Python']) assert.deepEqual(found(asks), ['5 LangChain'], asks);
  for (const asks of ['4 years of LangChain', '5+ years of Python and LangChain', '5+ years of LangChain or similar', '5 years with LangChain/Haystack', '5+ years with tools such as LangChain', 'Python, LangChain (5+ years)', 'LangChain - 5 years of Python as well', '5 years of building LLM applications in production', 'We were founded 5 years ago. LangChain is a plus.', '5 years of MCP certification']) assert.deepEqual(found(asks), [], asks);
  assert.deepEqual(found('6 years of ChatGPT. 5 years with LangChain, then 7+ years of LangChain'), ['5 LangChain', '6 ChatGPT']);
});

test('a gap goes when it is only about such years, and stays when it holds anything else', () => {
  assert.deepEqual(possible(['15+ years of LangChain, and you have 2', 'At least 15 years of LangChain', '15+ years of LangChain and leading a team', '15+ years of Python', 'LangChain']), ['15+ years of LangChain and leading a team', '15+ years of Python', 'LangChain']);
});

/** So many that no year in which these tests run can have them. */
const POST = 'Skylark Robotics hires an engineer. You need 15+ years of LangChain, and Kafka.';
const READ = { summary: 'You would build agents.', top_reason: 'You built agents.', top_worry: 'It is far.', must_have: [], missing: ['Kafka'], dealbreakers: [], fit: { work: 4, skills: 4, level: 4, place: 4, company: 4 }, min_years: 15, no_real_opening: null, asks_for_money: null, off_platform_contact: null, aimed_at_ai: null, scam_sign: null, other_employer: null };

test('whoever reads such a post is told, and years that nobody has are not the years it asks for', async () => {
  const asked = [];
  const years = async (post) => (await readPost({ company: 'Skylark Robotics', title: 'Engineer' }, post, { country: 'India', system: '', notes: '', ask: async ({ prompt }) => { asked.push(prompt); return structuredClone(READ); } })).read.min_years;
  assert.deepEqual([await years(POST), await years(`${POST} And 15+ years of Python.`), await years('You need 15+ years of Python.')], [null, 15, 15]);
  assert.deepEqual(asked.map((prompt) => prompt.includes('Nobody can have 15 years of LangChain: it came out in October 2022.')), [true, true, false]);
  assert.equal(noteOn('You need 15+ years of Python.'), '', 'any other post is read as before');
});

test('an old reading loses that gap too, and the page says why. A tool they never named stays missing by its name', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'too-new-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['config', 'data']) mkdirSync(path.join(root, dir));
  writeWhole(path.join(root, 'config/profile.yml'), JSON.stringify({ candidate: { full_name: 'Ana Sample' } }));
  const cv = (line) => writeWhole(path.join(root, 'cv.md'), `# CV -- Ana Sample\n\n## Work Experience\n\n### Alder -- Pune\n**Engineer** | 2020 - Present\n\n- ${line}\n`);
  savePost('a', POST, root);
  saveRead({ id: 'a', url: 'https://jobs.example.com/a', company: 'Skylark Robotics', title: 'Engineer', state: 'read', at: '2026-12-30T10:00:00Z', score: 4, read: { ...READ, missing: ['15+ years of LangChain, and you have 1', 'Kafka'] } }, root);
  assert.deepEqual(loadJobs(root).map(({ read }) => read.missing), [['Kafka']]);
  cv('Built an assistant with LangChain for the claims team');
  const line = 'They ask for 15 years of LangChain. It came out in October 2022, so nobody has that.';
  assert.deepEqual(tooManyYears(POST, ['Kafka'], root), { says: [`${line} Say what you have built with it.`], missing: ['Kafka'] });
  cv('Built an assistant for the claims team');
  assert.deepEqual(tooManyYears(POST, ['Kafka'], root), { says: [line], missing: ['Kafka', 'LangChain'] });
  assert.deepEqual(tooManyYears('You need Kafka.', ['Kafka'], root), { says: [], missing: ['Kafka'] });
});
