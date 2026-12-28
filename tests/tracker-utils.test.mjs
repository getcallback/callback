// The shared tracker helpers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

import {
  rebuildRow,
  normalizeCompany,
  cell,
  resolveTrackerPath,
  resolveWorkspaceRoot,
  resolveWorkspaceRootFor,
  resolvePdfIndexPath,
  loadCanonicalStates,
  foldStatusInput,
  resolveCanonicalState,
  containedReportTarget,
} from '../engine/tracker-utils.mjs';

test('rebuildRow preserves the final cell with or without a trailing pipe', () => {
  assert.equal(rebuildRow(['', '7', 'Acme', 'great note']), '| 7 | Acme | great note |');
  assert.equal(rebuildRow(['', '7', 'Acme', 'great note', '']), '| 7 | Acme | great note |');
  assert.equal(rebuildRow(['', '7', 'Acme', 'remote', 'great note', '']), '| 7 | Acme | remote | great note |');
});

test('cell neutralizes table-breaking characters without changing ordinary text', () => {
  assert.equal(cell(' Acme | Remote\nline '), 'Acme / Remote line');
  assert.equal(cell(null), '');
  assert.equal(cell('Senior Engineer'), 'Senior Engineer');
});

// cell() is what every tracker writer passes through, so it is tested directly.
// chokepoint means a new writer inherits it or bypasses cell() visibly.
test('cell strips invisible control characters', () => {
  // A role title copied from a rendered page can carry an invisible C0 byte that shifts the columns.
  assert.equal(cell('Senior\x01 Engineer'), 'Senior Engineer');
  assert.equal(cell('Head\x7f of Growth'), 'Head of Growth');
  assert.equal(cell('Zeta\x9dCorp'), 'ZetaCorp');
  assert.equal(cell('\x00\x1b'), '');

  // Deleted, not replaced: the byte shows as nothing.
  assert.equal(cell('Data\x0cEngineer'), 'DataEngineer');

  assert.equal(cell('Staff\tEngineer'), 'Staff\tEngineer');
  assert.equal(cell('Acme\r\nRemote'), 'Acme Remote');
});

test('normalizeCompany preserves meaningful non-Latin company names', () => {
  assert.equal(normalizeCompany('Acme, Inc. (Remote)'), 'acmeincremote');
  assert.equal(normalizeCompany('株式会社ゼータ'), '株式会社ゼータ');
  assert.notEqual(normalizeCompany('株式会社ゼータ'), normalizeCompany('合同会社オメガ'));
});

test('tracker paths follow the workspace selected by the tracker', () => {
  const root = mkdtempSync(join(tmpdir(), 'callback-tracker-utils-'));
  const oldTracker = process.env.CALLBACK_TRACKER;
  const oldPdfIndex = process.env.CALLBACK_PDF_INDEX;
  try {
    delete process.env.CALLBACK_TRACKER;
    delete process.env.CALLBACK_PDF_INDEX;
    mkdirSync(join(root, 'data'));
    writeFileSync(join(root, 'data', 'applications.md'), '# tracker\n');
    const tracker = resolveTrackerPath(root);
    const canonicalRoot = realpathSync(root);
    assert.equal(resolveWorkspaceRoot(tracker), canonicalRoot);
    assert.equal(resolvePdfIndexPath(tracker), join(canonicalRoot, 'data', 'pdf-index.tsv'));

    process.env.CALLBACK_TRACKER = join(root, 'custom-applications.md');
    assert.equal(resolveTrackerPath(root), join(canonicalRoot, 'custom-applications.md'));
  } finally {
    if (oldTracker === undefined) delete process.env.CALLBACK_TRACKER;
    else process.env.CALLBACK_TRACKER = oldTracker;
    if (oldPdfIndex === undefined) delete process.env.CALLBACK_PDF_INDEX;
    else process.env.CALLBACK_PDF_INDEX = oldPdfIndex;
    rmSync(root, { recursive: true, force: true });
  }
});

test('status input resolves through the canonical states file', () => {
  const states = loadCanonicalStates(fileURLToPath(new URL('../templates/states.yml', import.meta.url)));
  assert.equal(foldStatusInput(' **TEKLİF** '), 'teklif');
  assert.equal(resolveCanonicalState('**aplicado**', states), 'Applied');
  assert.equal(resolveCanonicalState('TEKLİF', states), 'Offer');
  assert.equal(resolveCanonicalState('not-a-state', states), null);
});

