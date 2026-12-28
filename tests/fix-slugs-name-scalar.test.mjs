// fix-slugs must find a company block by the name the YAML parser reads, not the raw text after `name:`, and the right one of two.

import * as yaml from 'js-yaml';
import { splitCompanyBlocks, computeFixes } from '../engine/fix-slugs.mjs';
import { pass, fail } from './helpers.mjs';

console.log('\nfix-slugs.mjs — company names written with quotes or a trailing comment');

const SHAPES = [
  ['plain', '  - name: Foo Bar'],
  ['double-quoted', '  - name: "Foo Bar"'],
  ['single-quoted', "  - name: 'Foo Bar'"],
  ['trailing comment', '  - name: Foo Bar   # fintech, Berlin'],
  ['quoted with trailing comment', '  - name: "Foo Bar"   # fintech, Berlin'],
];

for (const [label, nameLine] of SHAPES) {
  const text = [
    'tracked_companies:',
    nameLine,
    '    careers_url: https://job-boards.greenhouse.io/foobar',
    '    enabled: true',
    '',
  ].join('\n');
  const results = [{ name: 'Foo Bar', status: 'missing', ats: 'greenhouse', suggested: { ats: 'lever', slug: 'foobar' } }];
  const { text: fixed, fixes } = computeFixes(text, results, { dateStr: '2026-10-12' });
  let parsed = null;
  try { parsed = yaml.load(fixed).tracked_companies[0]; } catch { /* reported below */ }
  if (fixes.length === 1 && parsed?.name === 'Foo Bar' && parsed.careers_url === 'https://jobs.lever.co/foobar') {
    pass(`a ${label} name is found and its board is rewritten`);
  } else {
    fail(`a ${label} name was not fixed: ${fixes.length} fix(es), parsed ${JSON.stringify(parsed)}`);
  }
}

{
  const text = 'tracked_companies:\n  - name: "Acme: \\"Labs\\""\n    careers_url: https://jobs.lever.co/acme\n';
  const { blocks } = splitCompanyBlocks(text);
  const expected = yaml.load(text).tracked_companies[0].name;
  if (blocks.length === 1 && blocks[0].name === expected) pass('an escaped double-quoted name matches the parser');
  else fail(`block name ${JSON.stringify(blocks[0]?.name)} != parser ${JSON.stringify(expected)}`);
}

{
  const entry = (slug) => `  - name: Acme\n    careers_url: https://jobs.lever.co/${slug}\n`;
  const text = `tracked_companies:\n${entry('acme')}job_boards:\n${entry('acme')}${entry('acme-labs')}`;
  const row = { name: 'Acme', status: 'missing', ats: 'lever', slug: 'acme', suggested: { ats: 'ashby', slug: 'acme' } };
  const changed = (list) => {
    const { tracked_companies: one, job_boards: more } = yaml.load(computeFixes(text, [{ ...row, list }], { dateStr: '2026-10-12' }).text);
    return [...one, ...more].map(({ careers_url: url }) => url.includes('ashbyhq')).join();
  };
  const got = [changed('tracked_companies'), changed('job_boards')];
  if (got[0] === 'true,false,false' && got[1] === 'false,true,false') pass('of entries with one name, the one in the list and with the address of the row is changed');
  else fail(`the wrong entry was changed: ${JSON.stringify(got)}`);
}
