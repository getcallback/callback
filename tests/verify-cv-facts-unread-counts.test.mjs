// A count whose noun the lexicon does not name must not pass in silence (unreadCountClaims).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifyFacts, unreadCountClaims, printFactWarnings } from '../engine/verify-cv-facts.mjs';

const SOURCE = [
  '# Jane Doe',
  '',
  '- Author and publisher of 25 open source plugins for an e-commerce framework.',
  '- Led a team of 25 developers across four simultaneous projects.',
  '',
].join('\n');

function sourceDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'cv-unread-counts-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, 'cv.md');
  writeFileSync(source, SOURCE);
  return { sourcePaths: [source], configPath: join(dir, 'cv-facts.json') };
}

const CV = (count) => `<!DOCTYPE html><html><body>
<h1>Jane Doe</h1>
<ul>
<li>Author and publisher of ${count} open source plugins for an e-commerce framework.</li>
<li>Led a team of 25 developers across four simultaneous projects.</li>
</ul>
</body></html>`;

test('an inflated count whose noun is outside the lexicon blocks', (t) => {
  const r = verifyFacts(CV(33), sourceDir(t));
  assert.equal(r.verdict, 'block');
  assert.deepEqual(r.invented, ['33 open source plugins']);
  assert.equal(r.coverage, null, 'a recognised count in the same document silences the coverage warning');
});

test('the same bullet with the source number passes', (t) => {
  const r = verifyFacts(CV(25), sourceDir(t));
  assert.equal(r.verdict, 'pass');
  assert.deepEqual(r.invented, []);
});

test('the source wording may drop modifiers, the number may not', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'cv-unread-counts-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, 'cv.md');
  writeFileSync(source, '# Jane Doe\n\n- Shipped 25 plugins for an e-commerce framework.\n- Led a team of 25 developers.\n');
  const opts = { sourcePaths: [source], configPath: join(dir, 'cv-facts.json') };
  const ok = verifyFacts('<p>Author of 25 open source plugins.</p><p>Led a team of 25 developers.</p>', opts);
  assert.equal(ok.verdict, 'pass');
  const inflated = verifyFacts('<p>Author of 33 open source plugins.</p><p>Led a team of 25 developers.</p>', opts);
  assert.equal(inflated.verdict, 'block');
  assert.deepEqual(inflated.invented, ['33 open source plugins']);
});

test('unreadCountClaims keeps the counting phrase, not the words after it', () => {
  const claims = (text) => unreadCountClaims(text).map(({ claim }) => claim);
  assert.deepEqual(claims('Author and publisher of 33 open source plugins for an e-commerce framework.'),
    ['33 open source plugins']);
  assert.deepEqual(claims('Built 12 Go microservices for payments.'), ['12 go microservices']);
  assert.deepEqual(claims('Co-authored 5 acquisitions that grew revenue from PLN 111.2m to PLN 200.0m.'),
    ['5 acquisitions']);
  assert.deepEqual(claims('Shipped 1,200 widgets.'), ['1200 widgets']);
  assert.deepEqual(claims('Led a team of 25 developers.'), []);
  assert.deepEqual(claims('Cut latency by 30%.'), [], 'percentages are reported in every language');
  assert.deepEqual(claims('Technical Skills in 7pt type'), []);
});

test('a document the coverage diagnostic flagged keeps its warning, not a block', () => {
  // A document with no recognized count is diagnoseCoverage()'s decision: blocking here would block what nobody can read.
  const r = verifyFacts('Toimitin 33 pluginia ja 25 kirjastoa.', {
    sourcePaths: [], configPath: 'config/__no_such_config__.json',
  });
  assert.notEqual(r.verdict, 'block');
  assert.equal(r.coverage?.reason, 'no-count-claims-recognized');
  assert.deepEqual(r.invented, []);
});

