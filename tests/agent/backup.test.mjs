import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { backupFolder, compareCopy, copies, isCopyDue, lastCopy, nextFolder, restoreCopy, saveCopy, weeklyCopies, weeklyCopy } from '../../agent/backup.mjs';
import { look } from '../../agent/follows.mjs';

const temp = () => mkdtempSync(path.join(tmpdir(), 'callback-copy-'));
const put = (root, files) => { for (const [file, text] of Object.entries(files)) { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), text); } };
const read = (root, file) => readFileSync(path.join(root, file), 'utf8');

test('the copy goes to a folder they can find', () => {
  assert.equal(backupFolder({}, '/home/tara'), path.resolve('/home/tara/Callback backup'));
  assert.equal(backupFolder({ CALLBACK_BACKUP_DIR: '/disk/copy/' }, '/home/tara'), path.resolve('/disk/copy'));
  assert.deepEqual(copies({ base: path.join(temp(), 'copy'), root: temp() }), []);
});

test('a copy comes back whole into an empty folder, and unfinished work does not start again', async () => {
  const [root, base, empty] = [temp(), path.join(temp(), 'copy'), temp()];
  put(root, { 'cv.md': '# CV -- Tara Quill', 'config/profile.yml': 'candidate: {}', 'data/Connections.csv': 'Asha', 'reports/001-a.md': 'one', 'data/work/cv--a.json': '{"status":"done"}', 'data/work/cv--b.json': '{"status":"running"}', 'data/work/worker.pid': '1', 'data/cache/x': 'x' });
  const { at } = await saveCopy({}, { base, root });
  assert.deepEqual(copies({ base, root: empty }).map((copy) => [copy.folder, copy.at, copy.missed, copy.mine]), [[base, at, 0, false]]);
  assert.deepEqual(restoreCopy({ from: base }, { base, root: empty }), { back: 5, kept: 0 });
  assert.deepEqual(['cv.md', 'data/Connections.csv', 'reports/001-a.md', 'data/work/cv--a.json', 'data/work/cv--b.json', 'data/work/worker.pid', 'data/cache/x'].map((file) => existsSync(path.join(empty, file))), [true, true, true, true, false, false, false]);
  assert.equal(nextFolder({ base, root: empty }), base, 'what came back whole goes on in the same copy');
  assert.throws(() => restoreCopy({ from: root }, { base, root: empty }), /could not find that copy/);
});

test('a disk that is not connected is said, and not that there is no room', async () => {
  const [root, disk] = [temp(), path.join(temp(), 'disk')];
  put(root, { 'cv.md': '# CV -- Tara Quill' });
  await assert.rejects(saveCopy({}, { base: path.join(disk, 'copy'), root }), { message: `I saved nothing, because the folder ${disk} is not there. If it is on another disk, connect that, then try again.` });
  assert.equal(existsSync(disk), false);
});

test('a file that this account may not read is named with what to look at, and the rest is copied', { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'there everything can be read' }, async () => {
  const [root, base] = [temp(), path.join(temp(), 'copy')];
  put(root, { 'cv.md': '# CV -- Tara Quill', 'output/cv.pdf': 'pdf' });
  chmodSync(path.join(root, 'output/cv.pdf'), 0o000);
  await assert.rejects(saveCopy({}, { base, root }), { message: 'I copied everything except output/cv.pdf. Check that your account may read and write there, then try again.' });
  assert.equal(read(base, 'cv.md'), '# CV -- Tara Quill');
});

test('what is here is never written over unless they ask for it', async () => {
  const [root, base] = [temp(), path.join(temp(), 'copy')];
  put(root, { 'cv.md': 'old', 'data/a.json': 'a' });
  await saveCopy({}, { base, root });
  put(root, { 'cv.md': 'new' });
  rmSync(path.join(root, 'data/a.json'));
  assert.deepEqual(compareCopy(base, root), { missing: [path.join('data', 'a.json')], changed: ['cv.md'] });
  assert.deepEqual([restoreCopy({ from: base }, { base, root }), read(root, 'cv.md'), read(root, 'data/a.json')], [{ back: 1, kept: 1 }, 'new', 'a']);
  assert.deepEqual([restoreCopy({ from: base, replace: true }, { base, root }), read(root, 'cv.md')], [{ back: 1, kept: 0 }, 'old']);
});

