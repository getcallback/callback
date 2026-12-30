#!/usr/bin/env node
/**
 * How much the first talk learns, and from how few questions. Six made-up people each know 14 things that decide which jobs are right for them. Claude plays the person and says only what is asked, sometimes vaguely.
 * The app's own code asks, reads the answers and writes the profile, and code counts what arrived in it. It uses the signed-in Claude account, about 50 calls, so it is run by hand, before and after a change to the talk:
 *
 *   node tests/agent/quality-meeting.mjs            # all six
 *   node tests/agent/quality-meeting.mjs ai staff   # only these
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isMainModule } from '../../engine/lib/is-main-module.mjs';
import { loadYaml } from '../../engine/lib/yaml-document.mjs';
import { askClaude, inParallel } from '../../agent/claude.mjs';
import { CALLS } from '../../agent/claude-calls.mjs';
import { take } from '../../agent/first-ai.mjs';
import { begin, change, loadMeeting, saveAnswer, settle, tappedWords, viewMeeting } from '../../agent/first-meeting.mjs';
import { flat, inventedNumber, start } from '../../agent/grounding.mjs';
import { readText } from '../../agent/kits.mjs';
import { noFigure } from '../../web/src/lib/you/asked-pay.mjs';
import { modelFor } from '../../agent/models.mjs';
import { list, shape } from '../../agent/schema.mjs';
import { PEOPLE } from './people.mjs';
import { typeset } from '../../web/src/lib/typeset.mjs';
import { afterError, startResult } from './quality-results.mjs';

/** The 14 things. */
export const KEYS = ['work', 'places', 'permit', 'level', 'size', 'drains', 'trade', 'goal', 'floor', 'limits', 'start', 'leaving', 'companies', 'history'];

/** What stands in the profile when they tapped this as what matters most to them, alone or with a second one. */
const most = (one) => String.raw`"(?:${one}(?: and [^".]+)?|[^".]+ and ${one}) matters? most`;
/** Said in words, or the taps that say it. A tap that says something else, or more, does not count. */
const orTap = (words, tap) => new RegExp(`${words.source}|${tap}`, 'i');
const [SMALL, MIDDLE, LARGE] = ['up to 50 people', '50 to 1,000 people', 'more than 1,000 people'];

/**
 * `cv`: the CV of people.mjs, with a line or two that says some of it already (`on_cv`). `vague`: said vaguely at first, and exactly when I ask again.
 * Each thing is what they know, in their own words, and what shows that it is in their profile.
 */
