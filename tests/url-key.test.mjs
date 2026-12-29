// normalizeUrl, the posting-URL key. The merge-tracker cases are in merge-tracker-url-dedup.test.mjs.
import { pass, fail } from './helpers.mjs';
import assert from 'node:assert';
import { fileURLToPath } from 'node:url';

// Pin the shipped domain list and import a fresh instance: another suite in this process
// may already have loaded url-key.mjs with the operator's own list.
const inheritedDomainsPath = process.env.CALLBACK_AGGREGATOR_DOMAINS;
process.env.CALLBACK_AGGREGATOR_DOMAINS =
  fileURLToPath(new URL('../templates/aggregator-domains.txt', import.meta.url));
const { normalizeUrl, isLossyPostingKey, isAggregatorUrl, aggregatorDomain, aggregatorPostingId, postingLanguageKey, postingUrlRelation, canonicalJobKey, sameFoldedPosting } =
  await import('../engine/url-key.mjs?shipped-aggregator-list');
// The suites after this one share the process.
if (inheritedDomainsPath === undefined) delete process.env.CALLBACK_AGGREGATOR_DOMAINS;
else process.env.CALLBACK_AGGREGATOR_DOMAINS = inheritedDomainsPath;

const ok = (name, fn) => { try { fn(); pass(name); } catch (e) { fail(`${name} — ${e.message}`); } };

console.log('normalizeUrl()');
ok('strips utm_* and gh_src, keeps gh_jid', () => {
  const a = normalizeUrl('https://careers.airbnb.com/positions/8028783?gh_jid=8028783&utm_source=x&gh_src=abc');
  assert.equal(a, 'https://careers.airbnb.com/positions/8028783?gh_jid=8028783');
});
ok('lowercases host, forces https, drops trailing slash + fragment', () => {
  assert.equal(normalizeUrl('HTTP://Jobs.Lever.co/Stripe/123/#apply'), 'https://jobs.lever.co/Stripe/123');
});
ok('query order does not matter (sorted)', () => {
  assert.equal(normalizeUrl('https://x.com/j?b=2&a=1'), normalizeUrl('https://x.com/j?a=1&b=2'));
});
ok('two genuinely different postings stay different', () => {
  assert.notEqual(
    normalizeUrl('https://job-boards.greenhouse.io/doordashusa/jobs/8027044'),
    normalizeUrl('https://job-boards.greenhouse.io/doordashusa/jobs/8026972'));
});
ok('recognized hash-route job IDs stay distinct', () => {
  assert.notEqual(
    normalizeUrl('https://jobs.example.com/careers#/jobs/123'),
    normalizeUrl('https://jobs.example.com/careers#/jobs/456'));
});
ok('a trailing slash does not collapse two fragment jobs', () => {
  assert.notEqual(
    normalizeUrl('https://jobs.example.com/careers#/job/111/'),
    normalizeUrl('https://jobs.example.com/careers#/job/222/'));
  assert.equal(
    normalizeUrl('https://jobs.example.com/careers#/job/111/'),
    'https://jobs.example.com/careers?_callback_fragment_job_id=111');
});
ok('a hashbang does not collapse two fragment jobs', () => {
  assert.notEqual(
    normalizeUrl('https://jobs.example.com/careers#!/job/111'),
    normalizeUrl('https://jobs.example.com/careers#!/job/222'));
});
ok('a language query inside the fragment keeps two versions apart', () => {
  assert.equal(postingUrlRelation(
    'https://jobs.example.com/careers#/jobs/123?lang=en',
    'https://jobs.example.com/careers#/jobs/123?lang=de'), 'distinct');
});
ok('a fragment language param is recognized regardless of its query-name case', () => {
  const en = 'https://jobs.example.com/careers#/jobs/123?Lang=en';
  const de = 'https://jobs.example.com/careers#/jobs/123?Lang=de';
  assert.notEqual(normalizeUrl(en), normalizeUrl(de));
  assert.equal(normalizeUrl(en), normalizeUrl('https://jobs.example.com/careers#/jobs/123?lang=en'));
});
ok('lang in the fragment and lang in the query name the same job', () => {
  assert.equal(postingUrlRelation(
    'https://jobs.example.com/careers#/jobs/123?lang=en',
    'https://jobs.example.com/careers?lang=en#/jobs/123'), 'same');
});
ok('a language query on a #detail/job/<id> route is folded like the other fragment routes', () => {
  const base = 'https://acme.ripplehire.com/candidate/?token=t#detail/job/1001';
  assert.equal(postingUrlRelation(`${base}?lang=en`, `${base}?lang=en-US`), 'same');
  assert.equal(postingUrlRelation(`${base}?lang=en`, `${base}?lang=de`), 'distinct');
  assert.equal(postingUrlRelation(`${base}?lang=en`, base), 'one-sided-language');
});
ok('a fragment language against the bare fragment job is one-sided', () => {
  assert.equal(postingUrlRelation(
    'https://jobs.example.com/careers#/jobs/123?lang=en',
    'https://jobs.example.com/careers#/jobs/123'), 'one-sided-language');
});
ok('pre-existing internal fragment key is preserved beside promoted hash job ID', () => {
  assert.equal(
    normalizeUrl('https://jobs.example.com/careers?_callback_fragment_job_id=query-id#/jobs/hash-id'),
    'https://jobs.example.com/careers?_callback_fragment_job_id=hash-id&_callback_fragment_job_id=query-id');
});
ok('cosmetic fragments still collapse onto the fragment-free key', () => {
  assert.equal(
    normalizeUrl('https://jobs.example.com/careers#apply'),
    normalizeUrl('https://jobs.example.com/careers'));
});
ok('idempotent', () => {
  const once = normalizeUrl('https://X.com/a/?utm_source=y');
  assert.equal(once, normalizeUrl(once));
});
ok('anything that is not an http(s) posting yields NO key', () => {
  assert.equal(normalizeUrl(''), '');
  assert.equal(normalizeUrl(null), '');
  // Placeholders must not get a key, or two "N/A" reports match each other.
  for (const v of ['local:jds/foo.md', 'N/A', 'n/a', 'TBD', '—', '-', 'none', 'see email']) {
    assert.equal(normalizeUrl(v), '', `${JSON.stringify(v)} must yield no key`);
  }
});