test('a copy keeps what was deleted here until they ask for a fresh one, which leaves their own files in the folder alone', async () => {
  const [root, base] = [temp(), path.join(temp(), 'copy')];
  put(root, { 'cv.md': 'cv', 'data/Connections.csv': 'Asha' });
  await saveCopy({}, { base, root });
  put(base, { 'my own note.txt': 'mine' });
  rmSync(path.join(root, 'data/Connections.csv'));
  await saveCopy({}, { base, root });
  assert.ok(existsSync(path.join(base, 'data/Connections.csv')));
  await saveCopy({ fresh: true }, { base, root });
  assert.deepEqual(['data/Connections.csv', 'cv.md', 'my own note.txt'].map((file) => existsSync(path.join(base, file))), [false, true, true]);
});

test('a copy made somewhere else is never written over: the new one goes beside it, and both can come back', async () => {
  const [old, fresh, base] = [temp(), temp(), path.join(temp(), 'copy')];
  put(old, { 'cv.md': 'years of work', 'reports/001-a.md': 'one' });
  await saveCopy({}, { base, root: old });
  const dated = `${base} ${new Date().toLocaleDateString('en-CA')}`;

  put(fresh, { 'cv.md': 'set up again' });
  assert.equal(nextFolder({ base, root: fresh }), dated);
  await saveCopy({ fresh: true }, { base, root: fresh });
  await saveCopy({}, { base, root: fresh });
  assert.deepEqual([read(base, 'cv.md'), read(base, 'reports/001-a.md'), read(dated, 'cv.md')], ['years of work', 'one', 'set up again']);
  assert.deepEqual(copies({ base, root: fresh }).map((copy) => [copy.folder, copy.mine]), [[dated, true], [base, false]]);

  // Bringing back only what is missing leaves the old CV in the old copy alone, so that copy still cannot be written over.
  assert.deepEqual(restoreCopy({ from: base }, { base, root: fresh }), { back: 1, kept: 1 });
  await saveCopy({}, { base, root: fresh });
  assert.equal(read(base, 'cv.md'), 'years of work');

  // The first computer went on and saved again: its newer copy is not the one that was brought back here.
  const third = temp();
  restoreCopy({ from: base }, { base, root: third });
  put(old, { 'cv.md': 'newer work' });
  await saveCopy({}, { base, root: old });
  await saveCopy({}, { base, root: third });
  assert.deepEqual([read(base, 'cv.md'), read(`${dated} 2`, 'cv.md')], ['newer work', 'years of work']);

  // A dated folder is found on its own too, when it is the only one they put on a new computer.
  rmSync(base, { recursive: true });
  assert.deepEqual(copies({ base, root: temp() }).map((copy) => copy.folder), [`${dated} 2`, dated]);
});

test('the same folder is used again when the copy in it has nothing of its own', async () => {
  const [root, base] = [temp(), path.join(temp(), 'copy')];
  put(root, { 'cv.md': 'cv' });
  await saveCopy({}, { base, root });
  rmSync(path.join(root, 'data'), { recursive: true });
  assert.equal(nextFolder({ base, root }), base);
});

test('a copy that failed says so', async () => {
  const root = temp();
  put(root, { 'cv.md': 'cv' });
  await assert.rejects(saveCopy({}, { base: path.join(root, 'inside'), root }), /could not save the copy/);
});

