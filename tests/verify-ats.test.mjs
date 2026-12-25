// The rules of verify-ats.mjs: what an employer's system cannot read in a CV is flagged,
// and what it can read is left alone.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_MIN_SCORE, auditAts, isPass } from '../engine/verify-ats.mjs';

function buildCleanHtml(overrides = {}) {
  const {
    font = "'Liberation Sans', Arial, sans-serif",
    email = '<a href="mailto:jane@example.com">jane@example.com</a>',
    charset = '<meta charset="UTF-8">',
    experience = '<div class="section"><div class="section-title">Work Experience</div>\n    <p>Staff Engineer, Acme Corp (2020-present). Built and operated the core payments platform,\n    reducing incident rates and improving deployment cadence across multiple engineering teams.</p></div>',
    education = '<div class="section"><div class="section-title">Education</div><p>B.S. Computer Science, State University, 2018. Graduated with honors.</p></div>',
    skills = '<div class="section"><div class="section-title">Skills</div><p>Python, Kubernetes, Docker, PostgreSQL, distributed systems, CI/CD pipelines.</p></div>',
    extraBody = '',
    lang = 'en',
  } = overrides;
  return `<!DOCTYPE html><html lang="${lang}"><head>${charset}
<style>body{font-family:${font};font-size:11px;} .section-title{font-weight:700;text-transform:uppercase;}</style>
</head><body>
  <div class="header">
    <h1>Jane Smith</h1>
    <div class="contact-row">${email} | +1 415 555 0100 | San Francisco, CA</div>
  </div>
  <div class="section"><div class="section-title">Professional Summary</div>
    <p>Senior backend engineer with a decade of experience designing reliable, high-throughput
    distributed systems. Led platform teams delivering resilient services on Kubernetes, with a
    focus on observability, cost efficiency, and clean, well-tested Python codebases used daily
    across the organization.</p></div>
  ${experience}
  <div class="section"><div class="section-title">Projects</div>
    <p>Open-source tracing toolkit adopted by several teams for latency debugging.</p></div>
  ${education}
  ${skills}
  <div class="section"><div class="section-title">Certifications</div>
    <p>Certified Kubernetes Administrator (CNCF), 2022.</p></div>
  ${extraBody}
</body></html>`;
}

const audit = (overrides) => auditAts(buildCleanHtml(overrides));
const has = (result, text) => result.issues.some((i) => i.message.toLowerCase().includes(text.toLowerCase()));
const critical = (result) => result.issues.some((i) => i.severity === 'critical');
const section = (title, text) => `<div class="section"><div class="section-title">${title}</div><p>${text}</p></div>`;
const EDUCATION = 'B.S. Computer Science, State University, 2018. Graduated with honors.';
const JOB = 'Senior Engineer, Acme, 2019 - 2024.';

test('a clean CV scores A and passes', () => {
  const clean = audit();
  assert.ok(clean.score >= 90);
  assert.equal(clean.grade, 'A');
  assert.equal(critical(clean), false);
  assert.ok(isPass(clean, DEFAULT_MIN_SCORE));
  assert.equal(has(clean, 'no phone number'), false);
  assert.equal(clean.keywordCoverage, null);
});

test('two missing sections are critical', () => {
  const result = audit({ education: '', skills: '' });
  assert.ok(has(result, 'Education') && has(result, 'Skills') && critical(result));
});

test('the headings of a CV are known in every language', () => {
  const localized = {
    fr: ['Expérience professionnelle', 'Formation', 'Compétences'],
    de: ['Berufserfahrung', 'Ausbildung', 'Kenntnisse'],
    es: ['Experiencia profesional', 'Formación', 'Competencias'],
    it: ['Esperienza professionale', 'Istruzione', 'Competenze'],
    pt: ['Experiência profissional', 'Formação', 'Habilidades'],
    nl: ['Werkervaring', 'Opleiding', 'Vaardigheden'],
    pl: ['Doświadczenie zawodowe', 'Wykształcenie', 'Umiejętności'],
    tr: ['İş deneyimi', 'Eğitim', 'Beceriler'],
    da: ['Erhvervserfaring', 'Uddannelse', 'Kompetencer'],
    nb: ['Arbeidserfaring', 'Utdanning', 'Kompetanse'],
    id: ['Pengalaman kerja', 'Pendidikan', 'Keahlian'],
    ja: ['職務経歴', '学歴', 'スキル'],
    ko: ['경력', '학력', '역량'],
    ru: ['Опыт работы', 'Образование', 'Навыки'],
    ua: ['Досвід роботи', 'Освіта', 'Навички'],
    ar: ['الخبرات المهنية', 'التعليم', 'مهارات'],
    hi: ['करियर इतिहास', 'शिक्षा', 'कौशल'],
    zh: ['工作经历', '教育背景', '技能'],
    'zh-TW': ['工作經歷', '學歷', '專業技能'],
    vi: ['Kinh nghiệm làm việc', 'Học vấn', 'Kỹ năng'],
  };
  for (const [lang, [experience, education, skills]] of Object.entries(localized)) {
    const result = audit({ lang, experience: section(experience, JOB), education: section(education, EDUCATION), skills: section(skills, 'Python, Kubernetes, Docker, PostgreSQL.') });
    assert.equal(has(result, 'missing standard section'), false, lang);
  }
  assert.equal(has(audit({ education: section('&Eacute;ducation', EDUCATION) }), 'missing standard section'), false, 'a heading with an entity');
  for (const [heading, lang] of [['Erhvervserfaring', 'da'], ['Yrkeserfaring', 'nb']]) assert.equal(has(audit({ lang, experience: section(heading, JOB) }), 'missing standard section'), false, heading);
  for (const heading of ['Personal Information', 'Informations personnelles', 'Información personal']) assert.ok(has(audit({ education: section(heading, 'Based in San Francisco.') }), 'missing standard section'), heading);
});