ok('a fully-qualified host with the root label is the same posting', () => {
  // `example.com.` and `example.com` are one DNS name, and URL keeps the dot.
  assert.equal(
    normalizeUrl('https://linkedin.com./jobs/1'),
    normalizeUrl('https://linkedin.com/jobs/1'));
  assert.equal(
    normalizeUrl('https://job-boards.greenhouse.io./acme/jobs/7'),
    normalizeUrl('https://job-boards.greenhouse.io/acme/jobs/7'));
  assert.equal(
    normalizeUrl('https://WWW.LinkedIn.COM./jobs/1'),
    normalizeUrl('https://www.linkedin.com/jobs/1'));
  // Only one terminal dot is the root label.
  assert.notEqual(
    normalizeUrl('https://linkedin.com../jobs/1'),
    normalizeUrl('https://linkedin.com/jobs/1'));
  assert.equal(normalizeUrl('https://./jobs/1'), 'https://./jobs/1');
});

console.log('\nisAggregatorUrl()');
ok('recognizes an aggregator at its apex and on any subdomain', () => {
  for (const u of [
    'https://linkedin.com/jobs/view/4001',
    'https://www.linkedin.com/jobs/view/4001',
    'https://uk.indeed.com/viewjob?jk=abc',
    'https://www.glassdoor.com/job-listing/x',
    'https://www.ziprecruiter.com/c/Acme/Job/Director-of-Marketing',
    'https://www.flexjobs.com/job/1',
    'https://www.career.com/job/2',
    'https://app.resuminder.com/j/3',
    'https://jobs.chicagobusiness.com/job/4',
    'https://www.builtinchicago.org/job/5',
    'https://jobs.lever.co/jobgether/abc',
    'https://jobs.eu.lever.co/Jobgether/abc',
    'https://joblink.delaware.gov/job/6',
    'https://jobs.accel.com/companies/x/jobs/7',
  ]) assert.equal(isAggregatorUrl(u), true, `${u} must be recognized`);
});
ok('employer-controlled boards are never aggregators', () => {
  for (const u of [
    'https://boards.greenhouse.io/acme/jobs/7001',
    'https://jobs.lever.co/acme/abc-123',
    'https://jobs.lever.co/jobgetherx/abc-123',
    'https://jobs.ashbyhq.com/acme/abc',
    'https://acme.wd1.myworkdayjobs.com/acme/job/Remote/Director_R1',
    'https://careers.acme.example/jobs/7001',
  ]) assert.equal(isAggregatorUrl(u), false, `${u} must not be treated as an aggregator`);
});
ok('matches on the registrable domain, not a bare substring', () => {
  assert.equal(isAggregatorUrl('https://notlinkedin.com.evil.example/jobs/1'), false);
  assert.equal(isAggregatorUrl('https://linkedin.com.evil.example/jobs/1'), false);
  assert.equal(isAggregatorUrl('https://myindeed.com/jobs/1'), false);
});
ok('anything that is not a URL is not an aggregator', () => {
  for (const v of ['', null, 'N/A', 'local:jds/foo.md']) assert.equal(isAggregatorUrl(v), false);
});
ok('the root label does not hide an aggregator', () => {
  // isAggregatorUrl parses the host itself, so it must fold the dot too.
  assert.equal(isAggregatorUrl('https://linkedin.com./jobs/1'), true);
  assert.equal(isAggregatorUrl('https://www.indeed.com./viewjob?jk=1'), true);
  assert.equal(isAggregatorUrl('https://WWW.LinkedIn.COM./jobs/1'), true);
  assert.equal(isAggregatorUrl('https://linkedin.com.evil.example./jobs/1'), false);
});

