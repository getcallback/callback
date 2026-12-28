/** The questions an application form really asks, where the job site publishes them. */
import { DEFAULT_USER_AGENT } from '../engine/user-agent.mjs';
import { refusesSoftware } from './refused.mjs';

const GREENHOUSE = /(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io\/(?:embed\/job_app\?for=)?([a-z0-9_-]+)\/jobs\/(\d+)/i;
// Filled in from the profile or by hand, so there is nothing to write.
const FILLER = "(?:(?:what(?:['’]s)?|is|are|your|an?|the|please|links?|urls?|to|attach|upload|provide|add|enter|share|include|personal|public|current|or|and|any|of)[\\s/,&:]+)*";
const KNOWN_FIELD = new RegExp(`^(?:(?:(?:first|last|full|preferred|legal)\\s+)*name$|e-?mail|phone|location|country)|^${FILLER}(?:resume|résumé|cv|cover letter|linkedin|github|website|portfolio)\\b|\\b(?:gender|race|ethnicity|ethnic|veteran|disability|disabilities|pronouns?|sexual orientation|transgender)\\b`, 'i');
const COMMON = ['Why do you want to work here?', 'Tell us about the work you are most proud of that relates to this role.', 'What is your expected pay?', 'What is your notice period?', 'Where are you based, and can you work from our office as this role asks?'];
const LEVER = /jobs\.(?:eu\.)?lever\.co\/[^/?#]+\/[0-9a-f-]{36}/i;
const ASHBY = /jobs\.ashbyhq\.com\/([^/?#]+)\/([0-9a-f-]{36})/i;
const ASHBY_QUERY = 'query ApiJobPosting($org: String!, $id: String!) { jobPosting(organizationHostedJobsPageName: $org, jobPostingId: $id) { applicationForm { sections { fieldEntries { field isRequired } } } } }';

/** A form's label without the star that marks it as required. */
const plainLabel = (label) => String(label ?? '').replace(/[\s*\u2731]+$/, '').trim();

const unescape = (text) => text.replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Lever keeps each group of questions as JSON in a hidden field of its form page. */
function leverQuestions(html) {
  const groups = [...html.matchAll(/<input\b[^>]*\[baseTemplate\][^>]*>/g)].map(([tag]) => JSON.parse(unescape(tag.match(/value="([^"]*)"/)?.[1] ?? '{}')));
  return groups.flatMap((group) => group.fields ?? []).filter((field) => field.type !== 'file-upload')
    .map((field) => ({ question: field.text, required: Boolean(field.required), options: (field.options ?? []).map((option) => option.text) }));
}

function ashbyQuestions({ data }) {
  return (data?.jobPosting?.applicationForm?.sections ?? []).flatMap((section) => section.fieldEntries).filter(({ field }) => field.type !== 'File')
    .map(({ field, isRequired }) => ({ question: field.title, required: Boolean(isRequired), options: field.type === 'Boolean' ? ['Yes', 'No'] : (field.selectableValues ?? []).filter((value) => !value.isArchived).map((value) => value.label) }));
}

const greenhouseQuestions = ({ questions = [] }) => questions.filter((q) => q.fields.some((f) => f.type !== 'input_file' && f.type !== 'input_hidden'))
  .map((q) => ({ question: q.label, required: Boolean(q.required), options: q.fields.flatMap((f) => f.values ?? []).map((v) => v.label) }));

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

/** The questions there is something to write for. `real` is false when the site does not publish them, and these are the usual ones. */
export async function formQuestions(url, fetchFn = fetch) {
  const request = requestFor(await onItsBoard(url, fetchFn));
  if (request) {
    const [address, options, read] = request;
    try {
      const res = await fetchFn(address, { ...options, headers: { 'user-agent': DEFAULT_USER_AGENT, ...options.headers }, signal: AbortSignal.timeout(20_000) });
      const asked = res.ok ? (await read(res)).map((q) => ({ ...q, question: plainLabel(q.question) })).filter((q) => q.question && !KNOWN_FIELD.test(q.question)) : null;
      if (asked) return { real: true, questions: asked };
    } catch (err) {
      console.error(`Could not read the questions at ${address}: ${err.message}`); // the usual ones stand in
    }
  }
  return { real: false, questions: COMMON.map((question) => ({ question, required: false, options: [] })) };
}
