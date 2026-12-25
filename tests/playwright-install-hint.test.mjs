// tests/playwright-install-hint.test.mjs — the "install Chromium" advice is
// NixOS-aware.
//
// On NixOS the browsers `npx playwright install` downloads cannot start, so
// prescribing it sends the user in a loop. This test keeps the literal command
// out of the messages of doctor.
import { pass, fail, ROOT } from './helpers.mjs';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  PLAYWRIGHT_INSTALL_COMMAND,
  isNixOS,
  playwrightInstallFix,
} from '../engine/lib/playwright-install-hint.mjs';

console.log('\nlib/playwright-install-hint.mjs — NixOS-aware Chromium advice');

function check(condition, passMessage, failMessage) {
  if (condition) pass(passMessage);
  else fail(failMessage);
}

check(
  isNixOS({ exists: (p) => p === '/etc/NIXOS' }) === true
    && isNixOS({ exists: () => false }) === false,
  'isNixOS reads the /etc/NIXOS marker',
  'isNixOS did not follow the /etc/NIXOS marker',
);

check(
  playwrightInstallFix({ nixos: false }) === `Run: ${PLAYWRIGHT_INSTALL_COMMAND}`
    && playwrightInstallFix({ nixos: true }).startsWith('On NixOS, set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH'),
  'doctor\'s full-sentence fix keeps both forms',
  'doctor\'s full-sentence fix changed shape',
);

// doctor must not hardcode the command in its advice: on NixOS it is the
// wrong fix.
for (const script of ['engine/doctor.mjs']) {
  const source = readFileSync(join(ROOT, script), 'utf8');
  const hardcoded = source.split('\n')
    .map((line, i) => [i + 1, line])
    .filter(([, line]) => line.includes(PLAYWRIGHT_INSTALL_COMMAND) && !line.trim().startsWith('//'));
  check(
    hardcoded.length === 0 && source.includes('./lib/playwright-install-hint.mjs'),
    `${script} takes its Chromium advice from engine/lib/playwright-install-hint.mjs`,
    `${script} hardcodes "${PLAYWRIGHT_INSTALL_COMMAND}" at line(s) ${hardcoded.map(([n]) => n).join(', ') || '(none)'} or does not import the hint`,
  );
}
