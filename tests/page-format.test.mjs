// Paper size has one owner, engine/lib/page-format.mjs. Expected sizes are written as literals:
// read back from the module, they would compare it to itself.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, NODE } from './helpers.mjs';
import { injectPrintPageCss } from '../engine/generate-pdf.mjs';
import {
  DEFAULT_PAGE_FORMAT,
  PAGE_CSS_SIZE,
  PAGE_FORMATS,
  PAGE_WIDTHS,
  normalizePageFormat,
  resolvePageFormat,
} from '../engine/lib/page-format.mjs';
import { describeSpawn, exitedNonZero } from './helpers/describe-spawn.mjs';

const scratchDirs = [];
after(() => {
  for (const dir of scratchDirs) rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
});

function workspace(pageFormat) {
  const dir = mkdtempSync(join(tmpdir(), 'callback-page-format-'));
  scratchDirs.push(dir);
  mkdirSync(join(dir, 'config'), { recursive: true });
  mkdirSync(join(dir, 'data'), { recursive: true });
  mkdirSync(join(dir, 'output'), { recursive: true });
  writeFileSync(
    join(dir, 'config', 'profile.yml'),
    pageFormat == null ? 'name: Test Candidate\n' : `name: Test Candidate\npage_format: ${pageFormat}\n`,
  );
  return dir;
}

function workspaceEnv(dir) {
  return {
    ...process.env,
    CALLBACK_ROOT: dir,
    CALLBACK_TRACKER: join(dir, 'data', 'applications.md'),
  };
}

const PAYLOAD = {
  lang: 'en',
  candidate: { name: 'Test Candidate', email: 'test@example.com', location: 'City, State' },
  summary: 'Backend engineer with a focus on cost-efficient systems.',
  competencies: ['Cloud Architecture'],
  experience: [{
    company: 'Test Corp',
    role: 'Test Engineer',
    location: 'Remote',
    dates: 'June 2024 - Present',
    bullets: ['Built automated testing pipelines'],
  }],
  education: [{ title: 'BSc Computer Science', org: 'Test University', year: '2024' }],
  skills: [{ category: 'Languages', items: 'Python' }],
};

test('resolvePageFormat: an explicit choice outranks the profile', () => {
  const dir = workspace('a4');
  assert.equal(resolvePageFormat('letter', { profilePath: join(dir, 'config', 'profile.yml') }), 'letter');
});

test('resolvePageFormat: the profile outranks the project default', () => {
  const dir = workspace('a4');
  assert.equal(resolvePageFormat(undefined, { profilePath: join(dir, 'config', 'profile.yml') }), 'a4');
});

test('resolvePageFormat: nothing stated falls through to the project default', () => {
  const dir = workspace(null);
  assert.equal(resolvePageFormat(undefined, { profilePath: join(dir, 'config', 'profile.yml') }), DEFAULT_PAGE_FORMAT);
});

test('resolvePageFormat: a missing profile never fails a render', () => {
  assert.equal(resolvePageFormat(undefined, { profilePath: join(tmpdir(), 'callback-absent.yml') }), DEFAULT_PAGE_FORMAT);
});

test('resolvePageFormat: an unusable profile value falls through, it does not stick', () => {
  const dir = workspace('foolscap');
  assert.equal(resolvePageFormat(undefined, { profilePath: join(dir, 'config', 'profile.yml') }), DEFAULT_PAGE_FORMAT);
});

test('normalizePageFormat: forgives case and padding, rejects everything else', () => {
  assert.equal(normalizePageFormat(' A4 '), 'a4');
  assert.equal(normalizePageFormat('Letter'), 'letter');
  assert.equal(normalizePageFormat('legal'), null);
  assert.equal(normalizePageFormat(4), null);
  assert.equal(normalizePageFormat(undefined), null);
});

test('the owner pins its own values', () => {
  assert.deepEqual([...PAGE_FORMATS].sort(), ['a4', 'letter']);
  assert.deepEqual(PAGE_WIDTHS, { a4: '210mm', letter: '8.5in' });
  assert.deepEqual(PAGE_CSS_SIZE, { a4: 'A4', letter: 'Letter' });
  // The project default, as a literal.
  assert.equal(DEFAULT_PAGE_FORMAT, 'letter');
});

test('injectPrintPageCss: the flagless sheet comes from the profile', () => {
  // A child process: generate-pdf.mjs fixes the profile anchor at import. Both sizes, since a4 alone
  // passes against a hardcoded a4.
  for (const declared of ['letter', 'a4']) {
    const dir = workspace(declared);
    const probe = join(dir, 'probe.mjs');
    writeFileSync(probe, [
      `import { injectPrintPageCss } from ${JSON.stringify(pathToFileURL(join(ROOT, 'engine/generate-pdf.mjs')).href)};`,
      "process.stdout.write(injectPrintPageCss('<html><head></head><body></body></html>'));",
      '',
    ].join('\n'));
    const res = spawnSync(NODE, [probe], { env: workspaceEnv(dir), encoding: 'utf-8' });
    assert.equal(res.status, 0, describeSpawn(res));
    assert.match(res.stdout, new RegExp(`@page \\{ size: ${PAGE_CSS_SIZE[declared]};`), res.stdout + res.stderr);
  }
});