test('a table layout and a CV that is a picture are critical', () => {
  const page = (body) => auditAts(`<html><head><meta charset="utf-8"></head><body>${body}</body></html>`);
  const table = page(`<table><tr><td>Experience</td><td>Education</td></tr><tr><td>Skills: ${'Python and Kubernetes, '.repeat(12)}</td><td>jane@example.com</td></tr></table>`);
  assert.ok(has(table, '<table>') && critical(table));
  const picture = page('<img src="resume.png"><p>Resume</p>');
  assert.ok(has(picture, 'image') && critical(picture));
  assert.ok(has(audit({ extraBody: '<img src="chart.png">' }), 'non-photo image'));
  assert.equal(has(audit({ extraBody: '<style>/* no <img> here */</style><!-- an <img src="me.jpg"> when asked for -->' }), 'image'), false);
});

for (const [label, font, flagged] of [
  ['an unusual font', "'Comic Sans MS', cursive", 'comic sans ms'],
  ['an unusual font behind a variable', "var(--font-family, 'Comic Sans MS'), sans-serif", 'comic sans ms'],
  ['a font name that starts with a no-break space', "'\u00a0Arial', sans-serif", '\\u00a0arial'],
  ['a font name with a hidden character above the BMP', "'\u{E0001}Arial', sans-serif", '\\u{e0001}arial'],
  ['a variable', 'var(--font-family), Arial, sans-serif', null],
  ['variables with names in other scripts', 'var(--字体, Arial), var(--police-caractères), sans-serif', null],
  ['a variable with an escaped comma', 'var(--a\\,b), Arial, sans-serif', null],
  ['a variable with a no-break space in its name', 'var(--font\u00a0family), Arial, sans-serif', null],
  ['a variable with spaces around it', 'var( --font-family ), Arial, sans-serif', null],
  ['a safe font with spaces around it', "'  Arial  ', sans-serif", null],
  ['the Korean and Chinese fonts of the designs', "'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans CJK KR', 'Noto Sans KR', 'Nanum Gothic', 'PingFang TC', 'Microsoft JhengHei', 'Noto Sans CJK TC', 'Noto Sans TC', 'Source Han Sans TC', sans-serif", null],
]) {
  test(`${label} is ${flagged ? 'flagged by name' : 'left alone'}`, () => {
    const result = audit({ font });
    assert.equal(has(result, flagged ?? 'non-standard font'), Boolean(flagged));
  });
}

test('an unusual font on one line is flagged', () => assert.ok(has(audit({ extraBody: `<p style="font-family:'Comic Sans MS'">line</p>` }), 'comic sans ms')));

