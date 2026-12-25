// tests/web-core-parity.test.mjs: web/src/lib/core/ holds copies of a few core modules, because the
// browser bundle cannot import from outside web/. Each copy must answer exactly like the core.
//
// Run: node tests/test-all.mjs --only web-core-parity.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers.mjs';

import { sectionKind as coreSectionKind } from '../engine/lib/pipeline-sections.mjs';

// A checkout without `web/` must not crash here: the web copies are
// loaded with import(), never a static import, and the suite skips cleanly when
// the directory is absent. The guard asks whether `web/` itself is there, not
// whether the mirrored core directory is: a web/ tree that has lost
// web/src/lib/core is a broken checkout, and letting it skip meant the child
// suite exited 0 and test-all.mjs reported the parity check as passed. The
// import below now fails the suite instead.
const WEB_ROOT = join(ROOT, 'web');
const hasWeb = existsSync(WEB_ROOT);
const WEB = join(WEB_ROOT, 'src', 'lib', 'core');
const load = async (name) => (hasWeb ? import(pathToFileURL(join(WEB, name)).href) : {});

const webPipeline = await load('pipeline-sections.mjs');
const webSectionKind = webPipeline.sectionKind;

test('pipeline-sections: both copies read the same heading vocabulary', { skip: hasWeb ? false : 'web/ is not in this checkout' }, () => {
  const headings = [
    'Pending', 'Processed', 'Pendientes', 'Procesadas', 'Pendentes', 'Processadas',
    'Offen', 'Verarbeitet', 'En attente', 'Traitees', 'In attesa', 'Elaborati',
    'In afwachting', 'Verwerkt', 'Afventer', 'Behandlede', 'Venter', 'Behandlet',
    'Oczekujące', 'Przetworzone', 'Bekleyenler', 'İşlenenler', 'Menunggu', 'Diproses',
    'Ожидающие', 'Обработанные', 'Очікуючі', 'Оброблені', 'लंबित', 'संसाधित',
    '대기', '처리 완료', 'Something Else',
  ];
  for (const heading of headings) {
    const line = `## ${heading}`;
    assert.deepEqual(webSectionKind(line), coreSectionKind(line), `sectionKind(${heading})`);
  }
  for (const line of ['', '   ', '## ', '# Pending', 'Pending', '## Pending  ']) {
    assert.deepEqual(webSectionKind(line), coreSectionKind(line), `sectionKind(${JSON.stringify(line)})`);
  }
});

