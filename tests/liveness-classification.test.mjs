// When a job page or its board says that a job is open, closed or unclear.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pass, fail, ROOT } from './helpers.mjs';

console.log('Liveness classification');

try {
  const { classifyLiveness } = await import(pathToFileURL(join(ROOT, 'engine/liveness-core.mjs')).href);

  const expiredChromeApply = classifyLiveness({
    finalUrl: 'https://example.com/jobs/closed-role',
    bodyText: 'Company Careers\nApply\nThe job you are looking for is no longer open.',
    applyControls: [],
  });
  if (expiredChromeApply.result === 'expired') {
    pass('Expired pages are not revived by nav/footer "Apply" text');
  } else {
    fail(`Expired page misclassified as ${expiredChromeApply.result}`);
  }

  const activeWorkdayPage = classifyLiveness({
    finalUrl: 'https://example.workday.com/job/123',
    bodyText: [
      '663 JOBS FOUND',
      'Senior AI Engineer',
      'Join our applied AI team to ship production systems, partner with customers, and own delivery across evaluation, deployment, and reliability.',
    ].join('\n'),
    applyControls: ['Apply for this Job'],
  });
  if (activeWorkdayPage.result === 'active') {
    pass('Visible apply controls still keep real job pages active');
  } else {
    fail(`Active job page misclassified as ${activeWorkdayPage.result}`);
  }

  const closedMycareersfuture = classifyLiveness({
    finalUrl: 'https://www.mycareersfuture.gov.sg/job/engineering/senior-staff-embedded-software-engineer',
    bodyText: [
      'Senior Staff Embedded Software Engineer',
      'MaxLinear Asia Singapore Private Limited',
      '9 applications    Posted 27 Oct 2025    Closed on 26 Nov 2025',
      'Applications have closed for this job',
      'Log in to Apply',
      "You'll need to log in with Singpass to verify your identity.",
      'Roles & Responsibilities: design, develop and maintain embedded firmware for broadband communications ICs.',
    ].join('\n'),
    applyControls: ['Log in to Apply'],
  });
  if (closedMycareersfuture.result === 'expired') {
    pass('Closed postings with "Applications have closed" banner are detected');
  } else {
    fail(`Closed mycareersfuture posting misclassified as ${closedMycareersfuture.result}`);
  }

  // Welcome to the Jungle renders its closure banner with a typographic
  // apostrophe (U+2019), not the ASCII one the pattern was spelled with, so the
  // banner never matched and a closed posting came back "uncertain".
  const closedWttjTypographicApostrophe = classifyLiveness({
    status: 200,
    finalUrl: 'https://www.welcometothejungle.com/fr/companies/acme/jobs/graphiste_paris',
    bodyText: [
      'Cette offre n’est plus disponible.',
      'ACME',
      'Graphiste & Motion Designer',
      'CDI    Paris    Télétravail fréquent',
      'Descriptif du poste : conception d’identités visuelles et d’animations pour les campagnes de la marque.',
      'Profil recherché : 3 ans d’expérience minimum, maîtrise de la suite Adobe et d’After Effects.',
    ].join('\n'),
    applyControls: [],
  });
  if (closedWttjTypographicApostrophe.result === 'expired') {
    pass('Closure banners written with a typographic apostrophe are detected');
  } else {
    fail(`WTTJ closed posting misclassified as ${closedWttjTypographicApostrophe.result}`);
  }

  // Same normalization, accent side: the pattern is spelled "pourvu" but the
  // page says "pourvue"/"déjà" with diacritics.
  const closedAccentedBanner = classifyLiveness({
    status: 200,
    finalUrl: 'https://example.fr/offres/directeur-artistique',
    bodyText: [
      'Offre déjà pourvue',
      'Directeur artistique',
      'Cette annonce est conservée à titre d’archive.',
      'Missions : direction de création, suivi de production, relation client sur les campagnes annuelles.',
    ].join('\n'),
    applyControls: [],
  });
  if (closedAccentedBanner.result === 'expired') {
    pass('Accented French closure banners are detected');
  } else {
    fail(`Accented French banner misclassified as ${closedAccentedBanner.result}`);
  }

  const cloudflareChallenge = classifyLiveness({
    status: 403,
    finalUrl: 'https://www.pracuj.pl/praca/sap-consultant,oferta,1004870954',
    bodyText: 'www.pracuj.pl\nJust a moment...\nPerforming security verification\nThis website uses a security service to protect against malicious bots.\nRay ID: a06489bab8bc4cd7\nPerformance and Security by Cloudflare',
    applyControls: [],
  });
  if (cloudflareChallenge.result === 'uncertain' && cloudflareChallenge.code === 'bot_challenge') {
    pass('Cloudflare anti-bot challenge pages are uncertain, not expired');
  } else {
    fail(`Cloudflare challenge misclassified as ${cloudflareChallenge.result} (${cloudflareChallenge.code})`);
  }

  const blocked403 = classifyLiveness({
    status: 403,
    finalUrl: 'https://www.pracuj.pl/praca/sap-consultant,oferta,1004870954',
    bodyText: 'Access denied',
    applyControls: [],
  });
  if (blocked403.result === 'uncertain' && blocked403.code === 'access_blocked') {
    pass('HTTP 403 is treated as access-blocked (uncertain), not expired');
  } else {
    fail(`HTTP 403 misclassified as ${blocked403.result} (${blocked403.code})`);
  }

  const activePolishPosting = classifyLiveness({
    status: 200,
    finalUrl: 'https://www.pracuj.pl/praca/administrator-sap-utilities-warszawa,oferta,1004870954',
    bodyText: 'Administrator SAP Utilities. Connectis_. Siedziba firmy: Chmielna 71, Warszawa. '.repeat(6),
    applyControls: ['Aplikuj Aplikuj na ogłoszenie'],
  });
  if (activePolishPosting.result === 'active') {
    pass('Polish "Aplikuj" apply control marks a loaded posting active');
  } else {
    fail(`Polish apply control not recognized: ${activePolishPosting.result} (${activePolishPosting.code})`);
  }

  const redirectedOffPosting = classifyLiveness({
    status: 200,
    requestedUrl: 'https://jobs.careers.microsoft.com/professionals/us/en/job/1399802/Intune-Support-Engineer',
    finalUrl: 'https://apply.careers.microsoft.com/careers?start=0&sort_by=timestamp',
    bodyText: 'Search jobs. Partner Marketing Manager. Software Engineer II. Browse all open positions at Microsoft. '.repeat(6),
    applyControls: ['Apply now', 'Apply now', 'Apply now'],
  });
  if (redirectedOffPosting.result === 'uncertain' && redirectedOffPosting.code === 'redirected_off_posting') {
    pass('Dead permalink 301 to a generic listing is uncertain, not revived by other jobs\' Apply buttons');
  } else {
    fail(`Off-posting redirect misclassified as ${redirectedOffPosting.result} (${redirectedOffPosting.code})`);
  }

  const redirectKeepingJobId = classifyLiveness({
    status: 200,
    requestedUrl: 'https://boards.greenhouse.io/acme/jobs/4567890',
    finalUrl: 'https://job-boards.greenhouse.io/acme/jobs/4567890',
    bodyText: 'Senior AI Engineer. Own delivery across evaluation, deployment, and reliability at Acme. '.repeat(6),
    applyControls: ['Apply for this Job'],
  });
  if (redirectKeepingJobId.result === 'active') {
    pass('Redirect that keeps the job id (board migration) still classifies active');
  } else {
    fail(`Same-job redirect misclassified as ${redirectKeepingJobId.result} (${redirectKeepingJobId.code})`);
  }

  // Liveness API rung (liveness-api.mjs) — the zero-token ATS first rung. We test the
  // pure URL→API resolution + SSRF guard; the network fetch is conservative by
  // construction (only 404/410→expired, 200→active, else null→Playwright fallback).
  const { resolveAtsApi, classifyAshbyBoard, checkLivenessViaApi } = await import(pathToFileURL(join(ROOT, 'engine/liveness-api.mjs')).href);
  const ghApi = resolveAtsApi('https://boards.greenhouse.io/acme/jobs/4567890');
  if (ghApi?.ats === 'greenhouse' && ghApi.apiUrl === 'https://boards-api.greenhouse.io/v1/boards/acme/jobs/4567890') {
    pass('resolveAtsApi maps a Greenhouse posting to its per-job API URL');
  } else {
    fail(`Greenhouse API URL wrong: ${JSON.stringify(ghApi)}`);
  }
  const lvApi = resolveAtsApi('https://jobs.lever.co/acme/abc-123-def');
  if (lvApi?.ats === 'lever' && lvApi.apiUrl === 'https://api.lever.co/v0/postings/acme/abc-123-def') {
    pass('resolveAtsApi maps a Lever posting to its per-job API URL');
  } else {
    fail(`Lever API URL wrong: ${JSON.stringify(lvApi)}`);
  }
  const lvEuApi = resolveAtsApi('https://jobs.eu.lever.co/acme-eu/abc-123-def');
  if (lvEuApi?.ats === 'lever' && lvEuApi.apiUrl === 'https://api.eu.lever.co/v0/postings/acme-eu/abc-123-def') {
    pass('resolveAtsApi maps an EU Lever posting to api.eu.lever.co');
  } else {
    fail(`Lever EU API URL wrong: ${JSON.stringify(lvEuApi)}`);
  }
  if (resolveAtsApi('https://example.com/jobs/123') === null) {
    pass('resolveAtsApi returns null for non-ATS URLs (→ Playwright fallback)');
  } else {
    fail('resolveAtsApi should return null for an unknown host');
  }
  if (resolveAtsApi('https://boards.greenhouse.io/acme/jobs/not-a-number') === null
      && resolveAtsApi('http://boards.greenhouse.io/acme/jobs/123') === null) {
    pass('resolveAtsApi rejects non-numeric Greenhouse ids and non-https (SSRF guard)');
  } else {
    fail('resolveAtsApi guard failed (bad id or http accepted)');
  }
  // Workday: per-job CXS endpoint. Job path is genuinely multi-segment (a location
  // slug + a title slug), which is why resolveAtsApi's SSRF guard uses isSafeValue
  // (component-by-component) instead of the single-segment SAFE_SEGMENT check.
  const wdApi = resolveAtsApi('https://acme.wd1.myworkdayjobs.com/en-US/External/job/Toronto-ON-CAN/Agentic-AI-Engineer_R260010125');
  if (wdApi?.ats === 'workday'
      && wdApi.apiUrl === 'https://acme.wd1.myworkdayjobs.com/wday/cxs/acme/External/job/Toronto-ON-CAN/Agentic-AI-Engineer_R260010125'
      && wdApi.parts?.jobPath === 'Toronto-ON-CAN/Agentic-AI-Engineer_R260010125') {
    pass('resolveAtsApi maps a Workday posting (with locale prefix) to its per-job CXS API URL');
  } else {
    fail(`Workday API URL wrong: ${JSON.stringify(wdApi)}`);
  }
  // Same tenant, no locale prefix in the URL.
  const wdApiNoLocale = resolveAtsApi('https://acme.wd5.myworkdayjobs.com/External/job/Toronto-ON-CAN/Agentic-AI-Engineer_R260010125');
  if (wdApiNoLocale?.ats === 'workday'
      && wdApiNoLocale.apiUrl === 'https://acme.wd5.myworkdayjobs.com/wday/cxs/acme/External/job/Toronto-ON-CAN/Agentic-AI-Engineer_R260010125') {
    pass('resolveAtsApi maps a Workday posting without a locale prefix');
  } else {
    fail(`Workday (no locale) API URL wrong: ${JSON.stringify(wdApiNoLocale)}`);
  }
  // Directory traversal embedded inside one segment (not a bare ".." dot-segment,
  // which the URL parser itself would normalize away before we ever see it) must
  // still be rejected by isSafeValue's per-segment "..": ownership check.
  if (resolveAtsApi('https://acme.wd1.myworkdayjobs.com/External/job/Toronto-ON-CAN/Role..R1') === null) {
    pass('resolveAtsApi rejects ".." embedded in a Workday jobPath segment (SSRF guard)');
  } else {
    fail('resolveAtsApi should reject ".." embedded in a Workday jobPath segment');
  }
  if (resolveAtsApi('https://acme.notworkdayjobs.com/External/job/Toronto-ON-CAN/Role_R1') === null) {
    pass('resolveAtsApi returns null for a myworkdayjobs.com lookalike host');
  } else {
    fail('resolveAtsApi should not match a lookalike Workday host');
  }

  // Ashby: org-level board endpoint. Ashby pages are JS-rendered, so the browser/
  // static rung sees only nav/footer and false-reports live postings as expired —
  // the API rung must resolve the org board and confirm the specific job id.
  const AS_UUID = '00fd8024-7804-4278-a38b-c9d60d929dbb';
  const asApi = resolveAtsApi(`https://jobs.ashbyhq.com/deepgram/${AS_UUID}`);
  if (asApi?.ats === 'ashby'
      && asApi.apiUrl === 'https://api.ashbyhq.com/posting-api/job-board/deepgram'
      && asApi.parts?.jobId === AS_UUID
      && typeof asApi.interpret === 'function') {
    pass('resolveAtsApi maps an Ashby posting to its org job-board API URL');
  } else {
    fail(`Ashby API URL wrong: ${JSON.stringify(asApi)}`);
  }
  // The /application apply-link variant must resolve to the same org + job id.
  const asApply = resolveAtsApi(`https://jobs.ashbyhq.com/deepgram/${AS_UUID}/application`);
  if (asApply?.ats === 'ashby' && asApply.parts?.org === 'deepgram' && asApply.parts?.jobId === AS_UUID) {
    pass('resolveAtsApi handles the Ashby /application apply-link variant');
  } else {
    fail(`Ashby /application variant not resolved: ${JSON.stringify(asApply)}`);
  }
  // A bare board root (no job id) is not a specific posting → null → Playwright.
  if (resolveAtsApi('https://jobs.ashbyhq.com/deepgram') === null) {
    pass('resolveAtsApi returns null for an Ashby board root (no job id)');
  } else {
    fail('resolveAtsApi should not treat an Ashby board root as a posting');
  }
  // classifyAshbyBoard — pure per-job liveness from the board payload.
  const asListed = classifyAshbyBoard({ jobs: [{ id: AS_UUID, isListed: true }] }, AS_UUID);
  const asAbsent = classifyAshbyBoard({ jobs: [{ id: 'other-id', isListed: true }] }, AS_UUID);
  const asUnlisted = classifyAshbyBoard({ jobs: [{ id: AS_UUID, isListed: false }] }, AS_UUID);
  const asBadShape = classifyAshbyBoard({ notJobs: [] }, AS_UUID);
  if (asListed?.result === 'active'
      && asAbsent?.result === 'uncertain' && asAbsent?.code === 'ashby_api_unlisted'
      && asUnlisted?.result === 'uncertain' && asUnlisted?.code === 'ashby_api_unlisted'
      && asBadShape === null) {
    pass('classifyAshbyBoard: listed→active, absent/unlisted→uncertain (an unlisted posting can be live), bad shape→null');
  } else {
    fail(`classifyAshbyBoard wrong: listed=${JSON.stringify(asListed)} absent=${JSON.stringify(asAbsent)} unlisted=${JSON.stringify(asUnlisted)} badShape=${JSON.stringify(asBadShape)}`);
  }
  // checkLivenessViaApi — the fetch/Response orchestration around the pure helpers:
  // a 200 with an org-level `interpret` (Ashby) is awaited and parsed, a per-job 200
  // (Greenhouse) is live as-is, 404 is expired, and a rejected fetch (network error,
  // or an aborted timeout — same code path) is inconclusive → null. Mock global.fetch
  // so no network is hit; restore it in finally.
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ status: 200, json: async () => ({ jobs: [{ id: AS_UUID, isListed: true }] }) });
    const cvAshbyLive = await checkLivenessViaApi(`https://jobs.ashbyhq.com/deepgram/${AS_UUID}`);
    globalThis.fetch = async () => ({ status: 200, json: async () => ({ jobs: [] }) });
    const cvAshbyGone = await checkLivenessViaApi(`https://jobs.ashbyhq.com/deepgram/${AS_UUID}`);
    // 200 but a malformed board (no `jobs` array): interpret returns null, so the
    // orchestration must fall through to null (→ Playwright), not a false verdict.
    globalThis.fetch = async () => ({ status: 200, json: async () => ({}) });
    const cvAshbyMalformed = await checkLivenessViaApi(`https://jobs.ashbyhq.com/deepgram/${AS_UUID}`);
    globalThis.fetch = async () => ({ status: 200 });
    const cvGhLive = await checkLivenessViaApi('https://boards.greenhouse.io/acme/jobs/4567890');
    globalThis.fetch = async () => ({ status: 404 });
    const cvGone = await checkLivenessViaApi('https://boards.greenhouse.io/acme/jobs/4567890');
    globalThis.fetch = async () => { throw new Error('network down'); };
    const cvErr = await checkLivenessViaApi('https://boards.greenhouse.io/acme/jobs/4567890');
    const wdUrl = 'https://acme.wd1.myworkdayjobs.com/External/job/Toronto-ON-CAN/Agentic-AI-Engineer_R260010125';
    globalThis.fetch = async () => ({ status: 200 });
    const cvWdLive = await checkLivenessViaApi(wdUrl);
    globalThis.fetch = async () => ({ status: 404 });
    const cvWdGone = await checkLivenessViaApi(wdUrl);
    // Lever: unlike Greenhouse/Workday, a 404 on the public postings API is NOT
    // authoritative proof of removal. Lever's Confidential/Internal Postings
    // feature explicitly excludes some live postings from the public API while
    // the direct jobs.lever.co page keeps serving them (real-world repro:
    // Simbe Robotics and Enable postings, 2026-08-09 — api.lever.co 404s, the
    // live page renders the real title with a working Apply control). So a
    // Lever 404/410 must fall through to Playwright (null), not conclude
    // expired outright, the same "let the browser decide" treatment other
    // ambiguous cases already get.
    const lvUrl = 'https://jobs.lever.co/acme/abc-123-def';
    globalThis.fetch = async () => ({ status: 200 });
    const cvLvLive = await checkLivenessViaApi(lvUrl);
    globalThis.fetch = async () => ({ status: 404 });
    const cvLvGone = await checkLivenessViaApi(lvUrl);
    globalThis.fetch = async () => ({ status: 410 });
    const cvLvGone410 = await checkLivenessViaApi(lvUrl);
    if (cvAshbyLive?.result === 'active' && cvAshbyLive?.code === 'ashby_api_ok'
        && cvAshbyGone?.result === 'uncertain' && cvAshbyGone?.code === 'ashby_api_unlisted'
        && cvAshbyMalformed === null
        && cvGhLive?.result === 'active'
        && cvGone?.result === 'expired'
        && cvErr === null
        && cvWdLive?.result === 'active' && cvWdLive?.code === 'workday_api_ok'
        && cvWdGone?.result === 'expired' && cvWdGone?.code === 'workday_api_gone') {
      pass('checkLivenessViaApi: 200→interpret (Ashby), malformed→null, greenhouse/workday 200→active, 404→expired, fetch error→null');
    } else {
      fail(`checkLivenessViaApi wrong: ashbyLive=${JSON.stringify(cvAshbyLive)} ashbyGone=${JSON.stringify(cvAshbyGone)} malformed=${JSON.stringify(cvAshbyMalformed)} ghLive=${JSON.stringify(cvGhLive)} gone=${JSON.stringify(cvGone)} err=${JSON.stringify(cvErr)} wdLive=${JSON.stringify(cvWdLive)} wdGone=${JSON.stringify(cvWdGone)}`);
    }
    if (cvLvLive?.result === 'active' && cvLvLive?.code === 'lever_api_ok'
        && cvLvGone === null
        && cvLvGone410 === null) {
      pass('checkLivenessViaApi: Lever 200→active, 404/410→null (inconclusive, unlike Greenhouse/Workday — Confidential Postings can 404 on the public API while still live)');
    } else {
      fail(`checkLivenessViaApi (Lever) wrong: live=${JSON.stringify(cvLvLive)} gone404=${JSON.stringify(cvLvGone)} gone410=${JSON.stringify(cvLvGone410)}`);
    }
  } finally {
    globalThis.fetch = origFetch;
  }

  // SSRF guard — `rejectPrivateOrInvalid` has to refuse every URL whose host
  // resolves to loopback / private / link-local space. The earlier guard only
  // matched literal IPv4 patterns and bracketless IPv6, so several Chromium-
  // routable bypasses (0.0.0.0, [::], [::1] (bracketed), [::ffff:127.0.0.1],
  // localhost.) slipped through. These cases keep that regression covered.
  const { rejectPrivateOrInvalid } = await import(
    pathToFileURL(join(ROOT, 'engine/liveness-browser.mjs')).href
  );
  const blockCases = [
    ['http://0.0.0.0/admin', 'IPv4 all-zeros (Linux routes to loopback)'],
    ['http://[::]/', 'IPv6 all-zeros (Linux routes to loopback)'],
    ['http://[::1]/', 'IPv6 loopback (brackets included in url.hostname)'],
    ['http://[::ffff:127.0.0.1]/', 'IPv4-mapped IPv6 loopback (dotted form)'],
    ['http://[::ffff:7f00:1]/', 'IPv4-mapped IPv6 loopback (hex form)'],
    ['http://[::ffff:169.254.169.254]/', 'IPv4-mapped IPv6 link-local (cloud metadata)'],
    ['http://[fc00::1]/', 'IPv6 ULA (private)'],
    ['http://[fd00::1]/', 'IPv6 ULA fd00::/8 (RFC 4193)'],
    ['http://[fe80::1]/', 'IPv6 link-local'],
    ['http://[fe90::1]/', 'IPv6 link-local fe80::/10 (not just fe80:)'],
    ['http://localhost./', 'FQDN-trailing-dot localhost'],
    ['http://localhost.localdomain/', 'localhost.localdomain alias'],
    ['http://169.254.169.254/latest/meta-data/', 'cloud metadata IPv4 link-local'],
    ['http://10.0.0.5/', 'IPv4 RFC1918'],
  ];
  let blockMissed = 0;
  for (const [url, label] of blockCases) {
    const verdict = rejectPrivateOrInvalid(url);
    if (verdict?.code !== 'blocked_host') {
      fail(`SSRF guard missed ${label}: ${url} → ${verdict ? verdict.code : 'allowed'}`);
      blockMissed += 1;
    }
  }
  if (blockMissed === 0) pass(`SSRF guard blocks ${blockCases.length} known bypass vectors`);

  const allowCases = [
    'https://boards.greenhouse.io/example/jobs/123',
    'https://jobs.lever.co/example/abc-def',
    'https://example.com/careers/role',
    'https://www.pracuj.pl/praca/role,oferta,1234567',
  ];
  let allowDenied = 0;
  for (const url of allowCases) {
    if (rejectPrivateOrInvalid(url) !== null) {
      fail(`SSRF guard false-positive on legitimate ATS URL: ${url}`);
      allowDenied += 1;
    }
  }
  if (allowDenied === 0) pass('SSRF guard lets legitimate ATS URLs through');

  const protoCase = rejectPrivateOrInvalid('file:///etc/passwd');
  if (protoCase?.code === 'unsupported_protocol') {
    pass('SSRF guard rejects unsupported protocol');
  } else {
    fail(`SSRF guard let unsupported protocol through: ${protoCase?.code ?? 'allowed'}`);
  }

} catch (e) {
  fail(`Liveness classification tests crashed: ${e.message}`);
}
