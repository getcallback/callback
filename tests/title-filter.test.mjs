// A word in the title filter matches whole words, and " + " asks for all of them.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pass, fail, ROOT } from './helpers.mjs';

console.log('Title filter — acronym word boundaries');
try {
  const { matchedTitleKeywords } = await import(pathToFileURL(join(ROOT, 'engine/scan.mjs')).href);
  const { buildTitleFilter, compileKeyword } = await import(pathToFileURL(join(ROOT, 'engine/title-keywords.mjs')).href);

  // Short all-letter acronyms match on WORD BOUNDARIES, not as substrings.
  const cooFilter = buildTitleFilter({ positive: ['coo'] });
  if (cooFilter('Chief Operating Officer (COO)') === true) pass('"COO" positive matches the standalone token in a title');
  else fail('"COO" should match a title containing the standalone token COO');
  if (cooFilter('Sales Coordinator') === false) pass('"COO" positive does NOT match "Coordinator" (no mid-word match)');
  else fail('"COO" must not match "Coordinator"');

  // An acronym used as a NEGATIVE keyword must not knock out an unrelated word.
  const negFilter = buildTitleFilter({ positive: [], negative: ['coo'] });
  if (negFilter('Marketing Coordinator') === true) pass('negative "COO" does not reject "Coordinator"');
  else fail('negative "COO" wrongly rejected "Coordinator"');
  if (negFilter('Group COO') === false) pass('negative "COO" still rejects a standalone "COO" title');
  else fail('negative "COO" should reject "Group COO"');

  // Multi-word phrases and non-letter keywords keep permissive substring matching.
  const phraseFilter = buildTitleFilter({ positive: ['head of'] });
  if (phraseFilter('Head of Finance & Strategy') === true) pass('multi-word "head of" still matches by substring');
  else fail('"head of" should substring-match "Head of Finance & Strategy"');

  // compileKeyword is exported and directly testable.
  if (compileKeyword('cfo')('group cfo, emea') === true && compileKeyword('cfo')('cfom') === false) {
    pass('compileKeyword("cfo") is word-boundary anchored');
  } else {
    fail('compileKeyword("cfo") boundary behavior wrong');
  }

  // ── AND-groups ───────────────────────────────────────────
  // A positive entry containing " + " requires EVERY term, in any order. The
  // substring-only list could only express exact spellings, so every variant
  // it did not literally contain was dropped with no warning.
  const andFilter = buildTitleFilter({ positive: ['director + engineering', 'vp + engineering'] });
  const shouldMatch = [
    'Director - Software Engineering',        // hyphen, not comma
    'Director Engineering (Mobile Platform)', // no separator at all
    'Senior Director, Platform Engineering',  // domain word in between
    'Director of Engineering',                // the literal spelling still works
    'VP, Software Engineering',
  ];
  const missed = shouldMatch.filter((t) => andFilter(t) !== true);
  if (missed.length === 0) pass('an AND-group matches every separator and word-order variant');
  else fail(`AND-group missed: ${JSON.stringify(missed)}`);
  if (andFilter('Director of Sales') === false && andFilter('Software Engineer') === false) {
    pass('an AND-group still requires ALL its terms — one term alone is not enough');
  } else {
    fail('AND-group matched a title carrying only one of its terms');
  }

  // The separator needs surrounding whitespace. A bare split on "+" would turn
  // the ordinary keyword "C++" into "c", which matches nearly every title —
  // trading a silent drop for a silent flood.
  const plusFilter = buildTitleFilter({ positive: ['c++'] });
  if (plusFilter('C++ Developer') === true && plusFilter('Marketing Manager') === false) {
    pass('"C++" stays a literal keyword — " + " is the group separator, not "+"');
  } else {
    fail('"C++" must not be split into an AND-group');
  }

  // Short terms inside a group keep compileKeyword's word-boundary rule.
  const vpGroup = buildTitleFilter({ positive: ['vp + engineering'] });
  if (vpGroup('VP, Engineering') === true && vpGroup('Revamp Engineering Process') === false) {
    pass('a short term inside a group is still word-boundary anchored');
  } else {
    fail('short term inside an AND-group lost its word boundary');
  }

  // Existing configs are untouched: no " + " means the old behaviour exactly.
  const legacy = buildTitleFilter({ positive: ['engineering manager'], negative: ['intern'] });
  if (legacy('Engineering Manager, Payments') === true
      && legacy('Engineering Manager Intern') === false
      && legacy('Manager, Engineering') === false) {
    pass('an entry without " + " keeps exact substring behaviour (backward compatible)');
  } else {
    fail('a plain keyword changed behaviour — the change is not backward compatible');
  }

  // matchedTitleKeywords reports the group as written, so content_filter
  // by_title_keyword overrides keep working against the same config strings.
  const kw = matchedTitleKeywords('Senior Director, Platform Engineering', { positive: ['director + engineering'] });
  if (JSON.stringify(kw) === JSON.stringify(['director + engineering'])) {
    pass('matchedTitleKeywords reports an AND-group by its raw config string');
  } else {
    fail(`matchedTitleKeywords returned ${JSON.stringify(kw)}`);
  }

  // Groups are positive-side only: on the negative side an entry is a veto, and
  // " + " must stay literal there rather than silently becoming "reject when
  // both appear" — which would veto far more than the user wrote.
  const negGroup = buildTitleFilter({ positive: [], negative: ['foo + bar'] });
  if (negGroup('Foo Bar Engineer') === true && negGroup('Widget foo + bar Lead') === false) {
    pass('" + " in a negative entry stays a literal keyword, not an AND-group');
  } else {
    fail('a negative entry containing " + " was parsed as a group');
  }

  // A malformed title_filter (null / numeric / empty entries) must not crash.
  const messyFilter = buildTitleFilter({ positive: ['cfo', null, 123, '', 'head of'] });
  if (messyFilter('Group CFO') === true && messyFilter('Marketing Coordinator') === false) {
    pass('buildTitleFilter ignores non-string/empty keyword entries without crashing');
  } else {
    fail('buildTitleFilter should ignore non-string/empty keyword entries');
  }

  // Whitespace-only keywords must be trimmed away, not compiled into matchers.
  // A bare-spaces negative keyword would otherwise reject any title containing
  // a run of spaces (e.g. "   " matches "Senior   Engineer" via includes()).
  const wsNegFilter = buildTitleFilter({ positive: [], negative: ['   '] });
  if (wsNegFilter('Senior   Engineer') === true) {
    pass('buildTitleFilter drops whitespace-only keywords instead of matching on spaces');
  } else {
    fail('buildTitleFilter should drop whitespace-only keywords');
  }
} catch (e) {
  fail(`title filter acronym tests crashed: ${e.message}`);
}
