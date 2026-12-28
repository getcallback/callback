// Every place that restates the Node floor (engine/lib/node-floor.mjs) must match NODE_MIN. The failing verdict
// cannot be reached on a current Node, so it is tested here.

import { readFileSync } from 'fs';
import { join } from 'path';
import { isDeepStrictEqual } from 'util';
import { pass, fail, ROOT } from './helpers.mjs';
import { nodeFloor, NODE_MIN, NODE_MIN_23 } from '../engine/lib/node-floor.mjs';

const NODE_ENGINES = `^${NODE_MIN} || >=${NODE_MIN_23}`;

console.log('\n🔎 Node floor (one number, every restatement in step)');

const ok = (cond, msg) => (cond ? pass(msg) : fail(msg));
const floor = NODE_MIN.split('.').slice(0, 2).join('.');

{
  ok(NODE_MIN === '22.19.0', 'the floor is 22.19.0, the first 22.x that undici 8 supports');

  for (const v of ['18.20.4', '20.19.0', '22.5.0', '22.12.0', '22.13.0', '22.18.0', '21.7.3']) {
    const r = nodeFloor(v);
    ok(r.pass === false, `Node ${v} fails the floor`);
    ok(r.label.includes(v) && r.label.includes(floor), `  and its label names both ${v} and ${floor}`);
    ok(Array.isArray(r.fix) && r.fix.length >= 1, '  and it offers a fix');
  }

  ok(NODE_MIN_23 === '23.4.0', 'the 23.x floor is 23.4.0');
  for (const v of ['23.0.0', '23.3.0']) {
    const r = nodeFloor(v);
    ok(r.pass === false, `Node ${v} fails the floor`);
    ok(r.label.includes(v) && r.label.includes('23.4'), `  and its label names both ${v} and 23.4`);
    ok(Array.isArray(r.fix) && r.fix.length >= 1, '  and it offers a fix');
  }

  ok(nodeFloor('22.12.9').warn !== true, '22.12 is a hard failure, not a warning');

  for (const v of ['22.19.0', '22.19.1', '22.20.0', '23.4.0', '23.11.1', '24.11.0', '26.10.0', 'v24.1.0']) {
    ok(nodeFloor(v).pass === true, `Node ${v} passes the floor`);
  }

  for (const junk of ['', 'unknown', undefined, '22']) {
    const r = nodeFloor(junk);
    ok(r.pass === false, `an unreadable version (${JSON.stringify(junk)}) fails closed instead of passing`);
  }
}

{
  const engines = (rel) => JSON.parse(readFileSync(join(ROOT, rel), 'utf8')).engines?.node;
  const got = engines('package.json');
  ok(got === NODE_ENGINES, `package.json engines.node is "${NODE_ENGINES}" (found ${JSON.stringify(got)})`);

  // web/package.json states the full NODE_ENGINES range.
  const webGot = engines('web/package.json');
  ok(webGot === NODE_ENGINES, `web/package.json engines.node is "${NODE_ENGINES}" (found ${JSON.stringify(webGot)})`);

  // Only `npm install` rewrites the lockfile's copy.
  const lock = JSON.parse(readFileSync(join(ROOT, 'web', 'package-lock.json'), 'utf8'));
  const lockGot = lock.packages?.['']?.engines?.node;
  ok(lockGot === NODE_ENGINES, `web/package-lock.json root engines.node is "${NODE_ENGINES}" (found ${JSON.stringify(lockGot)})`);

  // It restates the dependencies too. `npm ci` refuses a lock that does not fit package.json, but accepts another
  // range that still fits, and a name that package.json no longer has.
  const web = JSON.parse(readFileSync(join(ROOT, 'web', 'package.json'), 'utf8'));
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    ok(isDeepStrictEqual(lock.packages?.['']?.[field], web[field]), `web/package-lock.json lists the same ${field} as web/package.json`);
  }
}