test('a folder that is copied to the internet is refused with the reason, and with a folder to choose', async (t) => {
  const [root, home] = [temp(), temp()];
  const name = process.platform === 'win32' ? 'USERPROFILE' : 'HOME';
  const before = process.env[name];
  t.after(() => { process.env[name] = before; });
  process.env[name] = home;
  mkdirSync(path.join(home, 'Dropbox'));
  put(root, { 'cv.md': 'cv', 'data/Connections.csv': 'Asha' });
  const base = path.join(home, 'Dropbox', 'copy');
  await assert.rejects(saveCopy({}, { base, root }), ({ message }) => /is copied to the internet/.test(message) && message.includes(path.join(home, 'Callback backup')) && !/room/.test(message));
  assert.equal(existsSync(base), false);
});

test('a copy that missed a file is not the last copy they made', (t) => {
  const [root, base, at] = [temp(), path.join(temp(), 'copy'), '2026-12-24T10:00:00.000Z'];
  const before = process.env.CALLBACK_BACKUP_DIR;
  t.after(() => { if (before === undefined) delete process.env.CALLBACK_BACKUP_DIR; else process.env.CALLBACK_BACKUP_DIR = before; });
  process.env.CALLBACK_BACKUP_DIR = base;
  put(root, { 'data/cache/last-copy.txt': at });
  assert.equal(lastCopy(root), at, 'it is on a disk that is not here now');
  const made = (failed) => { put(base, { '.callback-backup.json': JSON.stringify({ lastRun: at, found: 2, failed }) }); return lastCopy(root); };
  assert.deepEqual([made(1), made(0)], [null, at]);
});

test('work that ended differently is not a changed file, and a damaged one does not stop the rest coming back', () => {
  const [base, root] = [path.join(temp(), 'copy'), temp()];
  put(base, { '.callback-backup.json': '{"lastRun":"2026-12-24T10:00:00.000Z"}', 'cv.md': '# CV -- Tara Quill', 'data/work/find--all.json': '{"status":"done","step":"a"}', 'data/work/cv--a.json': '' });
  put(root, { 'data/work/find--all.json': '{"status":"done","step":"b"}' });
  assert.deepEqual(compareCopy(base, root), { missing: ['cv.md'], changed: [] });
  assert.equal(restoreCopy({ from: base }, { base, root }).back, 1);
  assert.equal(read(base, 'data/work/cv--a.json'), '', 'the copy itself is left as it was');
});

/** A folder of somebody whose first meeting was long ago, with a place for the copies. */
function weekly(t) {
  const [root, disk] = [temp(), temp()];
  const [base, before] = [path.join(disk, 'copy'), process.env.CALLBACK_BACKUP_DIR];
  t.after(() => { if (before === undefined) delete process.env.CALLBACK_BACKUP_DIR; else process.env.CALLBACK_BACKUP_DIR = before; });
  process.env.CALLBACK_BACKUP_DIR = base;
  put(root, { 'cv.md': 'cv', 'data/first-meeting.json': '{"at":"2026-01-01T10:00:00.000Z"}' });
  const state = path.join(root, 'data/cache/weekly-copies.json');
  /** As if the newest weekly copy was made that many days ago, before anything here changed. */
  const age = (days) => {
    const noted = JSON.parse(readFileSync(state, 'utf8'));
    noted.made = noted.made.map((copy) => { // the engine wrote the time into the copy itself
      const at = new Date(Date.parse(copy.at) - days * 86_400_000).toISOString();
      put(copy.folder, { '.callback-backup.json': JSON.stringify({ lastRun: at, found: 2, failed: 0 }) });
      return { ...copy, at };
    });
    writeFileSync(state, JSON.stringify(noted));
  };
  return { root, disk, base, age, day: (n) => new Date(2027, 0, n, 9), folders: () => (existsSync(`${base} weekly`) ? readdirSync(`${base} weekly`).sort() : []) };
}

