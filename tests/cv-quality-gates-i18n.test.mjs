// Both CV quality gates must read CVs written in other languages. German, Japanese (no word
// boundaries, dates shaped like counts) and Arabic (its own digits) are built by the real builder,
// so the gates see the markup of the real template.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { auditAts, isPass, MIN_SCORE } from '../engine/verify-ats.mjs';
import { verifyFacts, metricClaims, diagnoseCoverage } from '../engine/verify-cv-facts.mjs';
import { auditClaims } from './helpers/audit-claims.mjs';
import { METRIC_NOUN_FORMS, SUPPORTED_LANGUAGES, headingPatterns, languageFromHtml, metricNounIndex } from '../engine/cv-lexicons.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURES = join(ROOT, 'tests', 'fixtures');

function buildCv(lang) {
  const dir = mkdtempSync(join(tmpdir(), `cv-i18n-${lang}-`));
  try {
    const out = join(dir, `cv-${lang}.html`);
    const res = spawnSync(
      process.execPath,
      ['engine/build-cv-html.mjs', join(FIXTURES, `cv-payload-${lang}.json`), out],
      { cwd: ROOT, encoding: 'utf-8' },
    );
    assert.equal(res.status, 0, `build-cv-html.mjs failed for ${lang}: ${res.stderr || res.stdout}`);
    return readFileSync(out, 'utf-8');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const factsFor = (html, lang) => verifyFacts(html, {
  sourcePaths: [join('tests', 'fixtures', `cv-source-${lang}.md`)],
  configPath: 'config/__no_such_config__.json',
  cwd: ROOT,
});

for (const [lang, headings] of [
  ['de', ['Berufserfahrung', 'Ausbildung', 'Kenntnisse']],
  ['ja', ['職務経歴', '学歴', 'スキル']],
  ['ar', ['الخبرة المهنية', 'التعليم', 'المهارات']],
]) {
  test(`verify-ats accepts the ${lang} section headings the builder emits`, () => {
    const html = buildCv(lang);
    for (const heading of headings) {
      assert.ok(html.includes(heading), `fixture regression: ${heading} is not in the generated HTML`);
    }

    const result = auditAts(html);
    const missing = result.issues.filter(i => /Missing standard section heading/.test(i.message));
    assert.deepEqual(missing, [], `${lang}: correct localized headings reported as missing`);
    assert.ok(
      !result.issues.some(i => i.severity === 'critical'),
      `${lang}: unexpected critical issues: ${JSON.stringify(result.issues, null, 2)}`,
    );
    assert.ok(
      result.score >= MIN_SCORE,
      `${lang}: scored ${result.score}, below the ${MIN_SCORE} threshold`,
    );
    assert.ok(isPass(result), `${lang}: a CV the tool generated must pass its own ATS check`);
  });
}

test('verify-ats still reports genuinely missing headings in a non-English CV', () => {
  // Recognizing German headings must not mean that every German document has every section.
  const html = `<!DOCTYPE html><html lang="de"><head><meta charset="UTF-8"></head><body>
    <div class="header"><h1>Sample Candidate DE</h1>
      <div class="contact-row">applicant.de@example.invalid | +49 000 0000 0000</div></div>
    <div class="section"><div class="section-title">Berufserfahrung</div>
      <p>Leitung der Betriebsorganisation eines internationalen Logistikdienstleisters mit
      Verantwortung für Planung, Steuerung und die kontinuierliche Verbesserung sämtlicher
      operativer Abläufe an mehreren europäischen Standorten über viele Jahre hinweg.</p></div>
  </body></html>`;
  const result = auditAts(html);
  const missing = result.issues.find(i => /Missing standard section heading/.test(i.message));
  assert.ok(missing, 'a German CV with no Ausbildung and no Kenntnisse must still be flagged');
  const named = missing.message.match(/heading\(s\): ([^.]+)\./)[1].split(', ');
  assert.deepEqual(named.sort(), ['Education', 'Skills'], 'Berufserfahrung must be recognised');
});

test('verify-ats recognises nb and vi native section headings', () => {
  for (const [lang, exp, edu, sk] of [
    ['nb', 'Arbeidserfaring', 'Utdanning', 'Ferdigheter'],
    ['vi', 'Kinh nghiệm làm việc', 'Học vấn', 'Kỹ năng'],
  ]) {
    const html = `<!DOCTYPE html><html lang="${lang}"><head><meta charset="UTF-8"></head><body>
      <div class="header"><h1>Test Candidate</h1>
        <div class="contact-row">test@example.com | +47 912 34 567</div></div>
      <div class="section"><div class="section-title">${exp}</div><p>Senior Engineer, Acme, 2019 - 2024.</p></div>
      <div class="section"><div class="section-title">${edu}</div><p>B.Sc. Computer Science.</p></div>
      <div class="section"><div class="section-title">${sk}</div><p>TypeScript, Node.js, PostgreSQL.</p></div>
    </body></html>`;
    const result = auditAts(html);
    const missing = result.issues.filter(i => /Missing standard section heading/.test(i.message));
    assert.deepEqual(missing, [], `${lang}: native headings must be recognised`);
  }
});

test('verify-ats does not invent a font or an image from the shipped template', () => {
  // Two traps in the template: `var(--font-family, …)` holds a comma, and a CSS comment holds "<img>".
  const html = buildCv('de');
  assert.ok(
    html.includes('var(--font-family)'),
    'fixture regression: the template no longer uses var(--font-family), so this proves nothing',
  );

  const result = auditAts(html);
  assert.ok(
    !result.issues.some(i => /var\(--/.test(i.message)),
    `a CSS custom-property reference is not a font name: ${JSON.stringify(result.issues)}`,
  );
  assert.ok(
    !result.issues.some(i => /image/i.test(i.message)),
    `no image is present in the rendered CV: ${JSON.stringify(result.issues)}`,
  );
});

test('verify-ats still flags a genuinely non-standard font', () => {
  const html = buildCv('de').replace(
    /--font-family:[^;]+;/,
    "--font-family: 'Comic Sans MS', cursive;",
  );
  const result = auditAts(html);
  assert.ok(
    result.issues.some(i => /comic sans ms/i.test(i.message)),
    'the var() fix must not blind the font check to the fallback stack it names',
  );
});

for (const [lang, expected, inflate] of [
  [
    'de',
    ['12 countries', '15 years', '18%', '22 employees', '3 locations', '40 customers', '6 managers', '9 months'],
    ['22 Mitarbeitenden', '82 Mitarbeitenden'],
  ],
  [
    'ja',
    ['12 countries', '15 years', '18%', '40 customers', '45 employees', '6 managers', '9 months'],
    ['45名の従業員', '85名の従業員'],
  ],
  [
    'ar',
    ['12 countries', '15 years', '18%', '22 employees', '3 sites', '40 customers', '6 managers', '9 months'],
    ['٢٢ موظفا', '٨٢ موظفا'],
  ],
]) {
  test(`verify-cv-facts actually checks the counts in a ${lang} CV`, () => {
    const html = buildCv(lang);

    const claims = [...metricClaims(html)].sort();
    for (const claim of expected) {
      assert.ok(claims.includes(claim), `${lang}: expected claim ${claim}; got ${JSON.stringify(claims)}`);
    }

    const truthful = factsFor(html, lang);
    assert.equal(
      truthful.verdict,
      'warn',
      `${lang}: a truthful CV must not block — ${JSON.stringify({ invented: truthful.invented, unsupportedFacts: truthful.unsupportedFacts, coverage: truthful.coverage?.reason })}`,
    );
    assert.deepEqual([...truthful.invented], [], `${lang}: no invented counts`);
    assert.deepEqual(truthful.unsupportedFacts, [], `${lang}: no unsupported facts`);
    assert.equal(truthful.coverage?.reason, 'scope-not-checked', `${lang}: counts were read; only scope-verb is unchecked`);
  });

  test(`verify-cv-facts blocks an inflated count in a ${lang} CV`, () => {
    const [from, to] = inflate;
    const html = buildCv(lang);
    assert.ok(html.includes(from), `fixture regression: ${from} is not in the generated HTML`);

    const result = factsFor(html.replace(from, to), lang);
    assert.equal(result.verdict, 'block', `${lang}: an inflated headcount must block`);
    assert.ok(
      result.invented.some(claim => /^(?:82|85) /.test(claim)),
      `${lang}: expected the inflated figure among ${JSON.stringify(result.invented)}`,
    );
  });
}

test('a CJK CV\'s dates are not read as durations', () => {
  // In ja, zh and ko a date has the shape of a count, so calendar years must be left out.
  const html = buildCv('ja');
  const claims = [...metricClaims(html)];
  const yearClaims = claims.filter(c => c.endsWith(' years'));
  assert.deepEqual(yearClaims, ['15 years'], `only the real duration should count: ${JSON.stringify(claims)}`);
  assert.ok(
    !claims.some(c => /^20\d\d /.test(c)),
    `a calendar year became a claim: ${JSON.stringify(claims)}`,
  );
});

test('single-character CJK counters ignore compounds and zh/ja paths stay disjoint', () => {
  for (const compound of ['3名前', '5人気', '3つの名前', '3人物', '1人生', '3名字', '5人气', '8人才']) {
    assert.deepEqual(
      [...metricClaims(compound)],
      [],
      `${compound}: compound must not produce a people claim`,
    );
  }

  for (const [phrase, expected] of [
    ['45名の従業員', ['45 employees']],
    ['15年間の経験', ['15 years']],
    ['45名员工', ['45人']],
    ['10人以上', ['10人']],
    ['30人规模', ['30人']],
    ['5名', ['5人']],
    ['15年間', ['15年']],
  ]) {
    assert.deepEqual(
      [...metricClaims(phrase)],
      expected,
      `${phrase}: expected ${JSON.stringify(expected)}`,
    );
  }

  const mixed = [...metricClaims('Led platform engineering.\n- 管理3个站点的45名员工。')].sort();
  assert.deepEqual(mixed, ['3个', '45人']);

  const zhCombined = [...metricClaims('二十五倍。45名员工')].sort();
  assert.deepEqual(zhCombined, ['25倍', '45人']);

  const dir = mkdtempSync(join(tmpdir(), 'cv-zh-trad-'));
  try {
    const src1 = join(dir, 'zh-simp.md');
    writeFileSync(src1, '管理45名员工。');
    const tradMatch = verifyFacts('管理45名員工。', {
      sourcePaths: [src1],
      configPath: 'config/__no_such_config__.json',
    });
    assert.notEqual(tradMatch.verdict, 'block', 'Simplified source vs Traditional target must not block');
    assert.deepEqual([...tradMatch.invented], []);

    const src2 = join(dir, 'zh-mult.md');
    writeFileSync(src2, '提升2倍。');
    const tradInflate = verifyFacts('提升25倍，協助團隊。', {
      sourcePaths: [src2],
      configPath: 'config/__no_such_config__.json',
    });
    assert.equal(tradInflate.verdict, 'block');
    assert.deepEqual([...tradInflate.invented], ['25倍']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('every metric-noun canonical is a real English metric noun', () => {
  // A form with no English counterpart could never match an English cv.md. Read from the source,
  // so that the two cannot drift.
  const src = readFileSync(join(ROOT, 'engine/verify-cv-facts.mjs'), 'utf-8');
  const block = src.match(/const METRIC_NOUNS = \[([\s\S]*?)\n\];/);
  assert.ok(block, 'could not locate METRIC_NOUNS in verify-cv-facts.mjs');
  const english = new Set([...block[1].matchAll(/'([a-z]+)'/g)].map(m => m[1]));

  for (const canonical of Object.keys(METRIC_NOUN_FORMS)) {
    assert.ok(
      english.has(canonical),
      `"${canonical}" is a lexicon canonical but not an English METRIC_NOUNS entry`,
    );
  }
});

test('the lexicon covers every language that ships a mode set', () => {
  // A language with a mode set but no noun forms is a CV the gate cannot read.
  for (const lang of SUPPORTED_LANGUAGES) {
    if (lang === 'en') continue; // English lives in verify-cv-facts.mjs itself
    const concepts = Object.entries(METRIC_NOUN_FORMS)
      .filter(([, byLang]) => (byLang[lang] || []).length > 0)
      .map(([concept]) => concept);
    assert.ok(
      concepts.length >= 10,
      `${lang}: only ${concepts.length} metric concepts have forms — a CV in this language is barely checked`,
    );
    for (const required of ['years', 'employees', 'projects']) {
      assert.ok(
        concepts.includes(required),
        `${lang}: no "${required}" forms, the most commonly counted thing on a CV`,
      );
    }
  }
});

test('no surface form maps to two different concepts', () => {
  // metricNounIndex() takes the first of a duplicate, which is wrong when two languages mean different things.
  const seen = new Map();
  const conflicts = [];
  for (const [canonical, byLang] of Object.entries(METRIC_NOUN_FORMS)) {
    for (const [lang, forms] of Object.entries(byLang)) {
      for (const form of forms) {
        const key = form.toLowerCase();
        const prior = seen.get(key);
        if (prior && prior.canonical !== canonical) {
          conflicts.push(`"${form}" is ${prior.canonical} (${prior.lang}) and ${canonical} (${lang})`);
        } else if (!prior) {
          seen.set(key, { canonical, lang });
        }
      }
    }
  }
  assert.deepEqual(conflicts, []);
  assert.ok(metricNounIndex().size >= 500, 'sanity: the derived index is populated');
});

test('English count nouns and singulars stay on the guarded English path', () => {
  assert.deepEqual([...metricClaims('3 team leads')], ['3 leads']);
  assert.deepEqual([...metricClaims('3 leads')], ['3 leads']);
  assert.deepEqual([...metricClaims('1 team')], []);
  assert.deepEqual([...metricClaims('3 teams')], ['3 teams']);
  assert.deepEqual([...metricClaims('3 Teams')], ['3 teams']);
});

test('developers and engineers resolve as one count noun across languages', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cv-dev-eng-'));
  try {
    for (const [label, srcText] of [['de', '6 Entwickler'], ['fr', '6 développeurs']]) {
      const src = join(dir, `${label}.md`);
      writeFileSync(src, srcText);
      const opts = { sourcePaths: [src], configPath: 'config/__no_such_config__.json' };
      assert.deepEqual([...verifyFacts('Led 6 developers.', opts).invented], [], `developers vs ${label}`);
      assert.deepEqual([...verifyFacts('Led 6 engineers.', opts).invented], [], `engineers vs ${label}`);
    }

    const enSrc = join(dir, 'en.md');
    writeFileSync(enSrc, 'Led 6 developers.');
    const inflated = verifyFacts('Led 8 engineers.', {
      sourcePaths: [enSrc],
      configPath: 'config/__no_such_config__.json',
    });
    assert.equal(inflated.verdict, 'block');
    assert.deepEqual([...inflated.invented], ['8 engineers']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('languageFromHtml requires a whole lang attribute and headingPatterns anchors stems at word start', () => {
  assert.equal(languageFromHtml('<html lang="ja" data-lang="en">'), 'ja');
  assert.equal(languageFromHtml('<html data-lang="en" lang="ja">'), 'ja');
  assert.equal(languageFromHtml('<html lang=ja>'), 'ja');
  assert.equal(languageFromHtml('<html xml:lang="de" lang="de">'), 'de');
  assert.equal(languageFromHtml('<html data-lang="en">'), null);
  assert.equal(languageFromHtml('<html xml:lang="de">'), null);
  assert.equal(languageFromHtml('<!-- <html lang="en"> --><html lang="de">'), 'de');
  assert.equal(languageFromHtml('<html data-x=\'lang="en"\' lang="de">'), 'de');

  const eduPatterns = headingPatterns('education', ['en', 'fr', 'es']);
  assert.equal(eduPatterns.some(re => re.test('informations personnelles')), false);
  assert.equal(eduPatterns.some(re => re.test('personal information')), false);
  assert.equal(eduPatterns.some(re => re.test('informacion personal')), false);

  assert.equal(headingPatterns('skills', ['de']).some(re => re.test('fachkenntnisse')), true);
  assert.equal(headingPatterns('skills', ['de']).some(re => re.test('it-kenntnisse')), true);
  assert.equal(headingPatterns('skills', ['ja']).some(re => re.test('保有スキル')), true);

  assert.equal(headingPatterns('experience', ['de']).some(re => re.test('berufserfahrung')), true);
  assert.equal(headingPatterns('experience', ['nl']).some(re => re.test('werkervaring')), true);
  assert.equal(headingPatterns('experience', ['da']).some(re => re.test('erhvervserfaring')), true);

  const arExpPatterns = headingPatterns('experience', ['ar']);
  assert.equal(arExpPatterns.some(re => re.test('الخبرة المهنية')), true);
  assert.equal(arExpPatterns.some(re => re.test('والخبرات')), true);
});

test('comparison decides zh vs lexicon extraction once across target and source, and Hangul disables zhOwned', () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'cv-gates-zh-stability-'));
  try {
    const sourcePath = join(tmpDir, 'source.md');
    writeFileSync(sourcePath, '管理45名员工。ソニー');
    const report = verifyFacts('<p>管理45名员工。</p>', {
      sourcePaths: [sourcePath],
      cwd: tmpDir,
      configPath: 'config/__no_such_config__.json',
    });
    assert.deepEqual([...report.invented], []);
    assert.notEqual(report.verdict, 'block');
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }

  assert.deepEqual(auditClaims('管理45名员工。', '管理45名员工。ソニー').invented, []);
  assert.deepEqual([...metricClaims('金民秀 45명 6팀')], ['45 people', '6 teams']);
  assert.equal(diagnoseCoverage('金民秀 45명 6팀'), null);
});

test('Japanese multipliers (倍) are checked while Korean lines with 倍 get no zh-measure claim', () => {
  const blocked = auditClaims('処理速度を25倍に改善しました。', '処理速度を2倍に改善しました。');
  assert.deepEqual(blocked.invented, ['25倍']);

  const passed = auditClaims('処理速度を2倍に改善しました。', '処理速度を2倍に改善しました。');
  assert.deepEqual(passed.invented, []);

  assert.deepEqual([...metricClaims('성능을 25倍 개선했습니다.')], []);
});

test('a calendar marker does not bind a year to a count noun', () => {
  assert.deepEqual([...metricClaims('2024年度 社員研修を担当しました。')], []);
  assert.deepEqual([...metricClaims('45名の社員')], ['45 employees']);
  assert.deepEqual([...metricClaims('3日間の社員研修')], []);
});

test('explicit English durations like 2000 years remain checked while 2024年 is skipped', () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'cv-gates-year-like-'));
  try {
    const sourcePath = join(tmpDir, 'source.md');
    writeFileSync(sourcePath, 'Built systems over 1000 years.');
    const report = verifyFacts('<p>Built systems over 2000 years.</p>', {
      sourcePaths: [sourcePath],
      cwd: tmpDir,
      configPath: 'config/__no_such_config__.json',
    });
    assert.equal(report.verdict, 'block');
    assert.deepEqual([...report.invented], ['2000 years']);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }

  assert.deepEqual([...metricClaims('2024年')], []);
});
