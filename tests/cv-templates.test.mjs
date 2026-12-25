import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  prettify,
  kebab,
  listTemplates,
  parseMeta,
  validateTemplate,
  resolveTemplate,
  loadProfileDefault,
} from '../engine/cv-templates.mjs';

test('prettify: kebab to Title Case', () => {
  assert.equal(prettify('executive-authority'), 'Executive Authority');
  assert.equal(prettify('standard'), 'Standard');
});

test('kebab: display name to kebab', () => {
  assert.equal(kebab('Executive Authority'), 'executive-authority');
  assert.equal(kebab('  Modern CV!  '), 'modern-cv');
});

function fixtureDir() {
  const dir = mkdtempSync(join(tmpdir(), 'cvt-'));
  writeFileSync(join(dir, 'cv-template.html'), '{{NAME}}{{EXPERIENCE}}{{EDUCATION}}');
  writeFileSync(
    join(dir, 'cv-template.executive-authority.html'),
    '<!-- callback-template\nname: Executive Authority\nversion: 1.0.0\n-->\n{{NAME}}{{EXPERIENCE}}{{EDUCATION}}'
  );
  writeFileSync(join(dir, 'unrelated.html'), 'nope');
  return dir;
}

test('listTemplates: finds base (standard) + named', () => {
  const dir = fixtureDir();
  const cvs = listTemplates({ dir });
  const names = cvs.map((t) => t.name).sort();
  assert.deepEqual(names, ['executive-authority', 'standard']);
});

test('listTemplates: displayName prefers meta name, else prettified filename', () => {
  const dir = fixtureDir();
  const cvs = listTemplates({ dir });
  assert.equal(cvs.find((t) => t.name === 'executive-authority').displayName, 'Executive Authority');
  assert.equal(cvs.find((t) => t.name === 'standard').displayName, 'Standard');
});

test('listTemplates: returns [] when the templates dir is absent', () => {
  const dir = join(tmpdir(), 'cvt-does-not-exist-38f2a1');
  assert.deepEqual(listTemplates({ dir }), []);
});

test('parseMeta: reads header key/value, empty when absent', () => {
  const dir = fixtureDir();
  assert.equal(parseMeta(join(dir, 'cv-template.executive-authority.html')).name, 'Executive Authority');
  assert.deepEqual(parseMeta(join(dir, 'cv-template.html')), {});
});

test('validateTemplate: ok when required placeholders present', () => {
  const dir = fixtureDir();
  const r = validateTemplate(join(dir, 'cv-template.html'));
  assert.deepEqual(r, { ok: true, missing: [] });
});

test('validateTemplate: reports missing placeholders', () => {
  const dir = fixtureDir();
  writeFileSync(join(dir, 'cv-template.broken.html'), '{{NAME}} only');
  const r = validateTemplate(join(dir, 'cv-template.broken.html'));
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing.sort(), ['EDUCATION', 'EXPERIENCE']);
});

function fixtureWithProfile(templateValue) {
  const dir = fixtureDir();
  const profile = join(dir, 'profile.yml');
  writeFileSync(profile, templateValue == null ? 'cv: {}\n' : `cv:\n  template: ${templateValue}\n`);
  return { dir, profile };
}

test('resolveTemplate: explicit name wins, kebab-normalized', () => {
  const { dir, profile } = fixtureWithProfile(null);
  const p = resolveTemplate('Executive Authority', { dir, profilePath: profile });
  assert.ok(p.endsWith('cv-template.executive-authority.html'));
});

test('resolveTemplate: falls back to profile default when no name', () => {
  const { dir, profile } = fixtureWithProfile('executive-authority');
  const p = resolveTemplate(undefined, { dir, profilePath: profile });
  assert.ok(p.endsWith('cv-template.executive-authority.html'));
});

test('resolveTemplate: profile default is kebab-normalized (parity with explicit name)', () => {
  const { dir, profile } = fixtureWithProfile('Executive Authority');
  const p = resolveTemplate(undefined, { dir, profilePath: profile });
  assert.ok(p.endsWith('cv-template.executive-authority.html'));
});

test('resolveTemplate: base standard when nothing set (backward-compatible)', () => {
  const { dir, profile } = fixtureWithProfile(null);
  const p = resolveTemplate(undefined, { dir, profilePath: profile });
  assert.ok(p.endsWith('cv-template.html'));
});

test('resolveTemplate: missing named template throws (fail loud)', () => {
  const { dir, profile } = fixtureWithProfile(null);
  assert.throws(() => resolveTemplate('nope', { dir, profilePath: profile }), /not found/);
});

test('resolveTemplate: fallback=true drops missing name to standard', () => {
  const { dir, profile } = fixtureWithProfile(null);
  const p = resolveTemplate('nope', { dir, profilePath: profile, fallback: true });
  assert.ok(p.endsWith('cv-template.html'));
});

test('resolveTemplate: html validation failure throws', () => {
  const { dir, profile } = fixtureWithProfile(null);
  writeFileSync(join(dir, 'cv-template.broken.html'), '{{NAME}} only');
  assert.throws(() => resolveTemplate('broken', { dir, profilePath: profile }), /missing required placeholders/);
});

test('loadProfileDefault: reads nested key, null when unset/missing', () => {
  const { dir, profile } = fixtureWithProfile('executive-authority');
  assert.equal(loadProfileDefault({ profilePath: profile }), 'executive-authority');
  assert.equal(loadProfileDefault({ profilePath: join(dir, 'nope.yml') }), null);
});
