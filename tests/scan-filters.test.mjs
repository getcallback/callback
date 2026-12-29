import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pass, fail, ROOT, NODE } from './helpers.mjs';

console.log('Location filter — always_allow tier');

try {
  const {
    buildLocationFilter,
    locationHintFromUrl,
    titleSignalsRemote,
    buildPostingAgeFilter,
    resolveEarlyStopMs,
    formatPipelineOffer,
    formatScanHistoryRow,
  } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);
  const { parseSinceDays } = await import(pathToFileURL(join(ROOT, 'engine/scan-ats-full.mjs')).href);
  const { SCAN_HISTORY_COLUMNS, parseScanHistoryLine } = await import(pathToFileURL(join(ROOT, 'engine/lib/scan-history-columns.mjs')).href);

  // `now` is injected so the boundaries are exact.
  const NOW = Date.parse('2026-07-09T00:00:00Z');
  const DAY = 24 * 60 * 60 * 1000;
  const ageFilter = buildPostingAgeFilter(45, NOW);
  if (
    ageFilter(NOW - 10 * DAY) === true && // fresh → pass
    ageFilter(NOW - 60 * DAY) === false && // older than 45d → skip
    ageFilter(NOW - 45 * DAY) === true && // exactly at the cutoff → kept (>=)
    ageFilter(undefined) === true && // no provider date → pass (do not penalize missing data)
    ageFilter(Number.NaN) === true && // malformed date → pass
    ageFilter('2026-01-01') === true // non-number → pass
  ) {
    pass('posting-age filter skips only dated offers older than N days; missing/invalid dates pass');
  } else {
    fail('posting-age filter did not gate on age / missing-date correctly');
  }
  if (
    buildPostingAgeFilter(undefined, NOW)(NOW - 9999 * DAY) === true &&
    buildPostingAgeFilter(0, NOW)(NOW - 9999 * DAY) === true &&
    buildPostingAgeFilter(-5, NOW)(NOW - 9999 * DAY) === true &&
    buildPostingAgeFilter(3.5, NOW)(NOW - 9999 * DAY) === true // non-integer → disabled
  ) {
    pass('posting-age filter is opt-in: absent / 0 / negative / non-integer config disables it');
  } else {
    fail('posting-age filter should be a pass-all no-op when unconfigured or misconfigured');
  }

  // A bad value must not become the default, a future day or no window.
  {
    const bad = [
      [['--since', 'abc'], 'a non-numeric operand'],
      [['--since', '-5'], 'a negative day count'],
      [['--since', '0'], 'a zero day count'],
      [['--since', '1e400'], 'Infinity'],
      [['--since', '1e300'], 'a count outside the representable Date range'],
      [['--since'], 'a missing operand'],
      [['--since', '--json'], 'an operand that is really the next flag'],
      [['--since=7', '--since'], 'duplicate occurrences'],
    ];
    const leaked = bad.filter(([args]) => parseSinceDays(args).error === null);
    if (leaked.length === 0) pass('parseSinceDays rejects every malformed --since operand instead of coercing it');
    else fail(`parseSinceDays accepted malformed --since: ${JSON.stringify(leaked.map(([a]) => a))}`);
    if (
      parseSinceDays(['--since', '7']).days === 7 &&
      parseSinceDays(['--since=7']).days === 7 &&
      parseSinceDays([]).days === null && parseSinceDays([]).error === null
    ) pass('parseSinceDays accepts both spellings and leaves the default to the caller');
    else fail('parseSinceDays mishandled a valid --since or the absent case');
  }

  const SINCE_NOW = Date.parse('2026-08-01T00:00:00Z');
  const SINCE_DAY = 86_400_000;
  if (
    resolveEarlyStopMs(undefined, 30, SINCE_NOW) === null && // never read before → the whole board
    resolveEarlyStopMs('soon', 30, SINCE_NOW) === null &&
    resolveEarlyStopMs('2026-07-25', null, SINCE_NOW) === Date.parse('2026-07-25T00:00:00Z') &&
    resolveEarlyStopMs('2026-07-25', 'abc', SINCE_NOW) === Date.parse('2026-07-25T00:00:00Z') &&
    resolveEarlyStopMs('2026-05-01', 45, SINCE_NOW) === SINCE_NOW - 45 * SINCE_DAY &&
    resolveEarlyStopMs('2026-07-25', 45, SINCE_NOW) === Date.parse('2026-07-25T00:00:00Z')
  ) pass('a reader may stop at the last day the board was read, and reads all of one that is new');
  else fail('resolveEarlyStopMs does not follow the day on the entry');

  // Undated postings pass the date filter, so an early stop can lose some. Pinned on purpose.
  {
    const { pageIsPastWindow } = await import(pathToFileURL(join(ROOT, 'engine', 'providers', 'workday.mjs')).href);
    const floor = SINCE_NOW - 7 * SINCE_DAY;
    const stale = floor - 30 * SINCE_DAY; // well past the 2-day jitter margin
    const fresh = SINCE_NOW - SINCE_DAY;
    const undated = { postedAt: undefined };

    if (
      pageIsPastWindow([{ postedAt: stale }], null) === false &&
      // Some tenants send no dates at all, and their jobs are kept.
      pageIsPastWindow([undated, undated], floor) === false &&
      pageIsPastWindow([{ postedAt: fresh }, undated], floor) === false &&
      // Known limit: stale dated postings stop the paging even with undated ones beside them.
      pageIsPastWindow([{ postedAt: stale }, undated], floor) === true
    ) {
      pass('early stop ignores undated postings — all-undated pages are safe, mixed pages are not');
    } else {
      fail('workday early-stop no longer matches the undated-posting behaviour described above');
    }
  }

  // --since is read in main(), so the real script runs. Every refusal exits 1, so the message is matched too.
  {
    const sinceCli = (...argv) => spawnSync(NODE, [join(ROOT, 'engine/scan-ats-full.mjs'), ...argv], {
      cwd: ROOT,
      encoding: 'utf-8',
      timeout: 30000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const NO_VALUE = '--since expects a positive number of days, got (no value)';
    const sinceCases = [
      { argv: ['--since'], want: NO_VALUE, why: 'flag with no operand' },
      { argv: ['--since='], want: NO_VALUE, why: 'empty inline operand' },
      { argv: ['--since', '--json'], want: NO_VALUE, why: 'operand stealing' },
      { argv: ['--since', '0'], want: 'got "0"', why: 'zero days' },
      { argv: ['--since', '-3'], want: 'got "-3"', why: 'negative days' },
      // Passes a bare `> 0` test.
      { argv: ['--since', 'Infinity'], want: 'got "Infinity"', why: 'non-finite' },
      // Finite, but the cutoff falls outside the range of Date.
      { argv: ['--since', '1e300'], want: 'is too large to express as a date', why: 'out-of-range cutoff' },
      { argv: ['--since=7', '--since'], want: '--since given 2 times; pass it once', why: 'repeated flag' },
    ];
    const badCases = sinceCases.filter(({ argv, want }) => {
      const r = sinceCli(...argv);
      return r.status !== 1 || !String(r.stderr).includes(want);
    });
    if (badCases.length === 0) {
      pass('scan-ats-full.mjs --since rejects bad input at the CLI (exit 1, with the reason named)');
    } else {
      fail(`scan-ats-full.mjs --since accepted or misreported: ${badCases.map((c) => c.why).join(', ')}`);
    }
  }

  const filter = buildLocationFilter({
    always_allow: ['belgium', 'brussels'],
    allow: ['europe', 'emea', 'remote'],
    block: ['france', 'germany', 'united states'],
  });

  if (filter('Brussels, Belgium') === true) pass('Brussels, Belgium passes (always_allow hit)');
  else fail('Brussels, Belgium should pass');

  if (filter('Remote, Belgium or France') === true) pass('Remote, Belgium or France passes (always_allow beats block)');
  else fail('Remote, Belgium or France should pass — always_allow must win over block');

  if (filter('Paris, France') === false) pass('Paris, France is rejected (block still applies)');
  else fail('Paris, France should be rejected');

  if (filter('') === true) pass('empty location passes (unchanged semantics)');
  else fail('empty location should pass');

  if (filter('BRUSSELS, BELGIUM') === true) pass('case-insensitive match works');
  else fail('case-insensitive match failed');

  const stockFilter = buildLocationFilter({
    allow: ['europe', 'remote'],
    block: ['france'],
  });
  if (stockFilter('Remote, Belgium or France') === false) pass('without always_allow, block still wins (backward compatible)');
  else fail('without always_allow, behaviour must match stock allow/block (block wins)');

  const nullFilter = buildLocationFilter(null);
  if (nullFilter('Anywhere on Earth') === true && nullFilter('') === true) {
    pass('null locationFilter returns a pass-all filter (early-return path)');
  } else {
    fail('null locationFilter should return a pass-all filter');
  }

  const stringFilter = buildLocationFilter({ always_allow: 'belgium', block: ['france'] });
  if (stringFilter('Remote, Belgium or France') === true) {
    pass('always_allow as a bare string is wrapped to a single-item list');
  } else {
    fail('always_allow as a bare string should still work');
  }

  const messyFilter = buildLocationFilter({
    always_allow: [null, 'belgium', 42, undefined],
    block: ['france', null, 7],
  });
  if (messyFilter('Brussels, Belgium') === true && messyFilter('Paris, France') === false) {
    pass('non-string entries (null, numbers, undefined) are filtered out without crashing');
  } else {
    fail('mixed-type keyword lists should not crash and should still match string entries');
  }

  // block_hard beats always_allow: a European city name can be a whole word inside a place elsewhere.
  const hardFilter = buildLocationFilter({
    always_allow: ['porto', 'malta', 'amsterdam'],
    allow: ['europe', 'remote'],
    block: ['brazil', 'usa'],
    block_hard: ['brazil', 'usa'],
  });
  const homonyms = [
    ['Porto Alegre, Rio Grande do Sul, Brazil', 'city name shared with a Portuguese city'],
    ['USA - Example State - Malta', 'city name shared with a European country'],
  ];
  const leaks = homonyms.filter(([loc]) => hardFilter(loc) !== false);
  if (leaks.length === 0) {
    pass('block_hard rejects a non-European location whose city name matches always_allow');
  } else {
    fail(`block_hard failed to reject: ${leaks.map(([l]) => l).join('; ')}`);
  }

  if (hardFilter('Amsterdam, Netherlands') === true) {
    pass('block_hard leaves a genuine always_allow hit untouched');
  } else {
    fail('block_hard must not reject a location that only matches always_allow');
  }

  const noHardFilter = buildLocationFilter({
    always_allow: ['porto', 'malta', 'amsterdam'],
    allow: ['europe', 'remote'],
    block: ['portugal', 'usa'],
  });
  if (noHardFilter('Porto, Portugal') === true && noHardFilter('Porto Alegre, Rio Grande do Sul, Brazil') === false) {
    pass('without block_hard, always_allow still wins over block (unchanged semantics)');
  } else {
    fail('omitting block_hard must preserve the pre-existing always_allow-wins behaviour');
  }

  // "Dublin, OH" is Ohio, not Ireland.
  const usHomonymFilter = buildLocationFilter({
    always_allow: ['United States', 'USA'],
    allow: [],
    block: ['Dublin', 'Paris', 'London', 'Berlin', 'Manchester', 'Cambridge'],
  });
  const usHomonymPass = [
    ['Dublin, OH', 'abbrev'],
    ['Dublin, Ohio', 'state name'],
    ['Paris, TX', 'Paris TX'],
    ['London, KY', 'London KY'],
    ['Berlin, NH', 'Berlin NH'],
    ['Cambridge, MA', 'Cambridge MA'],
  ];
  const usHomonymReject = [
    ['Dublin, Ireland', 'Dublin Ireland'],
    ['Paris, France', 'Paris France'],
    ['London, United Kingdom', 'London UK'],
    ['Berlin, Germany', 'Berlin Germany'],
    ['Cambridge, UK', 'Cambridge UK'],
  ];
  const usHomonymLeaks = usHomonymPass.filter(([loc]) => usHomonymFilter(loc) !== true);
  const usHomonymMisses = usHomonymReject.filter(([loc]) => usHomonymFilter(loc) !== false);
  if (usHomonymLeaks.length === 0) {
    pass('US always_allow treats City, ST homonyms as US (Dublin OH / Paris TX / London KY)');
  } else {
    fail(`US city homonym should pass: ${usHomonymLeaks.map(([l]) => l).join('; ')}`);
  }
  if (usHomonymMisses.length === 0) {
    pass('US always_allow still blocks the foreign counterpart (Dublin Ireland / Paris France)');
  } else {
    fail(`foreign counterpart should still reject: ${usHomonymMisses.map(([l]) => l).join('; ')}`);
  }

  if (usHomonymFilter('5 Locations', 'https://x.wd1.myworkdayjobs.com/c/job/Dublin-OH/Eng_R1') === true) {
    pass('US state expansion applies to the URL location hint (Dublin-OH)');
  } else {
    fail('Workday URL hint "Dublin-OH" should pass via the USPS abbrev');
  }

  const usHomonymWithCity = buildLocationFilter({
    always_allow: ['united states', 'amsterdam'],
    allow: [],
    block: ['Dublin', 'Paris', 'London', 'Berlin'],
    block_hard: ['ireland', 'brazil', 'usa'],
  });
  if (usHomonymWithCity('Amsterdam, Netherlands') === true) {
    pass('genuine always_allow city (Amsterdam, Netherlands) still passes under US expansion');
  } else {
    fail('Amsterdam, Netherlands must still pass via always_allow amsterdam');
  }
  if (
    usHomonymWithCity('Dublin, Ireland') === false &&
    usHomonymWithCity('USA - New York - Malta') === false &&
    usHomonymWithCity('Porto Alegre, Rio Grande do Sul, Brazil') === false
  ) {
    pass('block_hard still wins over US state expansion (Ireland / USA / Brazil)');
  } else {
    fail('block_hard must still reject country-level hits when US expansion is active');
  }

  const euFilter = buildLocationFilter({
    always_allow: ['belgium', 'brussels', 'amsterdam'],
    allow: [],
    block: ['Dublin', 'Paris', 'London'],
  });
  if (
    euFilter('Dublin, OH') === false &&
    euFilter('Paris, TX') === false &&
    euFilter('Amsterdam, Netherlands') === true
  ) {
    pass('without a US always_allow token, City, ST homonyms stay blocked (EU config unchanged)');
  } else {
    fail('EU-targeted always_allow must not grow USPS state matches');
  }

  const usDot = buildLocationFilter({ always_allow: ['U.S.'], block: ['Dublin'] });
  const usDotA = buildLocationFilter({ always_allow: ['U.S.A.'], block: ['Dublin'] });
  if (usDot('Dublin, OH') === true && usDotA('Dublin, Ohio') === true) {
    pass('u.s. / u.s.a. always_allow tokens also expand USPS states');
  } else {
    fail('u.s. and u.s.a. must trigger the same US homonym rescue as United States');
  }

  // "or" and "in" in a list of places are not Oregon or Indiana.
  const usAbbrevLeakFilter = buildLocationFilter({
    always_allow: ['united states'],
    allow: ['united states', 'usa'],
    block: ['france', 'belgium', 'dublin', 'india'],
  });
  if (
    usAbbrevLeakFilter('Remote, Belgium or France') === false &&
    usAbbrevLeakFilter('Hyderabad, India') === false &&
    usAbbrevLeakFilter('Dublin, India') === false &&
    usAbbrevLeakFilter('Portland, OR') === true &&
    usAbbrevLeakFilter('Dublin, IN') === true
  ) {
    pass('USPS abbrevs do not match inside India / English or-in conjunctions');
  } else {
    fail('state abbrevs leaked: IN/OR must not match India or "Belgium or France"');
  }

  const allBadFilter = buildLocationFilter({ block: [null, 42, undefined], allow: ['remote'] });
  if (allBadFilter('Remote') === true) {
    pass('a block list with only non-string entries normalizes to [] (no false rejects)');
  } else {
    fail('non-string-only block list should not cause rejection');
  }

  // An empty keyword would match everything through includes('').
  const emptyKeywordFilter = buildLocationFilter({
    always_allow: ['', '  '],
    allow: ['remote'],
    block: ['france'],
  });
  if (emptyKeywordFilter('Paris, France') === false) {
    pass('empty/whitespace always_allow entries are dropped (no pass-all via includes(""))');
  } else {
    fail('empty always_allow entries should NOT bypass block — would have made the filter pass-all');
  }

  const whitespaceFilter = buildLocationFilter({
    always_allow: ['  Belgium  ', '\tBrussels\n'],
    block: ['france'],
  });
  if (whitespaceFilter('Remote, Belgium or France') === true) {
    pass('whitespace-padded keywords still match after trim');
  } else {
    fail('"  Belgium  " should be trimmed and still match "Remote, Belgium or France"');
  }

  if (filter('   \t  ') === true) pass('whitespace-only location passes (treated as missing)');
  else fail('whitespace-only location should pass');

  try {
    const r1 = filter(42);
    const r2 = filter({ city: 'Brussels' });
    const r3 = filter(null);
    const r4 = filter(undefined);
    if (r1 === true && r2 === true && r3 === true && r4 === true) {
      pass('non-string location values (number, object, null, undefined) pass without throwing');
    } else {
      fail(`non-string location results: number=${r1}, object=${r2}, null=${r3}, undefined=${r4}`);
    }
  } catch (e) {
    fail(`non-string location crashed: ${e.message}`);
  }

  // A location that is not a string passes, so a person judges it later.
  if (filter(42) === true) pass('non-string locations are passed through to downstream evaluation, not silently dropped');
  else fail('non-string locations should pass through');

  // "5 Locations" hides the place, which the Workday URL still names.
  const urlFilter = buildLocationFilter({
    always_allow: ['united states'],
    block: ['india', 'hyderabad', 'germany'],
  });
  if (urlFilter('5 Locations', 'https://kyndryl.wd5.myworkdayjobs.com/careers/job/Hyderabad-Telangana-India/Network-Engineer_R-65193-1') === false) {
    pass('URL hint rejects a rolled-up "5 Locations" row whose canonical URL is India');
  } else {
    fail('"5 Locations" + Hyderabad URL should be rejected via the URL location hint');
  }

  if (urlFilter('New York, United States', 'https://x.wd5.myworkdayjobs.com/c/job/Hyderabad-Telangana-India/Eng_R1') === true) {
    pass('always_allow on the display string beats a blocked URL hint');
  } else {
    fail('an explicit "United States" location must survive a blocked URL hint');
  }

  if (
    locationHintFromUrl('https://jobs.ashbyhq.com/snowflake/4fe8d816') === '' &&
    locationHintFromUrl('https://boards.greenhouse.io/acme/jobs/12345') === '' &&
    locationHintFromUrl('https://app.mokahr.com/social-recruitment/acme/123#/job/4fe8d816') === '' &&
    locationHintFromUrl('https://acme.jobs.personio.com/job/12345') === '' &&
    locationHintFromUrl('not a url') === '' &&
    locationHintFromUrl('') === '' &&
    locationHintFromUrl(null) === ''
  ) {
    pass('locationHintFromUrl yields no hint for non-Workday, malformed, and empty URLs');
  } else {
    fail('locationHintFromUrl should return "" for URLs without a /job/{location}/ segment');
  }

  if (
    locationHintFromUrl('https://x.wd1.myworkdayjobs.com/c/job/Hyderabad-Telangana-India/Eng_R1') === 'hyderabad telangana india' &&
    locationHintFromUrl('https://x.wd1.myworkdayjobs.com/c/job/USA---El-Segundo-CA/Eng_R1') === 'usa el segundo ca'
  ) {
    pass('URL hint normalizes separators to spaces and lowercases');
  } else {
    fail(`URL hint normalization wrong: got "${locationHintFromUrl('https://x.wd1.myworkdayjobs.com/c/job/Hyderabad-Telangana-India/Eng_R1')}"`);
  }

  if (urlFilter('Bengaluru, India') === false && urlFilter('Austin, TX') === true) {
    pass('calling the filter without a url keeps original location-only semantics');
  } else {
    fail('single-argument calls must behave exactly as before the url-hint change');
  }

  // Blocking "india" must not reject Indiana or Indianapolis.
  const boundaryFilter = buildLocationFilter({ block: ['india', 'china', 'uk -'] });
  if (
    boundaryFilter('Indian Head, MD') === true &&
    boundaryFilter('Indianapolis, IN') === true &&
    boundaryFilter('West Lafayette, Indiana') === true &&
    boundaryFilter('Chinatown, San Francisco') === true &&
    boundaryFilter('Truck - Depot') === true
  ) {
    pass('block keywords honour word boundaries (Indiana/Indian Head/Indianapolis/Chinatown not rejected)');
  } else {
    fail('word-boundary matching failed — a substring match is silently dropping US locations');
  }

  if (
    boundaryFilter('Hyderabad, India') === false &&
    boundaryFilter('India') === false &&
    boundaryFilter('Beijing, China') === false &&
    boundaryFilter('UK - London') === false
  ) {
    pass('word-boundary matching still blocks the real country/region hits');
  } else {
    fail('word-boundary matching must not weaken genuine block hits');
  }

  if (
    boundaryFilter('5 Locations', 'https://x.wd1.myworkdayjobs.com/c/job/Hyderabad-Telangana-India/Eng_R1') === false &&
    boundaryFilter('5 Locations', 'https://x.wd1.myworkdayjobs.com/c/job/Indianapolis-Indiana/Eng_R1') === true
  ) {
    pass('URL hint is boundary-matched as well (Indianapolis URL survives, India URL does not)');
  } else {
    fail('URL hint must use the same word-boundary matching as the location string');
  }

  // Some boards give the hiring office as the location and say remote only in the title.
  const remoteTitleFilter = buildLocationFilter({
    allow: ['remote', 'united states', 'usa', 'us', 'new york'],
    block: ['india', 'united kingdom', 'london'],
  });
  if (
    remoteTitleFilter('Costa Mesa, California', undefined, 'Sr. PBM Client Implementation Project Manager - Remote') === true &&
    remoteTitleFilter('Las Vegas, Nevada', undefined, 'Program Manager - Remote') === true &&
    remoteTitleFilter('St Louis, Missouri', undefined, 'Clinical Program Manager (Case Management) - Remote in MO') === true &&
    remoteTitleFilter('Phoenix, Arizona', undefined, 'Project Manager (Remote)') === true &&
    remoteTitleFilter('Dallas, Texas', undefined, 'IT Program Manager, Remote - US') === true
  ) {
    pass('a remote marker in the title satisfies allow when the location is city-only');
  } else {
    fail('title-stated remote roles are still being rejected for a city-only location');
  }

  if (
    remoteTitleFilter('Bengaluru, Karnataka, India', undefined, 'Program Manager - Remote') === false &&
    remoteTitleFilter('London, United Kingdom', undefined, 'Project Manager - Remote') === false &&
    remoteTitleFilter('5 Locations', 'https://x.wd1.myworkdayjobs.com/c/job/Hyderabad-Telangana-India/PM_R1', 'Program Manager - Remote') === false
  ) {
    pass('a remote title never rescues a blocked location (block still wins, URL hint included)');
  } else {
    fail('remote-title rescue must not override the block tier');
  }

  // "Remote Sensing" is a field of work, not a work arrangement.
  if (
    remoteTitleFilter('Redlands, California', undefined, 'Remote Sensing Program Manager') === false &&
    remoteTitleFilter('Austin, Texas', undefined, 'Remote Monitoring Project Manager') === false &&
    titleSignalsRemote('Remote Sensing Analyst') === false &&
    titleSignalsRemote('Program Manager - Remote') === true &&
    titleSignalsRemote('Telremote Engineer') === false
  ) {
    pass('remote-title detection ignores domain compounds (Remote Sensing/Monitoring) and mid-word hits');
  } else {
    fail('remote-title detection must not fire on "Remote Sensing"-style compounds');
  }

  // "Non-Remote" matches REMOTE_TITLE_RE on its own.
  if (
    titleSignalsRemote('Project Manager - Non-Remote') === false &&
    titleSignalsRemote('Project Manager - Not Remote') === false &&
    titleSignalsRemote('Office Manager (Non-Remote)') === false &&
    titleSignalsRemote('Program Manager - NonRemote') === false &&
    titleSignalsRemote('Program Manager - No Remote') === false &&
    remoteTitleFilter('Eden Prairie, Minnesota', undefined, 'Project Manager - Non-Remote') === false &&
    remoteTitleFilter('Eden Prairie, Minnesota', undefined, 'Project Manager - Not Remote') === false
  ) {
    pass('an explicit negation ("Non-Remote"/"Not Remote") never counts as a remote marker');
  } else {
    fail('negated remote titles are being admitted — an on-site role can bypass allow');
  }

  if (
    titleSignalsRemote('Nonprofit Program Manager - Remote') === true &&
    titleSignalsRemote('Not-for-Profit Program Manager - Remote') === true &&
    titleSignalsRemote('Nordic Program Manager - Remote') === true &&
    titleSignalsRemote('Notary Operations Manager - Remote') === true
  ) {
    pass('the negation guard does not misfire on Nonprofit/Not-for-Profit/Nordic/Notary titles');
  } else {
    fail('negation guard is over-rejecting legitimate remote titles');
  }

  // Every kind of dash has to negate.
  const negatedDashes = ['-', '–', '—', '‑', '‒', '−', '', ' ', '/'];
  if (negatedDashes.every((d) => titleSignalsRemote(`Project Manager - Non${d}Remote`) === false)) {
    pass('the negation guard survives Unicode dash variants (en/em/non-breaking/figure/minus)');
  } else {
    const leak = negatedDashes.filter((d) => titleSignalsRemote(`Project Manager - Non${d}Remote`) !== false);
    fail(`negated titles leak through with separator(s): ${JSON.stringify(leak)}`);
  }

  if (
    remoteTitleFilter('Eden Prairie, Minnesota', undefined, 'Senior Project Manager I') === false &&
    remoteTitleFilter('Eden Prairie, Minnesota', undefined, undefined) === false &&
    remoteTitleFilter('Eden Prairie, Minnesota', undefined, 42) === false &&
    remoteTitleFilter('Eden Prairie, Minnesota', undefined, '   ') === false &&
    remoteTitleFilter('United States', undefined, 'Program Manager') === true
  ) {
    pass('on-site city-only roles stay rejected; non-string/blank titles are inert');
  } else {
    fail('remote-title rescue changed behavior for non-remote or malformed titles');
  }

  const hostileOffer = {
    url: 'https://jobs.example.com/123|evil\nhttps://evil.example/later',
    source: 'local-parser',
    title: 'Senior Engineer | Growth\n- [ ] https://evil.example/job | EvilCorp | Injected',
    company: '=ACME\\Corp\t| R&D',
    location: '@Remote\nEU',
    requisitionId: '=R1\tDROP\nx',
    language: '@en\n-GB',
  };
  const pipelineRow = formatPipelineOffer(hostileOffer);
  const pendingLines = pipelineRow.split('\n').filter(line => /^\s*- \[ \] https?:\/\//.test(line));
  const pipelineFields = pipelineRow.split('|').map(part => part.trim());
  if (
    pendingLines.length === 1 &&
    pipelineFields.length === 4 &&
    pipelineFields[0] === '- [ ] https://jobs.example.com/123%7Cevil' &&
    pipelineFields[3] === '@Remote EU' &&
    !pipelineRow.includes('\n') &&
    !pipelineRow.includes('\t') &&
    !pipelineRow.includes('\\|') &&
    pipelineRow.includes('=ACME\\\\Corp / R&D') &&
    pipelineRow.includes('- \\[ \\] https://evil.example/job / EvilCorp / Injected')
  ) {
    pass('scan pipeline writer preserves row shape (optional location 4th col) without injected checkboxes or extra pipes');
  } else {
    fail(`scan pipeline metadata sanitizer produced unsafe row: ${pipelineRow}`);
  }

  const historyRow = formatScanHistoryRow(hostileOffer, '2026-06-18');
  const history = parseScanHistoryLine(historyRow);
  const stored = Object.fromEntries(SCAN_HISTORY_COLUMNS.map((name, i) => [name, historyRow.split('\t')[i]]));
  if (
    historyRow.split('\t').length === SCAN_HISTORY_COLUMNS.length && // every declared column, empty ones included
    !historyRow.includes('\n') && !historyRow.includes('\r') &&
    !historyRow.split('\t').some(col => /[\r\n\t]/.test(col)) &&
    history.posted_at === '' &&
    history.trust_score === '' && history.trust_flags === '' &&
    history.url === 'https://jobs.example.com/123|evil' &&
    history.title.includes('- [ ] https://evil.example/job') &&
    stored.company === "'=ACME\\Corp | R&D" &&
    stored.location === "'@Remote EU" &&
    stored.requisition_id === "'=R1 DROP x" &&
    stored.language === "'@en -GB" &&
    history.company === '=ACME\\Corp | R&D' &&
    history.location === '@Remote EU' &&
    history.requisition_id === '=R1 DROP x' &&
    history.language === '@en -GB' &&
    history.listing_key === ''
  ) {
    pass('scan-history writer preserves row shape and neutralizes spreadsheet formulas; the reader gets the values back');
  } else {
    fail(`scan-history metadata sanitizer produced unsafe TSV row: ${JSON.stringify({ stored, history })}`);
  }

  const datedOffer = {
    url: 'https://jobs.example.com/42',
    source: 'greenhouse-api',
    title: 'Staff Engineer',
    company: 'Acme',
    location: 'Remote (US)',
    description: '',
    postedAt: Date.parse('2026-06-18T00:00:00Z'),
  };
  const datedHistory = parseScanHistoryLine(formatScanHistoryRow(datedOffer, '2026-07-09'));
  const noDateHistory = parseScanHistoryLine(formatScanHistoryRow({ ...datedOffer, postedAt: undefined }, '2026-07-09'));
  if (
    datedHistory.posted_at === '2026-06-18' &&
    datedHistory.normalized_company === 'acme' &&
    datedHistory.listing_key === '' &&
    noDateHistory.posted_at === '' &&
    noDateHistory.normalized_company === 'acme' &&
    noDateHistory.listing_key === ''
  ) {
    pass('scan-history writer appends postedAt as an ISO trailing column (empty when absent)');
  } else {
    fail(`scan-history postedAt column wrong: dated=${JSON.stringify(datedHistory)} / noDate=${JSON.stringify(noDateHistory)}`);
  }

  const datedPipeline = formatPipelineOffer(datedOffer);
  const noDatePipeline = formatPipelineOffer({ ...datedOffer, postedAt: undefined });
  const badDatePipeline = formatPipelineOffer({ ...datedOffer, postedAt: -1 });
  const nanDatePipeline = formatPipelineOffer({ ...datedOffer, postedAt: Number.NaN });
  if (
    datedPipeline === '- [ ] https://jobs.example.com/42 | Acme | Staff Engineer | Remote (US) | posted: 2026-06-18' &&
    noDatePipeline === '- [ ] https://jobs.example.com/42 | Acme | Staff Engineer | Remote (US)' &&
    badDatePipeline === noDatePipeline && // negative epoch → no segment (guarded)
    nanDatePipeline === noDatePipeline // NaN → no segment (guarded)
  ) {
    pass('pipeline writer appends a labeled posted: segment (omitted/byte-identical when date missing or invalid)');
  } else {
    fail(`pipeline postedAt segment wrong: dated="${datedPipeline}" / noDate="${noDatePipeline}" / bad="${badDatePipeline}" / nan="${nanDatePipeline}"`);
  }
} catch (e) {
  fail(`always_allow tests crashed: ${e.message}`);
}