// The shared scraper list plus a supplement (LinkedIn, Indeed): each half can fail alone.
ok('the shared aggregator list feeds isAggregatorUrl', () => {
  // Only in templates/aggregator-domains.txt, so only a read of the file finds them.
  for (const u of [
    'https://recruit.net/job/x',
    'https://lensa.com/job/x',
    'https://jora.com/job/x',
  ]) assert.equal(isAggregatorUrl(u), true, `${u} must come from the shared list`);
});

// A floor: the shared file is maintained for another purpose, and url-key must not lose these.
ok('no domain from the pre-existing literal lost coverage', () => {
  for (const d of [
    'adzuna.com', 'builtin.com', 'careerbuilder.com', 'dice.com', 'glassdoor.com',
    'indeed.com', 'jooble.org', 'linkedin.com', 'monster.com', 'simplyhired.com',
    'talent.com', 'wellfound.com', 'ziprecruiter.com',
  ]) assert.equal(isAggregatorUrl(`https://www.${d}/job/1`), true,
    `${d} was an aggregator before this change and must stay one`);
});

ok('the supplement survives: boards the shared list deliberately omits', () => {
  // Employers post to these directly, so the shared scraper list leaves them out.
  for (const u of [
    'https://www.linkedin.com/jobs/view/4001',
    'https://uk.indeed.com/viewjob?jk=abc',
    'https://glassdoor.com/job-listing/x',
    'https://ziprecruiter.com/c/x/job/y',
    'https://dice.com/jobs/detail/1',
    'https://wellfound.com/jobs/1',
  ]) assert.equal(isAggregatorUrl(u), true, `${u} must stay an aggregator`);
});

console.log('\naggregatorDomain()');
ok('names the board, folding region and www hosts onto one domain', () => {
  assert.equal(aggregatorDomain('https://www.dice.com/job-detail/acme-tam-0001?src=32'), 'dice.com');
  assert.equal(aggregatorDomain('https://uk.indeed.com/viewjob?jk=abc123'), 'indeed.com');
  assert.equal(aggregatorDomain('https://www.indeed.com/viewjob?jk=abc123'), 'indeed.com');
});
ok('is null off an aggregator, and on a look-alike host', () => {
  assert.equal(aggregatorDomain('https://boards.greenhouse.io/acme/jobs/7001'), null);
  assert.equal(aggregatorDomain('https://linkedin.com.evil.example/jobs/view/4000001'), null);
  assert.equal(aggregatorDomain('not a url'), null);
});

