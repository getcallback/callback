// encodeURIComponent throws on a lone surrogate, which a JSON string can carry. Every provider that builds a job
// URL from such a field goes through _safe-url.mjs and drops only that posting. The helper: _safe-url.test.mjs.
import { pass, fail, ROOT } from '../helpers.mjs';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\nProviders — job-URL encoding tolerates a lone surrogate (drops the one posting, not the page)');

const load = (f) => import(pathToFileURL(join(ROOT, 'engine/providers/' + f)).href);

// A lone high surrogate survives JSON.parse.
const LONE = '\uD800';

/**
 * @param {string} label
 * @param {() => any} run  returns the parsed job list (or throws)
 * @param {(jobs: any[]) => boolean} ok  true when the clean job survived and the bad one is gone
 */
function check(label, run, ok) {
  let jobs;
  try {
    jobs = run();
  } catch (e) {
    fail(`${label}: threw on a lone-surrogate id (${e.constructor.name}: ${e.message})`);
    return;
  }
  if (ok(jobs)) pass(`${label}: drops the lone-surrogate posting, keeps the rest`);
  else fail(`${label}: unexpected result ${JSON.stringify(jobs)}`);
}

try {
  const { parseDeelBoard } = await load('deel.mjs');
  const deelPage = (rows) => `<script>self.__next_f.push([1,${JSON.stringify(`2:{"jobPostings":${JSON.stringify(rows)}}\n`)}])</script>`;
  check(
    'deel.parseDeelBoard',
    () => parseDeelBoard(
      deelPage([{ id: `${LONE}bad`, title: 'Bad Id' }, { id: 'ok-5', title: 'Good Id' }]),
      { slug: 'x', company: 'X' },
    ),
    (jobs) => jobs.length === 1 && jobs[0].url === 'https://jobs.deel.com/x/job-details/ok-5/overview',
  );

  const { parseInhireResponse } = await load('inhire.mjs');
  check(
    'inhire.parseInhireResponse',
    () => parseInhireResponse(
      { jobsPage: [
        { jobId: `${LONE}bad`, displayName: 'Bad Id', status: 'published' },
        { jobId: 'ok-5', displayName: 'Good Id', status: 'published' },
      ] },
      'X', 'x',
    ),
    (jobs) => jobs.length === 1 && jobs[0].url === 'https://x.inhire.app/vagas/ok-5/good-id',
  );

  const { parseTaleezResponse } = await load('taleez.mjs');
  check(
    'taleez.parseTaleezResponse',
    () => parseTaleezResponse(
      { jobs: [{ id: 1, label: 'Bad Slug', slug: `${LONE}bad` }, { id: 2, label: 'Good Slug', slug: 'ok-2' }] },
      'X', 'x',
    ),
    (jobs) => jobs.length === 1 && jobs[0].url === 'https://taleez.com/apply/ok-2',
  );

  const { parseHibobJobAds } = await load('hibob.mjs');
  check(
    'hibob.parseHibobJobAds',
    () => parseHibobJobAds(
      { jobAdDetails: [{ id: `${LONE}bad`, title: 'Bad Id' }, { id: 'a5', title: 'Good Id' }] },
      'https://x.careers.hibob.com', 'X',
    ),
    (jobs) => jobs.length === 1 && jobs[0].url === 'https://x.careers.hibob.com/jobs/a5',
  );

  const { parseKekaResponse } = await load('keka.mjs');
  check(
    'keka.parseKekaResponse',
    () => parseKekaResponse(
      [{ id: `${LONE}bad`, title: 'Bad Id' }, { id: 5, title: 'Good Id' }],
      'X', 'https://x.keka.com',
    ),
    (jobs) => jobs.length === 1 && jobs[0].url === 'https://x.keka.com/careers/jobdetails/5',
  );

  const { parseDarwinboxResponse } = await load('darwinbox.mjs');
  check(
    'darwinbox.parseDarwinboxResponse',
    () => parseDarwinboxResponse(
      { status: 'success', data: [{ id: `${LONE}bad`, title: 'Bad Id' }, { id: 'a5', title: 'Good Id' }] },
      'X', { origin: 'https://x.darwinbox.in', companyId: 'main' },
    ),
    (jobs) => jobs.length === 1 && jobs[0].url === 'https://x.darwinbox.in/ms/candidatev2/main/careers/jobDetails/a5',
  );

  const { parseRefineSearch } = await load('phenom.mjs');
  check(
    'phenom.parseRefineSearch',
    () => parseRefineSearch(
      { refineSearch: { totalHits: 2, data: { jobs: [
        { jobId: `${LONE}bad`, title: 'Bad' },
        { jobId: 'g-1', title: 'Good' },
      ] } } },
      { origin: 'https://x.phenom.com', urlPrefix: 'careers' },
    ).rows,
    (rows) => rows.length === 1 && rows[0].id === 'g-1',
  );

  // A job_post_url off jobs.polymer.co is rebuilt from the posting id.
  const { parsePolymerPage } = await load('polymer.mjs');
  check(
    'polymer.parsePolymerPage',
    () => parsePolymerPage(
      { items: [
        { id: `${LONE}bad`, title: 'Bad Id', job_post_url: 'https://evil.example/nope' },
        { id: 1008, title: 'Good Id', job_post_url: 'https://evil.example/nope' },
      ], meta: { is_last: true, count: 2 } },
      'Acme',
      'acme',
    ).jobs,
    (jobs) => jobs.length === 1 && jobs[0].url === 'https://jobs.polymer.co/acme/1008',
  );

  const { default: zoho } = await load('zoho-recruit.mjs');
  const zohoRecord = (id, title) => ({ id, Posting_Title: title, Is_Locked: false, Publish: true });
  const zohoPage = `<input type="hidden" value="${JSON.stringify([zohoRecord(`${LONE}bad`, 'Bad Id'), zohoRecord('101', 'Good Id')]).replace(/"/g, '&#34;')}" id="jobs">`;
  const zohoJobs = await zoho.fetch({ name: 'Acme', careers_url: 'https://acme.zohorecruit.com/jobs/Careers' }, { fetchText: async () => zohoPage }).catch((e) => e);
  check(
    'zoho-recruit.fetch',
    () => { if (zohoJobs instanceof Error) throw zohoJobs; return zohoJobs; },
    (jobs) => jobs.length === 1 && jobs[0].url === 'https://acme.zohorecruit.com/jobs/Careers/101',
  );

  const { parseManatalResponse } = await load('manatal.mjs');
  check(
    'manatal.parseManatalResponse',
    () => parseManatalResponse({ results: [{ hash: `${LONE}bad`, position_name: 'Bad Id' }, { hash: 'AB12', position_name: 'Good Id' }] }, 'Acme', 'acme'),
    (jobs) => jobs.length === 1 && jobs[0].url === 'https://www.careers-page.com/acme/job/AB12',
  );

  const { parsePaycom } = await load('paycom.mjs');
  check(
    'paycom.parsePaycom',
    () => parsePaycom({ jobPostingPreviews: [{ jobId: `${LONE}bad`, jobTitle: 'Bad Id' }, { jobId: 101, jobTitle: 'Good Id' }] }, '0123456789ABCDEF0123456789ABCDEF', 'Acme'),
    (jobs) => jobs.length === 1 && jobs[0].url === 'https://www.paycomonline.net/v4/ats/web.php/portal/0123456789ABCDEF0123456789ABCDEF/jobs/101',
  );

  const { parseRemoteJobs } = await load('remote-com.mjs');
  check(
    'remote-com.parseRemoteJobs',
    () => parseRemoteJobs({ jobs: [{ title: 'Bad Id', public_id: `${LONE}bad` }, { title: 'Good Id', public_id: 'good-1' }] }),
    (jobs) => jobs.length === 1 && jobs[0].url === 'https://apply.remote.com/jobs/good-1',
  );

  // An off host hosted_url is rebuilt from the opening id.
  const { parseTrakstarPage } = await load('trakstar.mjs');
  check(
    'trakstar.parseTrakstarPage',
    () => parseTrakstarPage(
      { meta: { total: 2 }, objects: [
        { id: `${LONE}bad`, title: 'Bad Id', hosted_url: 'https://evil.example/nope' },
        { id: 'good1', title: 'Good Id', hosted_url: 'https://evil.example/nope' },
      ] },
      'Acme',
      'acme',
    ).jobs,
    (jobs) => jobs.length === 1 && jobs[0].url === 'https://acme.hire.trakstar.com/jobs/good1/',
  );

  const { parseJobsResponse: parseTalentlinkJobs, parseCriteria: parseTalentlinkCriteria } = await load('talentlink.mjs');
  check(
    'talentlink.parseJobsResponse',
    () => parseTalentlinkJobs(
      { globals: { jobsCount: 2 }, jobs: [{ id: `${LONE}bad`, jobFields: { jobTitle: 'Bad Id' } }, { id: 101, jobFields: { jobTitle: 'Good Id' } }] },
      { detailPage: 'https://acme.recruitmentplatform.com/details.html', company: 'Acme', locations: parseTalentlinkCriteria(null) },
    ).jobs,
    (jobs) => jobs.length === 1 && jobs[0].url === 'https://acme.recruitmentplatform.com/details.html?jobId=101',
  );
} catch (e) {
  fail(`per-provider surrogate tests crashed: ${e.message}`);
}

