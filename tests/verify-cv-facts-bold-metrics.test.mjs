import { pass, fail } from './helpers.mjs';
import { metricClaims, stripMarkup } from '../engine/verify-cv-facts.mjs';

console.log('\nBolded metrics are not invisible to the fact gate');

// cv.md often bolds numbers: Markdown marks must not split a number from its noun.
const cases = [
  ['double-star bold count', 'Layer A **2,044** tests', '2044 tests'],
  ['double-star bold count, no comma', '**194** automated tests', '194 tests'],
  ['double-star bold headcount', 'Managed **35** people', '35 people'],
  ['double-underscore bold count', '__2,842__ commits', '2842 commits'],
  ['single-asterisk italic count', 'Managed *35* people', '35 people'],
];

for (const [label, text, expectedClaim] of cases) {
  const claims = metricClaims(text);
  if (claims.has(expectedClaim)) {
    pass(`metricClaims extracts a bolded metric: ${label}`);
  } else {
    fail(`metricClaims missed a bolded metric (${label}): expected "${expectedClaim}" in ${JSON.stringify([...claims])}`);
  }
}

const stripped = stripMarkup('Layer A **2,044** tests and __194__ commits');
if (!stripped.includes('*') && !stripped.includes('_') && stripped.includes('2,044') && stripped.includes('194')) {
  pass('stripMarkup removes emphasis markers but keeps the wrapped text');
} else {
  fail(`stripMarkup left emphasis markers or dropped text: ${JSON.stringify(stripped)}`);
}

// A lone asterisk (a footnote mark) is not emphasis.
const footnote = metricClaims('Cut latency by 40%* see appendix');
if (footnote.has('40%')) {
  pass('a lone unpaired asterisk does not block an adjacent percentage claim');
} else {
  fail(`a lone unpaired asterisk broke an adjacent claim: ${JSON.stringify([...footnote])}`);
}

// Two footnote marks must not pair up.
const twoFootnotes = stripMarkup('shipped 2* tests 3* commits');
if (twoFootnotes === 'shipped 2* tests 3* commits') {
  pass('two lone footnote asterisks on one line do not pair with each other');
} else {
  fail(`lone footnote asterisks were mistaken for a pair: ${JSON.stringify(twoFootnotes)}`);
}

// Single underscores stay (file names, snake_case); doubled ones are bold.
const identifier = stripMarkup('shipped __738__ commits to env_keys.json');
if (identifier === 'shipped 738 commits to env_keys.json') {
  pass('a doubled-underscore bold metric is stripped while a single-underscore identifier is left alone');
} else {
  fail(`stripMarkup mishandled underscores: ${JSON.stringify(identifier)}`);
}

// Emphasis can wrap a line break.
const multiline = stripMarkup('**2,044\nverified** tests', { keepLineBreaks: true });
if (!multiline.includes('*') && multiline.includes('2,044') && multiline.includes('verified')) {
  pass('stripMarkup removes bold markers that wrap a line break');
} else {
  fail(`stripMarkup mishandled multiline bold: ${JSON.stringify(multiline)}`);
}

// The star of `\section*` is not an italic mark.
const latexStarCommand = stripMarkup(String.raw`\section*{Foo}and*emphasis*done`);
if (latexStarCommand === 'Foo and emphasis done') {
  pass('a LaTeX star-variant command does not collide with a later italic span');
} else {
  fail(`a LaTeX star command collided with markdown italic stripping: ${JSON.stringify(latexStarCommand)}`);
}