console.log('\naggregatorPostingId()');
ok('LinkedIn: bare id, title slug and currentJobId are one posting id', () => {
  assert.deepEqual(aggregatorPostingId('https://www.linkedin.com/jobs/view/4000001'),
    { domain: 'linkedin.com', id: '4000001' });
  assert.deepEqual(aggregatorPostingId('https://uk.linkedin.com/jobs/view/director-of-marketing-at-acme-4000001/'),
    { domain: 'linkedin.com', id: '4000001' });
  assert.deepEqual(aggregatorPostingId('https://www.linkedin.com/jobs/search/?currentJobId=4000001&keywords=x'),
    { domain: 'linkedin.com', id: '4000001' });
  assert.notEqual(aggregatorPostingId('https://www.linkedin.com/jobs/view/4000002').id, '4000001');
});
ok('LinkedIn: the /comm/ link an alert email carries is the same posting id', () => {
  // linkedin.com redirects /comm/jobs/view/{id} to /jobs/view/{id}.
  assert.deepEqual(aggregatorPostingId('https://www.linkedin.com/comm/jobs/view/4001?trk=eml-job_card&trkEmail=eml-x'),
    { domain: 'linkedin.com', id: '4001' });
  assert.deepEqual(aggregatorPostingId('https://www.linkedin.com/comm/jobs/view/4001/'),
    { domain: 'linkedin.com', id: '4001' });
  assert.equal(aggregatorPostingId('https://www.linkedin.com/comm/jobs/view/not-a-number'), null);
  assert.equal(aggregatorPostingId('https://www.linkedin.com/comm/jobs/search?keywords=pm'), null);
  assert.equal(aggregatorPostingId('https://www.linkedin.com/comm/psettings/email'), null);
});
ok('Jobgether: the Lever board posting id is the posting id on both Lever hosts', () => {
  assert.deepEqual(aggregatorPostingId('https://jobs.lever.co/jobgether/abc-123'),
    { domain: 'jobgether.com', id: 'abc-123' });
  assert.deepEqual(aggregatorPostingId('https://jobs.eu.lever.co/Jobgether/abc-123/apply'),
    { domain: 'jobgether.com', id: 'abc-123' });
  assert.notEqual(aggregatorPostingId('https://jobs.lever.co/jobgether/abc-124').id, 'abc-123');
  assert.equal(aggregatorPostingId('https://jobs.lever.co/jobgether'), null);
});
ok('Indeed: jk (and vjk on a results page) is the posting id, the region host is not', () => {
  assert.deepEqual(aggregatorPostingId('https://uk.indeed.com/viewjob?jk=abc123'),
    { domain: 'indeed.com', id: 'abc123' });
  assert.deepEqual(aggregatorPostingId('https://www.indeed.com/jobs?q=marketing&vjk=abc123'),
    { domain: 'indeed.com', id: 'abc123' });
});
ok('4 Day Week, Platsbanken and Get on Board: the name or the number of the job is the posting id', () => {
  for (const [link, domain, id] of [
    ['https://4dayweek.io/job/data-engineer-at-acme-1a2b3c4d?utm_source=api', '4dayweek.io', 'data-engineer-at-acme-1a2b3c4d'],
    ['https://arbetsformedlingen.se/platsbanken/annonser/12345678', 'arbetsformedlingen.se', '12345678'],
    ['https://www.getonbrd.com/jobs/programming/backend-acme-santiago', 'getonbrd.com', 'backend-acme-santiago'],
    ['https://www.getonbrd.com/jobs/backend-acme-santiago', 'getonbrd.com', 'backend-acme-santiago'],
  ]) assert.deepEqual(aggregatorPostingId(link), { domain, id });
  assert.equal(aggregatorPostingId('https://4dayweek.io/company/acme'), null);
});
ok('Himalayas: company slug + job slug is the posting id; the feed\'s utm params are not', () => {
  const id = { domain: 'himalayas.app', id: 'acme/product-manager' };
  assert.deepEqual(aggregatorPostingId('https://himalayas.app/companies/acme/jobs/product-manager'), id);
  assert.deepEqual(aggregatorPostingId('https://himalayas.app/companies/acme/jobs/product-manager?utm_source=api'), id);
  assert.deepEqual(aggregatorPostingId('https://himalayas.app/companies/acme/jobs/product-manager/'), id);
  // Himalayas numbers a repeated title rather than reusing the slug.
  assert.deepEqual(aggregatorPostingId('https://himalayas.app/companies/acme/jobs/product-manager-6458775437'),
    { domain: 'himalayas.app', id: 'acme/product-manager-6458775437' });
  assert.notEqual(aggregatorPostingId('https://himalayas.app/companies/globex/jobs/product-manager').id, id.id);
});
ok('Himalayas: anything the liveness resolver refuses stays UNKNOWN', () => {
  for (const u of [
    'https://himalayas.app/companies/acme',                              // company page
    'https://himalayas.app/jobs/product-manager',                        // not a posting path
    'https://himalayas.app/companies/acme/jobs/product-manager?ref=x',   // non-tracking param
    'https://www.himalayas.app/companies/acme/jobs/product-manager',     // host the resolver does not accept
  ]) assert.equal(aggregatorPostingId(u), null, u);
});
ok('Jobicy: the leading number of /jobs/{id}-{slug} is the posting id', () => {
  assert.deepEqual(aggregatorPostingId('https://jobicy.com/jobs/161691-product-manager-auth'),
    { domain: 'jobicy.com', id: '161691' });
  assert.deepEqual(aggregatorPostingId('https://www.jobicy.com/jobs/161691-product-manager-auth/'),
    { domain: 'jobicy.com', id: '161691' });
  assert.equal(aggregatorPostingId('https://jobicy.com/jobs/senior-ai-engineer'), null);
  assert.equal(aggregatorPostingId('https://jobicy.com/jobs/161691'), null);
});
ok('Built In city sites: the number ending /job/{slug}/{id} is the posting id', () => {
  for (const host of ['builtinnyc.com', 'builtinchicago.org', 'builtinseattle.com', 'builtincharlotte.com', 'builtinlondon.uk', 'builtinbristol.uk']) {
    assert.deepEqual(aggregatorPostingId(`https://www.${host}/job/senior-engineer/4000001`), { domain: host, id: '4000001' }, host);
  }
  assert.notEqual(aggregatorPostingId('https://www.builtinnyc.com/job/engineer/4000002').id, '4000001');
  assert.equal(aggregatorPostingId('https://www.builtinnyc.com/jobs/dev-engineering'), null);
  assert.equal(aggregatorPostingId('https://www.builtinnyc.com/job/engineer'), null);
});
ok('builtin.com: the number ending /job/{slug}/{id} is the posting id, as on the city sites', () => {
  assert.deepEqual(aggregatorPostingId('https://builtin.com/job/senior-customer-success-manager/3300417'),
    { domain: 'builtin.com', id: '3300417' });
  assert.deepEqual(aggregatorPostingId('https://www.builtin.com/job/senior-customer-success-manager/3300417/'),
    { domain: 'builtin.com', id: '3300417' });
  assert.notEqual(aggregatorPostingId('https://builtin.com/job/senior-customer-success-manager/3300392').id, '3300417');
  assert.equal(aggregatorPostingId('https://builtin.com/jobs/remote/customer-success'), null);
  assert.equal(aggregatorPostingId('https://builtin.com/job/senior-customer-success-manager'), null);
});
ok('Wellfound: the leading number of /jobs/{id}-{slug} is the posting id', () => {
  assert.deepEqual(aggregatorPostingId('https://wellfound.com/jobs/4881145-qa-engineer'),
    { domain: 'wellfound.com', id: '4881145' });
  assert.deepEqual(aggregatorPostingId('https://www.wellfound.com/jobs/4881145-senior-qa-engineer/'),
    { domain: 'wellfound.com', id: '4881145' });
  assert.notEqual(aggregatorPostingId('https://wellfound.com/jobs/4881146-qa-engineer').id, '4881145');
  // A bare id answers 404, and the company-path form only redirects.
  assert.equal(aggregatorPostingId('https://wellfound.com/jobs/4881145'), null);
  assert.equal(aggregatorPostingId('https://wellfound.com/company/acme/jobs/4881145-qa-engineer'), null);
  assert.equal(aggregatorPostingId('https://wellfound.com/company/acme/jobs'), null);
});
ok('no extractable id is UNKNOWN, never a guessed one', () => {
  // null means unknown, not the same posting.
  assert.equal(aggregatorPostingId('https://www.linkedin.com/jobs/view/not-a-number'), null);
  assert.equal(aggregatorPostingId('https://www.glassdoor.com/job-listing/x'), null);
  assert.equal(aggregatorPostingId('https://boards.greenhouse.io/acme/jobs/7001'), null);
  // Extractors are keyed on the aggregator domain, never on the path alone.
  assert.equal(aggregatorPostingId('https://apply.workable.com/acme/jobs/view/ABC123'), null);
  for (const v of ['', null, 'N/A', 'local:jds/foo.md']) assert.equal(aggregatorPostingId(v), null);
});
ok('the lookalike-host and root-label guards hold for the id too', () => {
  assert.equal(aggregatorPostingId('https://linkedin.com.evil.example/jobs/view/4001'), null);
  assert.deepEqual(aggregatorPostingId('https://linkedin.com./jobs/view/4001'),
    { domain: 'linkedin.com', id: '4001' });
});

