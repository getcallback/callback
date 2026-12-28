// boardTitleOwner() decodes the HTML entities of a board's <title>, or "&amp;" never matches the company name.

import { pass, fail, ROOT } from './helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';

const { boardTitleOwner, boardIdentityMatches } = await import(
  pathToFileURL(join(ROOT, 'engine/verify-portals.mjs')).href
);

console.log('\nverify-portals.mjs — HTML entities in a board page title');

const check = (desc, condition, details = '') => {
  if (condition) pass(desc);
  else fail(`${desc}${details ? ` (${details})` : ''}`);
};

const owner = (title) => boardTitleOwner(`<title>${title}</title>`);

check(
  'a named ampersand entity is decoded',
  owner('Hims &amp; Hers Jobs') === 'Hims & Hers',
  `got ${JSON.stringify(owner('Hims &amp; Hers Jobs'))}`,
);
check(
  'a numeric apostrophe entity is decoded',
  owner('Ben &amp; Jerry&#39;s Jobs') === "Ben & Jerry's",
  `got ${JSON.stringify(owner('Ben &amp; Jerry&#39;s Jobs'))}`,
);
check(
  'a hexadecimal numeric entity is decoded',
  owner('Ben &amp; Jerry&#x27;s Jobs') === "Ben & Jerry's",
  `got ${JSON.stringify(owner('Ben &amp; Jerry&#x27;s Jobs'))}`,
);

check(
  'a Latin-1 letter entity is decoded',
  owner('Soci&eacute;t&eacute; G&eacute;n&eacute;rale Jobs') === 'Société Générale',
  `got ${JSON.stringify(owner('Soci&eacute;t&eacute; G&eacute;n&eacute;rale Jobs'))}`,
);
check(
  'Soci\u00e9t\u00e9 G\u00e9n\u00e9rale matches its own board title',
  boardIdentityMatches('Société Générale', owner('Soci&eacute;t&eacute; G&eacute;n&eacute;rale Jobs')),
);

// Entities are case-sensitive: `&Eacute;` is the capital.
check(
  'an uppercase letter entity keeps its case',
  owner('&Eacute;ditions Gallimard Jobs') === 'Éditions Gallimard',
  `got ${JSON.stringify(owner('&Eacute;ditions Gallimard Jobs'))}`,
);

// Exactly one level of decoding, so "&amp;lt;" never becomes "<".
check(
  'decoding runs one level only, so &amp;lt; becomes &lt; and not a bracket',
  owner('A &amp;lt; B Jobs') === 'A &lt; B',
  `got ${JSON.stringify(owner('A &amp;lt; B Jobs'))}`,
);

const IDENTITY_CASES = [
  ['Hims &amp; Hers', 'Hims & Hers'],
  ['AT&amp;T', 'AT&T'],
  ['Smith &amp; Nephew', 'Smith & Nephew'],
  ['Johnson &amp; Johnson', 'Johnson & Johnson'],
  ['Ben &amp; Jerry&#39;s', "Ben & Jerry's"],
];

for (const [served, company] of IDENTITY_CASES) {
  const extracted = owner(`${served} Jobs`);
  check(
    `${company} matches its own board title`,
    boardIdentityMatches(company, extracted),
    `extracted ${JSON.stringify(extracted)}`,
  );
}

check(
  'a title with no entities is unchanged',
  owner('deepset Jobs') === 'deepset',
  `got ${JSON.stringify(owner('deepset Jobs'))}`,
);
check(
  'the jobs suffix is still stripped case-insensitively with surrounding space',
  owner('  Lever Demo 2 jobs ') === 'Lever Demo 2',
  `got ${JSON.stringify(owner('  Lever Demo 2 jobs '))}`,
);
check(
  'a page with no title still yields null',
  boardTitleOwner('<html><body>no title</body></html>') === null,
);
check(
  'a different employer still fails to match',
  !boardIdentityMatches('Mercury Systems', owner('Mercury &amp; Co Jobs')),
  `extracted ${JSON.stringify(owner('Mercury &amp; Co Jobs'))}`,
);
check(
  'an entity-only title does not decode into an empty owner treated as a match',
  boardIdentityMatches('Acme & Sons', owner('Acme &amp; Sons Jobs')) &&
    !boardIdentityMatches('Acme & Sons', owner('Globex &amp; Sons Jobs')),
);
