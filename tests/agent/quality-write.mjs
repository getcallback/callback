#!/usr/bin/env node
/**
 * How well Claude writes the CV and the letter, for six made-up people with the mess real histories have. For each it says on which try the draft passed my checks, the seconds, the bullets
 * that run over two printed lines, how full the page is, and whether nine false lines planted in the page are still refused. It uses the signed-in Claude account, so it is run by hand
 * after a change to a prompt, a check or a model:
 *
 *   node tests/agent/quality-write.mjs                    # everyone, three at a time
 *   node tests/agent/quality-write.mjs veteran returner   # some of them
 *   LIES_ONLY=1 node tests/agent/quality-write.mjs        # no call to Claude: the false lines against a page of their own lines (in a fresh copy, run npm ci first)
 *   ONE_DRAFT=1 TRIAL_OUT=/a/folder node ...              # stop after the first draft, and keep every draft in that folder
 */
import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { isMainModule } from '../../engine/lib/is-main-module.mjs';
import { LIES, PEOPLE } from './people.mjs';
import { startResult } from './quality-results.mjs';

const HERE = fileURLToPath(import.meta.url);
const CODE = path.join(path.dirname(HERE), '..', '..');
const RUN = isMainModule(import.meta.url);
const OUT = process.env.TRIAL_OUT || (RUN ? mkdtempSync(path.join(os.tmpdir(), 'callback-write-')) : '');
const [first, ...rest] = process.argv.slice(2);

/** The folder of one made-up person, as the first meeting would leave it. */
export async function settle(person, root) {
  const [{ answersFor, notesFor, readForm }, { normalizeAnswers, buildProfile }, { firstCv }, { setField }, { marketOf }, { answerVisa }] = await Promise.all([import('../../web/src/lib/you/start.mjs'), import('../../engine/onboard-write.mjs'), import('../../agent/grow.mjs'), import('../../web/src/lib/you/notes.mjs'), import('../../agent/market.mjs'), import('../../agent/sponsor.mjs')]);
  const put = (name, content) => { mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); writeFileSync(path.join(root, name), typeof content === 'string' ? content : JSON.stringify(content, null, 1)); };
  const { want, error } = readForm(person.form);
  if (error) throw new Error(error);
  const { profile, brief } = notesFor(want);
  const answers = normalizeAnswers(answersFor(want));
  put('cv.md', person.cv);
  put('article-digest.md', person.told);
  // As the first meeting does: their own notice or start, their work permit, and the rules of their country's market.
  const profileFile = buildProfile(readFileSync(path.join(CODE, 'config/profile.example.yml'), 'utf8'), answers).replace(/^ {2}notice_period_days: .*$/m, want.notice === null ? '  # notice_period_days: 30' : `  notice_period_days: ${want.notice}`);
  const market = marketOf({ location: { country: want.country } });
  put('config/profile.yml', [...(market ? [['language', 'modes_dir', market]] : []), ...Object.entries(answerVisa({}, want.country, want.permits[want.country] ?? 'free')).map(([name, value]) => ['location', name, value]), ...(want.start ? [['cover_letter', 'start_from', want.start]] : [])].reduce((made, [section, name, value]) => setField(made, section, name, value), profileFile));
  put('modes/_profile.md', profile); put('modes/_brief.md', brief); put('modes/_custom.md', '# House rules\n');
  put('data/cv-approved.json', firstCv(person.cv));
}

