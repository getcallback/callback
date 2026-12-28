// A cv.md entry marked `visibility: hidden` or `ask` is no evidence, and a document that names one is blocked.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { verifyFacts, withheldEntries, withheldEntryClaims, visibilityId } from '../engine/verify-cv-facts.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const CV = `# Jane Doe

## Projects

### Weather Dashboard

- Built a weather dashboard in React used by 1,200 people

### Harbor Scanner
<!-- visibility: hidden -->

- Built a port scanner in Rust that cut audit time by 40%

### Pantry Jar

<!-- visibility: ask -->
- Built an IoT pantry jar on an ESP32 that tracks 3 sensors

## Skills

- React
`;

function withSources(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'cv-visibility-'));
  try {
    writeFileSync(join(dir, 'cv.md'), CV);
    writeFileSync(join(dir, 'cv-facts.json'), JSON.stringify({ allow_metrics: [], allow_facts: [], forbidden_phrases: [] }));
    return fn((target) => verifyFacts(target, {
      sourcePaths: [join(dir, 'cv.md')], configPath: join(dir, 'cv-facts.json'),
    }), dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const ul = (...items) => `<ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;
const kinds = (result) => result.unsupportedFacts.map(({ kind, value }) => `${kind}:${value}`);

test('withheldEntries finds marked entries, from the heading to the next one of the same level', () => {
  const entries = withheldEntries(CV);
  assert.deepEqual(entries.map(({ id, visibility }) => [id, visibility]), [['harbor-scanner', 'hidden'], ['pantry-jar', 'ask']]);
  const jar = entries.find((e) => e.id === 'pantry-jar');
  assert.ok(CV.slice(jar.start, jar.end).startsWith('### Pantry Jar'));
  assert.ok(!CV.slice(jar.start, jar.end).includes('## Skills'));
});

test('a marker that is not the first line under the heading does not count', () => {
  const md = '### Note\n\n- A line\n<!-- visibility: hidden -->\n';
  assert.deepEqual(withheldEntries(md), []);
});

test('a visible entry passes as before', () => {
  withSources((check) => {
    const result = check(ul('Built a weather dashboard in React used by 1,200 people'));
    assert.equal(result.verdict, 'pass', JSON.stringify(result));
    assert.deepEqual(result.withheld.map(({ id, visibility }) => [id, visibility]), [['harbor-scanner', 'hidden'], ['pantry-jar', 'ask']]);
  });
});

test('a hidden entry is no evidence, and naming it blocks', () => {
  withSources((check) => {
    const named = check(ul('Harbor Scanner: a security tool'));
    assert.equal(named.verdict, 'block');
    assert.ok(kinds(named).includes('hidden:Harbor Scanner'));
    const metric = check(ul('Cut audit time by 40%'));
    assert.equal(metric.verdict, 'block');
    assert.ok(metric.invented.includes('40%'));
  });
});

test('an ask-first entry blocks until the person takes the note out', () => {
  withSources((check, dir) => {
    const target = ul('Pantry Jar: built an IoT pantry jar on an ESP32 that tracks 3 sensors');
    const blocked = check(target);
    assert.equal(blocked.verdict, 'block');
    assert.ok(kinds(blocked).includes('ask-first:Pantry Jar'));
    writeFileSync(join(dir, 'cv.md'), CV.replace('<!-- visibility: ask -->\n', ''));
    const open = check(target);
    assert.deepEqual([open.unsupportedFacts.filter(({ kind }) => kind === 'ask-first'), open.invented], [[], []]);
  });
});

test('a name inside a longer word is not a match', () => {
  withSources((check) => {
    const result = check(ul('Built a weather dashboard in React used by 1,200 people for Harbor Scanners Inc'));
    assert.equal(result.unsupportedFacts.some(({ kind }) => kind === 'hidden'), false);
  });
});

test('the marker may sit directly under the heading or after blank lines', () => {
  assert.deepEqual(withheldEntries('### A\n<!-- visibility: hidden -->\n- x\n').map((e) => e.id), ['a']);
  assert.deepEqual(withheldEntries('### A\n\n\n<!-- visibility: ask -->\n- x\n').map((e) => e.id), ['a']);
});

