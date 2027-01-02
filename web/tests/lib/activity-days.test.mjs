import test from "node:test";
import assert from "node:assert/strict";
import { dayName, dayOf, dayParts, howLong, daysDone } from "../../src/components/activity/run-days.mjs";

test("each day says what was finished, newest first", () => {
  assert.deepEqual(daysDone({ "2026-01-03": { studied: 2 }, "2026-01-04": {}, "2026-01-05": { cvs: 1, letters: 1, read: 3 } }), [
    { day: "2026-01-05", did: "I read 3 jobs and wrote 1 CV and 1 letter." },
    { day: "2026-01-03", did: "I read 2 jobs closely." },
  ]);
  const studied = (finished) => daysDone({ "2026-01-03": finished })[0].did;
  assert.deepEqual([studied({ studied: 1, studied_at: ["Larkfield"] }), studied({ studied: 2, studied_at: ["Larkfield", "Tidewater"], messages: 1 }), studied({ studied: 2, studied_at: ["Larkfield", "Larkfield"] })],
    ["I studied the job at Larkfield.", "I studied the jobs at Larkfield and Tidewater and drafted 1 message.", "I studied the jobs at Larkfield."]);
  assert.deepEqual([studied({ studied: 2, studied_at: ["Larkfield"] }), studied({ studied: 1 })], ["I read 2 jobs closely.", "I read one job closely."], "one without a name is not left out");
  assert.deepEqual(daysDone({}), []);
});

test("days and lengths of time are named the way people say them", () => {
  const now = new Date(2026, 0, 1, 0, 30).getTime();
  assert.deepEqual([dayName(dayOf(now), now), dayName("2025-12-31", now), dayName("2025-12-29", now)], ["Today", "Yesterday", "Monday 29 December"]);
  assert.deepEqual([dayParts(dayOf(now), now), dayParts("2025-12-29", now)], [{ name: "Today", date: "1 January" }, { name: "Monday", date: "29 December" }]);
  assert.deepEqual([howLong(20_000), howLong(60_000), howLong(3_600_000), howLong(5_460_000)], ["less than a minute", "1 minute", "1 hour", "1 hour 31 minutes"]);
});
