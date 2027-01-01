/** The questions an application form really asks, where the job site publishes them, and what it asks about their past. */
import { parsePeriod } from '../engine/cv-experience-order.mjs';
import { cutText } from '../engine/lib/cut-text.mjs';
import { guardPosting, visibleMarkup } from '../engine/posting-guard.mjs';
import { decodeEntities } from '../engine/providers/_html-entities.mjs';
import { htmlToText } from '../engine/providers/_html-to-text.mjs';
import { DEFAULT_USER_AGENT } from '../engine/user-agent.mjs';
import { isLetterLabel } from '../web/src/lib/apply/resume-label.mjs';
import { onPage } from '../web/src/lib/cv-page/paper.mjs';
import { goesOn, plain } from './cv-text.mjs';
import { oneOf } from './network.mjs';
import { isBreak, noNotice } from './person.mjs';
import { refusesSoftware } from '../engine/lib/refused.mjs';

const GREENHOUSE = /(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io\/(?:embed\/job_app\?for=)?([a-z0-9_-]+)\/jobs\/(\d+)/i;
// Filled in from the profile or by hand, so there is nothing to write.
const FILLER = "(?:(?:what(?:['’]s)?|is|are|your|an?|the|please|links?|urls?|to|attach|upload|provide|add|enter|share|include|personal|public|current|or|and|any|of)[\\s/,&:]+)*";
const KNOWN_FIELD = new RegExp(`^(?:(?:(?:first|last|full|preferred|legal)\\s+)*name$|e-?mail|phone|location|country)|^${FILLER}(?:resume|résumé|cv|cover letter|linkedin|github|website|portfolio)\\b|\\b(?:gender|race|ethnicity|ethnic|veteran|disability|disabilities|pronouns?|sexual orientation|transgender)\\b`, 'i');
const COMMON = ['Why do you want to work here?', 'Tell us about the work you are most proud of that relates to this role.', 'What is your expected pay?', 'What is your notice period?', 'Where are you based, and can you work from our office as this role asks?'];
const LEVER = /jobs\.(?:eu\.)?lever\.co\/[^/?#]+\/[0-9a-f-]{36}/i;
const ASHBY = /jobs\.ashbyhq\.com\/([^/?#]+)\/([0-9a-f-]{36})/i;
const ASHBY_QUERY = 'query ApiJobPosting($org: String!, $id: String!) { jobPosting(organizationHostedJobsPageName: $org, jobPostingId: $id) { applicationForm { sections { fieldEntries { field descriptionHtml isRequired } } } } }';

/** A form's label without the star that marks it as required. */
const plainLabel = (label) => String(label ?? '').replace(/[\s*\u2731]+$/, '').trim();

const unescape = (text) => text.replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** The small text under a question: how long the answer should be, or what belongs in it. Some of them are privacy notices of many pages. */
function smallText(...markup) {
  // Greenhouse sends its tags as entities, so what a page hides is looked for before and after they are read.
  const shown = visibleMarkup(decodeEntities(visibleMarkup(markup.filter((part) => typeof part === 'string').join('\n'))));
  const under = cutText(guardPosting(htmlToText(shown)).clean.trim(), 600);
  return under && { under };
}

/** Lever keeps each group of questions as JSON in a hidden field of its form page. */
function leverQuestions(html) {
  const groups = [...html.matchAll(/<input\b[^>]*\[baseTemplate\][^>]*>/g)].map(([tag]) => JSON.parse(unescape(tag.match(/value="([^"]*)"/)?.[1] ?? '{}')));
  return groups.flatMap(({ fields, instructions }) => (fields ?? []).filter((field) => field.type !== 'file-upload')
    .map((field, i) => ({ question: field.text, required: Boolean(field.required), options: (field.options ?? []).map((option) => option.text), ...smallText(!i && instructions, field.description) })));
}

function ashbyQuestions({ data }) {
  return (data?.jobPosting?.applicationForm?.sections ?? []).flatMap((section) => section.fieldEntries)
    .map(({ field, isRequired, descriptionHtml }) => (field.type === 'File' ? { question: field.title, file: true } : { question: field.title, required: Boolean(isRequired), options: field.type === 'Boolean' ? ['Yes', 'No'] : (field.selectableValues ?? []).filter((value) => !value.isArchived).map((value) => value.label), ...smallText(descriptionHtml) }));
}

const greenhouseQuestions = ({ questions = [] }) => questions.map((q) => (q.fields.some((f) => f.type !== 'input_file' && f.type !== 'input_hidden')
  ? { question: q.label, required: Boolean(q.required), options: q.fields.flatMap((f) => f.values ?? []).map((v) => v.label), ...smallText(q.description) } : { question: q.label, file: true }));

/** How to ask each site for its questions: the request, and how to read the reply. */
function requestFor(url) {
  const [, board, job] = url.match(GREENHOUSE) ?? [];
  if (board) return [`https://boards-api.greenhouse.io/v1/boards/${board}/jobs/${job}?questions=true`, {}, async (res) => greenhouseQuestions(await res.json())];
  const [lever] = url.match(LEVER) ?? [];
  if (lever) return [`https://${lever}/apply`, {}, async (res) => leverQuestions(await res.text())];
  const [, org, id] = url.match(ASHBY) ?? [];
  if (org) return ['https://jobs.ashbyhq.com/api/non-user-graphql?op=ApiJobPosting', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ operationName: 'ApiJobPosting', query: ASHBY_QUERY, variables: { org: decodeURIComponent(org), id } }) }, async (res) => ashbyQuestions(await res.json())];
  return null;
}

/** A job on the employer's own site can carry only Greenhouse's number for it. Greenhouse says whose board that is. */
async function onItsBoard(url, fetchFn) {
  const [, job] = url.match(/[?&]gh_jid=(\d+)/) ?? [];
  if (!job || GREENHOUSE.test(url) || refusesSoftware(url)) return url;
  const res = await fetchFn(`https://boards.greenhouse.io/embed/job_app?token=${job}`, { headers: { 'user-agent': DEFAULT_USER_AGENT }, redirect: 'manual', signal: AbortSignal.timeout(20_000) }).catch(() => null);
  const [, board] = res?.headers.get('location')?.match(/[?&]for=([\w-]+)/) ?? [];
  return board ? `https://boards.greenhouse.io/${board}/jobs/${job}` : url;
}

/** The questions there is something to write for. `real` is false when the site does not publish them, and these are the usual ones. `no_letter`: the form has no place for one. Lever does not say. */
export async function formQuestions(url, fetchFn = fetch) {
  const request = requestFor(await onItsBoard(url, fetchFn));
  if (request) {
    const [address, options, read] = request;
    try {
      const res = await fetchFn(address, { ...options, headers: { 'user-agent': DEFAULT_USER_AGENT, ...options.headers }, signal: AbortSignal.timeout(20_000) });
      const fields = res.ok ? (await read(res)).map((q) => ({ ...q, question: plainLabel(q.question) })) : null;
      const noLetter = fields?.length && !LEVER.test(address) && !fields.some((q) => isLetterLabel(q.question));
      if (fields) return { real: true, ...(noLetter && { no_letter: true }), questions: fields.filter((q) => q.question && !q.file && !KNOWN_FIELD.test(q.question)) };
    } catch (err) {
      console.error(`Could not read the questions at ${address}: ${err.message}`); // the usual ones stand in
    }
  }
  return { real: false, questions: COMMON.map((question) => ({ question, required: false, options: [] })) };
}

/** "Mar 2024 - Now" as a form asks for it. `dates` stays as it was written when no year can be read in it. */
function spanOf(dates) {
  const { start: from = null, end: to = null } = parsePeriod(dates) ?? {};
  return { dates, from, to: to?.year === Infinity ? null : to, now: to?.year === Infinity };
}

/** "B.Tech in Computer Science", "BSc, Physics" and "MSc Physics": the degree, and what it is in. Any other title is left whole. */
function degreeOf(title) {
  const [, degree, subject = ''] = title.match(/^((?:[^()]|\([^)]*\))+?)(?:,| in)\s+(.+)$/i) ?? title.match(/^((?:Ph\.? ?D|MBA|[BM]\.? ?(?:Sc|S|A|E|Tech|Eng|Com))\.?(?: \(Hon[^)]*\))?)\s+(?!of\b)(.+)$/i) ?? [null, title];
  return { degree, subject };
}

// "Languages" is a heading for Python as often as for Hindi.
const tongues = new Set(['mandarin', 'farsi', 'tagalog', 'flemish']);
const names = new Intl.DisplayNames('en', { type: 'language', fallback: 'none' });
for (let i = 0; i < 676; i++) tongues.add(names.of(String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26)))?.toLowerCase());
const isTongue = (words) => tongues.has(words.match(/^\p{L}+/u)?.[0].toLowerCase());
/** "English (native), Hindi, fluent": each language with how well they speak it. */
const spokenIn = (line) => line.split(/\s*[;,|]\s*(?![^(]*\))/).reduce((all, words) => {
  if (!isTongue(words)) return all.length ? [...all.slice(0, -1), { ...all.at(-1), level: words }] : all;
  const [, name, ...levels] = words.match(/^(.+?)\s*(?:\(([^)]+)\)|[:\u2013\u2014-]\s*(.+)|\s([ABC][12]\S*))?$/);
  return [...all, { name, level: levels.find(Boolean) ?? '' }];
}, []);