test('versions, ratios and bare scope numbers stay out of the count note', (t) => {
  // verify-cv-facts-tool-fragments.test.mjs pins a clean pass for these forms: they must not warn here.
  const dir = mkdtempSync(join(tmpdir(), 'cv-unread-counts-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, 'cv.md');
  writeFileSync(source, '# Jane Doe\n\n- Ran campaigns using Salesforce.\n- Ran ads using Google Ads and LinkedIn Ads.\n- Drafted content using GPT-4.\n');
  const opts = { sourcePaths: [source], configPath: join(dir, 'cv-facts.json') };
  for (const target of [
    '<p>Grew pipeline using Salesforce across 3 regions.</p>',
    '<p>Ran ads using a 70:20:10 budget split across Google Ads and LinkedIn Ads.</p>',
    '<p>Drafted content using GPT-4 so writers could focus on strategy.</p>',
  ]) {
    const r = verifyFacts(target, opts);
    assert.equal(r.verdict, 'pass', target);
    assert.deepEqual(r.unverifiableCounts, [], target);
  }
});

test('an unlisted count the sources never state is a note, not a block', (t) => {
  // Without the lexicon only a phrase that a source also counts is compared; the rest is a note, not a block.
  const dir = mkdtempSync(join(tmpdir(), 'cv-unread-counts-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, 'cv.md');
  writeFileSync(source, '# Jane Doe\n\n- Ran campaigns using Salesforce.\n');
  const r = verifyFacts('<p>Operated 40 warehouses using Salesforce.</p>', {
    sourcePaths: [source], configPath: join(dir, 'cv-facts.json'),
  });
  assert.equal(r.verdict, 'warn');
  assert.deepEqual(r.invented, []);
  assert.deepEqual(r.unverifiableCounts, ['40 warehouses']);
});

test('a shared modifier does not make an unlisted count look compared (review)', (t) => {
  // A shared modifier ("regional") must not send an unlisted count to the blocking list.
  const dir = mkdtempSync(join(tmpdir(), 'cv-unread-counts-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, 'cv.md');
  writeFileSync(source, '# Jane Doe\n\n- Led 3 regional squads.\n- Ran campaigns using Salesforce.\n');
  const opts = { sourcePaths: [source], configPath: join(dir, 'cv-facts.json') };
  const note = verifyFacts('<p>Led 3 regional warehouses using Salesforce.</p>', opts);
  assert.equal(note.verdict, 'warn');
  assert.deepEqual(note.invented, []);
  assert.deepEqual(note.unverifiableCounts, ['3 regional warehouses']);
  const inflated = verifyFacts('<p>Led 30 regional squads using Salesforce.</p>', opts);
  assert.equal(inflated.verdict, 'block');
  assert.deepEqual(inflated.invented, ['30 regional squads']);
});

test('the note names the counted noun, not the final word (review)', () => {
  const printed = [];
  printFactWarnings({ unverifiableCounts: ['40 warehouses successfully'] }, (line) => printed.push(line));
  assert.ok(printed.some((line) => line.includes('no source counts warehouses')), JSON.stringify(printed));
});

test('an invented count whose noun no source counts is reported, not blocked', (t) => {
  const html = `<!DOCTYPE html><html lang="en"><body>
<h1>Jane Doe</h1>
<ul>
<li>Author and publisher of 25 open source plugins for an e-commerce framework.</li>
<li>Led a team of 25 developers across four simultaneous projects.</li>
<li>Operated 40 warehouses across the region.</li>
</ul>
</body></html>`;
  const r = verifyFacts(html, sourceDir(t));
  assert.equal(r.verdict, 'warn');
  assert.deepEqual(r.invented, []);
  assert.deepEqual(r.unverifiableCounts, ['40 warehouses']);
  const printed = [];
  printFactWarnings(r, (line) => printed.push(line));
  assert.ok(
    printed.some((line) => line.includes('this CV states "40 warehouses"; no source counts warehouses')),
    `the note names the claim and its noun: ${JSON.stringify(printed)}`,
  );
});

/** Write one source per entry and return the options that read them. */
function fileSources(t, files) {
  const dir = mkdtempSync(join(tmpdir(), 'cv-unread-review-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const sourcePaths = Object.entries(files).map(([name, text]) => {
    const path = join(dir, name);
    writeFileSync(path, text);
    return path;
  });
  return { sourcePaths, configPath: join(dir, 'cv-facts.json') };
}

test('a Markdown link around the counted noun is read as its label', (t) => {
  // A Markdown link puts brackets between the number and its noun.
  assert.deepEqual(unreadCountClaims('Published 25 [plugins](https://example.invalid/plugins).').map(({ claim }) => claim),
    ['25 plugins']);
  const opts = fileSources(t, {
    'cv.md': '# Jane Doe\n\n- Published 25 [plugins](https://example.invalid/plugins).\n- Led a team of 25 developers.\n',
  });
  assert.equal(verifyFacts('<p>Published 25 plugins.</p>', opts).verdict, 'pass');
  const inflated = verifyFacts('<p>Published 33 plugins.</p>', opts);
  assert.equal(inflated.verdict, 'block');
  assert.deepEqual(inflated.invented, ['33 plugins']);
});

test('unread counts keep the assertion filters the lexicon path applies', (t) => {
  // A figure about the employer or the posting claims nothing about the candidate.
  const opts = fileSources(t, {
    'cv.md': '# Jane Doe\n\n- Maintains 25 plugins for good.\n- Built 25 dashboards for good.\n- Led a team of 25 developers.\n',
  });
  assert.equal(verifyFacts('<p>Your team maintains 33 plugins.</p><p>Led a team of 25 developers.</p>', opts).verdict, 'pass');
  assert.equal(verifyFacts('<p>This role requires 7 dashboards.</p><p>Led a team of 25 developers.</p>', opts).verdict, 'pass');
  const personal = verifyFacts('<p>I maintain 33 plugins.</p><p>Led a team of 25 developers.</p>', opts);
  assert.equal(personal.verdict, 'block');
  assert.deepEqual(personal.invented, ['33 plugins']);
});

test('a shared modifier does not back an unread count; the counted noun does', (t) => {
  // A shared modifier ("open") is not a shared noun; singular and plural are the same noun.
  const opts = fileSources(t, {
    'cv.md': '# Jane Doe\n\n- Hired 25 open roles.\n- Led a team of 25 developers.\n',
  });
  const unlisted = verifyFacts('<p>Built 25 open source plugins.</p>', opts);
  assert.equal(unlisted.verdict, 'warn');
  assert.deepEqual(unlisted.invented, []);
  assert.deepEqual(unlisted.unverifiableCounts, ['25 open source plugins']);
  assert.equal(verifyFacts('<p>Built 25 roles.</p>', opts).verdict, 'pass');
  const inflated = verifyFacts('<p>Built 30 roles.</p>', opts);
  assert.equal(inflated.verdict, 'block');
  assert.deepEqual(inflated.invented, ['30 roles']);

  const plural = fileSources(t, {
    'cv.md': '# Jane Doe\n\n- Shipped 25 legacy plugins.\n- Led a team of 25 developers.\n',
  });
  assert.equal(verifyFacts('<p>Shipped 25 legacy plugin.</p>', plural).verdict, 'pass');
});

test('a plan in the answers supports its unread count, and a past claim does not', (t) => {
  const opts = fileSources(t, {
    'cv.md': '# Jane Doe\n\n- Maintains 25 plugins for good.\n- Led a team of 25 developers.\n',
  });
  const letter = (sentence) => `<p>Led a team of 25 developers.</p><p>${sentence}</p>`;
  const planTexts = ['I will publish 3 plugins.'];
  assert.equal(verifyFacts(letter('I will publish 3 plugins.'), { ...opts, planTexts }).verdict, 'pass');
  const absent = verifyFacts(letter('I will publish 3 plugins.'), opts);
  assert.equal(absent.verdict, 'block');
  assert.deepEqual(absent.invented, ['3 plugins']);
  const wrongNumber = verifyFacts(letter('I will publish 4 plugins.'), { ...opts, planTexts });
  assert.equal(wrongNumber.verdict, 'block');
  assert.deepEqual(wrongNumber.invented, ['4 plugins']);
  const past = verifyFacts(letter('I published 3 plugins.'), { ...opts, planTexts: ['I published 3 plugins.'] });
  assert.equal(past.verdict, 'block');
  assert.deepEqual(past.invented, ['3 plugins']);
});

test('a spelled-out count is normalized on the unread path too', (t) => {
  assert.deepEqual(unreadCountClaims('Published twenty-five plugins.').map(({ claim }) => claim), ['25 plugins']);
  const opts = fileSources(t, {
    'cv.md': '# Jane Doe\n\n- Published twenty-five plugins.\n- Led a team of 25 developers.\n',
  });
  assert.equal(verifyFacts('<p>Published 25 plugins.</p>', opts).verdict, 'pass');
  const inflated = verifyFacts('<p>Published 33 plugins.</p>', opts);
  assert.equal(inflated.verdict, 'block');
  assert.deepEqual(inflated.invented, ['33 plugins']);
});

test('a grouping period is a separator, not a decimal, as in normalizeClaim', (t) => {
  assert.deepEqual(unreadCountClaims('Published 1.200 widgets.').map(({ claim }) => claim), ['1200 widgets']);
  assert.deepEqual(unreadCountClaims('Published 1.5 widgets.').map(({ claim }) => claim), ['1.5 widgets']);
  const opts = fileSources(t, {
    'cv.md': '# Jane Doe\n\n- Published 1,200 widgets.\n- Led a team of 25 developers.\n',
  });
  assert.equal(verifyFacts('<p>Published 1.200 widgets.</p>', opts).verdict, 'pass');
  const inflated = verifyFacts('<p>Published 1.300 widgets.</p>', opts);
  assert.equal(inflated.verdict, 'block');
  assert.deepEqual(inflated.invented, ['1300 widgets']);
});

test('a hyphenated digit-word count reads as the words a source writes', (t) => {
  assert.deepEqual(unreadCountClaims('Ran 2-week sprints.').map(({ claim }) => claim), ['2 week sprints']);
  const opts = fileSources(t, {
    'cv.md': '# Jane Doe\n\n- Ran 2-week sprints.\n- Led a team of 25 developers.\n',
  });
  assert.equal(verifyFacts('<p>Ran 2 week sprints.</p>', opts).verdict, 'pass');
});

test('a trailing adverb is not the counted noun', (t) => {
  // The trailing adverb is not what was counted.
  const opts = fileSources(t, {
    'cv.md': '# Jane Doe\n\n- Shipped 25 plugins successfully.\n- Led a team of 25 developers.\n',
  });
  assert.equal(verifyFacts('<p>Shipped 25 plugins.</p>', opts).verdict, 'pass');
  const inflated = verifyFacts('<p>Shipped 33 plugins.</p>', opts);
  assert.equal(inflated.verdict, 'block');
  assert.deepEqual(inflated.invented, ['33 plugins']);
});

test('a trailing participle is stepped over, not taken as a shared noun', (t) => {
  // A shared participle ("built") is not a shared noun.
  const opts = fileSources(t, {
    'cv.md': '# Jane Doe\n\n- Shipped 25 dashboards built.\n- Led a team of 25 developers.\n',
  });
  const other = verifyFacts('<p>Ran 25 scripts built.</p>', opts);
  assert.equal(other.verdict, 'warn');
  assert.deepEqual(other.invented, []);
  assert.equal(verifyFacts('<p>Shipped 25 dashboards built.</p>', opts).verdict, 'pass');
  const inflated = verifyFacts('<p>Shipped 33 dashboards built.</p>', opts);
  assert.equal(inflated.verdict, 'block');
  assert.deepEqual(inflated.invented, ['33 dashboards built']);
});

test('singular and plural are the same word when a phrase is brought into comparison', (t) => {
  const opts = fileSources(t, {
    'cv.md': '# Jane Doe\n\n- Built 1 plugin.\n- Led a team of 25 developers.\n',
  });
  const inflated = verifyFacts('<p>Built 33 plugins.</p>', opts);
  assert.equal(inflated.verdict, 'block');
  assert.deepEqual(inflated.invented, ['33 plugins']);
});

test('a forward marker licenses only the counts that come after it', (t) => {
  // A bare "and" does not split a clause, so a plan marker counts only when it stands before the count.
  const opts = fileSources(t, {
    'cv.md': '# Jane Doe\n\n- Published 25 plugins.\n- Led a team of 25 developers.\n',
  });
  const planTexts = ['I will publish 3 plugins.'];
  const past = verifyFacts('<p>Led a team of 25 developers.</p><p>I published 3 plugins and will publish more.</p>', { ...opts, planTexts });
  assert.equal(past.verdict, 'block');
  assert.deepEqual(past.invented, ['3 plugins']);
  assert.equal(verifyFacts('<p>Led a team of 25 developers.</p><p>I will publish 3 plugins.</p>', { ...opts, planTexts }).verdict, 'pass');
});

test('a colon label is not a ratio: Published: 33 plugins still blocks', (t) => {
  // The colon of a label is not a ratio.
  const opts = fileSources(t, {
    'cv.md': '# Jane Doe\n\n- Published 25 plugins.\n- Led a team of 25 developers.\n',
  });
  assert.deepEqual(unreadCountClaims('Published: 33 plugins.').map(({ claim }) => claim), ['33 plugins']);
  const inflated = verifyFacts('<p>Published: 33 plugins.</p>', opts);
  assert.equal(inflated.verdict, 'block');
  assert.deepEqual(inflated.invented, ['33 plugins']);
});

test('a numeric range keeps its count: 10-15 warehouses is read as 15 warehouses', (t) => {
  // A hyphen after a letter is a version name (GPT-4); after a digit it is a range.
  const opts = fileSources(t, { 'cv.md': '# Jane Doe\n\n- Ran campaigns using Salesforce.\n' });
  assert.deepEqual(unreadCountClaims('Led 10-15 warehouses.').map(({ claim }) => claim), ['15 warehouses']);
  const r = verifyFacts('<p>Led 10-15 warehouses using Salesforce.</p>', opts);
  assert.equal(r.verdict, 'warn');
  assert.ok(r.unverifiableCounts.includes('15 warehouses'));
});

test('a scope count is compared when a source counts the same noun', (t) => {
  const opts = fileSources(t, {
    'cv.md': '# Jane Doe\n\n- Published 25 plugins.\n- Led a team of 25 developers.\n',
  });
  const inflated = verifyFacts('<p>Published over 33 plugins.</p>', opts);
  assert.equal(inflated.verdict, 'block');
  assert.deepEqual(inflated.invented, ['33 plugins']);
  assert.equal(verifyFacts('<p>Published over 25 plugins.</p>', opts).verdict, 'pass');
});

test('a quantity word is not a scope phrase: over 40 warehouses is noted, across 3 regions is not', (t) => {
  // "over" and "up to" state a quantity, unlike the scope in "across 3 regions".
  const opts = fileSources(t, { 'cv.md': '# Jane Doe\n\n- Ran campaigns using Salesforce.\n' });
  const over = verifyFacts('<p>Operated over 40 warehouses using Salesforce.</p>', opts);
  assert.equal(over.verdict, 'warn');
  assert.deepEqual(over.unverifiableCounts, ['40 warehouses']);
  const upTo = verifyFacts('<p>Grew the programme to up to 40 warehouses using Salesforce.</p>', opts);
  assert.equal(upTo.verdict, 'warn');
  assert.deepEqual(upTo.unverifiableCounts, ['40 warehouses']);
  const region = verifyFacts('<p>Grew pipeline using Salesforce across 3 regions.</p>', opts);
  assert.equal(region.verdict, 'pass');
  assert.deepEqual(region.unverifiableCounts, []);
  assert.deepEqual(
    unreadCountClaims('Operated over 40 warehouses.').map(({ claim, scopeCount }) => [claim, scopeCount]),
    [['40 warehouses', false]],
  );
});
