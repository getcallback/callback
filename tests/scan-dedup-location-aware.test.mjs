// The place is part of the company+role key: one title in two cities is two
// jobs, and a city the person cannot take never stands in for one they can.
//
// A source that records NO place still seeds the bare key, which matches every
// city: an applied role (applications.md usually has no Location column) must
// not come back city by city. The place in the key is a canonical SET, because
// a board may print one list of cities in another order each time.
import { pass, fail, ROOT, NODE, rmSync } from './helpers.mjs';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { execFileSync } from 'child_process';
import { companyRoleDedupKey, collectSeenCompanyRoles, loadDedupSnapshot, matchesSeenCompanyRole } from '../engine/scan.mjs';

console.log('\nscan.mjs — two cities are two jobs');

const HISTORY_HEADER = 'url\tfirst_seen\tportal\ttitle\tcompany\tstatus\tlocation';
const EMPTY_TRACKER = `# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
`;

const CO = 'Anthropic';
const ROLE = 'Staff Software Engineer, Inference';
const BARE = companyRoleDedupKey(CO, ROLE);

// ── 1. The key shape is unchanged when no location is supplied ──────────────
// No caller that names no place may see a different string, or a tracker
// seeded by an older run stops matching.
{
  if (BARE === 'anthropic::staff software engineer inference') {
    pass('companyRoleDedupKey without a location keeps its existing `company::role` shape');
  } else {
    fail(`bare key shape changed: ${JSON.stringify(BARE)}`);
  }
}

// ── 2. A supplied location joins the key ────────────────────────────────────
{
  const london = companyRoleDedupKey(CO, ROLE, 'London, UK');
  const dublin = companyRoleDedupKey(CO, ROLE, 'Dublin, IE');
  if (london !== dublin) pass('two cities of one role produce two distinct keys');
  else fail(`London and Dublin collapsed to one key: ${london}`);

  if (london !== BARE && dublin !== BARE) pass('a located key never equals the bare key');
  else fail('a located key collided with the bare (location-unknown) key');

  // Same city, cosmetically different string → one key. The provider's display
  // string is not stable enough to key on verbatim.
  if (companyRoleDedupKey(CO, ROLE, 'London,  UK') === london) {
    pass('location text is normalized (punctuation/whitespace collapse) before keying');
  } else {
    fail('cosmetically different spellings of one city produced two keys');
  }
}

// ── 3. Unknown location degrades to the bare key ────────────────────────────
// The wildcard is the whole safety property: a source that records no location
// must keep suppressing every city, exactly as it does today.
{
  const blanks = [undefined, null, '', '   ', 42, {}];
  const wrong = blanks.filter(v => companyRoleDedupKey(CO, ROLE, v) !== BARE);
  if (wrong.length === 0) pass('empty/malformed location degrades to the bare key (wildcard)');
  else fail(`these locations did not degrade to the bare key: ${JSON.stringify(wrong)}`);
}

