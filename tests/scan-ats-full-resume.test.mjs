// tests/scan-ats-full-resume.test.mjs — parallelEach resume-index tracking,
// withTimeout watchdog, and (Task 3) checkpoint compatibility rules.
import { join } from 'path';
import { pathToFileURL } from 'url';
import { pass, fail, ROOT } from './helpers.mjs';

console.log('\nscan-ats-full — resume machinery');

const mod = await import(pathToFileURL(join(ROOT, 'engine/scan-ats-full.mjs')).href);
const { parallelEach, withTimeout, datasetFingerprint } = mod;

// withTimeout: passes a fast promise through untouched.
{
  const v = await withTimeout(Promise.resolve(42), 1_000, 'fast');
  if (v === 42) pass('withTimeout passes fast resolution through');
  else fail(`withTimeout returned ${v}`);
}

// withTimeout: rejects a hung promise with a labeled error.
{
  try {
    await withTimeout(new Promise(() => {}), 100, 'acme/board');
    fail('withTimeout resolved a never-settling promise');
  } catch (err) {
    if (/acme\/board: timed out after/.test(err.message)) pass('withTimeout rejects with labeled timeout');
    else fail(`withTimeout error message: ${err.message}`);
  }
}

// formatRate: a fractional rate stays visible in the Host pacing summary line.
{
  const got = [360, 45, 9.99, 0.5, 0.01, 0.0125].map(mod.formatRate);
  const want = ['360', '45', '10', '0.5', '0.01', '0.013'];
  if (JSON.stringify(got) === JSON.stringify(want)) pass('formatRate keeps fractional rates instead of rounding them to 0');
  else fail(`formatRate gave ${JSON.stringify(got)}`);
}

// withTimeout: time reported through extraMs moves the deadline out, so a
// board's host-pacing wait does not use up its budget.
{
  let extra = 0;
  const started = Date.now();
  const done = new Promise((resolve) => setTimeout(() => resolve('done'), 120));
  setTimeout(() => { extra = 150; }, 20);
  try {
    const v = await withTimeout(done, 60, 'acme/board', null, () => extra);
    if (v === 'done') pass('withTimeout: extraMs added during the run extends the deadline');
    else fail(`withTimeout returned ${v}`);
  } catch (err) {
    fail(`withTimeout timed out after ${Date.now() - started}ms despite extraMs: ${err.message}`);
  }
}

// withTimeout: extraMs still ends in a timeout once the extended deadline passes.
{
  let aborted = false;
  const started = Date.now();
  try {
    await withTimeout(new Promise(() => {}), 40, 'acme/board', () => { aborted = true; }, () => 60);
    fail('withTimeout resolved a never-settling promise');
  } catch (err) {
    const took = Date.now() - started;
    if (/acme\/board: timed out after/.test(err.message) && aborted && took >= 95) pass('withTimeout: the extended deadline still times out and aborts');
    else fail(`withTimeout: took ${took}ms, aborted=${aborted}, message ${err.message}`);
  }
}

// withTimeout: a loser that rejects AFTER the race is over must not surface as
// an unhandled rejection — Node terminates the process on those, so the
// watchdog meant to cost one company would take down the whole sweep.
//
// This passes against the current implementation and is meant to: Promise.race
// attaches a rejection handler to every participant (ECMA-262 PerformPromiseRace),
// so the losers cannot leak. It is a regression guard for a future refactor that
// replaces the race with a hand-rolled then-chain, where they could.
//
// The control arm is load-bearing. Without it, a listener that silently stopped
// working would make the real assertion pass vacuously — the failure mode that
// makes "no event fired" a weak signal on its own.
{
  const seen = [];
  const onUnhandled = (err) => seen.push(err.message);
  process.on('unhandledRejection', onUnhandled);
  const settle = () => new Promise((r) => setTimeout(r, 160));

  // CONTROL: a genuinely orphaned rejection. Detection must see this one.
  { new Promise((_, reject) => setTimeout(() => reject(new Error('ORPHAN')), 20)); }
  await settle();
  const controlFired = seen.includes('ORPHAN');

  // SUBJECT: the timeout wins, then the loser rejects well afterwards.
  seen.length = 0;
  const late = new Promise((_, reject) => setTimeout(() => reject(new Error('LATE_LOSER')), 40));
  try {
    await withTimeout(late, 15, 'acme/board');
    fail('withTimeout resolved when the timeout should have won');
  } catch (err) {
    if (!/acme\/board: timed out after/.test(err.message)) fail(`unexpected error: ${err.message}`);
  }
  await settle();
  process.off('unhandledRejection', onUnhandled);

  if (!controlFired) fail('unhandledRejection listener never fired on the control — test is vacuous');
  else if (seen.length === 0) pass('withTimeout: late rejection from the losing promise stays handled');
  else fail(`losing promise leaked an unhandled rejection: ${seen.join(', ')}`);
}