// White text is a trick some CVs use to hide keywords. A browser decides what is white, so
// the check has to read a style the way a browser does.
const LINE_BREAKS = [['LF', '\n'], ['CR', '\r'], ['FF', '\f'], ['CRLF', '\r\n']];
for (const [label, style, hidden] of [
  ['white text', 'color:#ffffff', true],
  ['short white', 'color:#fff', true],
  ['white after another rule', 'font-weight:bold; color:white', true],
  ['white as rgb()', 'color:rgb( 255 , 255 , 255 )', true],
  ['white after a form feed', '\fcolor:#fff', true],
  ['spaces around the colon', 'color : #fff', true],
  ['a white fill over a dark color', '-webkit-text-fill-color:#fff;color:#111', true],
  ['a comment before the rule', 'background:red;/**/color:#fff', true],
  ['a comment before the colon', 'color/**/:#fff', true],
  ['a comment after the colon', 'color:/**/#fff', true],
  ['comment marks inside quotes', "font-family:'/*';color:#fff;font-family:'*/'", true],
  ...LINE_BREAKS.map(([name, nl]) => [`a string broken by ${name}`, `font-family:'x${nl};color:white`, true]),
  ...LINE_BREAKS.map(([name, nl]) => [`a string continued over an escaped ${name}`, `font-family:'x\\${nl}';color:white`, true]),
  ['a double quote in a bare url()', 'background:url(foo";x);color:white', true],
  ['a single quote in a bare url()', "background:url(foo';x);color:white", true],
  ['a quote in a bare URL()', 'background:URL(foo";x);color:white', true],
  ['an escaped bracket in a bare url()', 'background:url(a\\);b";x);color:white', true],
  ['an open bracket in a bare url()', 'background:url(a(b";x);color:white', true],
  ['a quoted url() with spaces', "background:url(  'a)b'  );color:white", true],
  ['a white background', 'background-color:#fff; color:#111', false],
  ['a white background with a comment', 'background-color:/**/#fff;color:#111', false],
  ['a white border', 'border-color:#fff; color:#000', false],
  ['a no-break space before the rule', '\u00a0color:#fff', false],
  ['a no-break space after the colon', 'color:\u00a0#fff', false],
  ['a no-break space before the colon', 'color\u00a0:#fff', false],
  ['a no-break space inside rgb()', 'color:rgb(255,\u00a0255,255)', false],
  ['a comment inside the name of the rule', 'col/**/or:#fff', false],
  ['white inside quotes', "font-family:';color/**/:#fff';color:#111", false],
  ['white inside quotes with a comment mark', "--x:'/*;color:#fff';color:#111", false],
  ['white inside a comment', 'color:#111;/*;color:#fff*/', false],
  ['white after a string that never ends', "font-family:'abc;color:#fff", false],
  ['white after an escaped semicolon', 'a:b\\;color:#fff', false],
  ['white inside a bare url()', 'background:url(data:x;color:white)', false],
  ['white inside a quoted url()', 'background:url("data:x;color:white")', false],
  ['white inside a url() that never ends', 'background:url(foo;color:white', false],
  ['white after a function that only ends in url', 'background:myurl(foo";x);color:white', false],
  ['white inside a function', 'background:foo(abc;color:white)', false],
  ['white inside brackets', 'grid-template-areas:[a;color:white]', false],
]) {
  test(`${label} is ${hidden ? '' : 'not '}hidden text`, () => {
    const quote = style.includes('"') ? "'" : '"';
    assert.equal(has(audit({ extraBody: `<span style=${quote}${style}${quote}>python kubernetes aws rust golang</span>` }), 'hidden text'), hidden);
  });
}

// Four audits of a quarter take about as long as one of the whole when the time grows in line with the text.
for (const [label, style, size] of [['open brackets', (n) => '('.repeat(n), 400000], ['comments that never end', (n) => `${';/*'.repeat(n)}colour:#fff`, 33334]]) {
  test(`a long run of ${label} is read in linear time`, () => {
    const html = (n) => buildCleanHtml({ extraBody: `<span style="${style(n)}">Senior engineer</span>` });
    const timed = (text, times) => { const start = performance.now(); for (let i = 0; i < times; i++) auditAts(text); return performance.now() - start; };
    const [quarter, whole] = [html(size / 4), html(size)];
    timed(quarter, 4);
    let [quarters, full] = [Infinity, Infinity];
    for (let round = 0; round < 7; round++) { quarters = Math.min(quarters, timed(quarter, 4)); full = Math.min(full, timed(whole, 1)); }
    assert.ok(full < 2.5 * Math.max(quarters, 4), `four quarters ${quarters.toFixed(1)} ms, the whole ${full.toFixed(1)} ms`);
  });
}

test('an email and a phone number count only where a reader can see them', () => {
  const page = (body) => auditAts(`<html><head><meta charset="utf-8"></head><body>${body}<div class="section-title">Work Experience</div><div class="section-title">Education</div><div class="section-title">Skills</div><p>${'Built reliable distributed systems on Kubernetes with Python. '.repeat(6)}</p></body></html>`);
  const none = audit({ email: 'San Francisco' });
  assert.ok(has(none, 'no email') && critical(none));
  assert.equal(has(audit({ email: '<a href="mailto:jane@example.com">Email me</a>' }), 'no email'), false);
  assert.ok(has(page('<!-- <a href="mailto:ghost@example.com">x</a> --><script>var t = "tel:+15551234567";</script>'), 'no email'));
  const header = page('<header><div>jane@example.com | +1 415 555 0100</div></header>');
  assert.ok(has(header, '<header>') && critical(header));
  assert.equal(isPass(header, DEFAULT_MIN_SCORE), false);
  assert.ok(has(page('<p>jane@example.com. Employed 2019 - 2024.</p>'), 'no phone number'), 'years are not a phone number');
});

test('columns are flagged', () => {
  assert.ok(has(audit({ extraBody: '<style>.grid{column-count:10;}</style>' }), 'multi-column'));
  assert.ok(has(audit({ extraBody: '<div style="columns: 2">a b</div>' }), 'multi-column'));
});

test('keywords are counted beside the score, never in it', () => {
  const result = auditAts(buildCleanHtml(), { keywords: 'python, kubernetes, rust' });
  assert.equal(result.keywordCoverage.percent, 67);
  assert.ok(result.keywordCoverage.missing.includes('rust'));
  assert.equal(result.score, audit().score);
});