console.log('\npostingLanguageKey() / postingUrlRelation()');
ok('the language param leaves the key and comes back as its language subtag', () => {
  const bare = postingLanguageKey('https://acme.recruitee.com/o/qa-lead');
  assert.deepEqual(bare, { key: normalizeUrl('https://acme.recruitee.com/o/qa-lead'), language: '', script: '' });
  assert.deepEqual(postingLanguageKey('https://acme.recruitee.com/o/qa-lead?lang=de'), { key: bare.key, language: 'de', script: '' });
  assert.deepEqual(postingLanguageKey('https://acme.jobs.personio.de/job/1?language=en-GB&utm_source=x'),
    { key: normalizeUrl('https://acme.jobs.personio.de/job/1'), language: 'en', script: 'Latn' });
  assert.deepEqual(postingLanguageKey('https://jobs.example.com/j/1?Locale=fr_CA&id=7'),
    { key: normalizeUrl('https://jobs.example.com/j/1?id=7'), language: 'fr', script: 'Latn' });
});
ok('a non-URL keeps normalizeUrl\'s "no key" and has no language', () => {
  for (const v of ['', 'N/A', null, 'local:jds/x.md']) assert.deepEqual(postingLanguageKey(v), { key: '', language: '', script: '' });
});
ok('different pages are distinct; no key on either side is no evidence', () => {
  assert.equal(postingUrlRelation('https://acme.recruitee.com/o/a', 'https://acme.recruitee.com/o/b'), 'distinct');
  assert.equal(postingUrlRelation('https://acme.recruitee.com/o/a', 'N/A'), 'no-key');
  assert.equal(postingUrlRelation('', 'https://acme.recruitee.com/o/a'), 'no-key');
});
ok('two spellings canonicalJobKey reads as one posting are the same page', () => {
  const GH = 'https://boards.greenhouse.io/acme/jobs/4001';
  assert.equal(postingUrlRelation(GH, 'https://job-boards.greenhouse.io/acme/jobs/4001'), 'same');
  assert.equal(postingUrlRelation(GH, 'https://careers.acme.example/jobs?gh_jid=4001'), 'same');
  assert.equal(postingUrlRelation(GH, 'https://boards.greenhouse.io/embed/job_app?for=acme&token=4001'), 'same');
  assert.equal(postingUrlRelation('https://jobs.lever.co/acme/5ac21346-8e0c-4494-8e7a-3eb92ff77902',
    'https://jobs.lever.co/acme/5ac21346-8e0c-4494-8e7a-3eb92ff77902/apply'), 'same');
  assert.equal(postingUrlRelation(GH, 'https://job-boards.greenhouse.io/acme/jobs/4002'), 'distinct');
  assert.equal(postingUrlRelation('https://job-boards.greenhouse.io/acme/jobs/4001?lang=de', `${GH}?lang=en`), 'distinct');
  assert.equal(postingUrlRelation('https://job-boards.greenhouse.io/acme/jobs/4001?lang=de', GH), 'one-sided-language');
  assert.equal(postingUrlRelation('https://careers.acme.example/job?ref=1', 'https://careers.acme.example/job?ref=2'), 'distinct');
  assert.equal(postingUrlRelation('https://careers.acme.example/job?source=a1', 'https://careers.acme.example/job'), 'distinct');
  assert.equal(postingUrlRelation('https://careers.acme.example/openings/AbC', 'https://careers.acme.example/openings/abc'), 'distinct');
  assert.equal(postingUrlRelation('https://careers.acme.example/openings/123//', 'https://careers.acme.example/openings/123'), 'distinct');
  assert.equal(postingUrlRelation(`${GH}?ref=1`, `${GH}?ref=2`), 'same');
  const WD = 'https://acme.wd5.myworkdayjobs.com/External/job/Remote-USA/Data-Engineer_R123';
  assert.equal(postingUrlRelation(WD, 'https://acme.wd5.myworkdayjobs.com/en-US/External/job/Remote-USA/Data-Engineer_R123'), 'same');
  assert.equal(postingUrlRelation(WD, 'https://acme.wd5.myworkdayjobs.com/en-US/External/job/Remote-USA/Data-Engineer_R124'), 'distinct');
});
ok('a channel or frame param is not a second page on an ATS host that keeps the posting in its path', () => {
  const WD = 'https://acme.wd5.myworkdayjobs.com/en-US/External/job/Remote-USA/Data-Engineer_R123';
  const LV = 'https://jobs.lever.co/acme/5ac21346-8e0c-4494-8e7a-3eb92ff77902';
  const AB = 'https://jobs.ashbyhq.com/acme/5ac21346-8e0c-4494-8e7a-3eb92ff77902';
  const IC = 'https://careers-acme.icims.com/jobs/1234/data-engineer/job';
  assert.equal(postingUrlRelation(WD, `${WD}?source=LinkedIn`), 'same');
  assert.equal(postingUrlRelation(`${WD}?src=Indeed`, `${WD}?source=LinkedIn`), 'same');
  assert.equal(postingUrlRelation(LV, `${LV}?lever-source=LinkedIn`), 'same');
  assert.equal(postingUrlRelation(LV, `${LV}?lever-source%5B%5D=LinkedIn&lever-origin=applied`), 'same');
  assert.equal(postingUrlRelation(AB, `${AB}?utm_source=x&source=LinkedIn`), 'same');
  assert.equal(postingUrlRelation(IC, `${IC}?in_iframe=1`), 'same');
  assert.equal(postingUrlRelation(`${IC}?mode=job&in_iframe=1`, `${IC}?mode=job`), 'same');
  assert.equal(postingUrlRelation(WD, `${WD}?Source=LinkedIn`), 'same');
  assert.equal(postingUrlRelation(`${WD}?source=a`, `${WD}?source=b`), 'same');
  assert.equal(postingUrlRelation('https://jobs.jobvite.com/acme/job/oAbC123', 'https://jobs.jobvite.com/acme/job/oAbC123?source=LinkedIn'), 'same');
  assert.equal(postingUrlRelation('https://apply.workable.com/acme/j/ABC123', 'https://apply.workable.com/acme/j/ABC123?source=LinkedIn'), 'same');
  assert.equal(postingUrlRelation(`${WD}?source=LinkedIn`, WD.replace('R123', 'R124')), 'distinct');
  assert.equal(postingUrlRelation(`${LV}?team=sales`, LV), 'distinct');
  assert.equal(postingUrlRelation(IC, `${IC.replace('data-engineer', 'Data-Engineer')}?in_iframe=1`), 'distinct');
  assert.equal(postingUrlRelation('https://careers.acme.example/job?source=LinkedIn', 'https://careers.acme.example/job'), 'distinct');
  assert.equal(postingUrlRelation('https://careers.acme.example/job?in_iframe=1', 'https://careers.acme.example/job'), 'distinct');
});
ok('sameFoldedPosting folds channel params only on an ATS host, and frame params only on iCIMS', () => {
  const lever = normalizeUrl('https://jobs.lever.co/acme/5ac21346-8e0c-4494-8e7a-3eb92ff77902');
  assert.equal(sameFoldedPosting('jobs.lever.co', lever, normalizeUrl(`${lever}?source=LinkedIn`)), true);
  assert.equal(sameFoldedPosting('jobs.lever.co', lever, normalizeUrl(`${lever}?in_iframe=1`)), false);
  const icims = normalizeUrl('https://careers-acme.icims.com/jobs/1234/analyst/job');
  assert.equal(sameFoldedPosting('careers-acme.icims.com', icims, normalizeUrl(`${icims}?in_iframe=1&source=LinkedIn`)), true);
  assert.equal(sameFoldedPosting('careers-acme.icims.com', icims, normalizeUrl(`${icims}?hub=7`)), false);
  const generic = normalizeUrl('https://careers.acme.example/job');
  assert.equal(sameFoldedPosting('careers.acme.example', generic, normalizeUrl(`${generic}?source=LinkedIn`)), false);
});
ok('the same page with a language on one side only is its own relation, in either order', () => {
  assert.equal(postingUrlRelation('https://acme.recruitee.com/o/a', 'https://acme.recruitee.com/o/a?lang=de'), 'one-sided-language');
  assert.equal(postingUrlRelation('https://acme.jobs.personio.de/job/1?language=en', 'https://acme.jobs.personio.de/job/1'), 'one-sided-language');
});
ok('two known, different SCRIPTS of one language are two versions, not one page', () => {
  // A script is different text, not a regional variant (modes/zh and modes/zh-TW).
  const U = (q) => `https://acme.recruitee.com/o/a?lang=${q}`;
  assert.equal(postingUrlRelation(U('zh-Hant'), U('zh-Hans')), 'distinct');
  assert.equal(postingUrlRelation(U('zh-Hant-TW'), U('zh-Hans-CN')), 'distinct');
  assert.equal(postingUrlRelation(U('zh-TW'), U('zh-CN')), 'distinct');
  assert.equal(postingUrlRelation(U('sr-Latn'), U('sr-Cyrl')), 'distinct');
  assert.equal(postingUrlRelation(U('zh-Hans'), U('zh-Hant')), 'distinct');
});
ok('a bare language code is never resolved to a script, so it asserts nothing', () => {
  // Plain `zh` states no script. Intl.Locale.maximize() would only guess one.
  const U = (q) => `https://acme.recruitee.com/o/a?lang=${q}`;
  assert.equal(postingUrlRelation(U('zh'), U('zh-Hant')), 'same');
  assert.equal(postingUrlRelation(U('zh'), U('zh-Hans')), 'same');
  assert.equal(postingUrlRelation(U('zh-Hant'), U('zh')), 'same');
  assert.equal(postingUrlRelation(U('de'), U('de-AT')), 'same');
  assert.equal(postingUrlRelation(U('pt-BR'), U('pt-PT')), 'same');
});
ok('two known, different languages are distinct; the same language (any region) or none is the same', () => {
  assert.equal(postingUrlRelation('https://acme.recruitee.com/o/a?lang=de', 'https://acme.recruitee.com/o/a?lang=en'), 'distinct');
  assert.equal(postingUrlRelation('https://acme.recruitee.com/o/a?lang=en-GB', 'https://acme.recruitee.com/o/a?lang=en'), 'same');
  assert.equal(postingUrlRelation('http://acme.recruitee.com/o/a/?utm_source=x', 'https://acme.recruitee.com/o/a'), 'same');
});