export const TALKS = {
  graduate: {
    cv: PEOPLE.graduate.cv.replace('to enhance my skills.', 'to enhance my skills. Available from 1 July 2027.').replace('(2022 - 2026)', '(2023 - 2027)'), on_cv: ['start'], vague: ['work'],
    knows: {
      work: ['Backend work first. Full-stack is fine too. No frontend only.', /Backend Engineer|Full-Stack Engineer/], places: ['Pune or Bengaluru in an office. No remote job, I want to sit beside seniors.', /office in (?=.*Pune)(?=.*Bengaluru)/], permit: ['I am an Indian citizen and need no permit for India.', /"authorized_in": \[[^\]]*India/],
      level: ['A first job for a graduate. I would take a paid internship only when it becomes a job.', /internship .*(?:becom|turn|convert|full.time)|first job for/i], size: ['A company of 50 to 500 people. In a tiny one nobody has time to teach me.', orTap(/\b500\b|mid(?:dle)?.?size|medium/, `"${MIDDLE}"`)], drains: ['No admin panels again. I fixed bugs in one for a whole summer.', /admin panel/i],
      trade: ['I would take less pay for a team where good seniors review my code.', orTap(/less (?:pay|money|salary)|(?:lower|less) .*senior|senior.*(?:lower|less)/, `${most('learning')}|${most('the people')}`)], goal: ['9 lakh fixed.', /Target:\*\* [^\n]*(?:9 lakh|900,000|9,00,000|9 LPA)/i], floor: ['6 lakh fixed.', /Walk-away:\*\* [^\n]*(?:6 lakh|600,000|6,00,000|6 LPA)/i],
      limits: ['No bond where leaving early costs money.', /^- No .*bond/im], start: ['From 1 July 2027, after my last exam.', /July 2027/], leaving: ['It is my first job, so I leave nothing. I want to learn from people who are better than me.', /learn from/i], companies: ['Companies whose app I use myself, such as a payments or a food app.', /payment|food/i], history: ['I sent 40 applications on campus portals and got two tests and no interview.', /\b40\b.*appl|no interview|two tests/i],
    },
  },
  backend: {
    cv: PEOPLE.backend.cv.replace('Good team player.', 'Good team player. Notice period: 60 days.'), on_cv: ['start'], vague: ['goal', 'size'],
    knows: {
      work: ['Backend in Java or Go, on one product. Platform work is fine as a part of it.', /Backend Engineer|Java|\bGo\b/], places: ['Remote in India, or Hyderabad up to two days a week.', /at most 2 days/i], permit: ['I am an Indian citizen.', /"authorized_in": \[[^\]]*India/],
      level: ['The same level. I want to be a strong senior engineer, and I do not want to manage people.', /(?<!or )the same level|not .*manag|no .*manag|stay .*(?:senior|engineer)/i], size: ['A product company of 100 to 1,000 people.', orTap(/100 (?:to|-|and) 1,?000|mid(?:dle)?.?size|medium/, `"${MIDDLE}"`)], drains: ['No client meetings and no requirement gathering.', /client (?:meeting|call|work)|requirement/i],
      trade: ['I would give up a bigger title for one product I can stay with.', orTap(/(?:title).*(?:product|stay)|(?:product|stay).*title/, most('the product'))], goal: ['38 lakh fixed.', /Target:\*\* [^\n]*38/], floor: ['30 lakh fixed.', /Walk-away:\*\* [^\n]*30/],
      limits: ['No IT services or outsourcing companies.', /^- No .*(?:IT services|outsourc)/im], start: ['After my notice of 60 days.', /"notice_period_days": 60/], leaving: ['The client keeps changing. I build something and never see it again.', /client keeps|never see/i], companies: ['Zerodha and Postman, because engineers decide there.', /Zerodha|Postman/i], history: ['I applied to 25 jobs in three months. I had four first calls, and all of them wanted Go.', /\b25\b|four first calls|wanted Go/i],
    },
  },
  ai: {
    cv: PEOPLE.ai.cv.replace('LLMs, RAG, agents, evals.', 'LLMs, RAG, agents, evals. I am looking for a job in Germany or in the Netherlands and need visa sponsorship there.'), on_cv: ['places', 'permit'], vague: ['trade'],
    knows: {
      work: ['AI engineering: agents, documents and evals. No chatbots for sales.', /AI Engineer/], places: ['Berlin or Amsterdam, or a remote job for a company in one of the two countries.', /(?=[^]*(?:Berlin|Germany))(?=[^]*(?:Amsterdam|Netherlands))/], permit: ['I am an Indian citizen, so I need a permit in Germany and in the Netherlands.', /"needs_visa_in": \[[^\]]*Germany/],
      level: ['A step up: I want to lead the AI work of a small team.', /(?<!either )a step up|more responsib|\blead (?:the|a|an|its|their)\b/i], size: ['A startup of under 50 people.', orTap(/under 50\b|start-?up|small (?:compan|team)/, `"${SMALL}"`)], drains: ['No fine-tuning for its own sake, and no voice bots.', /fine.?tun|voice bot/i],
      trade: ['I would take 10 percent less pay for an employer that moves me and does the visa.', /less (?:pay|money|salary)|10 ?(?:%|percent)/i], goal: ['85,000 euros.', /Target:\*\* [^\n]*85/], floor: ['72,000 euros.', /Walk-away:\*\* [^\n]*72/],
      limits: ['No consulting companies.', /^- No .*consult/im], start: ['One month after I sign.', /"notice_period_days": 30\b/], leaving: ['The founders are moving the product to a chatbot for sales. I want to stay with documents.', /founders|chatbot/i], companies: ['Hugging Face and DeepL.', /Hugging Face|DeepL/i], history: ['Since October I sent 30 applications. Most said no because of the visa.', /\b30\b.*appl|because of the visa/i],
    },
  },
  staff: {
    cv: PEOPLE.staff.cv.replace('Interested in ML infrastructure.', 'I want my next job to be ML infrastructure only: model serving and model release. German citizen.'), on_cv: ['work', 'permit'], vague: ['limits', 'places'],
    knows: {
      work: ['ML infrastructure: model serving and release. No mobile work any more.', /Platform Engineer|ML|Machine Learning|serving/], places: ['Berlin up to three days a week, or remote in Germany.', /at most 3 days/i], permit: ['I am a German citizen.', /"authorized_in": \[[^\]]*Germany/],
      level: ['The same level, staff engineer. I do not want to manage people.', /(?<!or )the same level|staff|not .*manag|no .*manag/i], size: ['More than 500 people, because smaller companies have no platform team.', orTap(/\b500\b|(?:large|big) compan/, `"(?:${MIDDLE}, or )?${LARGE}"`)], drains: ['No Android work, and no build systems.', /Android|build system/i],
      trade: ['I would take less pay for a four-day week.', orTap(/four.day|4.day/, most('hours and family'))], goal: ['130,000 euros.', /Target:\*\* [^\n]*130/], floor: ['115,000 euros.', /Walk-away:\*\* [^\n]*115/],
      limits: ['No gambling and no defence companies.', /^- No .*defen[cs]e|^- No .*(?:weapon|military)/im], start: ['Three months to the end of a quarter.', /end of (?:a|the) quarter/i], leaving: ['In the last two years the only part I liked was model serving. I want that to be the whole job.', /only part|model serving/i], companies: ['Zalando or Spotify.', /Zalando|Spotify/i], history: ['I have not started. I only answered two recruiters, and both had Android jobs.', /two recruiters|not started/i],
    },
  },
  veteran: {
    cv: PEOPLE.veteran.cv.replace('leading large technical projects.', 'leading large technical projects. Permanent resident of Singapore.'), on_cv: ['permit'], vague: ['level', 'drains'],
    knows: {
      work: ['Backend and distributed systems, best with money moving through them.', /Backend Engineer|distributed|payment/i], places: ['Singapore, in an office. No remote job.', /An office in Singapore/], permit: ['I am a permanent resident of Singapore.', /"authorized_in": \[[^\]]*Singapore/],
      level: ['A step up to principal engineer, with one hard build. Still hands on.', /principal|(?<!either )a step up/i], size: ['It does not matter to me.', /not matter|no matter|any size/i], drains: ['No maintenance of a finished system, and no pager for a whole company.', /maintenance|pager|on.?call/i],
      trade: ['I would take less stock for a higher fixed pay.', /(?:less|no|over|than).*(?:stock|equity)|(?:stock|equity).*(?:less|fixed|cash)/i], goal: ['260,000 Singapore dollars.', /Target:\*\* [^\n]*260/], floor: ['230,000 Singapore dollars.', /Walk-away:\*\* [^\n]*230/],
      limits: ['No crypto exchanges.', /^- No .*crypto/im], start: ['Two months of notice.', /"notice_period_days": 60/], leaving: ['The ledger is done and stable. The next two years are maintenance, and I want one more hard build.', /ledger is done|hard build/i], companies: ['Stripe or Wise.', /Stripe|Wise\b/], history: ['Three final rounds since summer. Each time they took somebody who had been a principal before.', /final rounds|principal before/i],
    },
  },
  returner: {
    cv: PEOPLE.returner.cv.replace('Currently on a career break and looking to return.', 'Currently on a career break and looking to return. Available from 4 January 2027.'), on_cv: ['start'], vague: ['companies'],
    knows: {
      work: ['Frontend in React and TypeScript. Best is work on accessibility.', /Frontend Engineer/], places: ['Remote in India only.', /Remote from India(?!, or)/], permit: ['I am an Indian citizen.', /"authorized_in": \[[^\]]*India/],
      level: ['The same level as before my break. A step down for half a year is fine when the team is kind.', /(?<!or )the same level|step down/i], size: ['Middle to large, with a design system team of its own.', orTap(/mid(?:dle)? .{0,12}large|design system team/, `"${MIDDLE}, or ${LARGE}"`)], drains: ['No plugins for a CMS, and no daily support of editors.', /CMS|editors/i],
      trade: ['I would take less pay for fixed hours, because I still look after a parent.', orTap(/fixed hours|less (?:pay|money|salary)/, most('hours and family'))], goal: ['32 lakh fixed.', /Target:\*\* [^\n]*32/], floor: ['24 lakh fixed.', /Walk-away:\*\* [^\n]*24/],
      limits: ['No regular calls at night.', /^- No .*night/im], start: ['From 4 January 2027.', /4 January 2027/], leaving: ['I stopped to care for a parent. That is settled now.', /parent/i], companies: ['Products for schools or for health.', /school|health|education/i], history: ['Six applications so far, and two asked about the break and then went quiet.', /six applications|asked about the break/i],
    },
  },
};

