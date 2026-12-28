/** discover-ats.mjs flags a board with few postings (engine/lib/small-board.mjs). No network. */

import { flagSmallBoards, renderPortalEntry, insertIntoTrackedCompanies } from '../engine/discover-ats.mjs';
import * as yaml from 'js-yaml';
import { pass, fail } from './helpers.mjs';

console.log('\ndiscover-ats.mjs — small board warning');

const ok = (label, cond) => (cond ? pass(label) : fail(label));

const resolved = [
  { name: 'Personio', jobCount: 1 },
  { name: 'Big Co', jobCount: 300 },
  { name: 'Edge', jobCount: 5 },
  { name: 'Above', jobCount: 6 },
];
flagSmallBoards(resolved);
ok('single-posting board is flagged', resolved[0].smallBoard === true);
ok('large board is not flagged', resolved[1].smallBoard === undefined);
ok('board exactly at the threshold is flagged', resolved[2].smallBoard === true);
ok('board one above the threshold is not flagged', resolved[3].smallBoard === undefined);

const flagged = renderPortalEntry({ name: 'Personio', careers_url: 'https://personio.recruitee.com', provider: 'recruitee', jobCount: 1, smallBoard: true });
ok('flagged entry carries a # verify: comment', /\n {4}# verify: only 1 posting\(s\)/.test(flagged));
const plain = renderPortalEntry({ name: 'Big Co', careers_url: 'https://jobs.lever.co/bigco', jobCount: 300 });
ok('unflagged entry has no # verify: comment', !plain.includes('# verify:'));

const doc = 'tracked_companies:\n  - name: Existing\n    careers_url: https://jobs.lever.co/existing\n';
const merged = yaml.load(insertIntoTrackedCompanies(doc, [flagged]));
const added = merged.tracked_companies.find((e) => e.name === 'Personio');
ok('portals.yml still parses with the comment', !!added && added.careers_url === 'https://personio.recruitee.com' && added.enabled === true);
ok('comment adds no extra YAML keys', Object.keys(added).sort().join(',') === 'careers_url,enabled,name,provider');
