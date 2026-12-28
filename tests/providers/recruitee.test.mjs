import { pass, fail, ROOT } from '../helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\nProvider — recruitee');


try {
  const recruiteeModule = await import(pathToFileURL(join(ROOT, 'engine/providers/recruitee.mjs')).href);
  const recruitee = recruiteeModule.default;
  const { parseRecruiteeResponse } = recruiteeModule;

  if (recruitee.id === 'recruitee') pass('recruitee.id is "recruitee"');
  else fail(`recruitee.id is ${JSON.stringify(recruitee.id)}`);

  const hit = recruitee.detect({ name: 'Acme', careers_url: 'https://acme.recruitee.com' });
  if (hit && hit.url === 'https://acme.recruitee.com/api/offers/') {
    pass('recruitee.detect() resolves <slug>.recruitee.com → api offers');
  } else {
    fail(`recruitee.detect() returned ${JSON.stringify(hit)}`);
  }

  if (recruitee.detect({ name: 'X', careers_url: 'https://example.com/careers' }) === null) {
    pass('recruitee.detect() returns null for non-recruitee URLs');
  } else {
    fail('recruitee.detect() should return null for non-recruitee URLs');
  }

  const junkDetects = [
    { name: 'Acme', careers_url: 'http://acme.recruitee.com' },
    { name: 'Acme', careers_url: 'not a url' },
    { name: 'Acme' },
  ].map(entry => recruitee.detect(entry));
  if (junkDetects.every(hit => hit === null)) {
    pass('recruitee.detect() returns null for a non-HTTPS tenant URL, a malformed URL and a missing careers_url');
  } else {
    fail(`recruitee.detect() junk input returned ${JSON.stringify(junkDetects)}`);
  }

  const sample = {
    offers: [
      { title: 'Senior PM', careers_url: 'https://acme.recruitee.com/o/senior-pm', city: 'Utrecht', country: 'Netherlands', remote: false },
      { title: 'Backend Eng', url: 'https://acme.recruitee.com/o/backend', city: 'Amsterdam', country: 'Netherlands', remote: true },
      { title: 'AI Lead', careers_url: 'https://acme.recruitee.com/o/ai-lead', location: 'Remote, EMEA' },
    ],
  };
  const jobs = parseRecruiteeResponse(sample, 'Acme');
  if (jobs.length === 3) pass('parseRecruiteeResponse extracts 3 offers');
  else fail(`parseRecruiteeResponse returned ${jobs.length} offers`);

  if (jobs[0]?.title === 'Senior PM' && jobs[0]?.company === 'Acme' && jobs[0]?.url === 'https://acme.recruitee.com/o/senior-pm') {
    pass('parseRecruiteeResponse prefers careers_url field over url');
  } else {
    fail(`row 0 = ${JSON.stringify(jobs[0])}`);
  }

  if (jobs[1]?.location === 'Amsterdam, Netherlands, Remote') {
    pass('parseRecruiteeResponse assembles city/country/remote when no location field');
  } else {
    fail(`row 1 location = ${JSON.stringify(jobs[1]?.location)}, expected "Amsterdam, Netherlands, Remote"`);
  }

  if (jobs[2]?.location === 'Remote, EMEA') {
    pass('parseRecruiteeResponse uses explicit location field when present');
  } else {
    fail(`row 2 location = ${JSON.stringify(jobs[2]?.location)}`);
  }

  // A subdivision-only name must not hide the country from location_filter.
  const primaryCountry = parseRecruiteeResponse({
    offers: [
      { title: 'SRE', careers_url: 'https://x.recruitee.com/o/sre', location: 'London, England', country: 'United Kingdom' },
      { title: 'PM', careers_url: 'https://x.recruitee.com/o/pm', location: 'Zürich, Zürich, Switzerland', country: 'Switzerland' },
    ],
  }, 'X');
  if (primaryCountry[0]?.location === 'London, England, United Kingdom') {
    pass('parseRecruiteeResponse appends country to a flat location that lacks it');
  } else {
    fail(`flat-location country fold = ${JSON.stringify(primaryCountry[0]?.location)}`);
  }
  if (primaryCountry[1]?.location === 'Zürich, Zürich, Switzerland') {
    pass('parseRecruiteeResponse does not duplicate a country already in the flat location');
  } else {
    fail(`flat-location no-duplicate = ${JSON.stringify(primaryCountry[1]?.location)}`);
  }

  if (parseRecruiteeResponse({ offers: [] }, 'X').length === 0) {
    pass('parseRecruiteeResponse returns [] for a present-and-empty offers array');
  } else {
    fail('parseRecruiteeResponse should return [] for { offers: [] }');
  }
  const brokenEnvelopes = [
    [{}, '[]'],
    [{ offers: null }, '[offers]'],
    [{ offers: {} }, '[offers]'],
    [{ jobs: [] }, '[jobs]'],
    [null, '[object]'],
    ['', '[string]'],
    [42, '[number]'],
  ];
  const envelopeResults = brokenEnvelopes.map(([body, got]) => {
    try {
      parseRecruiteeResponse(body, 'X');
      return `${JSON.stringify(body)} did not throw`;
    } catch (e) {
      return e.message === `recruitee: unexpected response — expected offers[], got: ${got}` ? null : `${JSON.stringify(body)} threw "${e.message}"`;
    }
  }).filter(Boolean);
  if (envelopeResults.length === 0) {
    pass('parseRecruiteeResponse throws, naming the keys or type it got, for every envelope that is not { offers: [...] }');
  } else {
    fail(`envelope check: ${envelopeResults.join('; ')}`);
  }

  if (recruitee.detect({ name: 'X', careers_url: null }) === null && recruitee.detect({ name: 'X', careers_url: 7 }) === null) {
    pass('recruitee.detect() returns null for non-string careers_url (null and 7)');
  } else {
    fail('recruitee.detect() should treat non-string careers_url as missing');
  }

  if (recruitee.detect({ name: 'Spoof', careers_url: 'https://evil.example/acme.recruitee.com/foo' }) === null) {
    pass('recruitee.detect() rejects path-spoofed URLs');
  } else {
    fail('recruitee.detect() must NOT misdetect path-spoofed URLs');
  }

  // A tenant can serve postings on its own domain, so the offer URL is not locked to recruitee.com.
  const offerUrlOffers = parseRecruiteeResponse(
    {
      offers: [
        { title: 'Recruitee domain', careers_url: 'https://acme.recruitee.com/o/good' },
        { title: 'Custom domain', careers_url: 'https://careers.hostaway.com/o/senior-backend' },
        { title: 'Insecure', careers_url: 'http://acme.recruitee.com/o/insecure' },
        { title: 'No URL field' },
      ],
    },
    'Acme',
  );
  if (
    offerUrlOffers.length === 2 &&
    offerUrlOffers[0]?.url === 'https://acme.recruitee.com/o/good' &&
    offerUrlOffers[1]?.url === 'https://careers.hostaway.com/o/senior-backend'
  ) {
    pass('parseRecruiteeResponse keeps custom-domain https URLs, drops offers with non-https or missing URL entirely');
  } else {
    fail(`URL validation: got ${offerUrlOffers.length} offer(s) = ${JSON.stringify(offerUrlOffers)}`);
  }

  let fetchedUrl = null;
  let fetchedOpts = null;
  const fetchJobs = await recruitee.fetch(
    { name: 'Acme', careers_url: 'https://acme.recruitee.com/' },
    { fetchJson: async (url, opts) => { fetchedUrl = url; fetchedOpts = opts; return { offers: [{ title: 'Senior PM', careers_url: 'https://acme.recruitee.com/o/senior-pm' }] }; } },
  );
  if (fetchedUrl === 'https://acme.recruitee.com/api/offers/' && fetchedOpts?.redirect === 'error' && fetchJobs.length === 1) {
    pass('recruitee.fetch() hits /api/offers/ with redirect:"error" and returns parsed offers');
  } else {
    fail(`recruitee.fetch() url=${JSON.stringify(fetchedUrl)} opts=${JSON.stringify(fetchedOpts)} jobs=${fetchJobs.length}`);
  }
  // A large board runs past the shared 10 MB body cap.
  if (fetchedOpts?.maxBytes === recruiteeModule.RECRUITEE_MAX_BYTES && recruiteeModule.RECRUITEE_MAX_BYTES > 10 * 1024 * 1024) {
    pass('recruitee.fetch() passes a body cap above the shared 10 MB default');
  } else {
    fail(`recruitee.fetch() url=${JSON.stringify(fetchedUrl)} opts=${JSON.stringify(fetchedOpts)} jobs=${fetchJobs.length}`);
  }

  // The guard runs before any request.
  let untrustedFetchCalls = 0;
  try {
    await recruitee.fetch(
      { name: 'Evil', careers_url: 'https://evil.example.com/careers' },
      { fetchJson: async () => { untrustedFetchCalls++; return { offers: [] }; } },
    );
    fail('recruitee.fetch() should throw for an untrusted careers_url');
  } catch (e) {
    if (/cannot derive API URL for Evil/.test(e.message) && untrustedFetchCalls === 0) {
      pass('recruitee.fetch() throws before fetching when the host is untrusted (fetchJson called 0 times)');
    } else {
      fail(`recruitee.fetch() untrusted host: error "${e.message}", fetchJson calls ${untrustedFetchCalls}`);
    }
  }

  const descOffers = parseRecruiteeResponse(
    {
      offers: [
        {
          title: 'With body',
          careers_url: 'https://acme.recruitee.com/o/with-body',
          description: '&lt;p&gt;Build &lt;strong&gt;pipelines&lt;/strong&gt; at Hostaway&amp;rsquo;s HQ&lt;/p&gt;&lt;script&gt;evil()&lt;/script&gt;',
        },
        { title: 'Without body', careers_url: 'https://acme.recruitee.com/o/no-body' },
        { title: 'Empty body', careers_url: 'https://acme.recruitee.com/o/empty-body', description: '   ' },
      ],
    },
    'Acme',
  );
  if (descOffers[0]?.description === "Build pipelines at Hostaway\u2019s HQ") {
    pass('parseRecruiteeResponse double-decodes the offer body to plain text (tags + script gone)');
  } else {
    fail(`row 0 description = ${JSON.stringify(descOffers[0]?.description)}`);
  }
  if (!('description' in descOffers[1]) && !('description' in descOffers[2])) {
    pass('parseRecruiteeResponse omits the description key when the offer has no usable body');
  } else {
    fail(`rows 1-2 = ${JSON.stringify(descOffers.slice(1))}`);
  }

  // `description` is the introduction, `requirements` the tasks and profile.
  const bodyOffers = parseRecruiteeResponse(
    {
      offers: [
        {
          title: 'Both fields',
          careers_url: 'https://x.recruitee.com/o/both',
          description: '<p>Acme builds checkout software.</p>',
          requirements: '<ul><li>Playwright and TypeScript</li><li>German is not required</li></ul>',
        },
        { title: 'Requirements only', careers_url: 'https://x.recruitee.com/o/req-only', description: '', requirements: '<p>API testing</p>' },
        { title: 'Null requirements', careers_url: 'https://x.recruitee.com/o/null-req', description: '<p>Intro only</p>', requirements: null },
      ],
    },
    'X',
  );
  if (bodyOffers[0]?.description === 'Acme builds checkout software. Playwright and TypeScript German is not required') {
    pass('parseRecruiteeResponse joins description and requirements, introduction first');
  } else {
    fail(`both-fields description = ${JSON.stringify(bodyOffers[0]?.description)}`);
  }
  if (bodyOffers[1]?.description === 'API testing' && bodyOffers[2]?.description === 'Intro only') {
    pass('parseRecruiteeResponse keeps a body carried by only one of description / requirements');
  } else {
    fail(`single-field descriptions = ${JSON.stringify(bodyOffers.slice(1).map(o => o.description))}`);
  }

  // Recruitee writes `YYYY-MM-DD HH:MM:SS UTC`.
  const dateOffers = parseRecruiteeResponse(
    {
      offers: [
        { title: 'Published', careers_url: 'https://x.recruitee.com/o/published', published_at: '2026-10-13 06:29:35 UTC' },
        { title: 'Null date', careers_url: 'https://x.recruitee.com/o/null-date', published_at: null },
        { title: 'Garbage date', careers_url: 'https://x.recruitee.com/o/garbage-date', published_at: 'yesterday' },
        { title: 'Impossible date', careers_url: 'https://x.recruitee.com/o/impossible-date', published_at: '2026-13-45 06:29:35 UTC' },
        { title: 'February 30', careers_url: 'https://x.recruitee.com/o/february-30', published_at: '2026-02-30 06:29:35 UTC' },
      ],
    },
    'X',
  );
  if (dateOffers[0]?.postedAt === Date.UTC(2026, 9, 13, 6, 29, 35)) {
    pass('parseRecruiteeResponse reads published_at ("YYYY-MM-DD HH:MM:SS UTC") into postedAt epoch ms');
  } else {
    fail(`published postedAt = ${JSON.stringify(dateOffers[0]?.postedAt)}`);
  }
  if (dateOffers.slice(1).every(o => !('postedAt' in o))) {
    pass('parseRecruiteeResponse omits postedAt for a null, malformed or impossible published_at (30 February)');
  } else {
    fail(`bad-date rows = ${JSON.stringify(dateOffers.slice(1))}`);
  }

  const salaryOffers = parseRecruiteeResponse(
    {
      offers: [
        { title: 'Yearly', careers_url: 'https://x.recruitee.com/o/yearly', salary: { min: '60000', max: '70000', period: 'year', currency: 'EUR' } },
        { title: 'Monthly', careers_url: 'https://x.recruitee.com/o/monthly', salary: { min: '5000', max: '6000', period: 'month', currency: 'eur' } },
        { title: 'Hourly max only', careers_url: 'https://x.recruitee.com/o/hourly', salary: { min: null, max: '15', period: 'hour', currency: 'EUR' } },
        { title: 'Min only', careers_url: 'https://x.recruitee.com/o/min-only', salary: { min: '80000', max: null, period: 'year', currency: 'EUR' } },
        { title: 'No period', careers_url: 'https://x.recruitee.com/o/no-period', salary: { min: '60000', max: '70000', period: null, currency: 'EUR' } },
        { title: 'Unknown period', careers_url: 'https://x.recruitee.com/o/unknown-period', salary: { min: '500', max: '600', period: 'fortnight', currency: 'EUR' } },
        { title: 'Empty salary', careers_url: 'https://x.recruitee.com/o/empty', salary: { min: null, max: null, period: null, currency: null } },
        { title: 'Non-numeric', careers_url: 'https://x.recruitee.com/o/non-numeric', salary: { min: 'competitive', max: '', period: 'year', currency: 'EUR' } },
      ],
    },
    'X',
  );
  const salaryOf = (i) => JSON.stringify(salaryOffers[i]?.salary);
  if (salaryOf(0) === JSON.stringify({ min: 60000, max: 70000, currency: 'EUR' })) {
    pass('parseRecruiteeResponse keeps a yearly salary as is, string bounds read as numbers');
  } else {
    fail(`yearly salary = ${salaryOf(0)}`);
  }
  if (salaryOf(1) === JSON.stringify({ min: 60000, max: 72000, currency: 'EUR' })) {
    pass('parseRecruiteeResponse annualizes a monthly salary (×12) and upper-cases the currency');
  } else {
    fail(`monthly salary = ${salaryOf(1)}`);
  }
  if (salaryOf(2) === JSON.stringify({ min: 31200, max: 31200, currency: 'EUR' })
    && salaryOf(3) === JSON.stringify({ min: 80000, max: 80000, currency: 'EUR' })) {
    pass('parseRecruiteeResponse annualizes an hourly salary (×2080) and fills a one-sided range from the other bound');
  } else {
    fail(`one-sided salaries = ${salaryOf(2)}, ${salaryOf(3)}`);
  }
  if (salaryOffers.slice(4).every(o => !('salary' in o))) {
    pass('parseRecruiteeResponse omits salary with no period, an unknown period, or no numeric bound');
  } else {
    fail(`unusable salary rows = ${JSON.stringify(salaryOffers.slice(4).map(o => o.salary))}`);
  }

  // The default language is the translation whose Job text equals the top-level one, whatever the key order.
  const bilingual = {
    title: 'Senior QA Engineer (m/w/d)',
    careers_url: 'https://acme.recruitee.com/o/senior-qa',
    description: '<p>Acme baut Software.</p>',
    requirements: '<p>Playwright</p>',
    location: 'Berlin, Germany',
    published_at: '2026-10-13 06:29:35 UTC',
    salary: { min: '60000', max: '70000', period: 'year', currency: 'EUR' },
    translations: {
      en: { title: 'Senior QA Engineer (m/f/d)', description: '<p>Acme builds software.</p>', requirements: '<p>Playwright. German is not required.</p>' },
      de: { title: 'Senior QA Engineer (m/w/d)', description: '<p>Acme baut Software.</p>', requirements: '<p>Playwright</p>' },
    },
  };
  const oneVersion = parseRecruiteeResponse({ offers: [bilingual] }, 'Acme');
  if (oneVersion.length === 1 && oneVersion[0].language === 'de'
    && oneVersion[0].url === 'https://acme.recruitee.com/o/senior-qa?lang=de'
    && oneVersion[0].title === 'Senior QA Engineer (m/w/d)') {
    pass('parseRecruiteeResponse returns only the default version by default, tagged with its language in `language` and `?lang=`');
  } else {
    fail(`default-only versions = ${JSON.stringify(oneVersion)}`);
  }

  // Requirements count too, and a missing field equals an empty one.
  const requirementsDiffer = parseRecruiteeResponse({
    offers: [{
      title: 'Data Engineer (m/w/d)',
      careers_url: 'https://acme.recruitee.com/o/data',
      description: '<p>Acme</p>',
      requirements: null,
      translations: {
        en: { title: 'Data Engineer (m/w/d)', description: '<p>Acme</p>', requirements: '<p>English is enough.</p>' },
        de: { title: 'Data Engineer (m/w/d)', description: '<p>Acme</p>', requirements: '' },
      },
    }],
  }, 'Acme');
  if (JSON.stringify(requirementsDiffer.map(v => [v.language, v.description])) === JSON.stringify([['de', 'Acme']])) {
    pass('parseRecruiteeResponse matches the default version by title, description and requirements together');
  } else {
    fail(`requirements differ = ${JSON.stringify(requirementsDiffer.map(v => [v.language, v.description]))}`);
  }

  const unknownDefaultOffer = {
    title: 'Backend Engineer (m/w/d)',
    careers_url: 'https://acme.recruitee.com/o/backend',
    description: '<p>Top level</p>',
    translations: {
      de: { title: 'Backend Engineer (m/w/d)', description: '<p>Top level, edited</p>' },
      en: { title: 'Backend Engineer (m/f/d)', description: '<p>English</p>' },
    },
  };
  const unknownDefault = parseRecruiteeResponse({ offers: [unknownDefaultOffer] }, 'Acme');
  if (unknownDefault.length === 1 && !('language' in unknownDefault[0])
    && unknownDefault[0].url === 'https://acme.recruitee.com/o/backend' && unknownDefault[0].description === 'Top level') {
    pass('parseRecruiteeResponse returns one top-level Job with no language when no translation matches the top-level fields');
  } else {
    fail(`unknown default = ${JSON.stringify(unknownDefault)}`);
  }
  const trilingual = {
    ...bilingual,
    translations: {
      ...bilingual.translations,
      fr: { title: 'Ingénieur QA senior (h/f)', description: '<p>Acme crée des logiciels.</p>', requirements: '<p>Playwright</p>' },
    },
  };
  const unknownDefaultTrilingual = {
    ...unknownDefaultOffer,
    translations: {
      ...unknownDefaultOffer.translations,
      fr: { title: 'Ingénieur backend (h/f)', description: '<p>Français</p>' },
    },
  };
  // ?lang= is Recruitee's own parameter.
  const fetchLanguages = async (offer, careersUrl) => (await recruitee.fetch(
    { name: 'Acme', careers_url: careersUrl },
    { fetchJson: async () => ({ offers: [offer] }) },
  )).map(v => `${v.language}|${v.url.replace(/^https:\/\/acme\.recruitee\.com\/o\/[a-z-]+/, '')}`);
  const entryCases = [
    ['?lang=en on careers_url → the English version alone', await fetchLanguages(trilingual, 'https://acme.recruitee.com/?lang=en'), ['en|?lang=en']],
    ['?lang= the offer lacks → the default version', await fetchLanguages(trilingual, 'https://acme.recruitee.com/?lang=es'), ['de|?lang=de']],
    ['?lang= in capitals', await fetchLanguages(trilingual, 'https://acme.recruitee.com/?lang=EN'), ['en|?lang=en']],
    ['a malformed ?lang= is ignored', await fetchLanguages(trilingual, 'https://acme.recruitee.com/?lang=en%20US'), ['de|?lang=de']],
    ['no default version, ?lang=en → the English translation', await fetchLanguages(unknownDefaultTrilingual, 'https://acme.recruitee.com/?lang=en'), ['en|?lang=en']],
    ['no default version, ?lang= the offer lacks → top-level fields, no language', await fetchLanguages(unknownDefaultTrilingual, 'https://acme.recruitee.com/?lang=es'), ['undefined|']],
  ];
  for (const [label, actual, expected] of entryCases) {
    if (JSON.stringify(actual) === JSON.stringify(expected)) pass(`recruitee.fetch(): ${label}`);
    else fail(`recruitee.fetch(): ${label} — got ${JSON.stringify(actual)}`);
  }

  // Recruitee stamps "(Sample)" on the posting it seeds in a new tenant.
  const demoOffers = parseRecruiteeResponse(
    {
      offers: [
        { title: 'Senior Marketer (Sample)', careers_url: 'https://exampleco.recruitee.com/o/sample' },
        { title: 'senior marketer (sample)', careers_url: 'https://exampleco.recruitee.com/o/lowercase' },
        { title: 'Real Backend Engineer', careers_url: 'https://exampleco.recruitee.com/o/real' },
      ],
    },
    'ExampleCo',
  );
  if (demoOffers.length === 1 && demoOffers[0].title === 'Real Backend Engineer') {
    pass('parseRecruiteeResponse drops any posting whose title carries the "(Sample)" marker, case-insensitively');
  } else {
    fail(`parseRecruiteeResponse demo-filter kept ${demoOffers.length} offers: ${JSON.stringify(demoOffers.map(o => o.title))}`);
  }

  // Only the "(Sample)" tag counts, not the word.
  const realSampleWord = parseRecruiteeResponse(
    { offers: [{ title: 'Sample Preparation Technician', careers_url: 'https://acme.recruitee.com/o/1' }] },
    'Acme',
  );
  if (realSampleWord.length === 1) {
    pass('parseRecruiteeResponse keeps a real title containing "sample" without the "(Sample)" tag');
  } else {
    fail('parseRecruiteeResponse should only match the parenthesized "(Sample)" marker, not the bare word');
  }

  const onlySample = parseRecruiteeResponse(
    { offers: [{ title: 'Senior Marketer (Sample)', careers_url: 'https://deadtenant.recruitee.com/o/sample' }] },
    'Dead Tenant',
  );
  if (onlySample.length === 0) {
    pass('a tenant serving only the seeded sample posting parses to zero jobs (resolves as empty upstream)');
  } else {
    fail('a sample-only tenant should parse to zero jobs');
  }

  // The flat `location` field names only the primary place.
  const multiLocOffers = parseRecruiteeResponse(
    {
      offers: [
        {
          title: 'Quality Assurance Engineer',
          careers_url: 'https://acmecorp.recruitee.com/o/quality-assurance-engineer-1',
          location: 'Zürich, Zürich, Switzerland',
          locations: [
            { name: 'Zürich, Switzerland', city: 'Zürich', country: 'Switzerland' },
            { name: 'remote in Germany', city: 'remote', country: 'Germany' },
          ],
        },
        {
          title: 'Single location array',
          careers_url: 'https://acmecorp.recruitee.com/o/single-location',
          location: 'Remote, EMEA',
          locations: [{ name: 'Remote, EMEA' }],
        },
        {
          title: 'Unusable locations array',
          careers_url: 'https://acmecorp.recruitee.com/o/unusable-locations',
          location: 'Berlin, Germany',
          locations: [{ city: 'Berlin' }, { name: 42 }],
        },
      ],
    },
    'Acme Corp',
  );
  if (multiLocOffers[0]?.location === 'Zürich, Switzerland · remote in Germany') {
    pass('parseRecruiteeResponse joins locations[] with " · " when it lists 2+ places');
  } else {
    fail(`row 0 location = ${JSON.stringify(multiLocOffers[0]?.location)}`);
  }
  if (multiLocOffers[1]?.location === 'Remote, EMEA') {
    pass('parseRecruiteeResponse keeps the flat location field when locations[] has only 1 place');
  } else {
    fail(`row 1 location = ${JSON.stringify(multiLocOffers[1]?.location)}`);
  }
  if (multiLocOffers[2]?.location === 'Berlin, Germany') {
    pass('parseRecruiteeResponse falls back to the flat field when locations[] has no usable names');
  } else {
    fail(`row 2 location = ${JSON.stringify(multiLocOffers[2]?.location)}`);
  }

  const dedupOffers = parseRecruiteeResponse(
    {
      offers: [
        {
          title: 'Duplicate places',
          careers_url: 'https://x.recruitee.com/o/duplicate-places',
          locations: [{ name: 'Berlin, Germany' }, { name: 'Berlin, Germany' }, { name: 'Remote' }],
        },
      ],
    },
    'X',
  );
  if (dedupOffers[0]?.location === 'Berlin, Germany · Remote') {
    pass('parseRecruiteeResponse dedupes repeated locations[] names');
  } else {
    fail(`dedup row location = ${JSON.stringify(dedupOffers[0]?.location)}`);
  }

  const titleDropOffers = parseRecruiteeResponse(
    {
      offers: [
        { title: 'Real Offer', careers_url: 'https://acme.recruitee.com/o/real' },
        { careers_url: 'https://acme.recruitee.com/o/no-title' },
        { title: '', careers_url: 'https://acme.recruitee.com/o/blank-title' },
        { title: '   ', careers_url: 'https://acme.recruitee.com/o/whitespace-title' },
        { title: 42, careers_url: 'https://acme.recruitee.com/o/non-string-title' },
      ],
    },
    'Acme',
  );
  if (titleDropOffers.length === 1 && titleDropOffers[0]?.title === 'Real Offer') {
    pass('parseRecruiteeResponse drops offers with no usable title (missing, blank, whitespace-only, non-string)');
  } else {
    fail(`title-drop: got ${titleDropOffers.length} offer(s) = ${JSON.stringify(titleDropOffers)}`);
  }

  const malformedEntryOffers = parseRecruiteeResponse(
    {
      offers: [
        null,
        { title: 'Valid Before', careers_url: 'https://x.recruitee.com/o/valid-before' },
        undefined,
        'not an object',
        42,
        { title: 'Valid After', careers_url: 'https://x.recruitee.com/o/valid-after' },
      ],
    },
    'X',
  );
  if (
    malformedEntryOffers.length === 2 &&
    malformedEntryOffers[0]?.title === 'Valid Before' &&
    malformedEntryOffers[1]?.title === 'Valid After'
  ) {
    pass('parseRecruiteeResponse skips null/undefined/primitive offer entries without crashing');
  } else {
    fail(`malformed-entry: got ${malformedEntryOffers.length} offer(s) = ${JSON.stringify(malformedEntryOffers)}`);
  }

  const dupNameFallback = parseRecruiteeResponse(
    {
      offers: [
        {
          title: 'Duplicate name, richer flat field',
          careers_url: 'https://x.recruitee.com/o/dup-name-fallback',
          location: 'Berlin, Germany (HQ office)',
          locations: [{ name: 'Berlin, Germany' }, { name: 'Berlin, Germany' }],
        },
      ],
    },
    'X',
  );
  if (dupNameFallback[0]?.location === 'Berlin, Germany (HQ office)') {
    pass('parseRecruiteeResponse falls back to the flat field when locations[] names are all the same place');
  } else {
    fail(`dup-name-fallback location = ${JSON.stringify(dupNameFallback[0]?.location)}`);
  }

  const countryOffers = parseRecruiteeResponse(
    {
      offers: [
        {
          title: 'Bare city names',
          careers_url: 'https://x.recruitee.com/o/bare-city-names',
          locations: [
            { name: 'Berlin', country: 'Germany' },
            { name: 'Paris', country: 'France' },
          ],
        },
        {
          title: 'Country already in name',
          careers_url: 'https://x.recruitee.com/o/country-already-in-name',
          locations: [
            { name: 'Zürich, Switzerland', country: 'Switzerland' },
            { name: 'remote in Germany', country: 'Germany' },
          ],
        },
      ],
    },
    'X',
  );
  if (countryOffers[0]?.location === 'Berlin, Germany · Paris, France') {
    pass('parseRecruiteeResponse appends country to a bare location name');
  } else {
    fail(`bare-city location = ${JSON.stringify(countryOffers[0]?.location)}`);
  }
  if (countryOffers[1]?.location === 'Zürich, Switzerland · remote in Germany') {
    pass('parseRecruiteeResponse does not duplicate a country already present in the location name');
  } else {
    fail(`no-duplicate-country location = ${JSON.stringify(countryOffers[1]?.location)}`);
  }

  const remoteFlagOffers = parseRecruiteeResponse(
    {
      offers: [
        {
          title: 'Fully remote across countries',
          careers_url: 'https://x.recruitee.com/o/fully-remote',
          remote: true,
          locations: [{ name: 'Berlin, Germany' }, { name: 'Paris, France' }],
        },
        {
          title: 'Remote already named',
          careers_url: 'https://x.recruitee.com/o/remote-already-named',
          remote: true,
          locations: [{ name: 'Zürich, Switzerland' }, { name: 'remote in Germany' }],
        },
        {
          title: 'Not remote',
          careers_url: 'https://x.recruitee.com/o/not-remote',
          remote: false,
          locations: [{ name: 'Berlin, Germany' }, { name: 'Paris, France' }],
        },
      ],
    },
    'X',
  );
  if (remoteFlagOffers[0]?.location === 'Berlin, Germany · Paris, France · Remote') {
    pass('parseRecruiteeResponse appends "Remote" to the joined location when remote:true and no place name says so');
  } else {
    fail(`remote-flag-append location = ${JSON.stringify(remoteFlagOffers[0]?.location)}`);
  }
  if (remoteFlagOffers[1]?.location === 'Zürich, Switzerland · remote in Germany') {
    pass('parseRecruiteeResponse does not duplicate "Remote" when a joined place name already says so');
  } else {
    fail(`remote-flag-no-dup location = ${JSON.stringify(remoteFlagOffers[1]?.location)}`);
  }
  if (remoteFlagOffers[2]?.location === 'Berlin, Germany · Paris, France') {
    pass('parseRecruiteeResponse never appends "Remote" when remote:false');
  } else {
    fail(`remote-flag-false location = ${JSON.stringify(remoteFlagOffers[2]?.location)}`);
  }

  const cityOffers = parseRecruiteeResponse(
    {
      offers: [
        {
          title: 'Internal building label',
          careers_url: 'https://x.recruitee.com/o/internal-building-label',
          locations: [
            { name: 'Building A', city: 'Berlin', country: 'Germany' },
            { name: 'Building B', city: 'Paris', country: 'France' },
          ],
        },
        {
          title: 'City already in name',
          careers_url: 'https://x.recruitee.com/o/city-already-in-name',
          locations: [
            { name: 'Berlin Office', city: 'Berlin', country: 'Germany' },
            { name: 'Paris HQ', city: 'Paris', country: 'France' },
          ],
        },
      ],
    },
    'X',
  );
  if (cityOffers[0]?.location === 'Building A, Berlin, Germany · Building B, Paris, France') {
    pass('parseRecruiteeResponse appends city (and country) to a non-geographic location name');
  } else {
    fail(`city-append location = ${JSON.stringify(cityOffers[0]?.location)}`);
  }
  if (cityOffers[1]?.location === 'Berlin Office, Germany · Paris HQ, France') {
    pass('parseRecruiteeResponse does not duplicate a city already present in the location name, but still appends country');
  } else {
    fail(`city-no-dup location = ${JSON.stringify(cityOffers[1]?.location)}`);
  }

  // ASCII \b finds no boundary before "Örebro", so the match has to be Unicode aware.
  const nearMissOffers = parseRecruiteeResponse(
    {
      offers: [
        {
          title: 'Near-miss substring, not a real mention',
          careers_url: 'https://x.recruitee.com/o/near-miss',
          locations: [
            { name: 'Parisian HQ', city: 'Paris', country: 'France' },
            { name: 'Örebro Office', city: 'Örebro', country: 'Sweden' },
          ],
        },
      ],
    },
    'X',
  );
  if (nearMissOffers[0]?.location === 'Parisian HQ, Paris, France · Örebro Office, Sweden') {
    pass('parseRecruiteeResponse appends a near-miss city ("Paris" in "Parisian HQ") and does not duplicate an accented city already at the start of the name ("Örebro" in "Örebro Office")');
  } else {
    fail(`near-miss location = ${JSON.stringify(nearMissOffers[0]?.location)}`);
  }

  const urlFallbackOffers = parseRecruiteeResponse(
    {
      offers: [
        {
          title: 'Invalid careers_url, valid url',
          careers_url: 'http://x.recruitee.com/o/insecure',
          url: 'https://x.recruitee.com/o/valid-fallback',
        },
        {
          title: 'Malformed careers_url, valid url',
          careers_url: 'not a url',
          url: 'https://x.recruitee.com/o/valid-fallback-2',
        },
        {
          title: 'Both invalid',
          careers_url: 'http://x.recruitee.com/o/insecure-2',
          url: 'not a url either',
        },
      ],
    },
    'X',
  );
  if (urlFallbackOffers.length === 2 && urlFallbackOffers[0]?.url === 'https://x.recruitee.com/o/valid-fallback' && urlFallbackOffers[1]?.url === 'https://x.recruitee.com/o/valid-fallback-2') {
    pass('parseRecruiteeResponse falls back to url when careers_url is invalid, and drops the offer only when both are invalid');
  } else {
    fail(`url-fallback: got ${urlFallbackOffers.length} offer(s) = ${JSON.stringify(urlFallbackOffers)}`);
  }

  // The identity comes from the payload, never from a parsed URL.
  {
    const { recruiteeListingIdentity } = recruiteeModule;
    const identityRows = await recruitee.fetch(
      { name: 'Acme', careers_url: 'https://acme.recruitee.com' },
      { fetchJson: async () => ({ offers: [
        { id: 2796207, title: 'Senior PM', careers_url: 'https://careers.acme.example/o/senior-pm' },
        { id: 0, title: 'Zero Id', careers_url: 'https://careers.acme.example/o/zero' },
        { id: '2796208', title: 'Text Id', careers_url: 'https://careers.acme.example/o/text' },
      ] }) },
    );
    const identity = identityRows[0]?.listingIdentity;
    if (identity && identity.ats_provider === 'recruitee' && identity.board_slug === 'acme' && identity.posting_id === '2796207') {
      pass('recruitee.fetch() returns the recruitee/<host label>/<offer id> listingIdentity, whatever domain the offer URL is on');
    } else {
      fail(`recruitee listingIdentity = ${JSON.stringify(identity)}`);
    }
    if (identityRows.length === 3 && !('listingIdentity' in identityRows[1]) && !('listingIdentity' in identityRows[2])) {
      pass('a non-positive or non-integer recruitee offer id leaves listingIdentity off and keeps the row');
    } else {
      fail(`rows without identity = ${JSON.stringify(identityRows.slice(1))}`);
    }

    if (recruiteeListingIdentity('acme', 7)?.posting_id === '7'
        && recruiteeListingIdentity('acme', '7') === undefined
        && recruiteeListingIdentity('acme', 7.5) === undefined
        && recruiteeListingIdentity('acme', -7) === undefined
        && recruiteeListingIdentity('acme', Number.MAX_SAFE_INTEGER + 1) === undefined
        && recruiteeListingIdentity('acme', null) === undefined
        && recruiteeListingIdentity('', 7) === undefined
        && recruiteeListingIdentity(' acme', 7) === undefined
        && recruiteeListingIdentity('ac\nme', 7) === undefined
        && recruiteeListingIdentity(null, 7) === undefined) {
      pass('recruiteeListingIdentity takes only a positive safe integer id and a clean slug');
    } else {
      fail('recruiteeListingIdentity accepted an id or a slug it must refuse');
    }

    const noSlug = parseRecruiteeResponse({ offers: [{ id: 2796207, title: 'Senior PM', careers_url: 'https://acme.recruitee.com/o/senior-pm' }] }, 'Acme');
    if (noSlug.length === 1 && !('listingIdentity' in noSlug[0])) pass('parseRecruiteeResponse without a board slug gives no listingIdentity');
    else fail(`no-slug rows = ${JSON.stringify(noSlug)}`);

    const versions = parseRecruiteeResponse({ offers: [{
      id: 42,
      title: 'QA Engineer (m/w/d)',
      careers_url: 'https://acme.recruitee.com/o/qa',
      translations: { en: { title: 'QA Engineer (m/f/d)' }, de: { title: 'QA Engineer (m/w/d)' } },
    }] }, 'Acme', { boardSlug: 'acme' });
    if (versions.length === 1 && versions[0].listingIdentity?.posting_id === '42') {
      pass('a recruitee offer in two languages is one job with one listingIdentity');
    } else {
      fail(`language versions = ${JSON.stringify(versions.map(v => [v.url, v.listingIdentity]))}`);
    }
  }

  // Live boards put a work-mode label such as "Homeoffice" in the flat `location`.
  {
    const singleRemote = parseRecruiteeResponse({
      offers: [
        {
          title: 'Remote EN',
          careers_url: 'https://x.recruitee.com/o/remote-en',
          location: 'Remote job',
          city: 'London',
          country: 'United Kingdom',
          remote: true,
          locations: [{ name: 'London', city: 'London', country: 'United Kingdom' }],
        },
        {
          title: 'Remote DE',
          careers_url: 'https://x.recruitee.com/o/remote-de',
          location: 'Homeoffice',
          city: 'Hamburg',
          country: 'Deutschland',
          remote: true,
          locations: [{ name: 'Hamburg', city: 'Hamburg', country: 'Deutschland' }],
        },
        {
          title: 'Remote FR',
          careers_url: 'https://x.recruitee.com/o/remote-fr',
          location: 'Poste à distance',
          city: 'Lyon',
          country: 'France',
          remote: true,
        },
        {
          title: 'Remote City Loc',
          careers_url: 'https://x.recruitee.com/o/remote-city',
          location: 'Berlin, Germany',
          city: 'Berlin',
          country: 'Germany',
          remote: true,
        },
        {
          title: 'Remote In City',
          careers_url: 'https://x.recruitee.com/o/remote-in-city',
          location: 'Werken op afstand',
          city: 'Bruges / Remote',
          country: 'België',
          remote: true,
        },
        {
          title: 'Remote No Flat',
          careers_url: 'https://x.recruitee.com/o/remote-no-flat',
          city: 'Bruges / Remote',
          country: 'België',
          remote: true,
        },
        {
          title: 'Near-miss City',
          careers_url: 'https://x.recruitee.com/o/near-miss-flat',
          location: 'Parisian HQ',
          city: 'Paris',
          country: 'France',
        },
        {
          title: 'Accented City',
          careers_url: 'https://x.recruitee.com/o/accented-flat',
          location: 'Örebro Office',
          city: 'Örebro',
          country: 'Sweden',
        },
        {
          title: 'City State',
          careers_url: 'https://x.recruitee.com/o/city-state',
          location: 'Remote job',
          city: 'Singapore',
          country: 'Singapore',
          remote: true,
        },
        {
          title: 'Non-string Fields',
          careers_url: 'https://x.recruitee.com/o/non-string-fields',
          location: 'Berlin',
          city: 42,
          country: null,
          remote: false,
        },
      ],
    }, 'X');
    const byTitle = Object.fromEntries(singleRemote.map(o => [o.title, o.location]));
    if (byTitle['Remote EN'] === 'Remote job, London, United Kingdom') {
      pass('parseRecruiteeResponse folds city and country onto a single-location "Remote job" offer without duplicating Remote');
    } else {
      fail(`Remote EN location = ${JSON.stringify(byTitle['Remote EN'])}`);
    }
    if (byTitle['Remote DE'] === 'Homeoffice, Hamburg, Deutschland, Remote'
        && byTitle['Remote FR'] === 'Poste à distance, Lyon, France, Remote'
        && byTitle['Remote City Loc'] === 'Berlin, Germany, Remote') {
      pass('parseRecruiteeResponse appends city, country and Remote when a single-location remote offer lacks the word "remote"');
    } else {
      fail(`localized/city remote locations = ${JSON.stringify([byTitle['Remote DE'], byTitle['Remote FR'], byTitle['Remote City Loc']])}`);
    }
    if (byTitle['Remote In City'] === 'Werken op afstand, Bruges / Remote, België'
        && byTitle['Remote No Flat'] === 'Bruges / Remote, België') {
      pass('parseRecruiteeResponse does not duplicate Remote when city already names it');
    } else {
      fail(`remote-in-city locations = ${JSON.stringify([byTitle['Remote In City'], byTitle['Remote No Flat']])}`);
    }
    if (byTitle['Near-miss City'] === 'Parisian HQ, Paris, France'
        && byTitle['Accented City'] === 'Örebro Office, Sweden'
        && byTitle['City State'] === 'Remote job, Singapore'
        && byTitle['Non-string Fields'] === 'Berlin') {
      pass('parseRecruiteeResponse applies whole-word city/country dedup and ignores non-string fields on the flat-location path');
    } else {
      fail(`flat-location dedup/edge cases = ${JSON.stringify([byTitle['Near-miss City'], byTitle['Accented City'], byTitle['City State'], byTitle['Non-string Fields']])}`);
    }
  }

} catch (e) {
  fail(`recruitee provider tests crashed: ${e.message}`);
}