// parallelEach: resumeAt is the lowest UNFINISHED index — a slow early item
// holds resumeAt down even while later items complete (resuming at plain
// `done` count would skip the slow item's work).
{
  let release;
  const gate = new Promise((r) => { release = r; });
  const events = [];
  const p = parallelEach(
    [...Array(10).keys()], 2,
    async (item) => { if (item === 2) await gate; },
    (e) => events.push({ ...e }),
  );
  await new Promise((r) => setTimeout(r, 100)); // let everything except item 2 finish
  const held = events[events.length - 1];
  if (held && held.done === 9 && held.resumeAt === 2) {
    pass('resumeAt pinned to slow in-flight index 2 while 9 others finished');
  } else {
    fail(`expected {done:9, resumeAt:2}, got ${JSON.stringify(held)}`);
  }
  release();
  await p;
  const last = events[events.length - 1];
  if (last.done === 10 && last.resumeAt === 10) pass('resumeAt reaches items.length on completion');
  else fail(`final event ${JSON.stringify(last)}`);
}

// ── Checkpoint compatibility rules (Task 3) ─────────────────────────
const { loadCheckpoint, checkpointMismatch } = mod;

{
  const cp = { version: 1, cutoffMs: 1, ats: ['lever'], limit: null };
  const opts = { ats: ['lever'], limit: Infinity };
  if (checkpointMismatch(cp, opts) === null) pass('checkpoint compatible with identical settings');
  else fail('identical settings judged incompatible');

  if (checkpointMismatch(cp, opts) === null) pass('checkpointMismatch returns null on identical settings');
  else fail(`expected null mismatch, got: ${checkpointMismatch(cp, opts)}`);

  if (checkpointMismatch(cp, { ...opts, ats: ['greenhouse'] }) !== null) pass('ats mismatch rejected');
  else fail('ats mismatch accepted');

  if (checkpointMismatch(cp, { ...opts, limit: 200 }) !== null) pass('limit mismatch rejected');
  else fail('limit mismatch accepted');

  if (checkpointMismatch(null, opts) !== null) pass('null checkpoint rejected');
  else fail('null checkpoint accepted');

  if (checkpointMismatch(null, opts) === 'missing checkpoint') pass('checkpointMismatch reports missing checkpoint');
  else fail(`null checkpoint mismatch: ${checkpointMismatch(null, opts)}`);

  // Edge cases for checkpointMismatch:
  // 1. Added ATS sources
  const addedMismatch = checkpointMismatch(cp, { ...opts, ats: ['lever', 'ashby', 'greenhouse'] });
  if (addedMismatch && addedMismatch.includes('added: ashby, greenhouse') && !addedMismatch.includes('removed:')) {
    pass('checkpointMismatch names added ATS sources');
  } else {
    fail(`added mismatch unexpected: ${addedMismatch}`);
  }

  // 2. Removed ATS sources
  const cpMulti = { ...cp, ats: ['lever', 'ashby'] };
  const removedMismatch = checkpointMismatch(cpMulti, opts);
  if (removedMismatch && removedMismatch.includes('removed: ashby') && !removedMismatch.includes('added:')) {
    pass('checkpointMismatch names removed ATS sources');
  } else {
    fail(`removed mismatch unexpected: ${removedMismatch}`);
  }

  // 3. Both added and removed ATS sources
  const bothMismatch = checkpointMismatch(cpMulti, { ...opts, ats: ['lever', 'greenhouse'] });
  if (bothMismatch && bothMismatch.includes('added: greenhouse') && bothMismatch.includes('removed: ashby')) {
    pass('checkpointMismatch names both added and removed ATS sources');
  } else {
    fail(`both mismatch unexpected: ${bothMismatch}`);
  }

  // 4. Reordered ATS sources
  const reorderMismatch = checkpointMismatch({ ...cp, ats: ['lever', 'ashby'] }, { ...opts, ats: ['ashby', 'lever'] });
  if (reorderMismatch && reorderMismatch.includes('ATS sources order differed')) {
    pass('checkpointMismatch detects ATS sources reordering');
  } else {
    fail(`reorder mismatch unexpected: ${reorderMismatch}`);
  }

  // 5. Limit differences
  const limitToNumeric = checkpointMismatch(cp, { ...opts, limit: 200 });
  if (limitToNumeric && limitToNumeric.includes('limit changed (was none, now 200)')) {
    pass('checkpointMismatch explains limit added');
  } else {
    fail(`limitToNumeric unexpected: ${limitToNumeric}`);
  }

  const limitToNone = checkpointMismatch({ ...cp, limit: 150 }, { ...opts, limit: Infinity });
  if (limitToNone && limitToNone.includes('limit changed (was 150, now none)')) {
    pass('checkpointMismatch explains limit removed');
  } else {
    fail(`limitToNone unexpected: ${limitToNone}`);
  }

  const limitChanged = checkpointMismatch({ ...cp, limit: 100 }, { ...opts, limit: 250 });
  if (limitChanged && limitChanged.includes('limit changed (was 100, now 250)')) {
    pass('checkpointMismatch explains limit changed');
  } else {
    fail(`limitChanged unexpected: ${limitChanged}`);
  }

  // 6. Multiple differences combined
  const multiMismatch = checkpointMismatch(cp, { ...opts, ats: ['lever', 'ashby'], limit: 50 });
  if (multiMismatch
    && multiMismatch.includes('added: ashby')
    && multiMismatch.includes('limit changed (was none, now 50)')) {
    pass('checkpointMismatch combines multiple differences separated by semicolons');
  } else {
    fail(`multiMismatch unexpected: ${multiMismatch}`);
  }
}

