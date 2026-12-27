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

  // 1. The default, with nothing set, is checked in step 6 below, against a
  //    copy of the resolver: asked of this checkout it is the marker's target
  //    for anyone who has a .callback-data file, and failed for them.
  try {
    // 2. CALLBACK_ROOT should override the resolved path
    const testOverridePath = join(ROOT, 'test-override-path');
    process.env.CALLBACK_ROOT = testOverridePath;
    const overriddenRoot = getCallbackRoot();
    if (overriddenRoot === testOverridePath) {
      pass('getCallbackRoot() respects process.env.CALLBACK_ROOT override');
    } else {
      fail(`getCallbackRoot() returned ${overriddenRoot}, expected ${testOverridePath}`);
    }
    process.env.CALLBACK_ROOT = '';

    // 3. CALLBACK_DATA_DIR should override the resolved path
    process.env.CALLBACK_DATA_DIR = testOverridePath;
    const overriddenDataDirRoot = getCallbackRoot();
    if (overriddenDataDirRoot === testOverridePath) {
      pass('getCallbackRoot() respects process.env.CALLBACK_DATA_DIR override');
    } else {
      fail(`getCallbackRoot() returned ${overriddenDataDirRoot}, expected ${testOverridePath}`);
    }
  } finally {
    // Back to the data root of this test. Deleting the variables would leave
    // the steps below with the files of the person who runs it.
    pinSandboxDataRoot();
  }

  // 5. Test .callback-data marker file resolution
  //
  // Against a copy of path-resolver.mjs, never the checkout's own marker. The
  // resolver looks for the marker beside itself, so a copy in a scratch
  // directory reads a scratch marker. This used to write the repo-root marker
  // and put the developer's back afterwards, inside a `catch {}`: an
  // interrupted or failed restore left every script resolving to a temp
  // directory that no longer existed, and said nothing.
  // realpathSync: the copy locates itself through import.meta.url, which Node
  // gives as a real path, and macOS's temp directory is a symlink.
  const tempMarkerCode = realpathSync(mkdtempSync(join(tmpdir(), 'co-temp-marker-code-')));
  const tempMarkerRoot = mkdtempSync(join(tmpdir(), 'co-temp-marker-data-'));
  try {
    mkdirSync(join(tempMarkerCode, 'engine'));
    copyFileSync(join(ROOT, 'engine/path-resolver.mjs'), join(tempMarkerCode, 'engine/path-resolver.mjs'));
    const { getCallbackRoot: getRootWithMarker } = await import(pathToFileURL(join(tempMarkerCode, 'engine/path-resolver.mjs')).href);
    // The marker, and the default behind it, only apply when neither variable
    // is set.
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
  } finally {
    pinSandboxDataRoot();
    rmSync(tempMarkerCode, { recursive: true, force: true });
    rmSync(tempMarkerRoot, { recursive: true, force: true });
  }

  // 6. Test resolveTrackerPathForWrite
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
