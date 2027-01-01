import { pass, fail, ROOT } from '../helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\nProvider — hackernews');

try {
  const hackernewsModule = await import(pathToFileURL(join(ROOT, 'engine/providers/hackernews.mjs')).href);
  const hn = hackernewsModule.default;
  const { parseHnComment, resolveLatestThreadId } = hackernewsModule;

  const fakeSearch = {
    hits: [
      { objectID: '99999999', title: 'Ask HN: Who is hiring? (June 2025)' },
      { objectID: '88888888', title: 'Ask HN: Who wants to be hired? (June 2025)' },
    ],
  };
  if (resolveLatestThreadId(fakeSearch) === '99999999') {
    pass('resolveLatestThreadId picks the first matching "Who is hiring?" hit');
  } else {
    fail(`resolveLatestThreadId returned ${resolveLatestThreadId(fakeSearch)}`);
  }

  const noMatch = { hits: [{ objectID: '11111', title: 'Ask HN: Who wants to be hired?' }] };
  if (resolveLatestThreadId(noMatch) === null) {
    pass('resolveLatestThreadId returns null when no thread matches');
  } else {
    fail('resolveLatestThreadId should return null for non-hiring threads');
  }

  if (resolveLatestThreadId(null) === null && resolveLatestThreadId({}) === null) {
    pass('resolveLatestThreadId handles null / empty input gracefully');
  } else {
    fail('resolveLatestThreadId should return null for bad input');
  }

  const fullFmt = 'Acme Corp | Senior Engineer | Remote | https://acme.com/jobs/123\nWe are hiring…';
  const parsed = parseHnComment(fullFmt, 'https://news.ycombinator.com/item?id=1');
  if (parsed && parsed.company === 'Acme Corp' && parsed.location === 'Remote') {
    pass('parseHnComment extracts company and location from pipe-delimited header');
  } else {
    fail(`parseHnComment pipe format: ${JSON.stringify(parsed)}`);
  }
  if (parsed && parsed.url === 'https://acme.com/jobs/123') {
    pass('parseHnComment extracts URL from comment text');
  } else {
    fail(`parseHnComment url: ${JSON.stringify(parsed?.url)}`);
  }

  if (parsed && !parsed.title.includes('https://')) {
    pass('parseHnComment strips URLs from the title field');
  } else {
    fail(`parseHnComment title still contains URL: ${JSON.stringify(parsed?.title)}`);
  }

  const freeFmt = 'Looking for a Rails dev, anywhere, part-time.';
  const parsedFree = parseHnComment(freeFmt, 'https://news.ycombinator.com/item?id=1');
  if (parsedFree && parsedFree.title === freeFmt && parsedFree.url === 'https://news.ycombinator.com/item?id=1') {
    pass('parseHnComment handles free-form comment, falls back to thread URL');
  } else {
    fail(`parseHnComment free-form: ${JSON.stringify(parsedFree)}`);
  }
  if (parsedFree && parsedFree.company === '' && parsedFree.location === '') {
    pass('parseHnComment leaves company/location empty for free-form comments');
  } else {
    fail(`parseHnComment free-form company/location: ${JSON.stringify(parsedFree)}`);
  }

  const htmlFmt = '<p>Beta &amp; Co | Staff SWE | New York, NY | <a href="https://beta.io/jobs">https://beta.io/jobs</a></p>';
  const parsedHtml = parseHnComment(htmlFmt, '');
  if (parsedHtml && parsedHtml.company === 'Beta & Co') {
    pass('parseHnComment decodes HTML entities (company name)');
  } else {
    fail(`parseHnComment HTML entity decode: ${JSON.stringify(parsedHtml?.company)}`);
  }
  if (parsedHtml && parsedHtml.url === 'https://beta.io/jobs') {
    pass('parseHnComment extracts href URL from anchor tags');
  } else {
    fail(`parseHnComment anchor URL: ${JSON.stringify(parsedHtml?.url)}`);
  }

  // A <p> body runs on without a 4th pipe, so block tags must become newlines.
  const bleedFmt = '<p>Linear | Product Engineer | Remote<p>We are hiring at https://linear.app/careers/pe-2025';
  const parsedBleed = parseHnComment(bleedFmt, 'https://news.ycombinator.com/item?id=1');
  if (parsedBleed && parsedBleed.location === 'Remote') {
    pass('parseHnComment location does not bleed body paragraph text (block tag newline fix)');
  } else {
    fail(`parseHnComment location bleed: ${JSON.stringify(parsedBleed?.location)}`);
  }
  if (parsedBleed && parsedBleed.url === 'https://linear.app/careers/pe-2025') {
    pass('parseHnComment finds URL in body paragraph when absent from header line');
  } else {
    fail(`parseHnComment body-paragraph URL: ${JSON.stringify(parsedBleed?.url)}`);
  }

  // The first URL anywhere is often a homepage, a video or a referral link.
  const PERMALINK = 'https://news.ycombinator.com/item?id=7001';
  const homepageFirst = '<p>Acme | Backend Engineer | Remote<p>Acme (<a href="https://acme.example.com">https://acme.example.com</a>) builds rockets. '
    + 'Demo: https://video.example.com/watch?v=abc. Apply: <a href="https://boards.greenhouse.io/acme/jobs/123">here</a>';
  const pickedAts = parseHnComment(homepageFirst, PERMALINK);
  if (pickedAts?.url === 'https://boards.greenhouse.io/acme/jobs/123') {
    pass('parseHnComment prefers a known-ATS URL over an earlier homepage / video link');
  } else {
    fail(`parseHnComment ATS preference: ${JSON.stringify(pickedAts?.url)}`);
  }

  const hnLinkFirst = 'Acme | Data Engineer | Berlin\nSee my earlier post https://news.ycombinator.com/item?id=6000 '
    + 'and our homepage https://acme.example.com. Openings: https://acme.example.com/careers/data-engineer';
  const pickedPath = parseHnComment(hnLinkFirst, PERMALINK);
  if (pickedPath?.url === 'https://acme.example.com/careers/data-engineer') {
    pass('parseHnComment prefers a /careers path over an HN comment link and a homepage');
  } else {
    fail(`parseHnComment careers-path preference: ${JSON.stringify(pickedPath?.url)}`);
  }

  const headerUrl = 'Acme | SRE | Remote | https://acme.example.com/apply\nAlso hiring: https://jobs.lever.co/acme/abc';
  const pickedHeader = parseHnComment(headerUrl, PERMALINK);
  if (pickedHeader?.url === 'https://acme.example.com/apply') {
    pass('parseHnComment takes the header URL field before any URL in the body');
  } else {
    fail(`parseHnComment header URL field: ${JSON.stringify(pickedHeader?.url)}`);
  }

  const noJobLink = 'Acme | Designer | Remote\nWe were featured at https://press.example.com/acme-raises. '
    + 'Ping me via https://refer.example.com/r/xyz or https://acme.example.com';
  const pickedFallback = parseHnComment(noJobLink, PERMALINK);
  if (pickedFallback?.url === PERMALINK) {
    pass('parseHnComment falls back to the comment permalink when no URL looks like a job link');
  } else {
    fail(`parseHnComment permalink fallback: ${JSON.stringify(pickedFallback?.url)}`);
  }

  const urlCompany = parseHnComment('Acme https://acme.example.com | Engineer | Remote', PERMALINK);
  if (urlCompany?.company === 'Acme') {
    pass('parseHnComment strips a URL out of the company field');
  } else {
    fail(`parseHnComment company with URL: ${JSON.stringify(urlCompany?.company)}`);
  }
  const bareUrlCompany = parseHnComment('https://acme.example.com | Engineer | Remote', PERMALINK);
  const placeholderCompany = parseHnComment('name | Engineer | Remote | https://acme.example.com/jobs/1', PERMALINK);
  const bracketPlaceholder = parseHnComment('[Company Name] | Engineer | Remote', PERMALINK);
  if (bareUrlCompany?.company === '' && placeholderCompany?.company === '' && bracketPlaceholder?.company === '') {
    pass('parseHnComment leaves company empty for a bare URL or a placeholder like "name"');
  } else {
    fail(`parseHnComment placeholder company: ${JSON.stringify([bareUrlCompany?.company, placeholderCompany?.company, bracketPlaceholder?.company])}`);
  }
  const parenCompany = parseHnComment('Acme (https://acme.example.com) | Engineer | Remote', PERMALINK);
  if (parenCompany?.company === 'Acme') {
    pass('parseHnComment drops the empty parentheses a stripped URL leaves behind');
  } else {
    fail(`parseHnComment paren company: ${JSON.stringify(parenCompany?.company)}`);
  }
  const bracketed = parseHnComment('Acme | Engineer | Remote | [https://acme.example.com/jobs/123]', PERMALINK);
  if (bracketed?.url === 'https://acme.example.com/jobs/123') {
    pass('parseHnComment trims the closing bracket around a bracketed link');
  } else {
    fail(`parseHnComment bracketed url: ${JSON.stringify(bracketed?.url)}`);
  }
  const ipv6 = parseHnComment('Acme | Engineer | Remote | http://[::1]/jobs/123', PERMALINK);
  if (ipv6?.url === 'http://[::1]/jobs/123') {
    pass('parseHnComment keeps the brackets of an IPv6 host');
  } else {
    fail(`parseHnComment ipv6 url: ${JSON.stringify(ipv6?.url)}`);
  }
  const bracketedIpv6 = parseHnComment('Acme | Engineer | Remote | [http://[::1]/jobs/123]', PERMALINK);
  if (bracketedIpv6?.url === 'http://[::1]/jobs/123') {
    pass('parseHnComment trims the wrapper bracket around an IPv6 link');
  } else {
    fail(`parseHnComment bracketed ipv6 url: ${JSON.stringify(bracketedIpv6?.url)}`);
  }

  if (parseHnComment('', '') === null && parseHnComment(null, '') === null) {
    pass('parseHnComment returns null for empty / null input');
  } else {
    fail('parseHnComment should return null for empty/null input');
  }

  const FAKE_THREAD_ID = '42424242';
  const FAKE_THREAD_URL = `https://news.ycombinator.com/item?id=${FAKE_THREAD_ID}`;

  const fakeSearchResp = {
    hits: [{ objectID: FAKE_THREAD_ID, title: 'Ask HN: Who is hiring? (June 2025)' }],
  };
  const fakeItemResp = {
    id: FAKE_THREAD_ID,
    children: [
      {
        objectID: 'c1',
        text: 'Startup XYZ | Backend Engineer | San Francisco | https://xyz.io/careers',
        created_at: '2025-06-01T10:00:00Z',
      },
      { objectID: 'c2', deleted: true, text: '' },      // deleted — should be skipped
      { objectID: 'c3', text: '' },                      // empty — should be skipped
      {
        objectID: 'c4',
        id: 42424299,
        text: 'Freelance gig, no URL here, DM me.',      // no URL — falls back to its own permalink
        created_at: '2025-06-01T11:00:00Z',
      },
    ],
  };

  let searchFetched = false;
  let itemFetched = false;
  let searchParams = null;
  const mockCtx = {
    async fetchJson(url, _opts) {
      if (url.includes('search_by_date')) {
        searchFetched = true;
        searchParams = new URL(url).searchParams;
        return fakeSearchResp;
      }
      if (url.includes(`/items/${FAKE_THREAD_ID}`)) { itemFetched = true; return fakeItemResp; }
      throw new Error(`hackernews mock: unexpected fetch ${url}`);
    },
  };

  const jobs = await hn.fetch({ name: 'HN Hiring', provider: 'hackernews' }, mockCtx);

  if (searchFetched && itemFetched) {
    pass('hackernews.fetch() calls search API then items API');
  } else {
    fail(`hackernews.fetch() API calls: search=${searchFetched} item=${itemFetched}`);
  }

  if (
    searchParams !== null &&
    searchParams.get('tags') === 'story,author_whoishiring' &&
    searchParams.get('hitsPerPage') === '5' &&
    !searchParams.has('query')
  ) {
    pass('hackernews.fetch() searches by the whoishiring account tag, not free text');
  } else {
    fail(`hackernews.fetch() search params: tags=${searchParams?.get('tags')} hitsPerPage=${searchParams?.get('hitsPerPage')} query=${searchParams?.get('query')}`);
  }

  if (jobs.length === 2) {
    pass('hackernews.fetch() returns 2 jobs (skips deleted + empty comments)');
  } else {
    fail(`hackernews.fetch() returned ${jobs.length} jobs (expected 2)`);
  }

  if (jobs[0]?.company === 'Startup XYZ' && jobs[0]?.location === 'San Francisco') {
    pass('hackernews.fetch() maps pipe-delimited company and location');
  } else {
    fail(`hackernews.fetch() row 0: ${JSON.stringify(jobs[0])}`);
  }

  if (jobs[0]?.url === 'https://xyz.io/careers') {
    pass('hackernews.fetch() maps job URL from comment text');
  } else {
    fail(`hackernews.fetch() row 0 url: ${JSON.stringify(jobs[0]?.url)}`);
  }

  if (jobs[0]?.postedAt === Date.parse('2025-06-01T10:00:00Z')) {
    pass('hackernews.fetch() parses created_at to postedAt epoch ms');
  } else {
    fail(`hackernews.fetch() postedAt: ${JSON.stringify(jobs[0]?.postedAt)}`);
  }

  if (jobs[1]?.url === 'https://news.ycombinator.com/item?id=42424299' && jobs[1]?.url !== FAKE_THREAD_URL) {
    pass('hackernews.fetch() falls back to the comment permalink, not the thread, for comments with no link');
  } else {
    fail(`hackernews.fetch() fallback url: ${JSON.stringify(jobs[1]?.url)}`);
  }

  let threw = false;
  try {
    await hn.fetch({ name: 'HN' }, {
      async fetchJson() { return { hits: [] }; },
    });
  } catch (e) {
    threw = true;
  }
  if (threw) {
    pass('hackernews.fetch() throws when "Who is hiring?" thread not found');
  } else {
    fail('hackernews.fetch() should throw when no matching thread found');
  }

  const now = Math.floor(Date.now() / 1000);
  const story = (id, title, url, more = {}) => ({ id, type: 'job', time: now - 86_400 * (110 - id), title, url, ...more });
  const stories = {
    109: story(109, 'Acme (YC S21) Is Hiring a Founding Engineer in SF', 'https://jobs.ashbyhq.com/acme/1'),
    108: story(108, 'Globex (YC W24) is hiring', 'https://www.ycombinator.com/companies/globex/jobs/1'),
    107: story(107, 'Initech (YC P25) Is Hiring an Applied Researcher (ML)', ''),
    106: story(106, 'Hooli (YC X26) Is Hiring Engineers to Build Robots (London, on-site)', 'https://hooli.example/jobs'),
    105: story(105, 'Umbrella wrote software for its interns', 'https://umbrella.example'),
    104: story(104, 'Stark (YC S19) Is Hiring Engineers', 'https://stark.example/jobs', { dead: true }),
    103: null,
    102: story(102, 'Tyrell (YC W23) Is Hiring Engineers in Healthcare', 'https://tyrell.example/jobs'),
    101: story(101, 'Cyberdyne (YC W23) Is Hiring in Austin, TX', 'https://cyberdyne.example/jobs'),
    49: story(49, 'Wayne (YC S20) Is Hiring Engineers', 'https://wayne.example/jobs'),
  };
  const asked = [];
  const startups = (list) => hn.fetch({ name: 'HN', startups: true }, {
    async fetchJson(url) { asked.push(url); return url.endsWith('/jobstories.json') ? list : stories[url.match(/item\/(\d+)\.json$/)[1]]; },
  });
  const posted = await startups(Object.keys(stories).map(Number));
  const expected = [
    ['Acme', 'Founding Engineer', 'SF', 'https://jobs.ashbyhq.com/acme/1'],
    ['Globex', 'Globex (YC W24) is hiring', '', 'https://www.ycombinator.com/companies/globex/jobs/1'],
    ['Initech', 'Applied Researcher (ML)', '', 'https://news.ycombinator.com/item?id=107'],
    ['Hooli', 'Engineers', 'London, on-site', 'https://hooli.example/jobs'],
    ['Tyrell', 'Engineers in Healthcare', '', 'https://tyrell.example/jobs'],
    ['Cyberdyne', 'Cyberdyne (YC W23) Is Hiring in Austin, TX', 'Austin, TX', 'https://cyberdyne.example/jobs'],
  ];
  const got = posted.map((job) => [job.company, job.title, job.location, job.url]);
  if (JSON.stringify(got) === JSON.stringify(expected) && posted[0].postedAt === stories[109].time * 1000) {
    pass('hackernews startups: company, title, place and date come from the story, and one that is old, dead or no job is left out');
  } else {
    fail(`hackernews startups: ${JSON.stringify(posted)}`);
  }
  if (asked.every((url) => url.startsWith('https://hacker-news.firebaseio.com/v0/'))) {
    pass('hackernews startups: only the API of Hacker News is asked, never the link of a job');
  } else {
    fail(`hackernews startups asked ${asked.join(', ')}`);
  }
  const broken = await startups({ error: 'no' }).then(() => '', (e) => e.message);
  if (/expected a list of job stories/.test(broken)) {
    pass('hackernews startups: an answer that is no list fails loudly');
  } else {
    fail(`hackernews startups took an answer that is no list: ${broken}`);
  }
} catch (e) {
  fail(`hackernews provider tests crashed: ${e.message}`);
}