// Filter fingerprints: a portals.yml filter edited between a run and its
// resume would leave the swept boards judged by the old filter, so each one
// is recorded in the checkpoint and a change is named on resume.
{
  const { filterFingerprints, changedFilterKeys } = mod;
  const config = {
    title_filter: { positive: ['backend'], negative: ['intern'] },
    location_filter: { allow: ['remote'] },
    content_filter: { exclude: ['clearance'] },
    domain_filter: ['defi', 'crypto'],
  };
  const cp = { filters: filterFingerprints(config) };
  const changed = (c) => changedFilterKeys(cp, filterFingerprints(c));

  if (changed(structuredClone(config)).length === 0) pass('unchanged filters resume');
  else fail(`unchanged filters reported: ${changed(config)}`);

  const reordered = { domain_filter: config.domain_filter, content_filter: config.content_filter, location_filter: config.location_filter, title_filter: { negative: ['intern'], positive: ['backend'] } };
  if (changed(reordered).length === 0) pass('reordered YAML mapping keys are not a change');
  else fail(`key reorder reported as ${changed(reordered)}`);

  for (const [key, edit] of [
    ['title_filter', (c) => { c.title_filter.positive.push('platform'); }],
    ['title_filter_overrides', (c) => { c.title_filter_overrides = { acme: { positive: ['sre'] } }; }],
    ['location_filter', (c) => { c.location_filter.allow = ['berlin']; }],
    ['content_filter', (c) => { delete c.content_filter; }],
    ['domain_filter', (c) => { c.domain_filter.push('web3'); }],
  ]) {
    const c = structuredClone(config);
    edit(c);
    const got = changed(c);
    if (JSON.stringify(got) === JSON.stringify([key])) pass(`${key} edit named on resume`);
    else fail(`${key} edit reported as ${JSON.stringify(got)}`);
  }

  // title_filter_full replaces title_filter for this sweep, so adding it is a
  // change even when title_filter itself is untouched.
  const withFull = { ...structuredClone(config), title_filter_full: { positive: ['solidity'] } };
  if (changed(withFull).includes('title_filter_full')) pass('adding title_filter_full is a change');
  else fail(`title_filter_full addition reported as ${JSON.stringify(changed(withFull))}`);

  // Checkpoints written before filters were recorded resume as before.
  if (changedFilterKeys({ version: 1 }, filterFingerprints(config)).length === 0) pass('checkpoint without filters still resumes');
  else fail('checkpoint without filters rejected');
}