// ── 3b. A value naming SEVERAL places is keyed as a canonical set ──────────
// Review finding: the provider location field is free text and is not
// reliably one place. On live Greenhouse boards a multi-location value packs
// them with `;`, the word `or`, `|` or `/`, and a single value mixes two of
// them. Our own providers add a fifth separator — greenhouse, ashby, eightfold,
// gem, ibm and echojobs all fold a multi-site role's extra cities into the
// string themselves, `' · '`-joined, in whatever order the upstream array came.
//
// Keying that string verbatim is stable only while the order holds, and nothing
// holds it. Re-ordered, the key changes, the posting reads as new, and it
// re-enters the pipeline on a scan that should have deduped it — the duplicate
// the location key exists to prevent, arriving from the other side.
{
  const key = loc => companyRoleDedupKey(CO, ROLE, loc);

  // Order independence, one case per separator seen in the wild.
  const ORDERED = [
    ['London, UK; Dublin, IE', 'Dublin, IE; London, UK', 'semicolon'],
    ['London, UK | Dublin, IE', 'Dublin, IE | London, UK', 'pipe'],
    ['London, UK / Dublin, IE', 'Dublin, IE / London, UK', 'slash'],
    ['London, UK or Dublin, IE', 'Dublin, IE or London, UK', 'the word "or"'],
    ['London, UK · Dublin, IE', 'Dublin, IE · London, UK', '" · " (our own providers\' join)'],
  ];
  for (const [a, b, label] of ORDERED) {
    if (key(a) === key(b)) pass(`multi-place value keyed order-independently — ${label}`);
    else fail(`${label}: re-ordering changed the key (${key(a)} vs ${key(b)})`);
  }

  // Mixed separators in one value — the shape that makes verbatim keying
  // hopeless. This exact string is live on Anthropic's board.
  const MESSY = 'Boston, MA; Remote-Friendly (Travel-Required) | San Francisco, CA | Seattle, WA | New York City, NY; Washington, DC';
  const SHUFFLED = 'Washington, DC | Seattle, WA; San Francisco, CA / New York City, NY · Boston, MA; Remote-Friendly (Travel-Required)';
  if (key(MESSY) === key(SHUFFLED)) {
    pass('a value mixing ";" and "|" reduces to the same set however it is written');
  } else {
    fail(`mixed-separator value is order-dependent:\n  ${key(MESSY)}\n  ${key(SHUFFLED)}`);
  }

  // …and it is still a *set of places*, not a blob: every place is present and
  // separately addressable, and a repeat collapses.
  const places = key(MESSY).split('@@')[1].split('+');
  const wantPlaces = ['boston ma', 'new york city ny', 'remote friendly travel required', 'san francisco ca', 'seattle wa', 'washington dc'];
  if (JSON.stringify(places) === JSON.stringify(wantPlaces)) pass('the location component is the sorted set of the places named');
  else fail(`location component = ${JSON.stringify(places)}`);

  if (key('Dublin, IE; Dublin, IE; London, UK') === key('London, UK; Dublin, IE')) {
    pass('a repeated place collapses (boards that list a city twice key the same)');
  } else {
    fail('a repeated place did not collapse');
  }

  // A DIFFERENT set must still key differently — the collapse above must not
  // have been bought by throwing the places away.
  if (key('London, UK; Dublin, IE') !== key('London, UK') && key('London, UK') !== key('Dublin, IE')) {
    pass('a two-city posting, a London posting and a Dublin posting are three keys');
  } else {
    fail('distinct place sets collapsed to one key');
  }

  // "," is the delimiter INSIDE a place, never between two. Splitting on it
  // would shatter every ordinary location and make "London, UK" and
  // "Dublin, UK" share the fragment `uk`.
  if (key('London, UK') !== key('Dublin, UK') && key('London, UK') === 'anthropic::staff software engineer inference@@london united kingdom') {
    pass('"," is not treated as a separator — an ordinary "City, Country" stays one place');
  } else {
    fail(`comma handling wrong: ${key('London, UK')} / ${key('Dublin, UK')}`);
  }
}

// ── 3b2. One place in two spellings is one place ───────────────────────────
// A job put up again, or on another board, often spells its city another way. The same name in another country stays another place.
{
  const key = loc => companyRoleDedupKey('Lumenfield', 'Data Engineer', loc);
  const ONE = [
    ['Bengaluru, India', 'Bangalore', 'Bengaluru, Karnataka, India', 'Bangalore, KA, IN', 'Bengaluru, IN'],
    ['Munich, Germany', 'München', 'Muenchen, Bayern, Deutschland'],
    ['Berlin, Germany', 'Berlin, Berlin, Deutschland'],
    ['Austin, TX', 'Austin, Texas, United States'],
    ['Pune, India; Gurgaon, India', 'Gurugram | Pune, Maharashtra, India'],
  ];
  for (const same of ONE) {
    if (new Set(same.map(key)).size === 1) pass(`one place: ${same.join(' = ')}`);
    else fail(`one place in ${same.length} spellings gave ${JSON.stringify(same.map(key))}`);
  }
  const TWO = [
    ['Hyderabad, India', 'Hyderabad, Pakistan'], ['Melbourne, Australia', 'Melbourne, FL'], ['Warsaw, Poland', 'Warsaw, IN'], ['Berlin, Germany', 'Berlin, CT'],
    ['Berlin, Germany', 'Berlin'], ['Bengaluru, India', 'Bengaluru, Hyderabad, India'], ['Munich, Germany', 'Munich, Berlin, Germany'], ['Bengaluru, India', 'Remote, India'], ['2 Locations', '3 Locations'],
  ];
  for (const [a, b] of TWO) {
    if (key(a) !== key(b)) pass(`two places: ${a} and ${b}`);
    else fail(`${a} and ${b} gave one key: ${key(a)}`);
  }
}

