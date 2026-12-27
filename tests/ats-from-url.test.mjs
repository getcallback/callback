// tests/ats-from-url.test.mjs — the hiring system and board a link names
import { pass, fail } from './helpers.mjs';
import { atsFromUrl } from '../engine/lib/board-of-link.mjs';

console.log('\natsFromUrl — the board a link names');

const check = (ok, msg) => (ok ? pass(msg) : fail(msg));

// URL -> (ats, slug), keyed the way data/cache/ats-companies lists them
const cases = [
  ['https://job-boards.greenhouse.io/coinbase/jobs/123', 'greenhouse', 'coinbase'],
  ['https://boards.greenhouse.io/embed/job_app?for=Acme&token=1', 'greenhouse', 'acme'],
  ['https://jobs.eu.lever.co/kraken/abc', 'lever', 'kraken'],
  ['https://jobs.ashbyhq.com/Solana%20Foundation/abc', 'ashby', 'solana foundation'],
  ['https://wf.wd1.myworkdayjobs.com/en-US/WellsFargoJobs/job/NC/X_R1', 'workday', 'wf|wd1|wellsfargojobs'],
  ['https://wf.wd1.myworkdayjobs.com/wday/cxs/wf/WellsFargoJobs/jobs', 'workday', 'wf|wd1|wellsfargojobs'],
  ['https://wd5.myworkdaysite.com/recruiting/guidewire/external/job/Foster-City/X_R1', 'workday', 'guidewire|wd5|external'],
  ['https://wd5.myworkdaysite.com/en-US/recruiting/guidewire/external/job/Foster-City/X_R1', 'workday', 'guidewire|wd5|external'],
  ['https://careers-acme.icims.com/jobs/1/job', 'icims', 'acme'],
  ['https://apply.workable.com/anza/j/ABC/', 'workable', 'anza'],
  ['https://apply.workable.com/api/v1/widget/accounts/Anza?details=true', 'workable', 'anza'],
  ['https://boards-api.greenhouse.io/v1/boards/Anthropic/jobs', 'greenhouse', 'anthropic'],
  ['https://api.lever.co/v0/postings/Mistral', 'lever', 'mistral'],
  ['https://api.eu.lever.co/v0/postings/Kraken', 'lever', 'kraken'],
  ['https://api.ashbyhq.com/posting-api/job-board/Andela?includeCompensation=true', 'ashby', 'andela'],
];
for (const [url, ats, slug] of cases) {
  const got = atsFromUrl(url);
  check(got.ats === ats && got.slug === slug, `atsFromUrl ${url} -> ${ats}:${slug} (got ${got.ats}:${got.slug})`);
}
const custom = atsFromUrl('https://acme.com/careers?gh_jid=42');
check(custom.ats === 'greenhouse' && custom.slug === null, 'atsFromUrl: gh_jid on a custom domain is Greenhouse with an unknown board token');
const workableShare = atsFromUrl('https://apply.workable.com/j/ABC123');
check(workableShare.ats === 'workable' && workableShare.slug === null, 'atsFromUrl: Workable /j/<shortcode> share link has no account slug');
for (const incomplete of [
  'https://boards-api.greenhouse.io/v1/boards',
  'https://api.lever.co/v0/postings',
  'https://api.ashbyhq.com/posting-api/job-board',
  'https://apply.workable.com/api/v1/widget/accounts',
  'https://wf.wd1.myworkdayjobs.com/wday/cxs/wf',
]) {
  check(atsFromUrl(incomplete).ats === null, `atsFromUrl: incomplete API path ${incomplete} has no ATS match`);
}
check(atsFromUrl('https://acme.notion.site/Role').ats === null, 'atsFromUrl: unknown host has no ATS');
check(atsFromUrl('https://wd5.myworkdaysite.com/recruiting/guidewire').ats === null, 'atsFromUrl: a myworkdaysite path without a site has no ATS match');
// A stray % in a pasted link is not a valid escape and must not throw.
check(atsFromUrl('https://boards.greenhouse.io/acme/jobs/50%-remote').slug === 'acme', 'atsFromUrl: a stray % in the path does not throw, and the board is still read');
