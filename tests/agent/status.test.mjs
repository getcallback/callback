/** One way in for every change of where an application stands, so what follows it never depends on who made it. */
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const CODE = fileURLToPath(new URL('../..', import.meta.url));
const root = mkdtempSync(path.join(os.tmpdir(), 'callback-status-'));
process.env.CALLBACK_ROOT = root;
const { makeDemo } = await import('../../agent/demo.mjs');
await makeDemo(root, { pdfs: false });
const { loadApplications } = await import('../../agent/applications.mjs');
const { loadKit, saveKit } = await import('../../agent/kits.mjs');
const { bringBack, setStatus } = await import('../../agent/status.mjs');
const { addWork, listWork } = await import('../../agent/work.mjs');
test.after(() => rmSync(root, { recursive: true, force: true }));

const now = (n) => loadApplications(root).find((a) => a.n === n);

test('what follows a change follows whoever made it, and once', async (t) => {
  const [first, second] = loadApplications(root).filter(({ status, n }) => n && /^(applied|interview|responded)$/i.test(status));
  await t.test('a second offer weighs them all again, and so does one that is gone', async () => {
    const weighing = () => listWork(root).filter(({ kind }) => kind === 'weigh').length;
    for (const { n, status } of [first, second]) await setStatus(root, '--report', n, 'Offer', '--expect-status', status);
    assert.equal(weighing(), Number(loadApplications(root).filter(({ status, offer }) => /^offer$/i.test(status) && offer).length > 1));
    for (const { n } of [first, second]) await setStatus(root, '--report', n, '--undo', '--expect-status', 'Offer');
    assert.equal(now(first.n).status, first.status);
  });
  await t.test('the reason of an ending goes when it is taken back, and an ending that stays keeps its own', async () => {
    await setStatus(root, '--report', first.n, 'Discarded');
    saveKit(first.n, { outcome: { reason: 'The pay is too low', stage: null, said: null, at: new Date().toISOString(), by_itself: true } }, root);
    await setStatus(root, '--report', first.n, 'Discarded');
    assert.equal(loadKit(first.n, root).outcome.reason, 'The pay is too low', 'saved twice, it is still the same ending');
    await bringBack(root, first.n);
    assert.deepEqual([now(first.n).status, loadKit(first.n, root).outcome], [first.status, undefined]);
  });
  await t.test('a no that I read and that waits for them is settled by their own', async () => {
    const at = new Date().toISOString();
    saveKit(second.n, ({ replies = [] }) => ({ replies: [{ at, kind: 'rejection', kept: null }, ...replies] }), root);
    await setStatus(root, '--report', second.n, 'Rejected');
    assert.ok(loadKit(second.n, root).replies[0].kept);
    await setStatus(root, '--report', second.n, '--undo');
    assert.equal(loadKit(second.n, root).replies[0].kept, null);
  });
  await t.test('its pages are no news once it is out', async () => {
    const job = now(first.n).job_id ?? 'a-job';
    saveKit(first.n, { job_id: job }, root);
    const { id } = addWork({ kind: 'letter', subject: job, label: 'A letter' }, root);
    const file = path.join(root, 'data/work', `${id}.json`);
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), status: 'done', endedAt: new Date().toISOString() }));
    await setStatus(root, '--report', first.n, 'Interview').then(() => setStatus(root, '--report', first.n, 'Applied'));
    assert.equal(listWork(root).find((item) => item.id === id).seen, true);
  });
});

test('nothing else changes a status: the script is named in the door, in the route behind the page, and nowhere else', () => {
  const files = ['agent', 'web/src'].flatMap((folder) => readdirSync(path.join(CODE, folder), { recursive: true }).map((file) => path.join(folder, file))).filter((file) => /\.(mjs|ts|tsx)$/.test(file) && !file.includes('node_modules'));
  const named = files.filter((file) => /engine\/set-status/.test(readFileSync(path.join(CODE, file), 'utf8').replaceAll(/^\s*(?:\/\/|\*|\/\*).*$/gm, '')));
  assert.deepEqual(named.map((file) => file.replaceAll('\\', '/')).sort(), ['agent/status.mjs', 'web/src/app/api/status/route.ts']);
});
