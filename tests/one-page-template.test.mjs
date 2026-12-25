// tests/one-page-template.test.mjs — the one-page template and the line check
// it opts into (`--max-lines`, read by findLineProblems in generate-pdf.mjs).
//
// The template is the only named one that bundles a font. The rule against that
// exists because the variable fonts in templates/fonts/ make extractors split words, so
// this reads the text back out of a real PDF instead of trusting the argument
// that static files are different.
import { execFileSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { pass, fail, warn, NODE, ROOT, toolUnavailable } from './helpers.mjs';

console.log('\nOne-page template — clean text, one page, and the line check');

const { findLineProblems, injectPrintPageCss, inlineLocalFonts, measurePageFill, normalizeTextForATS } =
  await import(pathToFileURL(join(ROOT, 'engine/generate-pdf.mjs')).href);
const TEMPLATE = join(ROOT, 'templates', 'one-page', 'cv-template.one-page.html');

const check = (ok, name, detail) => (ok ? pass(name) : fail(`${name}: ${JSON.stringify(detail)}`));

const BULLET = 'Rebuilt the **ingestion verification service** in Go, a workflow that reconciles every shipment file against its official '
  + 'certificate, cutting failed deliveries **from 12% to 0.4%** across 38 warehouses; findings in a [published paper](https://example.com/paper).';
const PAYLOAD = {
  lang: 'en',
  candidate: {
    name: 'Jane Smith', title: 'Staff Platform Engineer', phone: '+1 555 0100', email: 'jane@example.com',
    linkedin: { url: 'https://linkedin.com/in/janesmith', display: 'linkedin.com/in/janesmith' }, location: 'Toronto, Canada',
  },
  sections: { awards: 'Publications' },
  experience: [
    { company: 'Example Logistics', role: 'Staff Engineer', dates: 'Mar 2023 - Present', context: 'Freight platform used by 400 carriers.', bullets: Array(8).fill(BULLET) },
    { company: 'Sample Works', role: 'Software Engineer', location: 'Remote', dates: 'Jul 2020 - Feb 2023', bullets: Array(4).fill(BULLET) },
  ],
  projects: Array.from({ length: 4 }, (_, i) => ({ name: `[Tool ${i}](https://example.com/tool): Stock Counts`, badge: '2025', description: BULLET })),
  education: [{ title: 'BSc Computer Science', org: 'Example University', year: '2016 - 2020', description: 'Graduated **with honours**.' }],
  certifications: [{ title: 'Example Certificate', url: 'https://example.com/c' }, { title: 'Sample Certificate' }],
  awards: [{ title: 'Efficient verification of official records', org: 'Example Journal', url: 'https://example.com/paper' }],
  skills: [{ category: 'Languages', items: 'Go | Python | TypeScript' }, { category: 'Platform', items: ['Kafka', 'Kubernetes', 'PostgreSQL'] }],
};

const dir = mkdtempSync(join(tmpdir(), 'one-page-'));
let browser;
try {
  const input = join(dir, 'cv.json');
  const output = join(dir, 'cv.html');
  writeFileSync(input, JSON.stringify(PAYLOAD));
  execFileSync(NODE, ['engine/build-cv-html.mjs', input, output, TEMPLATE], { cwd: ROOT, stdio: 'pipe' });
  const built = normalizeTextForATS(readFileSync(output, 'utf-8')).html;
  check(!/PROFESSIONAL SUMMARY|CORE COMPETENCIES/.test(built), 'no summary or competencies in the payload, no heading in the CV', '');

  const { chromium } = await import('playwright');
  try {
    browser = await chromium.launch({ headless: true });
  } catch (e) {
    toolUnavailable('browser', `one-page render skipped: Chromium cannot launch (${e.message.split('\n')[0]})`);
  }
  if (browser) {
    const render = async (html, format) => {
      const page = await browser.newPage();
      try {
        await page.setContent(await inlineLocalFonts(injectPrintPageCss(html, format)));
        await page.evaluate(() => document.fonts.ready);
        const fonts = await page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').length);
        const pdf = Buffer.from(await page.pdf({ printBackground: true, preferCSSPageSize: true }));
        return {
          fonts, pdf,
          pages: (pdf.toString('latin1').match(/\/Type\s*\/Page(?!s)/g) || []).length,
          fill: await measurePageFill(page, format),
          problems: await findLineProblems(page, format),
        };
      } finally {
        await page.close();
      }
    };

    for (const format of ['letter', 'a4']) {
      const cv = await render(built, format);
      check(cv.fonts === 5, `${format}: all five Barlow weights load`, cv.fonts);
      check(cv.pages === 1 && cv.fill > 0.9, `${format}: 12 bullets and 4 projects fill one page`, { pages: cv.pages, fill: cv.fill });
      check(cv.problems.length === 0, `${format}: a clean CV gets no line warnings`, cv.problems);

      const file = join(dir, `${format}.pdf`);
      writeFileSync(file, cv.pdf);
      let text = null;
      try {
        text = execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf-8' }).replace(/\s+/g, ' ');
      } catch {
        warn(`${format}: text check skipped, pdftotext is not installed`);
      }
      if (text !== null) {
        // "ffi", "fi" and "fl" are where ligatures and split words show up.
        const want = [
          'Jane Smith Staff Platform Engineer +1 555 0100 | jane@example.com | linkedin.com/in/janesmith | Toronto, Canada',
          'Staff Engineer at Example Logistics Mar 2023 - Present', 'Software Engineer at Sample Works (Remote)',
          'ingestion verification service in Go, a workflow that reconciles every shipment file against its official certificate',
          'BSc Computer Science at Example University 2016 - 2020', 'Example Certificate | Sample Certificate',
          'Efficient verification of official records Example Journal', 'Languages: Go | Python | TypeScript', 'Platform: Kafka, Kubernetes, PostgreSQL',
        ].filter((line) => !text.includes(line));
        check(want.length === 0, `${format}: the PDF text reads back whole and in order`, want);
      }
    }

    // Each flaw on its own, found and named.
    const li = (text) => `<ul><li>${text}</li></ul>`;
    const flaws = [
      ['a last line of one word', li(`${'several words '.repeat(6)}<br>end`), /ends on a line holding only a word or two/],
      ['a bullet past its limit', li('several words '.repeat(40)), /runs to [3-9] lines \(limit 2\)/],
      ['a skill row that wraps', `<div class="skill-item">${'Kubernetes, '.repeat(20)}</div>`, /runs to 2 lines \(limit 1\)/],
      ['a link without https', '<p>[paper](example.com/p)</p>', /printed as text/],
      ['a link with brackets in its label', '<p>[paper [1]](https://example.com/p)</p>', /printed as text/],
      ['a link with a space in its URL', '<p>[paper](https://example.com/a b)</p>', /printed as text/],
    ];
    for (const [name, content, want] of flaws) {
      const page = built.replace(/<body>[\s\S]*<\/body>/, `<body><div class="page"><div class="job">${content}</div></div></body>`);
      const { problems } = await render(page, 'letter');
      check(problems.length === 1 && want.test(problems[0]), `line check reports ${name}`, problems);
    }
    const clean = await render(built.replace(/<body>[\s\S]*<\/body>/, `<body><div class="page"><p>Map[K](V) and arr[0](x)</p>
      <div style="--max-lines: 2; zoom: 0.5"><p>${'several words '.repeat(30)}</p></div></div></body>`), 'letter');
    check(clean.problems.length === 0, 'code in brackets and a two-line paragraph inside a scaled block get no warning', clean.problems);
    const plain = await render(`<!doctype html><html><head></head><body>${li('several words '.repeat(60))}</body></html>`, 'letter');
    check(plain.problems.length === 0, 'a template that sets no --max-lines gets no line warnings', plain.problems);
  }
} catch (e) {
  fail(`one-page template test crashed: ${e.message}`);
} finally {
  await browser?.close();
  rmSync(dir, { recursive: true, force: true });
}
if (JSON.stringify(await findLineProblems({ evaluate: async () => 0 }, 'a4')) === '[]') pass('a page without the needed methods gives no warnings, not an error');
else fail('findLineProblems() on a bare test double did not return []');