test('each week I make a copy by myself, only when there is something new, and the newest four stay', async (t) => {
  const { root, base, age, day, folders } = weekly(t);
  await saveCopy({}, { base, root });
  assert.deepEqual([isCopyDue(root), await look(root, { start: () => {} })], [false, []], 'theirs is new');
  put(root, { 'data/cache/last-copy.txt': '2026-01-01T10:00:00.000Z' });
  assert.deepEqual(await look(root, { start: () => {}, now: day(1) }), ['copy all']);
  assert.deepEqual([folders(), read(`${base} weekly/2027-01-01`, 'cv.md')], [['2027-01-01'], 'cv']);
  assert.equal(isCopyDue(root), false);

  age(8);
  for (const file of ['cv.md', 'data/first-meeting.json']) utimesSync(path.join(root, file), new Date(2026, 0, 1), new Date(2026, 0, 1));
  assert.deepEqual([isCopyDue(root), await weeklyCopy(root, day(8)), folders().length], [true, null, 1], 'nothing is new');
  for (const n of [8, 15, 22, 29]) {
    put(root, { 'cv.md': `cv ${n}` });
    assert.ok(await weeklyCopy(root, day(n)));
    age(8);
  }
  assert.deepEqual(folders(), ['2027-01-08', '2027-01-15', '2027-01-22', '2027-01-29']);
  assert.equal(read(base, 'cv.md'), 'cv', 'theirs is left alone');
  assert.deepEqual(copies({ base, root }).map((copy) => Boolean(copy.weekly)).filter(Boolean).length, 4);
});

test('a weekly copy can be brought back, and the button still never writes over it', async (t) => {
  const { root, base, day } = weekly(t);
  const week = await weeklyCopy(root, day(1));
  put(root, { 'cv.md': 'new' });
  assert.deepEqual([restoreCopy({ from: week, replace: true }, { base, root }), read(root, 'cv.md')], [{ back: 1, kept: 0 }, 'cv']);
  assert.equal(nextFolder({ base, root }), base);
  put(root, { 'data/a.json': 'a' });
  await saveCopy({}, { base, root });
  assert.deepEqual([existsSync(path.join(week, 'data/a.json')), existsSync(path.join(base, 'data/a.json'))], [false, true]);
  rmSync(path.join(root, 'cv.md'));
  await saveCopy({ fresh: true }, { base, root });
  assert.deepEqual([base, week].map((folder) => existsSync(path.join(folder, 'cv.md'))), [false, false], 'what they left out is gone from both');
});

test('a weekly copy that did not work says why and goes on in its own folder, and one that is not from here is never taken away', async (t) => {
  const { root, disk, base, age, day, folders } = weekly(t);
  renameSync(disk, `${disk}-away`);
  assert.equal(await weeklyCopy(root, day(1)), null);
  assert.match(weeklyCopies(root).failed.why, /is not there\. If it is on another disk, connect that/);
  assert.equal(isCopyDue(root), true, 'so it is tried again');
  renameSync(`${disk}-away`, disk);
  put(`${base} weekly/2026-12-01`, { '.callback-backup.json': '{"lastRun":"2026-12-01T10:00:00.000Z"}', 'cv.md': 'of another folder' });
  for (const n of [2, 9, 16, 23, 30]) { assert.ok(await weeklyCopy(root, day(n))); age(8); put(root, { 'cv.md': `cv ${n}` }); }
  assert.deepEqual([folders(), weeklyCopies(root).failed], [['2026-12-01', '2027-01-09', '2027-01-16', '2027-01-23', '2027-01-30'], null]);
});

test('a folder for a moment, or of a made-up person, makes no copies by itself', () => {
  const before = process.env.CALLBACK_BACKUP_DIR;
  delete process.env.CALLBACK_BACKUP_DIR;
  try {
    const root = temp();
    put(root, { 'data/first-meeting.json': '{"at":"2026-01-01T10:00:00.000Z"}' });
    assert.equal(isCopyDue(root, new Date('2026-06-01')), false);
  } finally { if (before !== undefined) process.env.CALLBACK_BACKUP_DIR = before; }
});
