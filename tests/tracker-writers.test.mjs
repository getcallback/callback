// Who may write data/applications.md. merge-tracker.mjs adds a row and set-status.mjs changes one: anything else goes through them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers.mjs';

// agent/backup.mjs puts a whole copy back when the person asks for it. It names no single file, so this test does not see it.
const MAY_WRITE = {
  'engine/merge-tracker.mjs': 'adds a row',
  'engine/set-status.mjs': 'changes a row',
  'engine/sync-pdf-flags.mjs': 'says which rows have a PDF',
  'engine/tracker-utils.mjs': 'the write under the lock, for the scripts above',
  'agent/first-meeting.mjs': 'the empty table, when there is none yet',
  'agent/demo.mjs': 'made-up rows, in a new folder',
};

const IS_TRACKER = /applications\.md|resolveTrackerPath|canonicalizeTrackerPath|tracker_?(?:path|file)|apps_?(?:file|path)|applications_?(?:file|path)/i;
/** Another file, found from where the tracker is. */
const BESIDE = /\b(?:statusLogPath|resolvePdfIndexPath|resolveWorkspaceRoot|dirname)\((?:[^()\n]|\([^()\n]*\))*\)/g;
const WRITES = /\b(?:\w*(?:write|append|rename|copy)\w*|saveOwn|putNew|put|cp|cpSync|openTrackerTransaction)\s*\(/gi;

/** The first two arguments of the call that opens just before `at`: a write names its file in one of them. */
function named(code, at) {
  let depth = 1, commas = 0, end = at;
  for (; end < code.length; end += 1) {
    const c = code[end];
    if ('([{'.includes(c)) depth += 1;
    else if (')]}'.includes(c)) depth -= 1;
    else if (c === ',' && depth === 1) commas += 1;
    if (!depth || commas === 2 || c === ';') break;
  }
  return code.slice(at, end);
}

/** The lines of a file that write the tracker, by its name or by a name the file gave to its path. */
function writesIn(text) {
  const code = text.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, (comment) => comment.replace(/[^\n]/g, ' ')).replace(BESIDE, 'beside');
  const own = [...code.matchAll(/\b(?:const|let|var)\s+(\w+)\s*=([^;\n]*)/g)].filter(([, , value]) => /applications\.md|resolveTrackerPath|canonicalizeTrackerPath/.test(value)).map(([, name]) => name);
  const tracker = new RegExp([IS_TRACKER.source, ...own.map((name) => `\\b${name}\\b`)].join('|'), 'i');
  return [...code.matchAll(WRITES)].filter((call) => !/function\s+$/.test(code.slice(0, call.index)) && tracker.test(named(code, call.index + call[0].length)))
    .map((call) => code.slice(0, call.index).split('\n').length);
}

test('a write to the tracker is seen, however it is written here', () => {
  for (const line of [
    "writeWhole(path.join(root, 'data', 'applications.md'), text);",
    'atomicWrite(resolveTrackerPath(root), text);',
    "const list = path.join(root, 'data/applications.md');\nwriteFileSync(list, text);",
    "const FILE = (root) => path.join(root, 'data', 'applications.md');\nasOneStep(FILE(root), () => writeWhole(FILE(root), text));",
    'fs.appendFileSync(trackerPath, row);', 'writeFileAtomic(APPS_FILE, text);', "saveOwn(inRoot('data/applications.md'), text);",
    'renameSyncWithRetry(temp, appsFile);', "await fs.promises.writeFile(\n  join(root, 'data', 'applications.md'),\n  text,\n);", 'await openTrackerTransaction(file.applicationsPath);',
  ]) assert.equal(writesIn(line).length, 1, line);
  for (const line of ["readFileSync(resolveTrackerPath(root), 'utf8');", "writeWhole(file, JSON.stringify(x)); // not data/applications.md", '/** writeWhole(appsFile, text) */', "const list = path.join(root, 'data/applications.md');\nwriteFileSync(other, text, list);", 'appendLedgerRows(statusLogPath(trackerPath), row);']) assert.deepEqual(writesIn(line), [], line);
});

test('only these scripts write data/applications.md', () => {
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'agent', 'engine', 'web/src', 'setup.mjs'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter((file) => /\.[cm]?[jt]sx?$/.test(file));
  assert.ok(files.length > 300, `only ${files.length} files found`);
  const found = files.flatMap((file) => {
    let text;
    try { text = readFileSync(join(ROOT, file), 'utf8'); } catch { return []; } // deleted, not yet committed
    const lines = writesIn(text);
    return lines.length ? [[file, lines]] : [];
  });
  assert.deepEqual(found.filter(([file]) => !MAY_WRITE[file]).map(([file, lines]) => `${file}:${lines}`), [], 'add a row with engine/merge-tracker.mjs, change one with engine/set-status.mjs');
  assert.deepEqual(Object.keys(MAY_WRITE).filter((file) => !found.some(([name]) => name === file)), [], 'these no longer write it, so take them off the list');
});
