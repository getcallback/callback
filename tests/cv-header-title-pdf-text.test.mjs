// The CV headline must read as whole words in the PDF text layer: wide letter spacing splits it. Measured with
// pdftotext per template, because the same spacing is safe in one font and not in another.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'fs';
import { join, dirname } from 'path';
import { tmpdir } from 'os';
import { execFileSync } from 'child_process';
import { listTree } from '../engine/lib/walk-tree.mjs';
import { pass, fail, warn, QUICK, NODE, ROOT, toolUnavailable } from './helpers.mjs';
import { REQUIRED_TOOL_ENV, toolRequired } from './required-tools.mjs';

console.log('\nCV templates — the headline survives the PDF text layer');

const HEADLINE = 'Data Analyst & BI Engineer';
const HEADLINE_WORDS = ['DATA', 'ANALYST', 'BI', 'ENGINEER'];
const PAYLOAD = {
  candidate: { name: 'Alex Rivera', title: HEADLINE, email: 'alex@example.com' },
  summary: 'Summary text.',
};

// Letter boundaries, not spaces: adjacent elements run together, and "BI" must not be found in "BILLING".
function headlineIntact(text) {
  const flat = text.toUpperCase();
  return HEADLINE_WORDS.every((word) => new RegExp(`(^|[^A-Z])${word}([^A-Z]|$)`).test(flat));
}

// Without Poppler the check says it is unavailable. Xpdf does not count (its `-v` exits 99): Xpdf 4.00 reads
// fragmented headlines as whole.
function findPdftotext() {
  const candidates = [
    process.env.PDFTOTEXT,
    join(dirname(NODE), '..', 'preinstalled-tools', 'production', 'bin', 'pdftotext'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      execFileSync(candidate, ['-v'], { stdio: 'ignore' });
      return candidate;
    } catch {
    }
  }
  try {
    execFileSync('pdftotext', ['-v'], { stdio: 'ignore' });
    return 'pdftotext';
  } catch {
    return null;
  }
}

// A headline style without the slot would drop the headline, so the two halves are collected apart.
const allTemplates = listTree(join(ROOT, 'templates'), { match: /\.html$/ });
const styled = allTemplates
  .map((file) => ({ file, src: readFileSync(file, 'utf8') }))
  .filter(({ src }) => /\.header-title\s*\{/.test(src));
const templates = styled.filter(({ src }) => src.includes('{{TITLE_BLOCK}}')).map(({ file }) => file);

if (templates.length === 0) fail('no template renders a .header-title headline');

for (const { file, src } of styled) {
  if (src.includes('{{TITLE_BLOCK}}')) continue;
  fail(`${file.slice(ROOT.length + 1)} styles .header-title but no longer fills {{TITLE_BLOCK}}, so its CV renders no headline`);
}

const pdftotext = QUICK ? null : findPdftotext();

if (QUICK) {
  warn(`headline PDF check skipped under --quick (${templates.length} templates carry a headline)`);
} else if (!pdftotext) {
  // required-tools.mjs does not know pdftotext. Where the browser is required, a missing Poppler fails too.
  const skipped = `headline PDF check skipped: Poppler's pdftotext is not installed (${templates.length} templates carry a headline)`;
  if (toolRequired('browser')) fail(`${skipped} — ${REQUIRED_TOOL_ENV.browser}=1, and the image that provides the browser provides Poppler too`);
  else warn(skipped);
} else {
  const workDir = mkdtempSync(join(tmpdir(), 'callback-headline-'));
  let browser;
  try {
    const { chromium } = await import('playwright');
    try {
      browser = await chromium.launch({ headless: true });
    } catch (e) {
      toolUnavailable('browser', `headline PDF check skipped: Chromium cannot launch (${e.message.split('\n')[0]})`);
    }
    if (browser) {
      const payloadPath = join(workDir, 'payload.json');
      writeFileSync(payloadPath, JSON.stringify(PAYLOAD));
      for (const [i, file] of templates.entries()) {
        const rel = file.slice(ROOT.length + 1);
        const htmlPath = join(workDir, `cv-${i}.html`);
        const pdfPath = join(workDir, `cv-${i}.pdf`);
        try {
          execFileSync(NODE, [join(ROOT, 'engine/build-cv-html.mjs'), payloadPath, htmlPath, file], { cwd: ROOT, stdio: 'pipe' });
        } catch (e) {
          fail(`${rel}: could not be rendered with a headline (${String(e.stderr || e.message).split('\n')[0]})`);
          continue;
        }
        const html = readFileSync(htmlPath, 'utf8');
        // Also with a sans fallback: hosts without the named faces (CI) have other glyph widths.
        for (const [condition, override] of [
          ['own fonts', null],
          ['sans fallback', `body { font-family: "Liberation Sans", Arial, 'DejaVu Sans', sans-serif !important; }`],
        ]) {
          const page = await browser.newPage();
          try {
            await page.setContent(override ? html.replace('</style>', `${override}\n  </style>`) : html);
            writeFileSync(pdfPath, Buffer.from(await page.pdf({ format: 'Letter', printBackground: true })));
          } finally {
            await page.close();
          }
          let text;
          try {
            text = execFileSync(pdftotext, ['-layout', pdfPath, '-'], { encoding: 'utf8' });
          } catch (e) {
            fail(`${rel} (${condition}): pdftotext could not read the rendered PDF (${String(e.stderr || e.message).split('\n')[0]})`);
            continue;
          }
          if (headlineIntact(text)) {
            pass(`${rel} keeps the headline whole in the PDF text layer (${condition})`);
          } else {
            const line = text.split('\n').find((l) => /DATA|ANALYST|ENGINEER/i.test(l)) ?? text.slice(0, 80);
            fail(`${rel} fragments the headline in the PDF text layer (${condition}): ${JSON.stringify(line.trim())}`);
          }
        }
      }
    }
  } finally {
    await browser?.close();
    rmSync(workDir, { recursive: true, force: true });
  }
}
