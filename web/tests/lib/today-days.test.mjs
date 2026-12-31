import test from "node:test";
import assert from "node:assert/strict";
import { byDay, waitsWords } from "../../src/components/today/by-day.mjs";

const TODAY = "2026-12-29";
const keys = (rows) => rows.map(({ key }) => key).join();

test("Today is a list of days: the nearest first, each with its date, and what has no day waits below", () => {
  const rows = [["wrote", "now"], ["interview", "2027-01-02"], ["news", null], ["today", TODAY], ["test", "2026-12-31"], ["late", "2026-12-20"], ["far", "2027-01-19"], ["soon", "2026-12-30"], ["same", "2026-12-31"]].map(([key, day]) => ({ key, day, about: "Interview at 2:30 pm" }));
  const { days, later } = byDay(rows, TODAY, true);
  assert.deepEqual(days.map(({ name, date, rows: those }) => [name, date, keys(those)]), [
    ["Also today", null, "today,late,wrote"], ["Tomorrow", "30 December", "soon"], ["Thursday", "31 December", "test,same"], ["Saturday", "2 January", "interview"],
  ]);
  assert.deepEqual(later.map(({ key, about }) => [key, about]), [["news", "Interview at 2:30 pm"], ["far", "Tue 19 Jan. Interview at 2:30 pm"]], "one that is weeks away still says when");
  assert.equal(byDay(rows, TODAY).days[0].name, "Today", "what is on top is for another day");
  assert.deepEqual(byDay([], TODAY), { days: [], later: [] });
});

test("the day a company wants an answer to its offer is never in the fold, however far it is", () => {
  const { days, later } = byDay([{ key: "offer", kind: "offer", day: "2027-01-08" }, { key: "far", kind: "test", day: "2027-01-08" }], TODAY);
  assert.deepEqual([days.map(({ name, date, rows }) => [name, date, keys(rows)]), keys(later)], [[["Friday", "8 January", "offer"]], "far"]);
});

test("a very full day folds what only waits, and never what has its day", () => {
  const many = (n, day) => Array.from({ length: n }, (_, i) => ({ key: `${day === "now" ? "w" : "d"}${i}`, day }));
  const day = (...rows) => { const { rows: shown, more } = byDay(rows.flat(), TODAY).days[0]; return [shown.length, more.length]; };
  assert.deepEqual([day(many(9, "now")), day(many(10, "now")), day(many(30, "now"), many(2, TODAY)), day(many(5, "now"), many(20, TODAY))], [[9, 0], [8, 2], [8, 24], [20, 5]]);
  assert.equal(keys(byDay([...many(30, "now"), ...many(2, TODAY)], TODAY).days[0].rows).slice(0, 5), "d0,d1");
});

test("what can wait is said in words before it is opened", () => {
  const says = (what) => waitsWords(what);
  assert.deepEqual([says({ send: 1, read: 3, others: ["Quill"] }), says({ send: 1200 }), says({ send: 1, others: ["Quill", "Quill"] })], ["1 application to send, 3 jobs to read, 1 other thing", "1,200 applications to send", "1 application to send, 2 other things"]);
  assert.deepEqual([says({ read: 3, others: ["Quill", "Fern", "Harrow"], write: 2 }), says({ read: 3, others: ["Quill"], write: 1 })], ["3 jobs to read, 2 messages to send, 1 other thing", "3 jobs to read, 1 message to send"], "a thing that has a name gets it");
  assert.deepEqual([["Quill"], ["Quill", "Fern"], ["Quill", "Fern", "Harrow"], ["Quill", "Fern", "Harrow", "Brindle"], []].map((others) => says({ others })), ["Quill", "Quill and Fern", "Quill, Fern and Harrow", "Quill, Fern and 2 more", ""]);
});