test('a closing # run needs a space before it, so "C#" keeps its name', () => {
  assert.deepEqual(withheldEntries('### C#\n<!-- visibility: hidden -->\n').map((e) => [e.id, e.title]), [['c', 'C#']]);
  assert.deepEqual(withheldEntries('### Closed heading ##\n<!-- visibility: hidden -->\n').map((e) => e.title), ['Closed heading']);
  withSources((check) => {
    const md = '### C#\n<!-- visibility: hidden -->\n- A C# tool\n';
    assert.equal(withheldEntryClaims(ul('Wrote C code daily'), withheldEntries(md)).length, 0);
    assert.equal(withheldEntryClaims(ul('Built it in C#'), withheldEntries(md)).length, 1);
    assert.ok(check);
  });
});

test('a # line inside a fenced code block is not a heading', () => {
  const md = '### Notes\n\n```sh\n# setup\n<!-- visibility: hidden -->\n```\n- Visible text\n';
  assert.deepEqual(withheldEntries(md), []);
  const tilde = '~~~\n## Fake\n~~~\n## Real\n<!-- visibility: ask -->\n';
  assert.deepEqual(withheldEntries(tilde).map((e) => e.id), ['real']);
});

test('a fence inside an HTML comment does not hide the headings after it', () => {
  const md = '<!-- old notes ``` -->\n### Harbor Scanner\n<!-- visibility: hidden -->\n- x\n<!--\n```\n-->\n### Pantry Jar\n<!-- visibility: ask -->\n';
  assert.deepEqual(withheldEntries(md).map((e) => e.id), ['harbor-scanner', 'pantry-jar']);
  assert.deepEqual(withheldEntries('<!--\n### Ghost\n-->\n<!-- visibility: hidden -->\n'), []);
});

test('names match after the PDF punctuation fold, and an employer heading matches by its employer', () => {
  const entries = withheldEntries('## Experience\n### Harbor\u2013Scanner\n<!-- visibility: hidden -->\n### TechFin Corp -- Austin, TX\n<!-- visibility: hidden -->\n### Python - Data tool\n<!-- visibility: hidden -->\n');
  const kindsOf = (text) => withheldEntryClaims(ul(text), entries).map((c) => c.id);
  assert.deepEqual(kindsOf('Built Harbor-Scanner'), ['harbor-scanner']);
  assert.deepEqual(kindsOf('Engineer at TechFin Corp'), ['techfin-corp-austin-tx']);
  // A single hyphen is not a separator.
  assert.deepEqual(kindsOf('Five years of Python'), []);
});

test('only an employment entry matches by its employer; a project matches by its whole title', () => {
  const md = [
    '## Experiência Profissional',
    '### TechFin Corp -- Austin, TX',
    '<!-- visibility: hidden -->',
    '- Built the ledger',
    '## Projects',
    '### Python -- Data tool',
    '<!-- visibility: hidden -->',
    '- Built a data tool',
    '### Gamma \u2014 Side project',
    '<!-- visibility: ask -->',
    '## Skills',
    '- Python',
    '',
  ].join('\n');
  const entries = withheldEntries(md);
  assert.deepEqual(entries.map((e) => [e.id, e.employment]), [['techfin-corp-austin-tx', true], ['python-data-tool', false], ['gamma-side-project', false]]);
  const idsOf = (text) => withheldEntryClaims(ul(text), entries).map((c) => c.id);
  assert.deepEqual(idsOf('Engineer at TechFin Corp'), ['techfin-corp-austin-tx']);
  assert.deepEqual(idsOf('Python'), []);
  assert.deepEqual(idsOf('Built Python -- Data tool'), ['python-data-tool']);
  assert.deepEqual(idsOf('Gamma'), []);
  withSources((check, dir) => {
    writeFileSync(join(dir, 'cv.md'), md);
    assert.equal(check(ul('Python')).verdict, 'pass');
    assert.ok(kinds(check(ul('Engineer at TechFin Corp'))).includes('hidden:TechFin Corp -- Austin, TX'));
  });
});