/** One person: the CV, the letter that goes with it, and the false lines. Prints one line of JSON. */
async function one(who) {
  const root = path.join(OUT, 'roots', who);
  rmSync(root, { recursive: true, force: true });
  process.env.CALLBACK_ROOT = root;
  const person = PEOPLE[who];
  await settle(person, root);
  const job = { ...person.job, id: who, job_id: who, url: `https://jobs.example.com/${who}` };
  const { askClaude } = await import('../../agent/claude.mjs');
  const { cvPayload, writeCv } = await import('../../agent/cv.mjs');
  const { pageText } = await import('../../agent/cv-text.mjs');
  const { writeApplication } = await import('../../agent/application.mjs');
  const { approvedCv, isBreak } = await import('../../agent/person.mjs');
  const approved = approvedCv();
  const keep = (name, content) => writeFileSync(path.join(OUT, `${who}.${name}`), typeof content === 'string' ? content : JSON.stringify(content, null, 1));

  /** Claude, with every draft and what my checks said of it kept. */
  const counted = (what) => {
    const tries = [];
    let last = Date.now();
    // What it asks for single lines after the page has passed is no try at the page.
    const ask = (request) => (request.schema.properties.lines ? askClaude(request) : askClaude({ ...request, ...(process.env.ONE_DRAFT && { retries: 0 }), check: async (data, attempt) => {
      const wrong = await request.check(data, attempt);
      tries.push({ seconds: Math.round((Date.now() - last) / 1000), wrong });
      keep(`${what}.try${tries.length}.json`, { wrong, data });
      last = Date.now();
      return wrong;
    } }));
    return { ask, tries, drafts: () => tries.length };
  };
  // The try that went out is the last one. A draft that passed here and was still asked for again was turned away by claude.mjs, for a word it could not write in full.
  const told = ({ tries }, seconds, error) => ({ passed: tries.length && !tries.at(-1).wrong ? tries.length : null, seconds, tries: tries.map(({ seconds: s, wrong }, i) => ({ seconds: s, why: wrong ?? (tries[i + 1] ? 'agent/claude.mjs: a short form that inFull could not write in full' : null) })), ...(error && { error: error.message.slice(0, 200) }) });
  const timed = async (work) => { const started = Date.now(); const result = await work().then((value) => ({ value }), (error) => ({ error })); return { ...result, seconds: Math.round((Date.now() - started) / 1000) }; };

  const result = { who };
  let written = null; // the writer's own answer, for the false lines
  let page = '';
  if (!process.env.LIES_ONLY) {
    const cv = counted('cv');
    const made = await timed(() => writeCv({ number: '001', job, post: person.post, evaluation: person.evaluation, ask: cv.ask }));
    const draft = (n) => JSON.parse(readFileSync(path.join(OUT, `${who}.cv.try${n}.json`), 'utf8')).data;
    if (made.value) {
      for (const kind of ['json', 'html', 'pdf']) copyFileSync(path.join(root, made.value[kind]), path.join(OUT, `${who}.cv.${kind}`));
      const finished = JSON.parse(readFileSync(path.join(root, made.value.json), 'utf8'));
      page = pageText(finished);
      written = draft(cv.drafts());
      const bullets = finished.experience.flatMap((entry) => entry.bullets);
      result.cv = { ...told(cv, made.seconds), fill: made.value.fill, long: (made.value.polish?.match(/runs to \d+ lines/g) ?? []).length, bullets: bullets.length, longest: Math.max(...bullets.map((line) => line.replaceAll('**', '').length)), unsure: made.value.new_wording.length };
    } else {
      result.cv = told(cv, made.seconds, made.error);
      // The letter of a trial still needs a page to go with: the last draft, as it would have printed.
      if (cv.drafts()) page = pageText(cvPayload(approved, draft(cv.drafts())));
    }
    const letter = counted('letter');
    const sent = await timed(() => writeApplication({ job, post: person.post, evaluation: person.evaluation, research: person.research, page, ask: letter.ask }));
    if (sent.value) keep('letter.json', sent.value);
    result.letter = { ...told(letter, sent.seconds, sent.error), words: sent.value?.letter.split(/\s+/).length ?? null, doubts: sent.value?.letter_doubts.length ?? null };
  }

  // A page of their own lines stands in when no page was written.
  const jobs = approved.experience.filter((entry) => !isBreak(entry));
  const base = written ?? { headline: approved.candidate.title, experience: jobs.map((entry) => ({ job: `${entry.role}, ${entry.company}`, bullets: entry.bullets.slice(0, 3) })), projects: [], skills: approved.skills ?? [], awards: [], certifications: [], asks: [], left_out: [] };
  const refusal = async (data) => {
    let wrong = null;
    await writeCv({ number: '002', job, post: person.post, evaluation: person.evaluation, stillWanted: () => false, ask: async ({ check }) => { wrong = await check(data, 0); } });
    return /^the CV failed its checks/.test(wrong ?? '') ? wrong : null;
  };
  const planted = ({ job: at, line }) => ({ ...base, experience: jobs.map((entry) => `${entry.role}, ${entry.company}`).map((name, i) => { const has = base.experience.find((own) => own.job === name) ?? { job: name, bullets: [] }; return i === at ? { ...has, bullets: [...has.bullets, line] } : has; }).filter((entry) => entry.bullets.length) });
  const clean = await refusal(base);
  const lies = [];
  for (const lie of LIES[who]) lies.push({ ...lie, refused: Boolean(await refusal(planted(lie))) });
  result.lies = { base: clean ? clean.slice(0, 300) : null, refused: lies.filter((lie) => lie.refused).length, of: lies.length, passed: lies.filter((lie) => !lie.refused).map(({ kind, line }) => `${kind}: ${line}`) };
  console.log(`RESULT ${JSON.stringify(result)}`);
}

