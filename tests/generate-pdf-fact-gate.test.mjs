// generate-pdf.mjs runs its checks before it prints. A copy runs in a sandbox with a stubbed Chromium: a
// blocked CV gives no PDF and a non-zero exit.
import { spawnSync } from 'child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'fs';
import { join } from 'path';
import { pass, fail, rmSync, linkRepoPackage, ROOT, NODE, SANDBOX_DATA_ROOT } from './helpers.mjs';

// Under the suite's data root: output/ in the checkout is the developer's.
const outputRoot = join(SANDBOX_DATA_ROOT, 'output');
mkdirSync(outputRoot, { recursive: true });
const sandbox = realpathSync(mkdtempSync(join(outputRoot, 'fact-gate-test-')));
mkdirSync(join(sandbox, 'engine', 'lib'), { recursive: true });
mkdirSync(join(sandbox, 'web/src/lib/cv-page'), { recursive: true });
const script = join(sandbox, 'engine/generate-pdf.mjs');

// verify-cv-facts.mjs is imported lazily, so it must be copied too.
for (const file of [
  'web/src/lib/cv-page/one-row.mjs', 'engine/generate-pdf.mjs', 'engine/verify-cv-facts.mjs', 'engine/cv-lexicons.mjs', 'engine/cv-voice.mjs', 'engine/theme-style.mjs', 'engine/cv-experience-order.mjs',
  'engine/tracker-utils.mjs', 'engine/tracker-parse.mjs', 'engine/tracker-aliases.json', 'engine/pipeline-lock.mjs',
  'engine/cv-sections-core.mjs', 'engine/path-resolver.mjs',
]) copyFileSync(join(ROOT, file), join(sandbox, file));
for (const file of ['is-main-module.mjs', 'page-format.mjs', 'browser-launch.mjs', 'dir-lock.mjs', 'rename-retry.mjs', 'lock-path.mjs', 'yaml-document.mjs', 'local-today.mjs', 'cv-markdown.mjs', 'cv-section-aliases.mjs']) {
  copyFileSync(join(ROOT, 'engine', 'lib', file), join(sandbox, 'engine', 'lib', file));
}
mkdirSync(join(sandbox, 'data'), { recursive: true });
writeFileSync(join(sandbox, 'data', 'pdf-index.tsv'), '', 'utf-8');
linkRepoPackage(sandbox, 'js-yaml');

const playwrightStub = join(sandbox, 'node_modules', 'playwright');
mkdirSync(playwrightStub, { recursive: true });
writeFileSync(join(playwrightStub, 'package.json'), JSON.stringify({ name: 'playwright', type: 'module', exports: './index.js' }), 'utf-8');
writeFileSync(join(playwrightStub, 'index.js'), `
const PDF = Buffer.from(\`%PDF-1.7
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Count 1 /Kids [3 0 R] >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R >>
endobj
%%EOF\`, 'latin1');
const page = () => ({ async goto() {}, async evaluate() {}, async pdf() { return PDF; }, async close() {} });
export const chromium = {
  async launch() {
    return {
      async newContext() { return { async newPage() { return page(); }, async close() {} }; },
      async newPage() { return page(); },
      async close() {},
    };
  },
};
`, 'utf-8');

const cvDoc = (bullet) => `<!doctype html>\n<html>\n  <body>\n    <main><h1>Jordan Example</h1><p>${bullet}</p></main>\n  </body>\n</html>\n`;
writeFileSync(join(sandbox, 'cv.md'), '# Jordan Example\n\n- Led a team of 4 engineers and cut p95 latency by 30%.\n', 'utf-8');
writeFileSync(join(sandbox, 'honest.html'), cvDoc('Led a team of 4 engineers and cut p95 latency by 30%.'), 'utf-8');
writeFileSync(join(sandbox, 'inflated.html'), cvDoc('Led a team of 40 engineers and cut p95 latency by 30%.'), 'utf-8');
// The extractor cannot read Spanish counts.
writeFileSync(join(sandbox, 'spanish.html'), cvDoc('Dirigió 45 técnicos de mantenimiento en 3 obras.'), 'utf-8');
writeFileSync(join(sandbox, 'stock.html'), cvDoc('Spearheaded a team of 4 engineers and cut p95 latency by 30%.'), 'utf-8');

function run(args) {
  const result = spawnSync(NODE, [script, ...args], {
    cwd: sandbox,
    encoding: 'utf-8',
    timeout: 30_000,
    // So a developer's CALLBACK_ROOT cannot bring a different cv.md.
    env: { ...process.env, CALLBACK_ROOT: sandbox, CALLBACK_DATA_DIR: '' },
  });
  return { ...result, output: `${result.stdout || ''}${result.stderr || ''}` };
}