test('resolveWorkspaceRootFor keeps a symlinked data/ inside the repo', () => {
  const parent = mkdtempSync(join(tmpdir(), 'callback-symlinked-data-'));
  const repo = join(parent, 'repo');
  const external = join(parent, 'external');
  const oldTracker = process.env.CALLBACK_TRACKER;
  try {
    delete process.env.CALLBACK_TRACKER;
    mkdirSync(repo, { recursive: true });
    mkdirSync(join(external, 'data'), { recursive: true });
    writeFileSync(join(external, 'data', 'applications.md'), '# tracker\n');
    // Only data/ linked out of the repo. Windows needs a junction, with an absolute target.
    if (process.platform === 'win32') symlinkSync(join(external, 'data'), join(repo, 'data'), 'junction');
    else symlinkSync(join('..', 'external', 'data'), join(repo, 'data'));

    const canonicalRepo = realpathSync(repo);
    const canonicalExternal = realpathSync(external);

    assert.equal(realpathSync(resolveWorkspaceRoot(resolveTrackerPath(repo))), canonicalExternal);

    assert.equal(realpathSync(resolveWorkspaceRootFor(repo)), canonicalRepo);
    assert.notEqual(realpathSync(resolveWorkspaceRootFor(repo)), canonicalExternal);

    process.env.CALLBACK_TRACKER = join(external, 'data', 'applications.md');
    assert.equal(realpathSync(resolveWorkspaceRootFor(repo)), canonicalExternal);
  } finally {
    if (oldTracker === undefined) delete process.env.CALLBACK_TRACKER;
    else process.env.CALLBACK_TRACKER = oldTracker;
    rmSync(parent, { recursive: true, force: true });
  }
});
test('containedReportTarget refuses a report link that travels through a directory link out of the root', () => {
  const parent = mkdtempSync(join(tmpdir(), 'callback-report-link-'));
  const root = join(parent, 'repo');
  const outside = join(parent, 'outside');
  try {
    mkdirSync(join(root, 'reports'), { recursive: true });
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(root, 'reports', 'ok.md'), '# ok\n');
    writeFileSync(join(outside, 'stolen.md'), '# outside\n');
    // A link under reports/ is inside the root as text and outside once resolved.
    if (process.platform === 'win32') symlinkSync(outside, join(root, 'reports', 'evil'), 'junction');
    else symlinkSync(join('..', '..', 'outside'), join(root, 'reports', 'evil'));

    assert.equal(realpathSync(join(root, 'reports', 'evil', 'stolen.md')), realpathSync(join(outside, 'stolen.md')));

    assert.equal(containedReportTarget('[7](reports/ok.md)', root), join(root, 'reports', 'ok.md'));

    assert.equal(containedReportTarget('[7](reports/evil/stolen.md)', root), null);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});
test('containedReportTarget keeps a reports/ folder that is itself a link working', () => {
  const parent = mkdtempSync(join(tmpdir(), 'callback-report-root-link-'));
  const root = join(parent, 'repo');
  const elsewhere = join(parent, 'elsewhere');
  try {
    mkdirSync(root, { recursive: true });
    mkdirSync(join(elsewhere, 'reports'), { recursive: true });
    writeFileSync(join(elsewhere, 'reports', 'ok.md'), '# ok\n');
    // The whole reports/ folder may be a link: the boundary is where it resolves.
    if (process.platform === 'win32') symlinkSync(join(elsewhere, 'reports'), join(root, 'reports'), 'junction');
    else symlinkSync(join(elsewhere, 'reports'), join(root, 'reports'));

    assert.equal(containedReportTarget('[7](reports/ok.md)', root), join(root, 'reports', 'ok.md'));
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});
test('containedReportTarget returns a dead target when there is no reports/ folder to follow', () => {
  const parent = mkdtempSync(join(tmpdir(), 'callback-report-dead-'));
  const root = join(parent, 'repo');
  try {
    mkdirSync(root, { recursive: true });
    // No reports/ at all: the text answer stands, as merge-tracker compares cells without the files.
    assert.equal(containedReportTarget('[7](reports/missing.md)', root), join(root, 'reports', 'missing.md'));
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});