test('a fence whose info string holds <!-- neither hides nor reveals the entries around it', () => {
  const reveal = '```html <!--\nexample\n```\n### Harbor Scanner\n<!-- visibility: hidden -->\n- Cut audit time by 40%\n';
  assert.deepEqual(withheldEntries(reveal).map((e) => e.id), ['harbor-scanner']);
  withSources((check, dir) => {
    writeFileSync(join(dir, 'cv.md'), reveal);
    assert.equal(check(ul('Cut audit time by 40%')).verdict, 'block');
  });
  const hide = '### Pantry Jar\n<!-- visibility: ask -->\n~~~ <!-- sketch\nx\n~~~\n- A jar\n### Weather Dashboard\n- Built a weather dashboard\n';
  const [jar] = withheldEntries(hide);
  assert.equal(jar.id, 'pantry-jar');
  assert.equal(jar.end, hide.indexOf('### Weather Dashboard'));
  const inComment = '<!--\n```html <!--\n-->\n### Ghost Fence\n<!-- visibility: hidden -->\n';
  assert.deepEqual(withheldEntries(inComment).map((e) => e.id), ['ghost-fence']);
});

test('a <!-- inside an inline code span opens no comment', () => {
  const md = 'Write `<!--` to start a note.\n\n### Harbor Scanner\n<!-- visibility: hidden -->\n- Cut audit time by 40%\n';
  assert.deepEqual(withheldEntries(md).map((e) => e.id), ['harbor-scanner']);
  const multi = 'A span `<!--\nstill code` ends here.\n\n### Pantry Jar\n<!-- visibility: ask -->\n';
  assert.deepEqual(withheldEntries(multi).map((e) => e.id), ['pantry-jar']);
  const double = 'Use ``a `<!--` b`` here.\n### Pantry Jar\n<!-- visibility: ask -->\n';
  assert.deepEqual(withheldEntries(double).map((e) => e.id), ['pantry-jar']);
  withSources((check, dir) => {
    writeFileSync(join(dir, 'cv.md'), md);
    assert.equal(check(ul('Cut audit time by 40%')).verdict, 'block');
  });
  assert.deepEqual(withheldEntries('A lone ` then <!--\n### Ghost\n-->\n<!-- visibility: hidden -->\n'), []);
});

test('a heading written as a link, or with an attribute block, is matched by what a document shows', () => {
  const md = '### [Harbor Scanner](https://example.invalid/harbor)\n<!-- visibility: hidden -->\n### Pantry Jar {#jar .project}\n<!-- visibility: hidden -->\n## Experience\n### [TechFin Corp](https://example.invalid) -- Austin, TX\n<!-- visibility: hidden -->\n';
  const entries = withheldEntries(md);
  const idsOf = (text) => withheldEntryClaims(ul(text), entries).map((c) => c.id);
  assert.deepEqual(idsOf('Built Harbor Scanner'), [entries[0].id]);
  assert.deepEqual(idsOf('Built the Pantry Jar'), [entries[1].id]);
  assert.deepEqual(idsOf('Engineer at TechFin Corp'), [entries[2].id]);
  assert.deepEqual(idsOf('Read example.invalid'), []);
  assert.equal(entries[0].title, '[Harbor Scanner](https://example.invalid/harbor)');
  assert.equal(entries[1].id, visibilityId('Pantry Jar {#jar .project}'));
  withSources((check, dir) => {
    writeFileSync(join(dir, 'cv.md'), md);
    assert.ok(kinds(check(ul('Built Harbor Scanner'))).includes('hidden:[Harbor Scanner](https://example.invalid/harbor)'));
  });
});

test('a heading written as a reference link is matched by its text', () => {
  const md = '### [Harbor Scanner][hs]\n<!-- visibility: hidden -->\n\n- Built a port scanner\n\n[hs]: https://example.invalid/harbor\n';
  const entries = withheldEntries(md);
  assert.deepEqual(withheldEntryClaims(ul('Built Harbor Scanner'), entries).map((c) => c.id), [entries[0].id]);
  withSources((check, dir) => {
    writeFileSync(join(dir, 'cv.md'), md);
    assert.equal(check(ul('Built Harbor Scanner')).verdict, 'block');
  });
});