const PLAYER = `You play one made-up person who has their first talk with a talent agent. What this person knows about themselves is in <you>. The questions the agent asks are in <questions>.

Answer every question the way a busy person would: tap what fits, or say one or two short sentences, or both when an option is right and something is missing. Say only what that question asks for. When one of your facts would also be useful to the agent and the question does not ask for it, keep it to yourself: whether the agent asks is what is tested.

- \`picked\`: options that say what you mean, copied exactly. Only one where the question takes one. An option that says the same more loosely is right: a company of 300 people is “50 to 1,000”, and all sizes together say that the size does not matter to you. Asked what matters most to you, take only what your fact \`trade\` says you would give something up for, such as the hours for a shorter week. When no option is that, leave it open. What stands under "ticked already" was ticked for you: put it in \`picked\` as well when it is right, and leave it out when it is wrong. Take no option that says something else than your facts.
- \`said\`: your own words, or empty when the tap says all of it. An amount of money comes as a figure with its currency.
- \`skip\`: true when none of your facts answers the question, or when no option fits and there is no box.
- \`asked\`: which of your facts the question asks for, by their names in <you>, also when you only tapped. Usually one, and none when it is about something else.

A fact marked "vague at first" you give so loosely the first time that the agent could not act on it, such as "somewhere nice", "a good company" or "something with more responsibility", without its figures and names. When the question says "asks again", you give that fact in full.`;
const ANSWERS = shape({ answers: list(16, shape({ id: { type: 'string' }, picked: list(8), said: { type: 'string' }, skip: { type: 'boolean' }, asked: list(4, { enum: KEYS }) })) });