// ── 3c. Round trip: a re-ordered history row still dedupes ─────────────────
// The seed side and the scan side share normalizeLocationForDedup, so the
// property above has to survive the file boundary: a scan-history row written
// when the board listed "London | Dublin" must still suppress the same posting
// after the board starts saying "Dublin | London".
{
  const WRITTEN = 'London, UK | Dublin, IE';
  const NOW_SAYS = 'Dublin, IE | London, UK';
  const history = `${HISTORY_HEADER}\nhttps://ex.com/a/1\t2026-07-18\tgreenhouse\t${ROLE}\t${CO}\tadded\t${WRITTEN}\n`;
  const seen = collectSeenCompanyRoles({ scanHistoryText: history }, { today: '2026-07-20' });
  if (seen.has(companyRoleDedupKey(CO, ROLE, NOW_SAYS))) {
    pass('a scan-history row survives the board re-ordering its city list (no duplicate on the next scan)');
  } else {
    fail(`re-ordered location missed its own history row — seeded [${[...seen].join(', ')}]`);
  }
  // And a genuinely different city set is still NOT suppressed by it.
  if (!seen.has(companyRoleDedupKey(CO, ROLE, 'Dublin, IE'))) {
    pass('the Dublin-only twin is still eligible against a "London | Dublin" history row');
  } else {
    fail('a two-city history row wrongly suppressed the single-city twin');
  }
}

// ── 5. collectSeenCompanyRoles seeds per-city keys ──────────────────────────
// The bug, expressed as a seed-set assertion: the London row must not put the
// Dublin twin's key into the seen-set.
{
  const history = `${HISTORY_HEADER}\nhttps://ex.com/a/1\t2026-07-18\tgreenhouse\t${ROLE}\t${CO}\tadded\tLondon, UK\n`;
  const seen = collectSeenCompanyRoles({ scanHistoryText: history }, { today: '2026-07-20' });
  const london = companyRoleDedupKey(CO, ROLE, 'London, UK');
  const dublin = companyRoleDedupKey(CO, ROLE, 'Dublin, IE');
  if (seen.has(london) && !seen.has(dublin) && !seen.has(BARE)) {
    pass('a London scan-history row seeds London only — the Dublin twin stays eligible');
  } else {
    fail(`seeding wrong — got [${[...seen].join(', ')}]`);
  }
}

