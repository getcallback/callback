import { join } from 'path';
import { pathToFileURL } from 'url';
import { pass, fail, ROOT } from './helpers.mjs';

console.log('\nscan-ats-full — resume machinery');

const mod = await import(pathToFileURL(join(ROOT, 'engine/scan-ats-full.mjs')).href);
const { parallelEach, datasetFingerprint } = mod;
const { withTimeout } = await import(pathToFileURL(join(ROOT, 'engine/providers/_connection-scope.mjs')).href);

{
  const v = await withTimeout(Promise.resolve(42), 1_000, 'fast');
  if (v === 42) pass('withTimeout passes fast resolution through');
  else fail(`withTimeout returned ${v}`);
}

{
  try {
    await withTimeout(new Promise(() => {}), 100, 'acme/board');
    fail('withTimeout resolved a never-settling promise');
  } catch (err) {
    if (/acme\/board: timed out after/.test(err.message)) pass('withTimeout rejects with labeled timeout');
    else fail(`withTimeout error message: ${err.message}`);
  }
}

{
  const got = [360, 45, 9.99, 0.5, 0.01, 0.0125].map(mod.formatRate);
  const want = ['360', '45', '10', '0.5', '0.01', '0.013'];
  if (JSON.stringify(got) === JSON.stringify(want)) pass('formatRate keeps fractional rates instead of rounding them to 0');
  else fail(`formatRate gave ${JSON.stringify(got)}`);
}

// Time reported through extraMs, such as host pacing, does not use up the budget.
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

// A loser that rejects after the race must not be an unhandled rejection, which ends the process. Promise.race
// handles this; the guard is for a hand rolled replacement. The control shows the listener works.
{
  const seen = [];
  const onUnhandled = (err) => seen.push(err.message);
  process.on('unhandledRejection', onUnhandled);
  const settle = () => new Promise((r) => setTimeout(r, 160));

  { new Promise((_, reject) => setTimeout(() => reject(new Error('ORPHAN')), 20)); }
  await settle();
  const controlFired = seen.includes('ORPHAN');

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

// resumeAt is the lowest unfinished index. The number done would skip the work of the slow item.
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

  const addedMismatch = checkpointMismatch(cp, { ...opts, ats: ['lever', 'ashby', 'greenhouse'] });
  if (addedMismatch && addedMismatch.includes('added: ashby, greenhouse') && !addedMismatch.includes('removed:')) {
    pass('checkpointMismatch names added ATS sources');
  } else {
    fail(`added mismatch unexpected: ${addedMismatch}`);
  }

  const cpMulti = { ...cp, ats: ['lever', 'ashby'] };
  const removedMismatch = checkpointMismatch(cpMulti, opts);
  if (removedMismatch && removedMismatch.includes('removed: ashby') && !removedMismatch.includes('added:')) {
    pass('checkpointMismatch names removed ATS sources');
  } else {
    fail(`removed mismatch unexpected: ${removedMismatch}`);
  }

  const bothMismatch = checkpointMismatch(cpMulti, { ...opts, ats: ['lever', 'greenhouse'] });
  if (bothMismatch && bothMismatch.includes('added: greenhouse') && bothMismatch.includes('removed: ashby')) {
    pass('checkpointMismatch names both added and removed ATS sources');
  } else {
    fail(`both mismatch unexpected: ${bothMismatch}`);
  }

  const reorderMismatch = checkpointMismatch({ ...cp, ats: ['lever', 'ashby'] }, { ...opts, ats: ['ashby', 'lever'] });
  if (reorderMismatch && reorderMismatch.includes('ATS sources order differed')) {
    pass('checkpointMismatch detects ATS sources reordering');
  } else {
    fail(`reorder mismatch unexpected: ${reorderMismatch}`);
  }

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

  const multiMismatch = checkpointMismatch(cp, { ...opts, ats: ['lever', 'ashby'], limit: 50 });
  if (multiMismatch
    && multiMismatch.includes('added: ashby')
    && multiMismatch.includes('limit changed (was none, now 50)')) {
    pass('checkpointMismatch combines multiple differences separated by semicolons');
  } else {
    fail(`multiMismatch unexpected: ${multiMismatch}`);
  }
}

// A filter edited between a run and its resume is named: the swept boards were judged by the old one.
{
  const { filterFingerprints, changedFilterKeys } = mod;
  const config = {
    title_filter: { positive: ['backend'], negative: ['intern'] },
    location_filter: { allow: ['remote'] },
    domain_filter: ['defi', 'crypto'],
  };
  const cp = { filters: filterFingerprints(config) };
  const changed = (c) => changedFilterKeys(cp, filterFingerprints(c));

  if (changed(structuredClone(config)).length === 0) pass('unchanged filters resume');
  else fail(`unchanged filters reported: ${changed(config)}`);

  const reordered = { domain_filter: config.domain_filter, location_filter: config.location_filter, title_filter: { negative: ['intern'], positive: ['backend'] } };
  if (changed(reordered).length === 0) pass('reordered YAML mapping keys are not a change');
  else fail(`key reorder reported as ${changed(reordered)}`);

  for (const [key, edit] of [
    ['title_filter', (c) => { c.title_filter.positive.push('platform'); }],
    ['location_filter', (c) => { c.location_filter.allow = ['berlin']; }],
    ['domain_filter', (c) => { c.domain_filter.push('web3'); }],
  ]) {
    const c = structuredClone(config);
    edit(c);
    const got = changed(c);
    if (JSON.stringify(got) === JSON.stringify([key])) pass(`${key} edit named on resume`);
    else fail(`${key} edit reported as ${JSON.stringify(got)}`);
  }

  // title_filter_full replaces title_filter for this sweep, so adding it is a change.
  const withFull = { ...structuredClone(config), title_filter_full: { positive: ['solidity'] } };
  if (changed(withFull).includes('title_filter_full')) pass('adding title_filter_full is a change');
  else fail(`title_filter_full addition reported as ${JSON.stringify(changed(withFull))}`);

  if (changedFilterKeys({ version: 1 }, filterFingerprints(config)).length === 0) pass('checkpoint without filters still resumes');
  else fail('checkpoint without filters rejected');
}

{
  const { writeFileSync, mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  // Its own temporary directory: data/ under ROOT is the developer's.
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

  // A malformed `current` is worse than none: resumeAt is used unchecked and would write NaN offsets.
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

  writeFileSync(p, JSON.stringify({ version: 1, current: null }), 'utf-8');
  if (loadCheckpoint(p)?.version === 1) pass('loadCheckpoint accepts current: null');
  else fail('current: null rejected');

  rmSync(dir, { recursive: true, force: true });
}

{
  const a = ['acme', 'globex', 'initech'];
  if (datasetFingerprint(a) === datasetFingerprint(['acme', 'globex', 'initech'])) pass('datasetFingerprint stable for identical lists');
  else fail('datasetFingerprint not stable for identical content');

  if (datasetFingerprint(a) !== datasetFingerprint(['acme', 'globex', 'umbrella'])) pass('datasetFingerprint detects same-length content drift');
  else fail('datasetFingerprint missed same-length content drift');

  if (datasetFingerprint(a) !== datasetFingerprint(['globex', 'acme', 'initech'])) pass('datasetFingerprint detects reordering');
  else fail('datasetFingerprint missed reordering');
}