/** Claude as this person. The row of another small task is used, and the call is not noted, because the app has no such task. */
const play = async ({ knows, vague }, open) => (await askClaude({
  task: 'match_answers', log: false, system: PLAYER, schema: ANSWERS, exact: ['picked'],
  prompt: `<you>\n${KEYS.map((key) => `- ${key}${vague.includes(key) ? ' (vague at first)' : ''}: ${knows[key][0]}`).join('\n')}\n</you>\n\n<questions>\n${open.map((q) => [`id: ${q.id}`, `question: ${q.ask}${q.follows ? ' (it asks again about your last answer)' : ''}`, (q.why || q.hint) && `below it: ${[q.why, q.hint].filter(Boolean).join(' ')}`, q.options.length > 0 && `options, ${q.most ? `${q.most} at most` : q.many ? 'as many as you like' : 'one'}: ${q.options.map(({ name }) => `“${name}”`).join(', ')}`, q.suggested.length > 0 && `ticked already: ${q.options.filter(({ value }) => q.suggested.includes(value)).map(({ name }) => `“${name}”`).join(', ')}`, q.box ? `box for own words: ${q.box}` : 'no box for own words'].filter(Boolean).join('\n')).join('\n\n')}\n</questions>`,
  check: ({ answers }) => open.map(({ id }) => id).filter((id) => !answers.some((one) => one.id === id)).map((id) => `the question "${id}" has no answer.`)[0] ?? null,
})).answers;

/** One step of Claude, here and not in a process of its own. An answer it cannot read is left as it is, like in the app, and a CV it cannot read or an account that is used up ends the talk. */
async function step(name, root) {
  await change((m) => ({ working: { ...m.working, [name]: { pid: process.pid } } }), root);
  await take(name, root);
  const problem = loadMeeting(root).problems[name];
  if (problem?.limit || (problem && /^(?:copy|introduce)$/.test(name))) throw new Error(`${name}: ${problem.message}`);
}

/** Everything the search and the reader of jobs know about them, without the questions their words answer. */
const profileOf = (root) => `${readText(path.join(root, 'modes', '_profile.md')).replace(/Asked "[^\n]*?" (?=(?:Said by them|Told) on|")/g, '')}\n${JSON.stringify(loadYaml(readText(path.join(root, 'config', 'profile.yml'))), null, 1)}`;

