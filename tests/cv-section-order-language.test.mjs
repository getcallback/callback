// The check of the section order of a CV knows Polish and Chinese headings.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pass, fail, warn, ROOT } from './helpers.mjs';

const readFile = (path) => readFileSync(join(ROOT, path), 'utf-8');

// SECTION_ALIASES held English titles only, so a CV rendered in one of the
// shipped non-English modes produced zero sections comparable against the
// English cv.md: validateCvSectionOrder() saw fewer than two comparable
// sections and early-returned, and the guard silently did nothing. Polish
// (modes/pl) is covered here — a Polish CV that hoisted Education above
// Doświadczenie zawodowe used to render without complaint while the identical
// English CV was correctly rejected.

console.log('CV section order check is language-aware');

// The table moved to engine/lib/cv-section-aliases.mjs so the cv.md checks read the
// same names; generate-pdf.mjs imports it from there.
const sectionAliasesSource = readFile('engine/lib/cv-section-aliases.mjs');

for (const header of ['podsumowanie zawodowe', 'doświadczenie zawodowe', 'wykształcenie', 'certyfikaty', 'umiejętności']) {
  if (sectionAliasesSource.includes(`['${header}',`)) {
    pass(`SECTION_ALIASES maps Polish header: ${header}`);
  } else {
    fail(`SECTION_ALIASES missing Polish header: ${header}`);
  }
}

// Same gap, same two shipped Chinese markets: modes/zh-TW and modes/zh
// rendered titles the alias table could not name, so the guard was disabled AND
// cv.sections — the documented way to correct an order — silently did nothing.
// Both scripts are required: a CV written in either renders through this table.
for (const header of ['專業摘要', '工作經歷', '學歷', '證照', '技能', '专业摘要', '工作经历', '学历', '证书', '项目']) {
  if (sectionAliasesSource.includes(`['${header}',`)) {
    pass(`SECTION_ALIASES maps Chinese header: ${header}`);
  } else {
    fail(`SECTION_ALIASES missing Chinese header: ${header}`);
  }
}

// Importing generate-pdf.mjs does not load Playwright. Keep the warning so a
// missing sibling module still skips this section instead of crashing it.
let pdfModule = null;
try {
  pdfModule = await import(pathToFileURL(join(ROOT, 'engine/generate-pdf.mjs')).href);
} catch (e) {
  warn(`Cannot import generate-pdf.mjs (${e.code || e.message}) — skipping behavioral section-order tests`);
}

if (pdfModule) {
  const { sectionKey, validateCvSectionOrder } = pdfModule;

  // Canonical keys are language-independent; only the spelling differs.
  const keyCases = [
    ['Podsumowanie zawodowe', 'summary'],
    ['Kompetencje kluczowe', 'competencies'],
    ['Kluczowe kompetencje', 'competencies'], // word-order variant
    ['Doświadczenie zawodowe', 'experience'],
    ['Przebieg kariery', 'experience'],
    ['Wykształcenie', 'education'],
    ['Certyfikaty', 'certifications'],
    ['Umiejętności', 'skills'],
    ['Wyksztalcenie', 'education'],  // diacritics stripped
    ['Umiejetnosci', 'skills'],      // diacritics stripped
    ['Work Experience', 'experience'], // English must be unchanged
    ['Core Competencies', 'competencies'],
    ['專業摘要', 'summary'],       // Traditional (modes/zh-TW)
    ['工作經歷', 'experience'],
    ['學歷', 'education'],
    ['专业摘要', 'summary'],       // Simplified (modes/zh)
    ['工作经历', 'experience'],
    ['学历', 'education'],
  ];
  let keysOk = true;
  for (const [title, expected] of keyCases) {
    const actual = sectionKey(title);
    if (actual !== expected) {
      fail(`sectionKey("${title}") = "${actual}", expected "${expected}"`);
      keysOk = false;
    }
  }
  if (keysOk) pass(`sectionKey resolves all ${keyCases.length} PL/EN/ZH heading spellings`);

  // Hermetic cv.md stand-in: passed in directly, so the test does not depend on
  // a cv.md existing in the checkout (it is gitignored).
  const cvMd = [
    '# CV', '## Professional Summary', '## Work Experience',
    '## Education', '## Certifications', '## Skills',
  ].join('\n');
  const titlesToHtml = titles => titles.map(t => `<div class="section-title">${t}</div>`).join('\n');

  const plCorrect = titlesToHtml([
    'Podsumowanie zawodowe', 'Kompetencje kluczowe', 'Doświadczenie zawodowe',
    'Wykształcenie', 'Certyfikaty', 'Umiejętności',
  ]);
  // Education hoisted above Work Experience — the divergence the guard exists to catch.
  const plMisordered = titlesToHtml([
    'Podsumowanie zawodowe', 'Wykształcenie', 'Doświadczenie zawodowe',
  ]);
  const enMisordered = titlesToHtml([
    'Professional Summary', 'Education', 'Work Experience',
  ]);
  // Education hoisted above 工作經歷 — the Chinese half.
  const zhMisordered = titlesToHtml([
    '專業摘要', '學歷', '工作經歷',
  ]);
  const zhCorrect = titlesToHtml([
    '专业摘要', '工作经历', '学历', '证书', '技能',
  ]);

  const throws = (html, opts) => {
    try { validateCvSectionOrder(html, cvMd, opts); return false; } catch { return true; }
  };

  if (throws(plMisordered)) {
    pass('Polish CV with Education before Work Experience is rejected');
  } else {
    fail('Polish CV with Education before Work Experience was NOT rejected (guard is a no-op)');
  }

  if (!throws(plCorrect)) {
    pass('Polish CV in cv.md order is accepted');
  } else {
    fail('Polish CV in cv.md order was wrongly rejected');
  }

  if (throws(enMisordered)) {
    pass('English CV order check still rejects divergence (no regression)');
  } else {
    fail('English CV order check regressed');
  }

  if (throws(zhMisordered)) {
    pass('Traditional Chinese CV with Education before Work Experience is rejected');
  } else {
    fail('Traditional Chinese CV with Education before Work Experience was NOT rejected (guard is a no-op)');
  }

  if (!throws(zhCorrect)) {
    pass('Simplified Chinese CV in cv.md order is accepted');
  } else {
    fail('Simplified Chinese CV in cv.md order was wrongly rejected');
  }

  // --allow-reorder must keep downgrading the divergence to a warning now that
  // Polish CVs actually reach this code path.
  if (!throws(plMisordered, { allowReorder: true })) {
    pass('allowReorder downgrades Polish divergence to a warning');
  } else {
    fail('allowReorder did not suppress Polish divergence');
  }
}
