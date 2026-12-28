// Codes that mix letters and digits (P2P and R2R, 4G and 5G, L2 and L3) keep two openings apart.
import { pass, fail, ROOT } from './helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\nrole-matcher.mjs — codes with digits keep titles apart');

try {
  const { roleFuzzyMatch, extractShortAcronyms } = await import(
    pathToFileURL(join(ROOT, 'engine/role-matcher.mjs')).href
  );

  const same = (label, a, b) => {
    if (roleFuzzyMatch(a, b) && roleFuzzyMatch(b, a)) pass(label);
    else fail(`${label}: "${a}" vs "${b}" should match (both orders)`);
  };
  const distinct = (label, a, b) => {
    if (!roleFuzzyMatch(a, b) && !roleFuzzyMatch(b, a)) pass(label);
    else fail(`${label}: "${a}" vs "${b}" should NOT match (both orders)`);
  };

  distinct('finance process codes split', 'Process Developer - P2P', 'Process Developer - R2R');
  distinct('a letter code and a digit code split', 'Process Developer-OC-EN', 'Process Developer-S2P-EN');
  distinct('network generations split', 'Network Engineer - 5G', 'Network Engineer - 4G');
  distinct('support tiers split', 'Support Engineer L2', 'Support Engineer L3');

  same('the same digit code on both sides still matches',
    'Process Developer - P2P', 'Process Developer - P2P (Remote)');
  same('a digit code on one side only still matches', 'Process Developer - P2P', 'Process Developer');
  same('an all-capitals title carries no code signal',
    'PROCESS DEVELOPER - P2P', 'PROCESS DEVELOPER - R2R');

  const codes = (t) => [...extractShortAcronyms(t)].sort().join(',');
  if (codes('Assistant Manager - O2C, EMEA (2026)') === 'O2C') pass('a year and a four-letter word are not codes');
  else fail(`extractShortAcronyms: ${codes('Assistant Manager - O2C, EMEA (2026)')}`);
} catch (error) {
  fail(`role-matcher digit-code tests could not run: ${error.message}`);
}
