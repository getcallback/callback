// The _EMPTY fallbacks of the certifications and awards partials keep the columns aligned.
// It runs the real builder, because the fault can sit between the partial and the builder.
import { mkdtempSync, writeFileSync, readFileSync, rmSync, cpSync, existsSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { pass, fail, run, NODE, ROOT, lastRunFailure } from './helpers.mjs';

console.log('\nbuild-cv-html.mjs — partial _EMPTY fallbacks render for mixed rows');

const PAYLOAD = {
  lang: 'en',
  page_format: 'letter',
  candidate: { name: 'Mixed Rows', email: 'mixed@example.com' },
  summary: 'Summary.',
  competencies: ['Competency'],
  experience: [{ company: 'Corp', role: 'Engineer', dates: '2024 - Present', bullets: ['Did a thing'] }],
  certifications: [
    { title: 'Cert both', org: 'Issuer', year: '2024' },
    { title: 'Cert no org', year: '2023' },
    { title: 'Cert no year', org: 'Issuer' },
    { title: 'Cert neither' },
  ],
  awards: [
    { title: 'Award both', org: 'Body', year: '2022' },
    { title: 'Award no org', year: '2021' },
    { title: 'Award no year', org: 'Body' },
  ],
  skills: [
    { category: 'Languages', items: ['JavaScript'] },
    { items: ['Uncategorized skill'] },
  ],
};

const EXPECTED = {
  cert: [
    ['Cert both', '<span class="cert-org">Issuer</span>', '<span class="cert-year">2024</span>'],
    ['Cert no org', '<span class="cert-org"></span>', '<span class="cert-year">2023</span>'],
    ['Cert no year', '<span class="cert-org">Issuer</span>', '<span class="cert-year"></span>'],
    ['Cert neither', '<span class="cert-org"></span>', '<span class="cert-year"></span>'],
  ],
  award: [
    ['Award both', '<span class="award-org">Body</span>', '<span class="award-year">2022</span>'],
    ['Award no org', '<span class="award-org"></span>', '<span class="award-year">2021</span>'],
    ['Award no year', '<span class="award-org">Body</span>', '<span class="award-year"></span>'],
  ],
};

const dir = mkdtempSync(join(tmpdir(), 'cv-2486-'));

function build(label, templateArg) {
  const input = join(dir, 'mixed.json');
  const output = join(dir, `${label}.html`);
  writeFileSync(input, JSON.stringify(PAYLOAD));

  const args = [join(ROOT, 'engine/build-cv-html.mjs'), input, output];
  if (templateArg) args.push(templateArg);

  if (run(NODE, args) === null) {
    const f = lastRunFailure();
    fail(`${label}: build-cv-html.mjs crashed (exit ${f?.status}) - ${(f?.stderr || '').trim().split('\n').pop()}`);
    return null;
  }
  if (!existsSync(output)) {
    fail(`${label}: build-cv-html.mjs exited 0 but wrote no output file`);
    return null;
  }
  return readFileSync(output, 'utf-8');
}

function checkRows(label, html) {
  for (const [kind, rows] of Object.entries(EXPECTED)) {
    const found = [...html.matchAll(new RegExp(`<div class="${kind}-item">([\\s\\S]*?)</div>`, 'g'))]
      .map(m => m[1].replace(/\s+/g, ' ').trim());

    if (found.length !== rows.length) {
      fail(`${label} ${kind}: expected ${rows.length} rows, found ${found.length}`);
      continue;
    }

    rows.forEach(([title, org, year], i) => {
      const row = found[i];
      const expected = `<span class="${kind}-title">${title}</span> ${org} ${year}`;
      if (row === expected) pass(`${label} ${kind}: ${title} renders both cells`);
      else fail(`${label} ${kind}: ${title} - expected \`${expected}\`, got \`${row}\``);
    });

    const counts = new Set(found.map(row => (row.match(/<span/g) || []).length));
    if (counts.size === 1) pass(`${label} ${kind}: every row has the same cell count (${[...counts][0]})`);
    else fail(`${label} ${kind}: rows have differing cell counts (${[...counts].sort().join(', ')}) - columns misalign`);
  }
}

// The builder also accepts the ORG_BLOCK_EMPTY spelling.
function blockSuffixedTemplate() {
  const packDir = join(dir, 'pack');
  cpSync(join(ROOT, 'templates'), packDir, { recursive: true });

  for (const [section, prefix] of [['certifications', 'cert'], ['awards', 'award']]) {
    const file = join(packDir, 'sections', `${section}.html`);
    const renamed = readFileSync(file, 'utf-8')
      .replaceAll('ORG_EMPTY', 'ORG_BLOCK_EMPTY')
      .replaceAll('YEAR_EMPTY', 'YEAR_BLOCK_EMPTY');
    for (const [field, cell] of [['ORG', 'org'], ['YEAR', 'year']]) {
      if (!renamed.includes(`<!--${field}_BLOCK_EMPTY--><span class="${prefix}-${cell}">`)) {
        fail(`${section}.html no longer defines the ${field}_EMPTY fallback this fixture renames`);
      }
    }
    writeFileSync(file, renamed);
  }

  return join(packDir, 'cv-template.html');
}

try {
  const shipped = build('shipped', null);
  if (shipped) {
    checkRows('shipped:', shipped);

    // CATEGORY_BLOCK has no _EMPTY sibling.
    const skillRows = [...shipped.matchAll(/<div class="skill-item">([\s\S]*?)<\/div>/g)]
      .map(m => m[1].replace(/\s+/g, ' ').trim());
    const labelled = '<span class="skill-category">Languages: </span>JavaScript';
    if (skillRows[0] === labelled) pass('skills: a category renders its label');
    else fail(`skills: expected \`${labelled}\`, got \`${skillRows[0]}\``);
    if (skillRows[1] === 'Uncategorized skill') pass('skills: no category renders no label');
    else fail(`skills: expected a bare row, got \`${skillRows[1]}\``);
  }

  const suffixed = build('block-suffixed', blockSuffixedTemplate());
  if (suffixed) checkRows('_BLOCK_EMPTY:', suffixed);
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
}