// ── Source level guard for new providers: no `url` line may call the bare encodeURIComponent. ──
// Narrow on purpose: calls on config values or inside their own try/catch cannot abort a batch.
{
  const dir = join(ROOT, 'engine', 'providers');
  const SHARED_IMPORT = /\bfrom\s*['"]\.\/_safe-url\.mjs['"]/;
  const HELPER_USE = /\bsafeEncodeURIComponent\b/;
  const BARE_ON_URL_LINE = /\burl\s*[:=][^\n]*\bencodeURIComponent\s*\(/;

  // Each must import _safe-url.mjs and call safeEncodeURIComponent. One per line, to avoid merge conflicts.
  const CONVERTED = [
    'darwinbox.mjs',
    'deel.mjs',
    'hibob.mjs',
    'inhire.mjs',
    'keka.mjs',
    'manatal.mjs',
    'paycom.mjs',
    'phenom.mjs',
    'polymer.mjs',
    'remote-com.mjs',
    'taleez.mjs',
    'talentlink.mjs',
    'trakstar.mjs',
    'zoho-recruit.mjs',
  ];

  // Bare calls reviewed as safe: the value comes from config or is already checked.
  const ALLOWLIST = {
    'csod.mjs': 'corpName comes from portals.yml (careers_url), not from the API response',
  };

  let files;
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.mjs') && f !== '_safe-url.mjs');
  } catch (e) {
    files = null;
    fail(`cannot read ${dir}: ${e.message}`);
  }

  if (files) {
    const read = (f) => {
      try { return readFileSync(join(dir, f), 'utf-8'); } catch (e) { return { err: e.message }; }
    };

    const regressed = [];
    for (const f of CONVERTED) {
      const src = read(f);
      if (typeof src !== 'string') { regressed.push(`${f} (unreadable: ${src.err})`); continue; }
      if (!SHARED_IMPORT.test(src)) regressed.push(`${f} (no longer imports _safe-url.mjs)`);
      else if (!HELPER_USE.test(src)) regressed.push(`${f} (imports _safe-url.mjs but no longer calls safeEncodeURIComponent)`);
    }
    if (regressed.length === 0) pass(`all ${CONVERTED.length} converted providers still import and use safeEncodeURIComponent`);
    else fail(`converted provider regressed: ${regressed.join('; ')}`);

    const unimported = [];
    for (const f of files) {
      const src = read(f);
      if (typeof src !== 'string') continue;
      if (HELPER_USE.test(src) && !SHARED_IMPORT.test(src)) unimported.push(f);
    }
    if (unimported.length === 0) pass('no provider references safeEncodeURIComponent without importing it');
    else fail(`safeEncodeURIComponent used without importing _safe-url.mjs in: ${unimported.join(', ')}`);

    const offenders = [];
    for (const f of files) {
      const src = read(f);
      if (typeof src !== 'string') continue;
      const lines = src.split('\n');
      const hits = lines
        .map((line, i) => (BARE_ON_URL_LINE.test(line) ? i + 1 : 0))
        .filter(Boolean);
      if (hits.length === 0) continue;
      if (f in ALLOWLIST) continue; // reviewed — see ALLOWLIST reasons above
      offenders.push(`${f}:${hits.join(',')}`);
    }
    if (offenders.length === 0) {
      pass('no unreviewed provider builds a job URL with a bare encodeURIComponent');
    } else {
      fail(`bare encodeURIComponent on a job-URL line (route it through _safe-url.mjs, or add to ALLOWLIST with a reason): ${offenders.join('; ')}`);
    }

    // Positive control: a regex that matches nothing must fail here.
    const planted = 'jobs.push({ url: `${o}/j/${encodeURIComponent(id)}` });';
    if (BARE_ON_URL_LINE.test(planted)) pass('positive control: guard fires on a bare encodeURIComponent job-URL line');
    else fail('positive control: guard no longer detects the bare shape it exists to forbid');

    const clean = 'jobs.push({ url: `${o}/j/${safeEncodeURIComponent(id)}` });';
    if (!BARE_ON_URL_LINE.test(clean)) pass('negative control: a safeEncodeURIComponent job-URL line is not flagged');
    else fail('negative control: guard flags the helper call it is meant to allow');
  }
}