test('injectPrintPageCss: an explicit format still wins', () => {
  assert.match(injectPrintPageCss('<html><head></head></html>', 'a4'), /@page \{ size: A4;/);
  assert.match(injectPrintPageCss('<html><head></head></html>', 'letter'), /@page \{ size: Letter;/);
});

test('build-cv-html: a payload with no page_format takes the profile width', () => {
  const dir = workspace('a4');
  const payloadPath = join(dir, 'payload.json');
  writeFileSync(payloadPath, JSON.stringify(PAYLOAD));
  const out = join(dir, 'output', 'cv.html');
  const res = spawnSync(NODE, [join(ROOT, 'engine/build-cv-html.mjs'), payloadPath, out], {
    env: workspaceEnv(dir),
    encoding: 'utf-8',
  });
  assert.equal(res.status, 0, describeSpawn(res));
  const html = readFileSync(out, 'utf-8');
  assert.ok(html.includes(PAGE_WIDTHS.a4), `expected the a4 body width ${PAGE_WIDTHS.a4}\n${res.stdout}`);
  assert.ok(!html.includes(PAGE_WIDTHS.letter), 'the letter body width leaked into an a4 render');
});

test('build-cv-html: a payload stating its own page_format outranks the profile', () => {
  // The payload must win over the profile.
  const dir = workspace('a4');
  const payloadPath = join(dir, 'payload.json');
  writeFileSync(payloadPath, JSON.stringify({ ...PAYLOAD, page_format: 'letter' }));
  const out = join(dir, 'output', 'cv.html');
  const res = spawnSync(NODE, [join(ROOT, 'engine/build-cv-html.mjs'), payloadPath, out], {
    env: workspaceEnv(dir),
    encoding: 'utf-8',
  });
  assert.equal(res.status, 0, describeSpawn(res));
  const html = readFileSync(out, 'utf-8');
  assert.ok(html.includes(PAGE_WIDTHS.letter), `expected the letter body width ${PAGE_WIDTHS.letter}\n${res.stdout}`);
  assert.ok(!html.includes(PAGE_WIDTHS.a4), 'the a4 body width leaked into a letter render');
});

test('generate-pdf: the flagless CLI takes the profile format', () => {
  // Both sizes on purpose.
  for (const declared of ['letter', 'a4']) {
    const dir = workspace(declared);
    const res = spawnSync(NODE, [join(ROOT, 'engine/generate-pdf.mjs'), join(dir, 'absent.html'), join(dir, 'output', 'cv.pdf')], {
      env: workspaceEnv(dir),
      encoding: 'utf-8',
    });
    assert.match(res.stdout, new RegExp(`📏 Format: ${declared.toUpperCase()}`), res.stdout + res.stderr);
  }
});

test('generate-pdf: an explicit --format still outranks the profile', () => {
  const dir = workspace('a4');
  const res = spawnSync(NODE, [join(ROOT, 'engine/generate-pdf.mjs'), join(dir, 'absent.html'), join(dir, 'output', 'cv.pdf'), '--format=letter'], {
    env: workspaceEnv(dir),
    encoding: 'utf-8',
  });
  assert.match(res.stdout, /📏 Format: LETTER/, res.stdout + res.stderr);
});

test('generate-pdf: an unrecognized --format is still a hard error', () => {
  const dir = workspace(null);
  const res = spawnSync(NODE, [join(ROOT, 'engine/generate-pdf.mjs'), join(dir, 'absent.html'), join(dir, 'output', 'cv.pdf'), '--format=legal'], {
    env: workspaceEnv(dir),
    encoding: 'utf-8',
  });
  assert.ok(exitedNonZero(res), describeSpawn(res, 'expected a non-zero exit'));
  assert.match(res.stderr, /Invalid format "legal"/);
});

/**
 * A throwaway copy of generate-cover-letter.mjs with generate-pdf.mjs replaced by a recorder:
 * CI downloads no browser, and the lazy import is where the page size can be seen.
 */

test('no renderer keeps a page-size fallback of its own', () => {
  const offenders = [];
  for (const file of ['engine/generate-pdf.mjs', 'engine/build-cv-html.mjs']) {
    const src = readFileSync(join(ROOT, file), 'utf-8');
    for (const [i, line] of src.split('\n').entries()) {
      if (line.trimStart().startsWith('*') || line.trimStart().startsWith('//')) continue;
      if (/(=|\?\?|\|\|)\s*(['"])(a4|letter)\2/i.test(line) || /PAGE_WIDTHS\.(a4|letter)/.test(line)) {
        offenders.push(`${file}:${i + 1}: ${line.trim()}`);
      }
    }
  }
  assert.deepEqual(offenders, [], `page size belongs to engine/lib/page-format.mjs:\n${offenders.join('\n')}`);
});
