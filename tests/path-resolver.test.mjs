// Where the person's files are: a variable, then the marker file, then this folder.
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { pass, fail, rmSync, ROOT, pinSandboxDataRoot } from './helpers.mjs';
import { MARKER_FILE } from './data-root-guard.mjs';

console.log('Path resolution layer and overrides');

try {
  const { getCallbackRoot } = await import(pathToFileURL(join(ROOT, 'engine/path-resolver.mjs')).href);

  // 1. The default is checked in step 6, against a copy: this checkout may have a .callback-data marker.
  try {
    const testOverridePath = join(ROOT, 'test-override-path');
    process.env.CALLBACK_ROOT = testOverridePath;
    const overriddenRoot = getCallbackRoot();
    if (overriddenRoot === testOverridePath) {
      pass('getCallbackRoot() respects process.env.CALLBACK_ROOT override');
    } else {
      fail(`getCallbackRoot() returned ${overriddenRoot}, expected ${testOverridePath}`);
    }
    process.env.CALLBACK_ROOT = '';

    process.env.CALLBACK_DATA_DIR = testOverridePath;
    const overriddenDataDirRoot = getCallbackRoot();
    if (overriddenDataDirRoot === testOverridePath) {
      pass('getCallbackRoot() respects process.env.CALLBACK_DATA_DIR override');
    } else {
      fail(`getCallbackRoot() returned ${overriddenDataDirRoot}, expected ${testOverridePath}`);
    }
  } finally {
    // Deleting the variables instead would give the steps below the files of the person who runs them.
    pinSandboxDataRoot();
  }

  // 5. The .callback-data marker is read beside the resolver, so a copy is used and the checkout's marker is never
  // written. realpathSync: macOS's temporary directory is a symlink.
  const tempMarkerCode = realpathSync(mkdtempSync(join(tmpdir(), 'co-temp-marker-code-')));
  const tempMarkerRoot = mkdtempSync(join(tmpdir(), 'co-temp-marker-data-'));
  try {
    mkdirSync(join(tempMarkerCode, 'engine'));
    copyFileSync(join(ROOT, 'engine/path-resolver.mjs'), join(tempMarkerCode, 'engine/path-resolver.mjs'));
    const { getCallbackRoot: getRootWithMarker } = await import(pathToFileURL(join(tempMarkerCode, 'engine/path-resolver.mjs')).href);
    delete process.env.CALLBACK_ROOT;
    delete process.env.CALLBACK_DATA_DIR;
    const defaultRoot = getRootWithMarker();
    if (defaultRoot === tempMarkerCode) {
      pass('getCallbackRoot() defaults to codebase root when environment variables are unset');
    } else {
      fail(`getCallbackRoot() returned ${defaultRoot}, expected ${tempMarkerCode}`);
    }

    writeFileSync(join(tempMarkerCode, MARKER_FILE), tempMarkerRoot, 'utf-8');
    const resolved = getRootWithMarker();
    if (resolved === tempMarkerRoot) {
      pass('getCallbackRoot() respects .callback-data marker file');
    } else {
      fail(`getCallbackRoot() with marker returned ${resolved}, expected ${tempMarkerRoot}`);
    }

    rmSync(join(tempMarkerCode, MARKER_FILE));
    mkdirSync(join(tempMarkerCode, MARKER_FILE)); // there, but not readable as a file
    try {
      fail(`getCallbackRoot() returned ${getRootWithMarker()} for a marker it cannot read`);
    } catch {
      pass('getCallbackRoot() stops at a marker it cannot read');
    }
  } finally {
    pinSandboxDataRoot();
    rmSync(tempMarkerCode, { recursive: true, force: true });
    rmSync(tempMarkerRoot, { recursive: true, force: true });
  }

  const { resolveTrackerPathForWrite: getWriteTracker } = await import(pathToFileURL(join(ROOT, 'engine/path-resolver.mjs')).href + '?cachebust=' + Date.now());
  const expectedWritePath = join(ROOT, 'data/applications.md');
  const actualWritePath = getWriteTracker(ROOT);
  if (actualWritePath === expectedWritePath) {
    pass('resolveTrackerPathForWrite() returns the canonical data/applications.md path deterministically');
  } else {
    fail(`resolveTrackerPathForWrite() returned ${actualWritePath}, expected ${expectedWritePath}`);
  }

} catch (e) {
  fail(`Path resolution layer test crashed: ${e.message}`);
}