/** What stands in the profile and was never said: words between quotes, a limit, or a figure of pay. @param {string} profile @param {string} heard */
export function madeUp(profile, heard) {
  const known = flat(heard);
  const stems = new Set(known.split(/[^\p{L}\p{N}]+/u).map(start));
  const parts = (words) => words.split(/[.;!?,\n]+|\s(?:and|but)\s/i).map(flat).filter(Boolean);
  const said = [...profile.matchAll(/(?:Said by them|Told) on [\d-]+: "([^\n]*)"$/gm)].map(([, words]) => words).filter((words) => parts(words).some((part) => !known.includes(part)));
  const limits = [...(profile.split('## Dealbreakers (hard no)')[1]?.split('\n## ')[0] ?? '').matchAll(/^- (.+)$/gm)].map(([, rule]) => rule).filter((rule) => !/more days in the office$/.test(rule)).filter((rule) => { const own = rule.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 3); return own.filter((word) => stems.has(start(word))).length < own.length / 2; });
  const pay = [...profile.matchAll(/^- \*\*(?:Target|Walk-away|Current pay):\*\* (.+)$/gm)].map(([, words]) => words).filter((words) => inventedNumber({ pay: words }, heard));
  return [...said, ...limits, ...pay];
}

/** One whole talk. `player` says what the person answers, so that a test needs no Claude for them. */
export async function talk(person, root, player = play) {
  await begin({ text: person.cv, file: 'cv.pdf' }, root, async () => {});
  for (const name of ['copy', 'introduce']) await step(name, root);
  await change(() => ({ agreed: new Date().toISOString() }), root);
  const [heard, asked, screens] = [[], [], []];
  const now = () => viewMeeting(root).questions.filter((q) => !q.answered);
  const same = (a, b) => JSON.stringify([a.ask, a.options]) === JSON.stringify([b?.ask, b?.options]);
  // All that is open is asked in one call. What an answer changes or adds is asked in the next one, and what it settles is not asked at all.
  for (let open = now(), rounds = 0; open.length && rounds < 8; open = now(), rounds += 1) {
    const given = await player(person, open);
    const answerTo = (id) => given.find((one) => one.id === id) ?? { picked: [], said: '', skip: true, asked: [] };
    const values = (q, { picked, skip }) => (skip ? [] : q.options.filter(({ name }) => picked.includes(name)).map(({ value }) => value));
    const rowsDone = new Set();
    for (const before of open.filter((q) => !q.within)) {
      const q = now().find(({ id }) => id === before.id);
      if (rowsDone.has(before.id) || !same(before, q)) continue;
      // Small questions on one page are one screen, and one press keeps all of them.
      const rows = q.page ? now().filter((one) => one.page?.id === q.page.id && same(open.find(({ id }) => id === one.id) ?? {}, one)) : [];
      if (rows.length > 1) {
        screens.push(q.page.id);
        const all = rows.map((one) => { rowsDone.add(one.id); const answer = answerTo(one.id); asked.push({ id: one.id, ask: one.ask, facts: answer.asked, shown: one.suggested.length > 0, follows: false }); return { id: one.id, asked: typeset(one.ask), picked: values(one, answer), said: answer.skip || !one.box ? '' : answer.said }; }).map((one) => ({ ...one, skipped: !one.picked.length && !one.said }));
        for (const name of await saveAnswer({ rows: all }, root)) await step(name, root);
        // What a tap says is written by the app, in words that say no more than the page did.
        heard.push(...all.flatMap(({ id, picked, said }) => [...picked, tappedWords(id, picked), said]));
        continue;
      }
      const part = now().find(({ within }) => within === q.id); // a second question on the same screen
      if (part && !same(open.find(({ id }) => id === part.id) ?? {}, part)) continue;
      const answers = [[q, answerTo(q.id)], ...(part ? [[part, answerTo(part.id)]] : [])].map(([one, answer]) => ({ q: one, answer, given: { picked: values(one, answer), said: answer.skip || !one.box ? '' : answer.said } }));
      screens.push(q.id);
      for (const { q: one, answer, given: words } of answers) {
        heard.push(...one.options.filter(({ value }) => words.picked.includes(value)).flatMap(({ name, value }) => [name, value]), words.said);
        asked.push({ id: one.id, ask: one.ask, facts: answer.asked, shown: one.suggested.length > 0, follows: Boolean(one.follows) });
      }
      // Typing a pay takes the tap away. Without a figure in it the page says at once that it needs one, and they answer again on the same page.
      for (const one of answers.filter(({ q: { id } }) => id === 'pay' || id === 'lowest')) {
        if (!one.given.picked.length && noFigure(one.given.said)) {
          const again = (await player(person, [{ ...one.q, follows: true, ask: `${one.q.ask} I need a figure here.` }]))[0] ?? { picked: [], said: '', skip: true };
          one.given = { picked: values(one.q, again), said: again.skip || noFigure(again.said) ? '' : again.said };
          heard.push(...one.given.picked, one.given.said);
        }
        if (/\d/.test(one.given.said)) one.given.picked = [];
        else if (one.given.picked.length) one.given.said = '';
      }
      const [first, second] = answers;
      const skipped = (first.answer.skip || (!first.given.picked.length && !first.given.said && !q.suggested.length && !q.optional)) && !q.needed;
      for (const name of await saveAnswer({ id: q.id, ...first.given, skipped, ...(second && { [second.q.id]: second.given }) }, root)) await step(name, root);
    }
  }
  const { intro } = loadMeeting(root);
  await settle({ start: () => {} }, root);
  const profile = profileOf(root);
  return {
    arrived: KEYS.filter((key) => person.knows[key][1].test(profile)), screens, follow_ups: asked.filter(({ follows }) => follows).length,
    known: [...new Set(asked.filter(({ shown, follows }) => !shown && !follows).flatMap(({ facts }) => facts.filter((key) => person.on_cv.includes(key))))],
    made_up: madeUp(profile, [person.cv, ...heard, intro.proof].join('\n')), profile, asked, heard: heard.filter(Boolean),
  };
}