// loadCheckpoint: garbage and wrong-version files → null, never a throw.
{
  const { writeFileSync, mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  // A temp directory of its own. This used to be data/cache/.test-checkpoint
  // under ROOT, which is the developer's data directory.
  const dir = mkdtempSync(join(tmpdir(), 'co-scan-checkpoint-'));
  const p = `${dir}/cp.json`;
  writeFileSync(p, 'not json', 'utf-8');
  if (loadCheckpoint(p) === null) pass('loadCheckpoint returns null on garbage JSON');
  else fail('garbage JSON not rejected');
  writeFileSync(p, JSON.stringify({ version: 99 }), 'utf-8');
  if (loadCheckpoint(p) === null) pass('loadCheckpoint returns null on unknown version');
  else fail('unknown version not rejected');
  writeFileSync(p, JSON.stringify({ version: 1, cutoffMs: 5 }), 'utf-8');
  if (loadCheckpoint(p)?.cutoffMs === 5) pass('loadCheckpoint reads a valid checkpoint');
  else fail('valid checkpoint not read');

  // A malformed `current` is worse than no checkpoint: resumeAt is consumed
  // unchecked, so it rescans from zero and then writes NaN offsets forever.
  for (const [label, current] of [
    ['missing resumeAt', { name: 'lever', datasetLen: 10 }],
    ['non-numeric resumeAt', { name: 'lever', resumeAt: 'x', datasetLen: 10 }],
    ['negative resumeAt', { name: 'lever', resumeAt: -1, datasetLen: 10 }],
    ['missing name', { resumeAt: 5, datasetLen: 10 }],
  ]) {
    writeFileSync(p, JSON.stringify({ version: 1, current }), 'utf-8');
    if (loadCheckpoint(p) === null) pass(`loadCheckpoint rejects malformed current (${label})`);
    else fail(`malformed current accepted (${label})`);
  }

  writeFileSync(p, JSON.stringify({ version: 1, current: { name: 'lever', resumeAt: 500, datasetLen: 12884 } }), 'utf-8');
  if (loadCheckpoint(p)?.current?.resumeAt === 500) pass('loadCheckpoint accepts a well-formed current');
  else fail('well-formed current rejected');

  // current: null is the legitimate "source finished" marker, not malformed.
  writeFileSync(p, JSON.stringify({ version: 1, current: null }), 'utf-8');
  if (loadCheckpoint(p)?.version === 1) pass('loadCheckpoint accepts current: null');
  else fail('current: null rejected');

  rmSync(dir, { recursive: true, force: true });
}

// datasetFingerprint: same content → same hash; any drift → different hash.
// Guards a resume against a same-length dataset regenerated with different
// members (which a bare length check would miss and silently mis-resume).
{
  const a = ['acme', 'globex', 'initech'];
  if (datasetFingerprint(a) === datasetFingerprint(['acme', 'globex', 'initech'])) pass('datasetFingerprint stable for identical lists');
  else fail('datasetFingerprint not stable for identical content');

  // Same length, swapped member — the case a length-only check misses.
  if (datasetFingerprint(a) !== datasetFingerprint(['acme', 'globex', 'umbrella'])) pass('datasetFingerprint detects same-length content drift');
  else fail('datasetFingerprint missed same-length content drift');

  // Reordering is drift too — resume offsets are order-dependent.
  if (datasetFingerprint(a) !== datasetFingerprint(['globex', 'acme', 'initech'])) pass('datasetFingerprint detects reordering');
  else fail('datasetFingerprint missed reordering');
}
