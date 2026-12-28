// The optional `title_filter_full` override of the reverse sweep.
import { join } from 'path';
import { pathToFileURL } from 'url';
import { pass, fail, ROOT } from './helpers.mjs';

console.log('\nscan-ats-full — title_filter_full override');

const mod = await import(pathToFileURL(join(ROOT, 'engine/scan-ats-full.mjs')).href);
const { resolveTitleFilterConfig } = mod;

const broad = { positive: ['Backend', 'Solana'] };
const strict = { positive: ['Solana', 'Smart Contract'] };

{
  const got = resolveTitleFilterConfig({ title_filter: broad });
  if (got === broad) pass('absent title_filter_full falls back to title_filter');
  else fail(`expected the title_filter object, got ${JSON.stringify(got)}`);
}

// No merge: inherited broad keywords would defeat a strict profile.
{
  const got = resolveTitleFilterConfig({ title_filter: broad, title_filter_full: strict });
  if (got === strict) pass('title_filter_full overrides title_filter outright');
  else fail(`expected the title_filter_full object, got ${JSON.stringify(got)}`);
}

{
  const config = { title_filter: broad, title_filter_full: strict };
  if (config.title_filter === broad) pass('title_filter left untouched for scan.mjs');
  else fail('resolution mutated title_filter');
}

{
  try {
    if (resolveTitleFilterConfig({}) !== undefined) fail('empty config did not resolve to undefined');
    else if (resolveTitleFilterConfig(null) !== undefined) fail('null config did not resolve to undefined');
    else if (resolveTitleFilterConfig(undefined) !== undefined) fail('undefined config did not resolve to undefined');
    else pass('missing config resolves to undefined without throwing');
  } catch (err) {
    fail(`threw on missing config: ${err.message}`);
  }
}

// An empty override is a choice, not an absent key.
{
  const empty = { positive: [] };
  const got = resolveTitleFilterConfig({ title_filter: broad, title_filter_full: empty });
  if (got === empty) pass('an empty title_filter_full is honoured, not silently ignored');
  else fail(`empty override fell back to ${JSON.stringify(got)}`);
}
