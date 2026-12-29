// A site that changes its answer, or puts a page in front of it, must be an error. Read as an empty board it is a day
// without new jobs that nobody notices.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fail, pass, ROOT } from '../helpers.mjs';

const { loadProviders } = await import(pathToFileURL(join(ROOT, 'engine/providers/_registry.mjs')).href);
const providers = await loadProviders(join(ROOT, 'engine/providers'));

console.log('\nProviders — an answer in another shape');

const BOARDS = [
  { provider: 'greenhouse', careers_url: 'https://job-boards.greenhouse.io/acme' },
  { provider: 'ashby', careers_url: 'https://jobs.ashbyhq.com/acme' },
  { provider: 'lever', careers_url: 'https://jobs.lever.co/acme' },
  { provider: 'workday', careers_url: 'https://acme.wd5.myworkdayjobs.com/Careers', none: { total: 0, jobPostings: [] } },
  { provider: 'phenom', careers_url: 'https://careers.acme.example', phenom: { lang: 'en_us', country: 'us' }, none: { refineSearch: { status: 200, totalHits: 0, data: { jobs: [] } } } },
  { provider: 'eightfold', careers_url: 'https://acme.eightfold.ai/careers', none: { positions: [], count: 0 } },
  { provider: 'oraclecloud', careers_url: 'https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1', none: { items: [{ TotalJobsCount: 0, requisitionList: [] }] } },
  { provider: 'workable', careers_url: 'https://apply.workable.com/acme', none: { name: 'Acme', jobs: [] } },
  { provider: 'personio', careers_url: 'https://acme.jobs.personio.de', none: '<?xml version="1.0"?><workzag-jobs></workzag-jobs>' },
  { provider: 'jazzhr', careers_url: 'https://acme.applytojob.com/apply', none: "<div class='jobs-list'><h2>There are no open positions at this time.</h2></div>" },
  { provider: 'weworkremotely' },
  { provider: 'nodesk' },
];

const read = (board, body) => providers.get(board.provider).fetch({ name: 'Acme', ...board }, {
  fetchText: async () => body,
  fetchJson: async () => JSON.parse(body),
  sleep: async () => {},
}).then((jobs) => `${jobs.length} jobs`, () => 'an error');

for (const board of BOARDS) {
  const answers = { 'an object without the list': '{"data":{"openings":[]}}', 'the page of a bot check': '<html><title>Just a moment</title></html>' };
  const silent = [];
  for (const [what, body] of Object.entries(answers)) if (await read(board, body) !== 'an error') silent.push(what);
  const none = board.none ? await read(board, typeof board.none === 'string' ? board.none : JSON.stringify(board.none)) : '0 jobs';
  if (!silent.length && none === '0 jobs') pass(`${board.provider}: a changed answer is an error, and a board without jobs is not`);
  else fail(`${board.provider}: read as no jobs: ${silent.join(', ') || 'nothing'}; a board without jobs gave ${none}`);
}
