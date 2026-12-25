// engine/lib/playwright-install-hint.mjs — what to tell a user whose Chromium is missing.
//
// The browsers `npx playwright install` downloads are dynamically linked against
// FHS library paths, so on NixOS they fail to start (libglib-2.0.so.0 not
// found). A Chromium from nixpkgs, named in PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
// is what works there. doctor.mjs reads its advice from here.

import { existsSync } from 'node:fs';

const NIXOS_MARKER = '/etc/NIXOS';

/**
 * Whether this host is NixOS.
 *
 * @param {{ exists?: (path: string) => boolean }} [ctx] - test seam.
 * @returns {boolean}
 */
export function isNixOS(ctx = {}) {
  const exists = ctx.exists || existsSync;
  return exists(NIXOS_MARKER);
}

/** The command that installs Playwright's Chromium on a host that can run it. */
export const PLAYWRIGHT_INSTALL_COMMAND = 'npx playwright install chromium';

/**
 * The full sentence doctor prints as the fix for a missing Chromium.
 *
 * @param {{ nixos?: boolean }} [ctx] - defaults to the current host.
 * @returns {string}
 */
export function playwrightInstallFix(ctx = {}) {
  const nixos = ctx.nixos ?? isNixOS();
  if (nixos) {
    return 'On NixOS, set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH to a Chromium from nixpkgs. Do not run `npx playwright install`: NixOS cannot run the browsers it downloads.';
  }
  return `Run: ${PLAYWRIGHT_INSTALL_COMMAND}`;
}
