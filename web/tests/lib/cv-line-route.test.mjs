// "Stronger", "Shorter" and "Another way" beside a line of the CV. What Claude writes there is tested in tests/agent/say-line.test.mjs.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";
import { makeDemo } from "../../../agent/demo.mjs";
import { knownOf } from "../../../agent/told.mjs";

process.chdir(fileURLToPath(new URL("../..", import.meta.url))); // the app finds the agent from the folder it runs in

test("only a whole request about a line of a CV that is there is taken on, and what they tell about the work is kept", async (t) => {
  const root = path.join(mkdtempSync(path.join(tmpdir(), "callback-line-")), "files");
  t.after(() => rmSync(path.dirname(root), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  await makeDemo(root, { pdfs: false });
  process.env.CALLBACK_ROOT = root;
  const cv = JSON.parse(readFileSync(path.join(root, "data", "cv-approved.json"), "utf8"));
  const { POST } = await import("../../src/app/api/cv-page/line/route.ts");
  const send = async (body) => { const res = await POST(new Request("http://127.0.0.1/api/cv-page/line", { method: "POST", body: JSON.stringify(body) })); return [res.status, (await res.json()).ways]; };
  const whole = { n: null, cv, line: "A line that is not on this page", how: "stronger", row: { rows: 2, last: 0.4 } };
  for (const part of [{ line: " " }, { how: "longer" }, { row: { rows: 0, last: 0 } }, { cv: {} }, { n: 7 }]) assert.deepEqual(await send({ ...whole, ...part }), [400, undefined], JSON.stringify(part).slice(0, 60));
  assert.deepEqual(await send({ ...whole, n: "999" }), [404, undefined]);
  assert.deepEqual(await send({ ...whole, told: "It ran for 11 nights" }), [200, []]);
  assert.match(knownOf(root), /It ran for 11 nights/);
});
