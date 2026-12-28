// Loads the providers and picks one for an entry of portals.yml. It stands apart from scan.mjs because verify-portals.mjs
// needs it too, and importing scan.mjs starts work and would make an import cycle.

import { existsSync, readdirSync } from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';

/**
 * In alphabetical order, so that the first detect() that fits is the same on every computer. A broken module is reported and
 * skipped. A file that starts with _ is a helper and no provider.
 *
 * @param {string} dir - Absolute path to the providers directory.
 * @returns {Promise<Map<string, object>>}
 */
export async function loadProviders(dir) {
  const providers = new Map();
  if (!existsSync(dir)) return providers;
  const entries = readdirSync(dir)
    .filter(f => f.endsWith('.mjs') && !f.startsWith('_'))
    .sort();
  for (const file of entries) {
    const full = path.join(dir, file);
    let mod;
    try {
      mod = await import(pathToFileURL(full).href);
    } catch (err) {
      console.error(`⚠️  ${file}: failed to load — ${err.message}`);
      continue;
    }
    const p = mod.default;
    if (!p || typeof p.fetch !== 'function' || !p.id) {
      console.error(`⚠️  ${file}: skipping — default export must be { id, fetch }`);
      continue;
    }
    if (providers.has(p.id)) {
      console.error(`⚠️  ${file}: duplicate provider id "${p.id}" — keeping first`);
      continue;
    }
    providers.set(p.id, p);
  }
  return providers;
}

/**
 * `provider:` wins, then a local parser, then the first detect() that fits.
 *
 * @param {object} entry - portals.yml entry (tracked_companies or job_boards).
 * @param {Map<string, object>} providers - From loadProviders().
 * @param {{skipIds?: string[]}} [opts] - Providers never to use, such as 'local-parser' in a health check, which must not
 *   run a command. An entry that names one in `provider:` is then resolved as if it did not.
 * @returns {{provider: object}|{error: string}|null}
 */
export function resolveProvider(entry, providers, { skipIds = [] } = {}) {
  if (entry.provider && !skipIds.includes(entry.provider)) {
    const p = providers.get(entry.provider);
    if (!p) return { error: `unknown provider: ${entry.provider}` };
    return { provider: p };
  }

  const localParser = providers.get('local-parser');
  if (localParser && !skipIds.includes('local-parser')) {
    try {
      const hit = localParser.detect?.(entry);
      if (hit) return { provider: localParser };
    } catch (err) {
      console.error(`⚠️  local-parser: detect() threw for "${entry.name}" — ${err.message}`);
    }
  }

  for (const p of providers.values()) {
    if (skipIds.includes(p.id)) continue;
    let hit;
    try {
      hit = p.detect?.(entry);
    } catch (err) {
      console.error(`⚠️  ${p.id}: detect() threw for "${entry.name}" — ${err.message}`);
      continue;
    }
    if (hit) return { provider: p };
  }
  return null;
}
