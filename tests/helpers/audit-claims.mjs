// The numbers and phrases verifyFacts stops in a text, with one source given as text.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifyFacts } from '../../engine/verify-cv-facts.mjs';

export function auditClaims(targetText, sourceText, config = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'callback-audit-claims-'));
  try {
    writeFileSync(join(dir, 'cv.md'), sourceText);
    writeFileSync(join(dir, 'cv-facts.json'), JSON.stringify(config));
    return verifyFacts(targetText, { sourcePaths: ['cv.md'], configPath: 'cv-facts.json', cwd: dir });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
