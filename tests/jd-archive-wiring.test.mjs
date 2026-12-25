/**
 * tests/jd-archive-wiring.test.mjs — JD-archive validator wiring + read-only
 * boundary.
 *
 * tests/check-jd-archive-rules.test.mjs covers the findings. This suite pins the
 * wiring: the script ships, is documented, and the checker stays strictly
 * read-only — it reports missing archives; it must never be able to "fix" one
 * itself by writing a report or a jds/ file.
 *
 * Run: node tests/test-all.mjs --only jd-archive-wiring
 */

import { pass, fail, ROOT } from './helpers.mjs';
import { readFileSync } from 'fs';
import { join } from 'path';

function readFile(path) {
  return readFileSync(join(ROOT, path), 'utf-8');
}

console.log('\nJD-archive validator wiring + read-only boundary');

try {
  const jdArchiveSrc = readFile('engine/check-jd-archive.mjs');

  const pkg = JSON.parse(readFile('package.json'));
  if (pkg.scripts && pkg.scripts['jd-archive'] === 'node engine/check-jd-archive.mjs') {
    pass('package.json exposes npm run jd-archive');
  } else {
    fail('package.json missing the jd-archive script entry');
  }

  const scriptsDoc = readFile('docs/SCRIPTS.md');
  if (scriptsDoc.includes('## check-jd-archive') && scriptsDoc.includes('missing-jd-archive')) {
    pass('docs/SCRIPTS.md documents check-jd-archive (section + finding type)');
  } else {
    fail('docs/SCRIPTS.md missing the check-jd-archive section');
  }

  // It may only read: no function that writes is imported.
  const READ_ONLY_FS = new Set(['readFileSync', 'readdirSync', 'existsSync']);
  const fsImportMatch = jdArchiveSrc.match(/import\s*\{([^}]*)\}\s*from\s*['"](?:node:)?fs['"]/);
  const fsNames = fsImportMatch ? fsImportMatch[1].split(',').map(s => s.trim()).filter(Boolean) : [];
  const unexpected = fsNames.filter(n => !READ_ONLY_FS.has(n));
  if (fsNames.length > 0 && unexpected.length === 0) {
    pass('check-jd-archive.mjs imports only fs functions that read');
  } else {
    fail(`check-jd-archive.mjs fs import boundary violated: ${unexpected.join(', ') || 'no fs import matched'}`);
  }

  if (!/from\s*['"](?:node:)?fs\/promises['"]/.test(jdArchiveSrc)) {
    pass('check-jd-archive.mjs does not import fs/promises');
  } else {
    fail('check-jd-archive.mjs imports fs/promises — write-capable API surface');
  }
  if (!/\brequire\s*\(/.test(jdArchiveSrc)) {
    pass('check-jd-archive.mjs has no require() escape hatch');
  } else {
    fail('check-jd-archive.mjs uses require() — bypasses the import whitelist');
  }
} catch (e) {
  fail(`jd-archive wiring check: ${e.message}`);
}
