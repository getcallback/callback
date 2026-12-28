import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { SHARE_ENV, Worker } from "node:worker_threads";
import { noticeZone } from "../../src/lib/notice-zone.mjs";

const offset = () => new Date().getTimezoneOffset();
const KIRITIMATI = -14 * 60;

// A second thread takes TZ away behind the back of this one, which then stands where the app stands after a journey: Node goes on with
// the old zone, and the computer has another.
test("after a journey the app finds the new time zone, and one that somebody set stays", { skip: process.platform === "win32" && "not known to work there" }, async (t) => {
  const before = process.env.TZ;
  t.after(() => { if (before !== undefined) process.env.TZ = before; });
  delete process.env.TZ;
  const here = offset();
  process.env.TZ = "Pacific/Kiritimati";
  noticeZone();
  assert.equal(offset(), KIRITIMATI);
  await once(new Worker("delete process.env.TZ", { eval: true, env: SHARE_ENV }), "exit");
  assert.deepEqual([process.env.TZ, offset()], [undefined, KIRITIMATI]);
  noticeZone();
  assert.equal(offset(), here);
});
