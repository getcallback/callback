/** What I would add to their history and what is worth telling in an interview, in data/found.json until they have said yes or no. */
import path from 'node:path';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { flat } from './grounding.mjs';
import { asOneStep, readJson, writeWhole } from './kits.mjs';

const FILE = (root) => path.join(root, 'data', 'found.json');
/** `seen`: what I have read, so that I do not offer it twice. `left`: what I could not read the last time. */
const NOTHING = { entries: [], stories: [], seen: [], left: [] };
export const loadFound = (root = getCallbackRoot()) => ({ ...NOTHING, ...readJson(FILE(root)) });
/** The worker adds while they say yes or no on the page, so neither may undo the other. */
const change = (root, to) => asOneStep(FILE(root), () => writeWhole(FILE(root), JSON.stringify(to(loadFound(root)), null, 1)));

const fresh = (known, more, words) => more.filter((one, i) => ![...known, ...more.slice(0, i)].some((other) => flat(other[words]) === flat(one[words])));
/** Put more beside what waits already. The strongest lines come first. */
export function addFound({ entries = [], stories = [], seen = [], left }, root = getCallbackRoot()) {
  change(root, (found) => ({
    entries: [...found.entries, ...fresh(found.entries, entries, 'entry')].sort((a, b) => b.gain - a.gain), stories: [...found.stories, ...fresh(found.stories, stories, 'title')],
    seen: [...found.seen.filter(({ id }) => !seen.some((one) => one.id === id)), ...seen], left: left ?? found.left,
  }));
}

/** They have said yes or no to these lines and stories, and it waits no longer. The rest does. `left`: they have seen what I could not read. */
export function settleFound({ entries = [], stories = [], left = false }, root = getCallbackRoot()) {
  change(root, (found) => ({ ...found, entries: found.entries.filter(({ entry }) => !entries.some((one) => flat(one) === flat(entry))), stories: found.stories.filter(({ title }) => !stories.includes(title)), left: left ? [] : found.left }));
}