// ── 6. A location-less source still seeds the wildcard ──────────────────────
// applications.md normally has no Location column. Once the user has applied,
// no city variant of that role may resurface.
{
  const dir = mkdtempSync(join(tmpdir(), 'co-locdedup-'));
  try {
    const appsPath = join(dir, 'applications.md');
    writeFileSync(appsPath, `${EMPTY_TRACKER}| 1 | 2026-01-01 | ${CO} | ${ROLE} | 4.5/5 | Applied | ✅ | — | seed row |\n`);
    const { seenCompanyRoles: seen } = loadDedupSnapshot({
      scanHistoryPath: join(dir, 'scan-history.tsv'),
      pipelinePath: join(dir, 'pipeline.md'),
      applicationsPath: appsPath,
    });
    if (seen.has(BARE)) pass('a tracker row with no Location column seeds the bare wildcard key');
    else fail(`location-less tracker row did not seed the wildcard — got [${[...seen].join(', ')}]`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ── 6b. A job that was only read or skipped holds its own place ─────────────
// Nothing was sent, so the same title in another city is another job. From the application on it holds every city.
{
  const LINK = 'https://boards.greenhouse.io/lumenfield/jobs/1';
  const comesBack = (status, place, { link = LINK, was = 'Bengaluru, India' } = {}) => {
    const applicationsText = `| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |\n|---|---|---|---|---|---|---|---|---|---|\n| 1 | 2026-07-19 | Lumenfield | Data Engineer | 4.5/5 | ${status} | ✅ | — | — | ${link} |\n`;
    const scanHistoryText = `${HISTORY_HEADER}\n${LINK}\t2026-07-18\tgreenhouse\tData Engineer\tLumenfield\tadded\t${was}\n`;
    const seen = collectSeenCompanyRoles({ applicationsText, scanHistoryText }, { today: '2026-07-20' });
    return !matchesSeenCompanyRole({ key: companyRoleDedupKey('Lumenfield', 'Data Engineer', place), baseKey: companyRoleDedupKey('Lumenfield', 'Data Engineer'), seen, requisitions: new Map(), locatedRequisitions: new Map() }, []);
  };
  const CASES = [
    ...['Evaluated', 'SKIP'].flatMap((status) => [[status, 'Hyderabad, India', {}, true], [status, 'Bangalore', {}, false]]),
    ...['Applied', 'Interview', 'Rejected', 'Discarded'].map((status) => [status, 'Hyderabad, India', {}, false]),
    ['Evaluated', 'Hyderabad, India', { was: '' }, false],
    ['Evaluated', 'Hyderabad, India', { link: 'https://jobs.example.com/lumenfield/7' }, false],
  ];
  for (const [status, place, how, want] of CASES) {
    const label = `${status} in Bengaluru, then a post in ${place}${Object.keys(how).length ? ', the first place not known' : ''}`;
    if (comesBack(status, place, how) === want) pass(`${label}: ${want ? 'a new job' : 'the same job'}`);
    else fail(`${label}: expected ${want ? 'a new job' : 'the same job'}`);
  }
}

// ── 7. pipeline.md contributes a location only where the cell IS one ────────
// The 4th cell after the URL is positional and means different things per
// shape. It is the location only in the shape appendToPipeline writes (URL
// first). A report-led processed entry puts the SCORE there, and a labeled
// `posted:` segment lands there when the offer had no location and no comp —
// keying on either would invent a city and resurface a processed role.
//
// Which cells count as labeled is an ALLOW-LIST of the four labels the two
// writers actually emit (`posted:`/`trust:`/`note:` from formatPipelineOffer,
// `rank:` from rank-pipeline.mjs's appendRankAnnotation), not the shape
// "any word, then a colon". Locations are free text and
// routinely take that shape — the `Remote: …` rows below are copied from live
// Neo4j postings in the reporter's own data/pipeline.md, where the broad
// pattern mis-read 5 of them. A mis-read location falls back to the bare
// wildcard key, which then suppresses every city-specific variant of that
// role. Both directions are gated here.
{
  const CASES = [
    ['- [ ] https://ex.com/p/1 | Acme Corp | Staff Engineer | Dublin, IE',
      'Dublin, IE', 'pending entry: 4th cell is the location'],
    ['- [x] #143 | https://ex.com/p/2 | Acme Corp | AI PM | 4.2/5 | PDF ✅',
      null, 'processed entry led by a report number: score cell is not a location'],
    ['- [x] [144](reports/144-acme-2026-01-01.md) | https://ex.com/p/3 | Acme Corp | Solutions Architect | 3.1/5 | PDF ❌',
      null, 'processed entry led by a report link: score cell is not a location'],
    ['- [ ] https://ex.com/p/4 | Acme Corp | Data Engineer | posted: 2026-07-01',
      null, 'labeled `posted:` segment in the 4th cell is not a location'],
    ['- [ ] https://ex.com/p/5 | Acme Corp | Backend Engineer |  | 120000 EUR',
      null, 'empty location cell forced by a compensation column is not a location'],
    // The other emitted labels — each must still be rejected.
    ['- [ ] https://ex.com/p/6 | Acme Corp | Site Reliability Engineer | trust: 60 missing_apply_url,suspicious_domain',
      null, 'labeled `trust:` segment in the 4th cell is not a location'],
    ['- [ ] https://ex.com/p/7b | Acme Corp | Strategy Analyst | yrs: 3-5',
      null, 'labeled `yrs:` segment of an older version in the 4th cell is not a location'],
    ['- [ ] https://ex.com/p/7 | Acme Corp | Product Designer | note: curated list',
      null, 'labeled `note:` segment in the 4th cell is not a location'],
    // …and the live shapes the broad pattern swallowed. These ARE locations.
    ['- [ ] https://ex.com/p/9 | Acme Corp | Graph Data Scientist | Remote: EMEA',
      'Remote: EMEA', 'a `Remote: EMEA` cell is a location, not metadata'],
    ['- [ ] https://ex.com/p/10 | Acme Corp | Field Engineer | Remote: Southeast US',
      'Remote: Southeast US', 'a `Remote: Southeast US` cell is a location, not metadata'],
    ['- [ ] https://ex.com/p/11 | Acme Corp | Cloud Architect | Remote: San Mateo area',
      'Remote: San Mateo area', 'a `Remote: San Mateo area` cell is a location, not metadata'],
  ];

  for (const [line, location, label] of CASES) {
    const seen = collectSeenCompanyRoles({ pipelineText: `${line}\n` });
    const [, company, role] = line.match(/\|\s*(Acme Corp)\s*\|\s*([^|]+?)\s*\|/) ?? [];
    const want = companyRoleDedupKey(company ?? 'Acme Corp', role ?? '', location ?? undefined);
    if (seen.has(want) && seen.size === 1) pass(`pipeline.md: ${label}`);
    else fail(`pipeline.md: ${label} — wanted [${want}], got [${[...seen].join(', ')}]`);
  }
}

// ── 8/9. END-TO-END: two real scan runs over a one-role/three-city board ────
// Fixture and harness are shared with that file: a local-parser board, no
// network, cwd and CALLBACK_ROOT pinned to a sandbox so nothing reads the
// developer's real data/.
function runScanTwice() {
  const dir = mkdtempSync(join(tmpdir(), 'scan-locdedup-e2e-'));
  try {
    mkdirSync(join(dir, 'data'), { recursive: true });
    writeFileSync(join(dir, 'data', 'applications.md'), EMPTY_TRACKER);
    writeFileSync(join(dir, 'data', 'pipeline.md'), '# Pipeline\n\n');

    const portals = join(dir, 'portals.yml');
    writeFileSync(portals, `title_filter:
  positive:
    - "Strategic Finance"
tracked_companies:
  - name: Fixture Defense
    careers_url: https://boards.example.com/fixture
    parser:
      command: node
      script: tests/fixtures/three-city-board.mjs
`);

    const scan = () => execFileSync(NODE, [join(ROOT, 'engine/scan.mjs')], {
      cwd: dir,
      env: { ...process.env, CALLBACK_ROOT: dir, CALLBACK_PORTALS: portals },
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const entries = () => {
      const p = join(dir, 'data', 'pipeline.md');
      if (!existsSync(p)) return [];
      return readFileSync(p, 'utf-8').split('\n').filter(l => /^- \[[ x]\]\s+https?:\/\//.test(l));
    };

    scan();
    const afterFirst = entries().length;
    scan();
    const afterSecond = entries().length;
    return { afterFirst, afterSecond };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// 8. Every city survives run 1 and none is re-added on run 2.
{
  try {
    const { afterFirst, afterSecond } = runScanTwice();
    if (afterFirst === 3 && afterSecond === 3) {
      pass('all 3 cities kept on run 1, none duplicated on run 2');
    } else {
      fail(`three cities: ${afterFirst} entries after run 1, ${afterSecond} after run 2 (want 3 and 3)`);
    }
  } catch (err) {
    fail(`e2e scan run failed: ${err.message}`);
  }
}

// 8b. END-TO-END: a re-listed posting whose cities were re-ordered ─────────
// The unit checks in 3b/3c prove the key is a set. This proves the whole scan
// behaves that way: the board re-lists ONE role at a NEW url (so url dedupe
// cannot help) with the SAME two cities written the other way round. Nothing
// about the posting changed, so nothing may be added.
//
// The control in the same harness is the point — a genuinely different city at
// the new url MUST still be added, or "no duplicate" was bought by deduping
// everything.
//
// Provider-agnostic on purpose: this runs through local-parser, not Greenhouse.
// The location field is free text for every provider, and several of ours build
// a multi-city string from an upstream array, so the property cannot live in
// one provider.
function runScanRelist(relistMode, script = 'tests/fixtures/reordering-multi-city-board.mjs') {
  const dir = mkdtempSync(join(tmpdir(), 'scan-relist-e2e-'));
  try {
    mkdirSync(join(dir, 'data'), { recursive: true });
    writeFileSync(join(dir, 'data', 'applications.md'), EMPTY_TRACKER);
    writeFileSync(join(dir, 'data', 'pipeline.md'), '# Pipeline\n\n');

    const portals = join(dir, 'portals.yml');
    writeFileSync(portals, `title_filter:
  positive:
    - "Strategic Finance"
tracked_companies:
  - name: Fixture Defense
    careers_url: https://boards.example.com/fixture
    parser:
      command: node
      script: ${script}
`);

    const scan = (relist) => execFileSync(NODE, [join(ROOT, 'engine/scan.mjs')], {
      cwd: dir,
      env: { ...process.env, CALLBACK_ROOT: dir, CALLBACK_PORTALS: portals, FIXTURE_RELIST: relist },
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const entries = () => {
      const f = join(dir, 'data', 'pipeline.md');
      if (!existsSync(f)) return [];
      return readFileSync(f, 'utf-8').split('\n').filter(l => /^- \[[ x]\]\s+https?:\/\//.test(l));
    };

    scan('');
    const afterFirst = entries().length;
    scan(relistMode);
    return { afterFirst, afterSecond: entries().length };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

{
  try {
    const { afterFirst, afterSecond } = runScanRelist('reordered');
    if (afterFirst === 1 && afterSecond === 1) {
      pass('a re-listed posting with its cities re-ordered is not re-added (set-valued location key)');
    } else {
      fail(`re-ordered re-list leaked: ${afterFirst} entries after run 1, ${afterSecond} after run 2 (want 1 and 1)`);
    }
  } catch (err) {
    fail(`e2e re-list scan (reordered) failed: ${err.message}`);
  }
}

{
  try {
    const { afterFirst, afterSecond } = runScanRelist('different');
    if (afterFirst === 1 && afterSecond === 2) {
      pass('control: a genuinely different city at a new url IS still added');
    } else {
      fail(`control wrong: ${afterFirst} entries after run 1, ${afterSecond} after run 2 (want 1 and 2)`);
    }
  } catch (err) {
    fail(`e2e re-list scan (different) failed: ${err.message}`);
  }
}

// 8c. END-TO-END: the reverse wildcard direction ─────────────
// Run 1 seeds the role in London. Run 2 re-lists the SAME role at a NEW url
// (url dedupe cannot help) with NO location, so the candidate's own key is the
// bare wildcard and matches neither the located seed nor any bare seed. Before
// the aggregate of located rows it was added — an already-surfaced role coming back a
// second time, which is precisely what the wildcard exists to stop.
//
// Its control is the run below it: a real second city at the same new url must
// STILL be added, or the symmetry was bought by deduping everything.
const LOCATIONLESS_BOARD = 'tests/fixtures/locationless-relist-board.mjs';

{
  try {
    const { afterFirst, afterSecond } = runScanRelist('locationless', LOCATIONLESS_BOARD);
    if (afterFirst === 1 && afterSecond === 1) {
      pass('a located seed suppresses a later locationless re-list (wildcard holds in both directions)');
    } else {
      fail(`reverse wildcard leaked: ${afterFirst} entries after run 1, ${afterSecond} after run 2 (want 1 and 1)`);
    }
  } catch (err) {
    fail(`e2e locationless re-list scan failed: ${err.message}`);
  }
}

{
  try {
    const { afterFirst, afterSecond } = runScanRelist('different', LOCATIONLESS_BOARD);
    if (afterFirst === 1 && afterSecond === 2) {
      pass('control: two located candidates in different cities are still kept separate');
    } else {
      fail(`distinct-city control wrong: ${afterFirst} entries after run 1, ${afterSecond} after run 2 (want 1 and 2)`);
    }
  } catch (err) {
    fail(`e2e locationless-board control scan failed: ${err.message}`);
  }
}