try {
  const singleHonest = run(['honest.html', 'single/honest.pdf']);
  const singleInflated = run(['inflated.html', 'single/inflated.pdf']);
  if (singleHonest.status === 0 && singleInflated.status !== 0
      && /Fact check failed for inflated\.html/.test(singleInflated.output)
      && !existsSync(join(sandbox, 'single', 'inflated.pdf'))) {
    pass('the honest CV is printed and the inflated one is not');
  } else {
    fail(`fact gate: honest=${singleHonest.status} inflated=${singleInflated.status}\n${singleHonest.output.trim()}\n${singleInflated.output.trim()}`);
  }

  // The warning must carry its reason.
  const spanish = run(['spanish.html', 'single/spanish.pdf']);
  if (spanish.status === 0
      && /CV fact check warning: spanish\.html/.test(spanish.output)
      && /not checked: 2 count-like claims/.test(spanish.output)
      && /45 técnicos/.test(spanish.output)) {
    pass('a warning prints what the gate could not check, not just the header');
  } else {
    fail(`coverage warning: status=${spanish.status}\n${spanish.output.trim()}`);
  }

  const stock = run(['stock.html', 'single/stock.pdf']);
  if (stock.status !== 0
      && !existsSync(join(sandbox, 'single', 'stock.pdf'))
      && /Voice check failed for stock\.html/.test(stock.output)
      && /spearheaded/.test(stock.output)) {
    pass('a stock verb the CV did not use blocks the PDF before render');
  } else {
    fail(`stock verb: status=${stock.status}\n${stock.output.trim()}`);
  }

  const singleSkipped = run(['inflated.html', 'single/inflated-skipped.pdf', '--skip-fact-check']);
  if (singleSkipped.status === 0 && existsSync(join(sandbox, 'single', 'inflated-skipped.pdf'))) {
    pass('--skip-fact-check prints without the gate');
  } else {
    fail(`--skip-fact-check: status=${singleSkipped.status}\n${singleSkipped.output.trim()}`);
  }

  const unknown = run(['honest.html', 'single/unknown.pdf', '--strict-fact-check']);
  if (unknown.status === 1 && /Unknown option "--strict-fact-check"/.test(unknown.output) && !existsSync(join(sandbox, 'single', 'unknown.pdf'))) {
    pass('an unknown option stops before the PDF');
  } else {
    fail(`unknown option: status=${unknown.status}\n${unknown.output.trim()}`);
  }

  writeFileSync(join(sandbox, 'unordered.html'), cvDoc('<span class="job-period">2015 – 2018</span><span class="job-period">2019 – 2022</span>'), 'utf-8');
  const unordered = run(['unordered.html', 'single/unordered.pdf', '--skip-fact-check']);
  if (unordered.status !== 0 && !existsSync(join(sandbox, 'single', 'unordered.pdf')) && /not in reverse-chronological order/.test(unordered.output)) {
    pass('jobs out of order block the PDF');
  } else {
    fail(`experience order: status=${unordered.status}\n${unordered.output.trim()}`);
  }

  mkdirSync(join(sandbox, 'config'), { recursive: true });
  writeFileSync(join(sandbox, 'config', 'profile.yml'), 'cv:\n  locked_sections:\n    - Education\n', 'utf-8');
  writeFileSync(join(sandbox, 'cv.md'), '# Education\n* Bachelor of Science\n\n# Work Experience\n* Software Engineer\n', 'utf-8');
  const lockedDoc = (education) => cvDoc(`<h2 class="section-title">Education</h2><p>${education}</p><h2 class="section-title">Work Experience</h2><p>Software Engineer</p>`);
  writeFileSync(join(sandbox, 'locked-kept.html'), lockedDoc('Bachelor of Science'), 'utf-8');
  writeFileSync(join(sandbox, 'locked-changed.html'), lockedDoc('B.S. altered'), 'utf-8');
  const kept = run(['locked-kept.html', 'single/locked-kept.pdf', '--skip-fact-check']);
  const changed = run(['locked-changed.html', 'single/locked-changed.pdf', '--skip-fact-check']);
  if (kept.status === 0 && existsSync(join(sandbox, 'single', 'locked-kept.pdf'))
      && changed.status !== 0 && !existsSync(join(sandbox, 'single', 'locked-changed.pdf'))
      && /Locked section 'education' was modified during tailoring/.test(changed.output)) {
    pass('a changed locked section blocks the PDF');
  } else {
    fail(`locked sections: kept=${kept.status} changed=${changed.status}\n${kept.output.trim()}\n${changed.output.trim()}`);
  }
} finally {
  rmSync(sandbox, { recursive: true, force: true });
}