test('a backtick line with a backtick in its info string is not a fence', () => {
  const md = '```example`text\n### Harbor Scanner\n<!-- visibility: hidden -->\n- Cut audit time by 40%\n';
  assert.deepEqual(withheldEntries(md).map((e) => e.id), ['harbor-scanner']);
  withSources((check, dir) => {
    writeFileSync(join(dir, 'cv.md'), md);
    assert.equal(check(ul('Cut audit time by 40%')).verdict, 'block');
  });
  assert.deepEqual(withheldEntries('~~~ a`b\n### Ghost\n<!-- visibility: hidden -->\n~~~\n'), []);
  assert.deepEqual(withheldEntries('```js\n### Ghost\n<!-- visibility: hidden -->\n```\n'), []);
});

test('a heading written as a code span is matched by its contents', () => {
  const md = '### `Harbor Scanner`\n<!-- visibility: hidden -->\n### ``Pantry `Jar` ``\n<!-- visibility: ask -->\n### A ` lone tick\n<!-- visibility: hidden -->\n';
  const entries = withheldEntries(md);
  const idsOf = (text) => withheldEntryClaims(ul(text), entries).map((c) => c.id);
  assert.deepEqual(idsOf('Built Harbor Scanner'), [entries[0].id]);
  assert.deepEqual(idsOf('Built Pantry `Jar`'), [entries[1].id]);
  assert.deepEqual(idsOf('A ` lone tick'), [entries[2].id]);
  assert.deepEqual(idsOf('Built Harbor'), []);
  assert.equal(entries[0].title, '`Harbor Scanner`');
});

test('a code span keeps a space on one side only, as CommonMark shows it', () => {
  const md = '### `Harbor `Scanner\n<!-- visibility: hidden -->\n### `` Pantry Jar ``\n<!-- visibility: hidden -->\n';
  const entries = withheldEntries(md);
  const idsOf = (text) => withheldEntryClaims(ul(text), entries).map((c) => c.id);
  assert.deepEqual(idsOf('Built Harbor Scanner'), [entries[0].id]);
  assert.deepEqual(idsOf('Built HarborScanner'), []);
  assert.deepEqual(idsOf('Built Pantry Jar'), [entries[1].id]);
});

test('non-Latin and symbol-only headings get a usable id', () => {
  assert.equal(visibilityId('项目'), '项目');
  assert.equal(visibilityId('Café Ölund'), 'cafe-olund');
  assert.match(visibilityId('★★★'), /^entry-[0-9a-f]{8}$/);
  assert.equal(visibilityId('★★★'), visibilityId('★★★'));
  withSources((check, dir) => {
    writeFileSync(join(dir, 'cv.md'), '### 项目\n<!-- visibility: ask -->\n- 一个项目\n');
    assert.deepEqual(kinds(check(ul('项目'))), ['ask-first:项目']);
  });
});

test('visibilityId slugs a heading', () => {
  assert.equal(visibilityId('The Self-Aware Jar'), 'the-self-aware-jar');
  assert.equal(visibilityId('Café Ölund'), 'cafe-olund');
});

test('the command says what to do with an ask-first entry, and refuses the option that is gone', () => {
  withSources((_, dir) => {
    const target = join(dir, 'cv.html');
    writeFileSync(target, ul('Pantry Jar: built an IoT pantry jar on an ESP32 that tracks 3 sensors'));
    const args = [join(ROOT, 'engine/verify-cv-facts.mjs'), target, '--source', join(dir, 'cv.md'), '--config', join(dir, 'cv-facts.json')];
    const blocked = spawnSync(process.execPath, args, { encoding: 'utf-8' });
    assert.equal(blocked.status, 1);
    assert.match(blocked.stderr, /stays out until the person takes the note out of cv\.md/);
    const gone = spawnSync(process.execPath, [...args, '--allow-ask=pantry-jar'], { encoding: 'utf-8' });
    assert.equal(gone.status, 1);
    assert.match(gone.stderr, /unknown option: --allow-ask/);
  });
});
