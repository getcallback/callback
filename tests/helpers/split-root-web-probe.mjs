// Child of tests/split-root.test.mjs: runs one web call with a data root outside the checkout
// and writes what it saw to SPLIT_ROOT_OUT.
//
//   node --experimental-strip-types split-root-web-probe.mjs <case>
//
// It runs in web/ without CALLBACK_CODE_ROOT, as under `next start`. A child, because Node 22.13
// needs the flag to import TypeScript.
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const WEB = process.cwd();
const DATA_ROOT = process.env.CALLBACK_ROOT;
const OUT = process.env.SPLIT_ROOT_OUT;
if (!DATA_ROOT || !OUT) throw new Error('split-root web probe: CALLBACK_ROOT and SPLIT_ROOT_OUT are required');

await import(pathToFileURL(join(WEB, 'tests', 'helpers', 'web-ts-alias-loader.mjs')).href);

const web = (rel) => import(pathToFileURL(join(WEB, 'src', rel)).href);

const CASES = {
  async 'followups-lock'() {
    const { withFollowupsLock } = await web('lib/core/followups-lock.ts');
    const lockDir = process.env.CALLBACK_FOLLOWUPS_LOCK;
    const heldDuringWrite = await withFollowupsLock(join(DATA_ROOT, 'data', 'follow-ups.md'), () => existsSync(lockDir));
    return { heldDuringWrite };
  },
};

const name = process.argv[2];
if (!Object.hasOwn(CASES, name)) throw new Error(`split-root web probe: unknown case ${name}`);
writeFileSync(OUT, JSON.stringify(await CASES[name]()));