/** "Example Services Ltd (client: a bank)" is employed by Example Services Ltd, and a form asks for the employer. */
const withoutClient = (company) => company.replace(/(?<=\S)\s*\((?:end )?client\b[^)]*\)$/i, '');

/**
 * What a form asks about their past, from the CV that goes with it, so both say the same.
 * @param {object} cv the page as `cvFiles().json` keeps it
 * @param {object} [profile] a job they told me they left is over, also while its CV still says "Now"
 */
export function pastOf(cv, profile = {}) {
  const gone = noNotice(profile) && profile.cover_letter.left_company;
  const isOver = gone === true ? (_, i) => i === 0 : gone ? oneOf([gone]) : () => false;
  const [experience, education, skills] = ['experience', 'education', 'skills'].map((part) => (onPage(cv, part) ? cv[part] : []));
  const more = (cv.more ?? []).filter(({ id }) => onPage(cv, id));
  const items = ({ items: all }) => (Array.isArray(all) ? all : all.split(' | ')).map(plain).filter(Boolean);
  const tells = (name) => /languages?$/i.test(name ?? '');
  return {
    jobs: experience.filter((job) => !isBreak(job)).map(({ role, company, location, dates, context, bullets = [] }, i) => ({ title: plain(role), company: withoutClient(plain(company)), place: plain(location ?? ''), ...spanOf(dates ?? ''), ...(goesOn(dates ?? '') && isOver(plain(company), i) && { now: false, left: true }), did: [context, ...bullets.map((line) => `- ${line}`)].filter(Boolean).map(plain) })),
    schools: education.map(({ title, org, year, description }) => {
      const { from, ...span } = spanOf(String(year ?? ''));
      // One year alone is the one they finished in.
      return { school: plain(org ?? ''), ...degreeOf(plain(title)), ...span, from: from === span.to ? null : from, result: description?.match(/\bC?GPA\b\W*(\d+(?:\.\d+)?(?:\s*\/\s*\d+)?)/i)?.[1] ?? '' };
    }),
    languages: [...skills.filter(({ category }) => tells(category)).flatMap(items), ...more.filter(({ name }) => tells(name)).flatMap(({ lines }) => lines.map(plain))].flatMap(spokenIn),
    skills: skills.flatMap((group) => items(group).filter((words) => !tells(group.category) || !isTongue(words))).join(', '),
  };
}