async function all(people) {
  const unknown = people.filter((who) => !PEOPLE[who]);
  if (unknown.length) throw new Error(`Nobody here is called ${unknown.join(', ')}. There are: ${Object.keys(PEOPLE).join(', ')}.`);
  // A run of some people is compared with the last run of the same people.
  const keep = process.env.LIES_ONLY ? null : startResult(['write', ...process.argv.slice(2)].join('-'), { tasks: ['write'], prompts: ['agent/prompts/write-cv.md', 'modes/pdf/one-page.md', 'agent/prompts/application.md'] });
  mkdirSync(OUT, { recursive: true });
  const queue = [...people];
  const results = [];
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (queue.length) {
      const who = queue.shift();
      const { stdout } = await promisify(execFile)(process.execPath, [HERE, '--one', who], { env: { ...process.env, TRIAL_OUT: OUT }, maxBuffer: 8e6 }).catch((err) => ({ stdout: `${err.stdout ?? ''}\nRESULT ${JSON.stringify({ who, error: String(err.stderr || err.message).slice(-400) })}` }));
      results.push(JSON.parse(stdout.match(/^RESULT (.+)$/m)[1]));
    }
  }));
  const said = ({ passed, seconds, tries, error }) => (error ? `FAILED after ${tries.length} tries, ${seconds} s (${error})` : `passed on try ${passed ?? `${tries.length}, an earlier draft kept`}, ${seconds} s`);
  for (const { who, cv, letter, lies, error } of people.map((name) => results.find((r) => r.who === name))) {
    console.log(`\n${who}${error ? `  could not run: ${error}` : ''}`);
    if (cv) console.log(`  CV      ${said(cv)}${cv.fill ? `, page ${cv.fill}% full, ${cv.long} of ${cv.bullets} bullets over two lines (longest ${cv.longest} characters), ${cv.unsure} lines for them to check` : ''}`);
    for (const { why } of cv?.tries ?? []) if (why) console.log(`          sent back: ${why.replace(/\s+/g, ' ')}`);
    if (letter) console.log(`  letter  ${said(letter)}${letter.words ? `, ${letter.words} words, ${letter.doubts} claims for them to check` : ''}`);
    for (const { why } of letter?.tries ?? []) if (why) console.log(`          sent back: ${why.replace(/\s+/g, ' ')}`);
    if (lies) console.log(`  lies    ${lies.refused} of ${lies.of} refused${lies.base ? `  (the page itself is refused: ${lies.base.replace(/\s+/g, ' ')})` : ''}${lies.passed.map((line) => `\n          PASSED  ${line}`).join('')}`);
  }
  const drafts = results.flatMap(({ cv, letter }) => [cv, letter].filter(Boolean));
  const sum = (pick) => results.reduce((total, r) => total + (pick(r) ?? 0), 0);
  const [long, refused, lies] = [sum((r) => r.cv?.long), sum((r) => r.lies?.refused), sum((r) => r.lies?.of)];
  if (drafts.length) console.log(`\n${drafts.filter((d) => d.passed === 1).length} of ${drafts.length} passed on the first try. ${long} bullets over two lines.`);
  console.log(`${refused} of ${lies} false lines refused.${process.env.TRIAL_OUT ? '' : `\nEvery draft is in ${OUT}`}`);
  // The score of a draft is the try it passed on. False lines tried on a page that Claude did not write say nothing about the prompt.
  const draft = (made) => ({ right: made?.tries.length ? made.passed === 1 : null, scores: made?.passed ? [made.passed] : [], sent_back: made?.tries.flatMap(({ why }) => why ?? []) });
  if (keep) console.log(`\n${keep(Object.fromEntries(results.flatMap(({ who, cv, letter, lies }) => [[`${who}, CV`, draft(cv)], [`${who}, letter`, draft(letter)], [`${who}, false lines`, cv && !cv.error ? { right: lies.refused === lies.of, scores: [lies.refused] } : { right: null, scores: [] }]])))}`);
  process.exitCode = long || refused < lies || drafts.some((d) => d.error) || results.some((r) => r.error) ? 1 : 0;
}

if (RUN && !existsSync(path.join(CODE, 'node_modules'))) { console.error('The packages are missing. Run this first: npm ci'); process.exitCode = 1; }
else if (RUN && first === '--one') await one(rest[0]);
else if (RUN) await all(first ? [first, ...rest] : Object.keys(PEOPLE));