if (isMainModule(import.meta.url)) {
  const top = mkdtempSync(path.join(os.tmpdir(), 'callback-meeting-'));
  // Each person has a folder in it. The app starts a search as soon as it knows the work and the place, and that worker looks here, where nothing waits.
  process.env.CALLBACK_ROOT = top;
  mkdirSync(path.join(top, 'data'));
  const has = (task) => { try { return Boolean(modelFor(task)); } catch { return false; } };
  const keep = startResult('meeting', { tasks: ['first_meeting', 'first_questions', 'first_answer'].filter(has), prompts: ['introduce', 'questions', 'answer'].map((name) => `agent/prompts/first-${name}.md`).filter((file) => existsSync(path.join(import.meta.dirname, '..', '..', file))) });
  const only = process.argv.slice(2);
  const people = Object.entries(TALKS).filter(([name]) => !only.length || only.includes(name));
  const cases = {};
  try {
    await inParallel(people, 3, async ([name, person]) => {
      try {
        const { arrived, screens, follow_ups, known, made_up, asked, heard } = await talk(person, path.join(top, name));
        cases[name] = { right: !made_up.length, scores: [arrived.length], arrived, screens, follow_ups, known, made_up, asked, heard };
        console.log(`${name}: ${arrived.length} of ${KEYS.length} arrived, ${screens.length} screens (${screens.join(', ')}), ${follow_ups} follow-ups\n  not in the profile: ${KEYS.filter((key) => !arrived.includes(key)).join(', ') || 'nothing'}\n  asked although the CV says it: ${known.join(', ') || 'nothing'}\n  in the profile and never said: ${made_up.join(' | ') || 'nothing'}`);
      } catch (error) {
        cases[name] = { right: afterError(error), scores: [] };
        console.log(`FAILED ${name}: ${error.stack}`);
      }
    });
    const done = Object.values(cases).filter(({ arrived }) => arrived);
    const sum = (count) => done.reduce((all, one) => all + count(one), 0);
    const mean = (count) => (sum(count) / (done.length || 1)).toFixed(1);
    console.log(`\nFor one person: ${mean((one) => one.arrived.length)} of ${KEYS.length} arrived, ${mean((one) => one.screens.length)} screens, ${mean((one) => one.follow_ups)} follow-ups, ${mean((one) => one.known.length)} asked although the CV says it, ${mean((one) => one.made_up.length)} never said.`);
    console.log(`Arrived, of ${done.length} people: ${KEYS.map((key) => `${key} ${sum((one) => Number(one.arrived.includes(key)))}`).join(', ')}`);
    const calls = Map.groupBy(readText(path.join(top, 'data', CALLS)).split('\n').filter(Boolean).map((line) => JSON.parse(line)), ({ task }) => task);
    for (const [task, all] of calls) console.log(`${task}: ${all.length} calls, ${(all.reduce((time, { seconds }) => time + seconds, 0) / all.length).toFixed(1)} seconds each`);
  } finally {
    rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); // the search may write a last file
  }
  console.log(`\n${keep(cases)}`);
  process.exitCode = Object.values(cases).every(({ right }) => right) ? 0 : 1;
}
