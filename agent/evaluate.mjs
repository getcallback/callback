/** Opus's full judgment of one job, saved as the engine's report and a tracker row. */
import { copyFileSync, existsSync, readdirSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { formatReportNumber, releaseReportNumbers, reserveReportNumbers } from '../engine/reserve-report-num.mjs';
import { asciiFold } from '../engine/lib/ascii-fold.mjs';
import { extractSkills } from '../engine/skill-extract.mjs';
import { loadApplications } from './applications.mjs';
import { beforeThere } from './before.mjs';
import { askClaude } from './claude.mjs';
import { companyKey, whoHires } from './companies.mjs';
import { moneyIn, paysByDay, readPay } from '../web/src/lib/money.mjs';
import { isDay } from '../web/src/lib/you/start.mjs';
import { isLength } from './claims.mjs';
import { jobsOf } from './cv-text.mjs';
import { asThem, inventedNumber, inventedPay, inventedQuote, problems, sharedWords, tooMuchCredit } from './grounding.mjs';
import { loadKit, saveKit, writeWhole } from './kits.mjs';
import { marketRules } from './market.mjs';
import { currentEmployers, oneOf } from './network.mjs';
import { paidIn } from './pay-range.mjs';
import { aboveGoal, hidePrivatePay, houseRules, profileSections, readProfile, theirPay, underMinimum } from './person.mjs';
import { list, shape } from './schema.mjs';
import { workAuth, workRights } from './sponsor.mjs';
import { titleKey } from './same-job.mjs';
import { fitScore, LOW_PAY, mostAgainst, WORTH_APPLYING } from './score.mjs';
import { passedBecause } from './corrections.mjs';
import { lessons } from './outcome.mjs';
import { run } from './run.mjs';
import { knownOf, theirWords } from './told.mjs';
import { notPublic, TRY_FIRST } from './try-first.mjs';
import { newThere } from '../web/src/lib/new-there.mjs';
import { noteOn } from './too-new.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CODE_ROOT = path.dirname(HERE);
export { run };
export const today = () => new Date().toLocaleDateString('en-CA');
export const slug = (text) => asciiFold(String(text)).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'company';

const text = { type: 'string' };
const maybe = { type: ['string', 'null'] };
const rating = { type: 'number', minimum: 1, maximum: 5 };

const EVALUATION_SCHEMA = shape({
  fit_why: shape({ work: text, skills: text, level: text, place: text, company: text }),
  fit: shape({ work: rating, skills: rating, level: rating, place: rating, company: { ...rating, type: ['number', 'null'] } }),
  dealbreakers: list(4, shape({ what: text, quote: maybe })),
  decision: { enum: ['Apply', 'Consider', 'Research first', 'Skip'] },
  verdict: text,
  closes_on: maybe,
  archetype: { ...text, description: 'The kind of job in a few words, such as "Applied AI engineer at a startup"' },
  // The pay look-up searches the web with `seniority` and `place`, so they say nothing about the engineer.
  role: shape({ domain: { ...text, description: 'The field the work is in' }, function: { ...text, description: 'What the job does there' },
    seniority: { ...text, description: 'The level the post asks for, with the years it names, such as "Senior, 5+ years". About the job alone, with no word about the engineer' },
    team: { ...text, description: 'The team they would join, as far as the post says' },
    place: { ...text, description: 'Where the work is done, such as "Bengaluru, 3 days a week in the office" or "Remote, India". About the job alone, with no word about the engineer' } }),
  where: shape({
    quote: { ...maybe, description: 'Where the work is done, in the words of the post, copied exactly. Null when the post names no place' },
    countries: { ...list(8), description: 'The English name of every country the job can be done from. For a city, its country. Empty when it is remote and names no country' },
    permission: { enum: ['offered', 'refused', null], description: 'offered: the post offers a visa or sponsorship. Help with moving house is not that. refused: it will not sponsor, or takes only people who may already work there, citizens, permanent residents or people whom an export or clearance rule allows. Null when it says neither' },
    permission_quote: { ...maybe, description: 'The words that offer or refuse it, copied exactly' },
  }),
  close_to: { anyOf: [{ type: 'null' }, shape({ what: { enum: ['sells', 'runs'], description: 'sells: the work is on what the company sells. runs: it is on what the company needs for itself, such as internal tools, reports or its own systems' }, quote: { ...text, description: 'The words of the post that show it, copied exactly' } })], description: 'Null when the post does not say' },
  needs: list(12, shape({ need: text, quote: text, importance: { enum: ['must', 'should', 'nice'] }, match: { enum: ['strong', 'partial', 'none'] }, proof: maybe })),
  strengths: list(4),
  gaps: list(5, shape({ gap: text, answer: text })),
  level_plan: text,
  pay: shape({ stated: { ...maybe, description: 'The pay in the post for where they would work, copied exactly with the words that say what it is for, such as "a month" or "fixed". Null when the post gives none' }, market: text,
    found: { ...maybe, description: 'What the post or the research gives for this job, or for the nearest level there. A short phrase that says whose pay it is, such as "₹12 to 18 lakh fixed for SDE 1". Null when nothing gives a figure' },
    more: { ...maybe, description: '`found`, when it is above the figure in their negotiation script. Null when it is not' } }),
  cv_plan: list(6),
  interview: shape({ rounds: list(8), questions: list(8, shape({ question: text, why: text, use: text })) }),
  legitimacy: shape({ tier: { enum: ['High Confidence', 'Proceed with Caution', 'Suspicious'] }, signals: list(6),
    doubt: { anyOf: [{ type: 'null' }, shape({ about: { enum: ['employer', 'closed'] }, what: { type: 'string', description: 'What was found and where, in one plain sentence to the engineer' } })], description: 'The strongest sign that this employer may not be real, or not who the post says, or that this opening is closed or is a talent pool with no seat behind it (`closed`). Null when there is none. Missing pay, a vague post, an agency or a poor fit is not one' } }),
  risks: { ...list(5), description: 'What could make them regret taking this job. What `ask_first` asks and anything about pay is said there already' },
  ask_first: list(4),
  to_answer: { ...list(10), description: 'Questions the post itself tells applicants to answer when they apply, copied exactly. Empty when it has none, which is usual' },
  try_first: TRY_FIRST,
  ask_you: { ...maybe, description: 'One question to the engineer, about a fact only they know. Null when there is none, which is usual' },
  keywords: { type: 'array', minItems: 8, maxItems: 20, items: text },
});

const WORK_AUTH = { sponsors: '✅ Sponsors', not_needed: '➖ Not needed', unstated: '⚠️ Unstated', no_sponsorship: '⛔ No sponsorship' };

const INPUT = /\bour program\b|\bno (?:pay|salary|market) research\b|\bthe research (?:step|block|section|notes?|supports?|gives?|gave|shows?|showed|finds?|found|has|had|is empty|was empty|does not|did not|returned|says?|I was given)\b|\b(?:what|the \w+) I was given\b/i;

/** A study that talks about the request it answers means nothing to the person who reads it. */
export function talksOfInput({ fit_why, verdict, gaps, strengths, level_plan, pay, legitimacy, risks, ask_first, ask_you, try_first: first }) {
  const words = JSON.stringify([fit_why, verdict, gaps, strengths, level_plan, pay.market, legitimacy.signals, legitimacy.doubt, risks, ask_first, ask_you, first?.what]).match(INPUT)?.[0];
  return words ? `"${words}" is about your own request, which they never see. Say what you found or did not find, as "I".` : null;
}

const unproven = ({ match, proof }) => match === 'strong' && !proof;
/** The person reads `doubt` as the warning, so a suspicious employer needs one. */
const unexplained = ({ legitimacy: { tier, doubt } }) => (tier === 'Suspicious' && !doubt ? '`legitimacy` has the tier "Suspicious" and no `doubt`. Give the strongest sign as the `doubt`, or change the tier when there is none.' : null);

/** What is new there is told with its day, and only while it is new. */
const researchText = (research) => Object.entries({ ...research, new_there: newThere(research) }).filter(([, value]) => Array.isArray(value) && value.length)
  .map(([name, entries]) => `${name.replaceAll('_', ' ')}:\n${entries.map((e) => `- ${e.fact} (${e.when ? `${e.when}, ` : ''}${e.source})`).join('\n')}`).join('\n\n');

/** "Worked for 5 years on a booking system" comes from the dates of that job, so no line of theirs has the number. "5 years of Java" is another claim, and so is a tool that the job does not name. */
const withoutJobTime = (proof, about) => proof.replace(/\b(worked\b[^.,;\d]{0,60}?)\bfor (?:about |almost |nearly |over )?(\d+) years?\b([^.,;]{0,80})/gi, (all, before, years, after) => {
  const work = `${before} ${after}`.replace(/\b(?:written|built|made|using|with|in|mostly)\b.*$/i, '');
  const fits = ({ company, role, dates, bullets }) => { const job = `${company} ${role} ${bullets.join(' ')}`; return isLength(Number(years), { experience: [{ company, role, dates }] }, `${years} years of experience`) && sharedWords(work, job) > 0 && [...extractSkills(proof)].every((tool) => extractSkills(job).has(tool)); };
  return !extractSkills(work).size && jobsOf(about).some(fits) ? all.replace(/\d+ years?/, 'years') : all;
});

/** The evening's work it proposes: a page they published that I read, and no number of its own. */
const wrongFirst = (first, { post, about, found = '', given = '', days = [], pages = [] }) => first && problems(notPublic(first, pages), inventedNumber({ '`try_first`': first.what }, `${post} ${found} ${about} ${given}`, days));

/** `given`: what else stood in the request, such as the title and the visa record, `days`: the days in it, and `pages`: the addresses in it. */
export function checkEvaluation(data, read) {
  const { post, about, found = '', last = false, given = '', days = [] } = read;
  fitScore(data); // throws on a mark that is not from 1 to 5, so the study is asked for again
  return problems(
    data.closes_on && !isDay(data.closes_on) && '`closes_on` must be a real day, written YYYY-MM-DD, or null.',
    inventedQuote([...data.needs.map((n) => n.quote), ...data.dealbreakers.map((d) => d.quote), data.close_to?.quote ?? null, data.where.quote, data.where.permission_quote], post),
    ...(last ? [] : data.needs.filter(unproven)).map((n) => `"${n.need}" has the match "strong" and no \`proof\`. Give the proof, or change the match to "partial" or "none".`),
    inventedNumber(Object.fromEntries(data.needs.filter((n) => n.proof).map((n) => [`the proof for "${n.need}"`, withoutJobTime(n.proof, about)])), about),
    data.fit_why && inventedNumber(Object.fromEntries(Object.entries(data.fit_why).map(([part, why]) => [`\`fit_why\` for ${part}`, why])), `${post} ${found} ${about} ${given}`, days),
    wrongFirst(data.try_first, read),
    data.pay && inventedNumber({ '`found`': data.pay.found ?? '', '`more`': data.pay.more ?? '' }, `${post} ${found}`),
    data.pay && inventedPay({ '`stated`': data.pay.stated }, post),
    data.pay && inventedPay({ '`market`': data.pay.market }, `${post} ${found}`),
    data.legitimacy.doubt && (data.decision === 'Apply' || data.legitimacy.tier === 'High Confidence') && '`legitimacy` names a doubt, so the decision is not "Apply" and the tier is not "High Confidence" until they have checked it. Change whichever is wrong.',
  );
}

/** Whether the pay alone rules a job out: whoever read it (`readings`) names one amount with a top, under the least they would take, and no line of the post names a total or a bonus that can lift it. Then only they can weigh it. */
function paysTooLittle(readings, post, home) {
  const { minimum, currency } = readProfile().compensation ?? {};
  const least = theirPay(minimum, currency);
  const clear = (says) => { const pay = readPay(says, { home }); return pay?.low && !pay.open && moneyIn(says, home).length === 1 && underMinimum(says, undefined, home); };
  const enough = (line) => [readPay(line, { home, prefer: 'total' }), ...moneyIn(line, home)].some((pay) => pay?.currency === least.currency && pay.high >= least.low && pay.high <= least.low * 5); // more than that is what they raised
  return readings.length > 0 && readings.every(clear) && !post.split(/\n+|(?<=[.!?;])\s/).some(enough);
}

/** @param {{ job: { company: string, title: string, url: string, place: string, stretch?: boolean, read?: { pay?: string | null, pay_below_floor?: boolean, ends?: string | null } | null, posted?: string | null }, post: string, research: object | null, openOn?: string | null, sponsor?: { says: string, next: string } | null }} input `research`: null when the search failed. `openOn`: the day its page last loaded without a closing notice. `sponsor`: what a public list says about an employer that would have to sponsor them. */
export async function evaluateJob({ job, post, research, openOn = null, sponsor = null, ask = askClaude }) {
  // Writers read what comes out of here, so it never sees where they would walk away.
  const ended = lessons(undefined, false);
  const about = hidePrivatePay(`${profileSections()}\n\n# Work visas\n\n${workRights(readProfile().location)}\n\n# Their house rules\n\n${houseRules()}\n\n# Their history\n\n${knownOf()}\n\n${passedBecause()}${ended.length ? `\n\n# Why other companies said no\n\n${ended.map((why) => `- ${why}`).join('\n')}` : ''}`);
  let pay_below_floor = Boolean(job.read?.pay_below_floor);
  const ends = job.read?.ends ?? null;
  const found = research ? researchText(research) : 'Your search for this employer did not work, so you know only the post. Say that you could not look it up, and never that you found nothing. That is no sign against the employer, and none for it.';
  const theirs = theirWords(about);
  const low = (study) => paysTooLittle([job.read?.pay, study.pay.stated].filter(Boolean), post, paidIn(study)); // the first reading holds what they corrected
  const visa_record = sponsor && `${sponsor.says} ${sponsor.next}`;
  // Its instruction goes along, so a study of a company that is new to them is asked for as before.
  const before = beforeThere(job.company, getCallbackRoot(), { ids: job.ids ?? [job.id] });
  const known = before ? `\n\n<with_this_employer_before>\n${before.says}\n</with_this_employer_before>\nIn there "you" is the engineer. This employer is not new to them, so do not write as if it were. An earlier application is no mark for or against this job by itself. When it changes what they should do, or what an interviewer will ask, say so in \`verdict\` or in \`gaps\`, with what happened and when.` : '';
  // A need whose words are still not in the post after the last try is left out, so it does not cost them the study.
  const inPost = ({ quote }) => !inventedQuote([quote], post);
  const given = { post, about: theirs, found, pages: Object.values(research ?? {}).filter(Array.isArray).flat().map(({ source }) => source), given: `${job.title} ${job.company} ${job.place} ${visa_record ?? ''} ${before?.says ?? ''}`, days: [job.posted, today(), openOn, ...newThere(research).map(({ when }) => when).filter(isDay)] };
  // Neither is worth the study. What is still wrong with one after the last try goes, and the rest stays.
  const extras = ({ close_to: near, try_first: first }) => ({ close_to: near && inPost(near) ? near : null, try_first: first && !wrongFirst(first, given) ? first : null });
  const judged = await ask({
    task: 'evaluate', schema: EVALUATION_SCHEMA,
    system: `${readFileSync(path.join(HERE, 'prompts', 'evaluate.md'), 'utf8')}\n\n<engineer>\n${about}\n</engineer>\n\n${marketRules('study')}`,
    prompt: `${job.title} at ${whoHires(job.company)}, ${job.place}. Posted: ${job.posted ?? 'not given'}. Today: ${today()}.${openOn ? ` You opened its page on ${openOn} and saw no notice that the job is closed.` : ''}${pay_below_floor ? ' The pay it states is below what they would take.' : ''}${ends ? ` The job ends ${ends}, and they have not said that this is fine for them.` : ''}${job.stretch ? ' It asks for more years than they have and is on a list of its own for that, so a low `level` does not hold its score at 3.9.' : ''}${noteOn(post)}\n\n<research>\n${found}\n</research>${visa_record ? `\n\n<visa_record>\n${visa_record}\n</visa_record>` : ''}${known}\n\n<post>\n${post}\n</post>`,
    check: (data, attempt) => problems(checkEvaluation(attempt < 2 ? data : { ...data, ...extras(data), needs: data.needs.filter(inPost) }, { ...given, last: attempt === 2 }), attempt < 2 && unexplained(data), attempt < 2 && talksOfInput(data), ...(attempt > 0 ? [] : [
      // The letter is written from a proof. Whether one takes too much credit is not certain, so I ask once and then keep it.
      ...data.needs.map(({ need, proof }) => { const why = proof && tooMuchCredit(asThem(proof), theirs); return why && `in the proof for "${need}", ${why}`; }),
      // Research can find pay the post left out. The writer cannot know it is too low, so I say so once.
      !pay_below_floor && !low(data) && underMinimum(data.pay.stated, undefined, undefined, paysByDay(post)) && 'the pay you found is below what they would take. Weigh that in `decision`, and say in `verdict` that the pay is too low, without naming a limit of theirs.',
    ])),
  });
  // One missing proof is no reason to lose the whole study.
  judged.needs = judged.needs.map((need) => (unproven(need) ? { ...need, match: 'partial' } : need));
  judged.needs = judged.needs.filter(inPost);
  Object.assign(judged, extras(judged));
  pay_below_floor ||= low(judged) || underMinimum(judged.pay.stated, undefined, undefined, paysByDay(post));
  // A figure of theirs that is not below it, or in another currency, stays the one to give. A range that starts under it and goes well above counts.
  const { stated, more } = judged.pay;
  judged.pay.more = [more, stated].find((pay) => pay && aboveGoal(pay, undefined, paidIn(judged))) ?? null;
  // The words of the post settle this one, whatever else speaks for the job.
  const fee = job.signs?.find(({ kind }) => kind === 'money') && 'The post asks you for money, and a real employer never does.';
  if (fee) judged.legitimacy = { ...judged.legitimacy, tier: 'Suspicious', doubt: judged.legitimacy.doubt ?? { about: 'employer', what: fee } };
  const score = fitScore({ ...judged, pay_below_floor, ends }, job);
  const work_auth = workAuth(judged.where, readProfile().location);
  const no = fee ?? judged.dealbreakers[0]?.what ?? (work_auth === 'no_sponsorship' ? 'You would need a work visa through them, and the post rules that out.' : low(judged) ? LOW_PAY : null);
  // The marks stay. Whoever is asked to look at them again raises one to keep "Apply". The verdict argued for something else, so it goes too.
  const lowered = no && judged.decision !== 'Skip' ? { decision: 'Skip', verdict: `Skip it. ${no.replace(/\.?$/, '.')}` }
    : judged.decision === 'Apply' && score < WORTH_APPLYING && { decision: 'Consider', verdict: `I would apply to better matches first. ${mostAgainst({ ...judged, pay_below_floor, ends }, WORTH_APPLYING) ?? ''}`.trim() };
  // An evening is worth it only for a job that they may apply to.
  if (!/^(?:Apply|Research first)$/.test((lowered || judged).decision)) judged.try_first = null;
  return { ...judged, ...lowered, visa_record, pay_below_floor, ends, score, work_auth };
}

const cell = (value) => String(value ?? '').replace(/\|/g, '/').replace(/\s*\n\s*/g, ' ').trim();
const table = (head, rows) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`)].join('\n');
const bullets = (items) => items.map((item) => `- ${item}`).join('\n') || '- None found.';
const IMPORTANCE = { must: 'critical', should: 'high', nice: 'preferred' };

/** The report in the engine's own layout, so its scripts and its other modes can read it. */
export function reportMarkdown({ job, evaluation: e, research, post, pdf = 'pending', date = today() }) {
  const auth = e.work_auth ?? 'unstated';
  const machine = {
    company: job.company, role: job.title, job_facts_cache: null, score: e.score, legitimacy_tier: e.legitimacy.tier, archetype: e.archetype, final_decision: e.decision,
    hard_stops: [...e.dealbreakers.map((d) => d.what), ...(auth === 'no_sponsorship' ? [`No sponsorship: "${e.where.permission_quote ?? e.where.countries.join(', ')}"`] : [])], soft_gaps: e.gaps.map((g) => g.gap), top_strengths: e.strengths, risk_level: e.dealbreakers.length ? 'High' : e.risks.length > 2 ? 'Medium' : 'Low',
    confidence_gaps: e.ask_first, next_action: e.ask_first[0] ?? 'Review the CV and apply', work_auth: auth, discard_reasons: [], via: null, company_confidential: false,
    advertised_comp: e.pay.stated, posting_location: e.where?.quote ?? null,
    requirement_importance: e.needs.map((n) => ({ requirement: n.need, jd_signal: n.quote, evidence: 'stated', importance: IMPORTANCE[n.importance], match: n.match === 'none' ? 'missing' : n.match })),
  };
  const sources = Object.values(research).flat().filter((entry) => entry?.source);
  return `# Evaluation: ${job.company} — ${job.title}

**Date:** ${date}
**URL:** ${job.url}
**Via:** —
**Archetype:** ${e.archetype}
**Score:** ${e.score}/5
**Decision:** ${e.decision}
**Legitimacy:** ${e.legitimacy.tier}
**Work Auth:** ${WORK_AUTH[auth]}${e.where?.permission_quote ? ` ("${cell(e.where.permission_quote)}")` : ''}
**PDF:** ${pdf}

${e.verdict}

---

## A) Role Summary

${table(['Field', 'Finding'], [['Domain', e.role.domain], ['Function', e.role.function], ['Seniority', e.role.seniority], ['Team', e.role.team], ['Place', e.role.place]])}

## B) Match with CV

${table(['What they ask for', 'How much it matters', 'Match', 'Your proof'], e.needs.map((n) => [n.need, IMPORTANCE[n.importance], n.match, n.proof ?? 'No proof']))}

### Gaps

${e.gaps.map((g) => `- **${g.gap}** ${g.answer}`).join('\n') || '- None found.'}

## C) Level and Strategy

${e.level_plan}

## D) Comp and Demand

${bullets([`Stated: ${e.pay.stated ?? 'nothing'}`, `Market: ${e.pay.market}`])}

## E) Customization Plan

${bullets(e.cv_plan)}

## F) Interview Plan

${bullets(e.interview.rounds)}

${table(['Question', 'Why they ask', 'Answer with'], e.interview.questions.map((q) => [q.question, q.why, q.use]))}

## G) Posting Legitimacy

**${e.legitimacy.tier}**

${bullets(e.legitimacy.signals)}

## Verdict (lead)

${e.verdict}

## Risk Summary

${bullets(e.risks)}

## Score Evidence

${table(['Part', 'Rating'], Object.entries(e.fit).map(([part, mark]) => [part, mark ?? 'not rated']))}

Sources:

${bullets([...new Set(sources.map((s) => s.source))])}

## Keywords extracted

${e.keywords.join(', ')}

## Job Description (archived verbatim)

${post}

## Machine Summary

\`\`\`yaml
${yaml.dump(machine, { lineWidth: -1 }).trim()}
\`\`\`
`;
}

/** Write the report and its tracker row. Returns the report number. */
export const saveReport = ({ job, evaluation, research, post, number }, root = getCallbackRoot()) =>
  fileReport({ job, number, markdown: reportMarkdown({ job, evaluation, research, post }), score: evaluation.score, note: evaluation.verdict }, root);

/** A job the user applied to without the agent: the post as it was read, so the app can follow it up. Returns the report number. */
export async function recordJob({ job, post }, root = getCallbackRoot()) {
  const note = 'Added by hand after applying. Not studied yet.';
  const number = await fileReport({ job, score: job.score, note, markdown: `# ${job.company} — ${job.title}

**Date:** ${today()}
**URL:** ${job.url}
**Score:** ${job.score ? `${job.score}/5, from the post alone` : 'N/A'}
**Legitimacy:** ${job.trust.verdict === 'fake' ? 'Suspicious' : 'Proceed with Caution'}
**PDF:** none

${note}

## Job Description (archived verbatim)

${post || 'The post could not be read.'}
` }, root);
  saveKit(number, { job_id: job.id, url: job.url, company: job.company, title: job.title }, root);
  return number;
}

/**
 * A company wrote to them about a job I knew nothing of. Its name and the title make it an application, and what they paste next says how far it really got. Returns the number of its report.
 * `keeps` in its kit: they work there now, so what it offers is for staying. It is kept, because once they sign elsewhere the CV says otherwise.
 */
export async function recordTalk({ company, title }, root = getCallbackRoot()) {
  const known = loadApplications(root).find((entry) => companyKey(entry.company) === companyKey(company) && titleKey(entry.title) === titleKey(title));
  if (known && !/^evaluated$/i.test(known.status)) return known.n;
  const n = known?.n ?? String(Number(await recordJob({ job: { id: null, url: '', company, title, score: null, trust: { verdict: null } }, post: 'You told me about this one yourself, so I have no post.' }, root)));
  await run(process.execPath, [path.join(CODE_ROOT, 'engine/set-status.mjs'), '--report', n, 'Applied', '--json'], { env: { ...process.env, CALLBACK_ROOT: root }, timeout: 60_000 });
  if (oneOf(currentEmployers(root))(company)) saveKit(n, { keeps: true }, root);
  return n;
}

/** With `number`, a job studied again keeps its number and file. Otherwise it gets the next number, and a row for the same job is updated rather than added. */
async function fileReport({ job, markdown, score, note, number: kept = null }, root) {
  const held = kept ? null : await reserveReportNumbers(1);
  const number = formatReportNumber(Number(kept ?? held[0]));
  try {
    const name = (kept && readdirSync(path.join(root, 'reports')).find((file) => file.startsWith(`${number}-`) && file.endsWith('.md'))) || `${number}-${slug(job.company)}-${today()}.md`;
    mkdirSync(path.join(root, 'reports'), { recursive: true });
    const file = path.join(root, 'reports', name);
    // A report written before Callback may hold the user's own notes, so it is kept beside the new one's data.
    if (kept && !loadKit(number, root) && existsSync(file)) {
      mkdirSync(path.join(root, 'data', 'old-reports'), { recursive: true });
      copyFileSync(file, path.join(root, 'data', 'old-reports', name));
    }
    writeWhole(file, markdown);
    const additions = path.join(root, 'batch', 'tracker-additions');
    mkdirSync(additions, { recursive: true });
    // Follow-ups count from the day they applied, so a second look must not move it.
    const date = kept && job.tracked?.date && job.tracked.status !== 'Evaluated' ? job.tracked.date : today();
    const notes = [cell(note), job.posted ? `posted: ${job.posted}` : null].filter(Boolean).join('; ');
    const line = path.join(additions, `${number}-${slug(job.company)}.tsv`);
    writeWhole(line, [
      ['num', 'date', 'company', 'role', 'status', 'score', 'pdf', 'report', 'notes', 'url'],
      [Number(number), date, cell(job.company) || '?', cell(job.title), 'Evaluated', score ? `${score.toFixed(1)}/5` : 'N/A', '❌', `[${number}](reports/${name})`, notes, job.url],
    ].map((row) => row.join('\t')).join('\n'));
    const { stderr } = await run(process.execPath, [path.join(CODE_ROOT, 'engine/merge-tracker.mjs')], { cwd: root });
    // The tracker leaves a line that it refuses where it was, and calls that no failure.
    if (existsSync(line)) {
      rmSync(line);
      console.error((stderr.match(/Skipping .*/g) ?? ['merge-tracker.mjs did not say why']).join('\n')); // its other lines can quote a row, with the notes on it
      // Final: a second try would study it again, and the line would be the same.
      const why = stderr.match(/Skipping .*?: (Row #\d+ has .*)/)?.[1];
      throw Object.assign(new Error(`I could not add this job to your list${why ? `. ${why}` : `, because ${cell(job.title) ? 'the list did not take its line' : 'its post gives no job title'}.`} What I found is in reports/${name}.`), { final: true });
    }
  } finally {
    if (held) await releaseReportNumbers(held);
  }
  return number;
}
