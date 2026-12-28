// A robots.txt Crawl-delay is never shortened (a delay too long to honor refuses the board),
// and it is a gap between single requests, not between parallel batches.

import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const { requestPaceMs, crawlDelayRefusal, paceRequests, MAX_CRAWL_DELAY_S } = await import(
  pathToFileURL(join(ROOT, "engine/providers/sitemap.mjs")).href
);

const DEFAULT_PACE = 250;

test("no stated Crawl-delay keeps the default pace", () => {
  assert.equal(requestPaceMs({ crawlDelay: null }), DEFAULT_PACE);
  assert.equal(requestPaceMs({}), DEFAULT_PACE);
  assert.equal(requestPaceMs(undefined), DEFAULT_PACE);
  assert.equal(requestPaceMs({ crawlDelay: 0 }), DEFAULT_PACE);
});

test("a stated Crawl-delay is used as given", () => {
  assert.equal(requestPaceMs({ crawlDelay: 1 }), 1_000);
  assert.equal(requestPaceMs({ crawlDelay: 2.5 }), 2_500);
  assert.equal(requestPaceMs({ crawlDelay: MAX_CRAWL_DELAY_S }), MAX_CRAWL_DELAY_S * 1_000);
});

test("a sub-millisecond statement never speeds the pace up", () => {
  assert.equal(requestPaceMs({ crawlDelay: 0.1 }), DEFAULT_PACE);
});

test("a delay at the limit is honoured, not refused", () => {
  assert.equal(crawlDelayRefusal({ crawlDelay: MAX_CRAWL_DELAY_S }), null);
  assert.equal(crawlDelayRefusal({ crawlDelay: 5 }), null);
  assert.equal(crawlDelayRefusal({ crawlDelay: null }), null);
  assert.equal(crawlDelayRefusal({}), null);
});

test("a delay past the limit refuses the board instead of being shortened", () => {
  const why = crawlDelayRefusal({ crawlDelay: 86_400 });
  assert.match(why, /86400s/);
  assert.match(why, new RegExp(`${MAX_CRAWL_DELAY_S}s`));

  assert.equal(requestPaceMs({ crawlDelay: 86_400 }), 86_400_000);
  assert.notEqual(crawlDelayRefusal({ crawlDelay: MAX_CRAWL_DELAY_S + 1 }), null);
});
test("the paced view leaves the stated gap before every request after the first", async () => {
  // The clock is faked too: the stubbed sleep advances it, so a slow CI runner adds no time.
  const realNow = Date.now;
  // paceRequests starts with last = 0, so the clock starts well above the gap.
  let clock = 1_000_000;
  Date.now = () => clock;
  try {
    const calls = [];
    const waits = [];
    const ctx = {
      async fetchText(url) { calls.push(url); return "x"; },
      async sleep(ms) { waits.push(ms); clock += ms; },
    };

    const paced = paceRequests(ctx, 1_000);
    await paced.fetchText("root");
    await paced.fetchText("child");
    await paced.fetchText("detail");

    assert.deepEqual(calls, ["root", "child", "detail"]);
    assert.deepEqual(waits, [1_000, 1_000], "the first request is not delayed, the next two wait the stated gap");
  } finally {
    Date.now = realNow;
  }
});

test("the paced view does not swallow a failed request", async () => {
  const ctx = {
    async fetchText() { throw new Error("boom"); },
    async sleep() {},
  };
  await assert.rejects(() => paceRequests(ctx, 10).fetchText("x"), /boom/);
});