ok('one Microsoft requisition keys the same whether the job path or the Eightfold pid form wrote it', () => {
  const job = 'https://apply.careers.microsoft.com/careers/job/1970000000000001';
  const pid = 'https://apply.careers.microsoft.com/careers?pid=1970000000000001&domain=microsoft.com&hl=en&start=20';
  assert.equal(normalizeUrl(job), normalizeUrl(pid));
  assert.equal(normalizeUrl(job), 'https://apply.careers.microsoft.com/careers?domain=microsoft.com&pid=1970000000000001');
  assert.equal(postingUrlRelation(job, pid), 'same');
});
ok('two Microsoft requisitions stay distinct, and a results page with no pid is left alone', () => {
  const a = 'https://apply.careers.microsoft.com/careers?pid=1970000000000001&domain=microsoft.com';
  const b = 'https://apply.careers.microsoft.com/careers/job/1970000000000002';
  assert.notEqual(normalizeUrl(a), normalizeUrl(b));
  assert.equal(postingUrlRelation(a, b), 'distinct');
  assert.notEqual(
    normalizeUrl('https://apply.careers.microsoft.com/careers?start=0&sort_by=timestamp'),
    normalizeUrl('https://apply.careers.microsoft.com/careers?start=10&sort_by=timestamp'));
});
ok('a Microsoft posting keeps its pid key when the link also carries a gh_jid', () => {
  const tagged = 'https://apply.careers.microsoft.com/careers/job/1970000000000001?gh_jid=42';
  const clean = 'https://apply.careers.microsoft.com/careers?pid=1970000000000001&domain=microsoft.com';
  assert.equal(canonicalJobKey(tagged), canonicalJobKey(clean));
  assert.notEqual(canonicalJobKey(tagged), 'greenhouse:42');
  assert.equal(canonicalJobKey('https://careers.example.com/jobs?gh_jid=42'), 'greenhouse:42');
});
ok('the Microsoft fold is limited to the Microsoft host', () => {
  assert.notEqual(
    normalizeUrl('https://careers.example.com/careers/job/42'),
    normalizeUrl('https://careers.example.com/careers?pid=42&domain=example.com'));
});
ok('a #detail/job/<id> fragment route keeps two postings apart', () => {
  assert.notEqual(
    normalizeUrl('https://acme.ripplehire.com/candidate/?token=t#detail/job/1001'),
    normalizeUrl('https://acme.ripplehire.com/candidate/?token=t#detail/job/1002'));
});
console.log('isLossyPostingKey()');
ok('a dropped hash route is lossy: two SPA postings share one key', () => {
  const a = 'https://careers.acme.example/#/position/101';
  const b = 'https://careers.acme.example/#/position/202';
  assert.equal(normalizeUrl(a), normalizeUrl(b));
  assert.equal(isLossyPostingKey(a), true);
  assert.equal(isLossyPostingKey(b), true);
});
ok('a recognized #/job/{id} route is kept in the key, so it is not lossy', () => {
  assert.equal(isLossyPostingKey('https://careers.acme.example/#/jobs/101'), false);
  assert.equal(isLossyPostingKey('https://careers.acme.example/#!/job/101/'), false);
  assert.equal(isLossyPostingKey('https://acme.ripplehire.com/candidate/?token=t#detail/job/1001'), false);
});
ok('an index page with no query is lossy', () => {
  assert.equal(isLossyPostingKey('https://careers.acme.example/'), true);
  assert.equal(isLossyPostingKey('https://careers.acme.example'), true);
  assert.equal(isLossyPostingKey('https://careers.acme.example/index.html'), true);
  assert.equal(isLossyPostingKey('https://careers.acme.example/?utm_source=x'), true, 'tracking params do not identify a posting');
});
ok('a posting path, or a root with an identifying query, is not lossy', () => {
  assert.equal(isLossyPostingKey('https://boards.greenhouse.io/acme/jobs/9001'), false);
  assert.equal(isLossyPostingKey('https://acme.example/?gh_jid=9001'), false);
  assert.equal(isLossyPostingKey('https://acme.example/careers/index'), false);
});
ok('no key, no lossiness', () => {
  assert.equal(isLossyPostingKey(''), false);
  assert.equal(isLossyPostingKey('N/A'), false);
  assert.equal(isLossyPostingKey('local:jds/acme.md'), false);
});
