// loadProviders() only logs a bad module and skips it, so a lost or misnamed provider
// would go unseen and its boards unscanned.

import { readdirSync } from 'fs';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { pass, fail, ROOT } from '../helpers.mjs';
import { loadProviders } from '../../engine/providers/_registry.mjs';

console.log('\nProvider — the registry loads every provider file');

const PROVIDERS_DIR = join(ROOT, 'engine', 'providers');

const files = readdirSync(PROVIDERS_DIR)
  .filter((f) => f.endsWith('.mjs') && !f.startsWith('_'))
  .sort();

if (files.length >= 50) {
  pass(`${files.length} provider files on disk`);
} else {
  fail(`only ${files.length} provider files found — the scan has lost its subject`);
}

// The warnings are the only trace of a skip.
const warnings = [];
const realError = console.error;
console.error = (...args) => warnings.push(args.join(' '));
let providers;
try {
  providers = await loadProviders(PROVIDERS_DIR);
} finally {
  console.error = realError;
}

if (providers.size === files.length) {
  pass(`all ${providers.size} providers registered`);
} else {
  const registeredFiles = new Set();
  for (const p of providers.values()) {
    if (p?.sourceFile) registeredFiles.add(p.sourceFile);
  }
  const ids = new Set([...providers.keys()]);
  const unaccounted = files.filter((f) => {
    const stem = f.replace(/\.mjs$/, '');
    return !ids.has(stem) && !registeredFiles.has(f);
  });
  fail(
    `${providers.size} of ${files.length} provider files registered — scan.mjs will skip every board `
    + `the missing one(s) claim, on every run, while still reporting success. `
    + `Unaccounted for (by filename stem; a provider whose id differs from its filename may appear here harmlessly): `
    + `${unaccounted.join(', ') || '(none by stem — compare ids)'}`,
  );
}

if (warnings.length === 0) {
  pass('no provider was skipped with a warning');
} else {
  fail(`loadProviders() skipped ${warnings.length} module(s): ${warnings.join(' | ')}`);
}

// The loader drops a colliding id, so read each declared id from the module itself.
const declared = [];
const unreadable = [];
for (const file of files) {
  try {
    const mod = await import(pathToFileURL(join(PROVIDERS_DIR, file)).href);
    declared.push({ file, id: mod.default?.id });
  } catch (err) {
    unreadable.push(`${file}: ${err.message}`);
  }
}

if (declared.length === files.length) {
  pass(`read a declared id from all ${declared.length} provider modules`);
} else {
  fail(
    `read ids from only ${declared.length} of ${files.length} modules, so the id checks below `
    + `cover less than they claim: ${unreadable.join(' | ')}`,
  );
}

{
  const byId = new Map();
  for (const { file, id } of declared) {
    if (!id) continue; // shape failure; the loader's own warning owns it
    if (!byId.has(id)) byId.set(id, []);
    byId.get(id).push(file);
  }
  const collisions = [...byId.entries()].filter(([, fs]) => fs.length > 1);
  if (collisions.length === 0) {
    pass(`${byId.size} declared provider ids are unique`);
  } else {
    fail(
      'two modules declare the same provider id, so the later one is dropped and every board it '
      + `claims is skipped: ${collisions.map(([id, fs]) => `"${id}" in ${fs.join(' and ')}`).join('; ')}`,
    );
  }
}

// The id must match the filename: a misspelled id still loads and counts, under a name
// nothing refers to.
{
  const mismatched = declared
    .filter(({ id }) => id)
    .filter(({ file, id }) => id !== file.replace(/\.mjs$/, ''))
    .map(({ file, id }) => `${file} declares id "${id}"`);
  if (mismatched.length === 0) {
    pass(`all ${declared.length} provider ids match their filenames`);
  } else {
    fail(
      'provider id does not match its filename, so every portals.yml entry naming the file\'s '
      + `spelling resolves to "unknown provider" and is skipped on every scan: ${mismatched.join(', ')}`,
    );
  }
}

// Pinned by name: renaming file and id together would pass the rule above and break every
// portals.yml entry.
{
  const CRITICAL_IDS = ['greenhouse', 'lever', 'ashby'];
  const absent = CRITICAL_IDS.filter((id) => !providers.has(id));
  if (absent.length === 0) {
    pass(`the critical provider ids are registered under their exact names: ${CRITICAL_IDS.join(', ')}`);
  } else {
    fail(
      `critical provider id(s) absent from the registry: ${absent.join(', ')}. Every portals.yml `
      + 'entry naming one resolves to "unknown provider", and those boards are skipped on every '
      + 'run while the scan still reports success.',
    );
  }
}

// loadProviders only requires `id` and `fetch`.
{
  const broken = [];
  for (const [id, p] of providers) {
    if (typeof p.fetch !== 'function') broken.push(`${id}: fetch is not a function`);
    if (p.detect !== undefined && typeof p.detect !== 'function') {
      broken.push(`${id}: detect is present but not a function`);
    }
  }
  if (broken.length === 0) {
    pass('every registered provider exposes a callable fetch (and detect, when present)');
  } else {
    fail(`unusable provider shapes: ${broken.join(' | ')}`);
  }
}
