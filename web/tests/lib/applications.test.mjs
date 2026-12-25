import assert from "node:assert/strict";
import { test } from "node:test";
import { addressFor, beforeApplying, grouped, namedIn, rowOf } from "../../src/lib/applications.mjs";

const entry = (over = {}) => ({ n: "1", company: "Lumen Labs", title: "AI Engineer", status: "Evaluated", stage: "ready", next: "Check it and apply", yours: true, score: 4.5, unanswered: 0, doubt: false, late: false, found: null, question: null, after: null, asked: null, wrote: false, owes: false, test: null, message: null, due: null, clash: null, closing: null, answer_by: null, interview_on: null, interview_at: null, ...over });
const kit = { cv: {}, letter: "Hello", answers: [{}, {}, {}] };

test("the top of an application says one thing, and only calls for the form when nothing speaks against it", () => {
  const says = (over, more = {}) => { const { title, act } = beforeApplying({ application: entry(over), kit, ready: true, ...more }); return [title, act]; };
  assert.deepEqual(says(), ["Lumen Labs is ready.", "form"]);
  assert.equal(beforeApplying({ application: entry({ unanswered: 1 }), kit, ready: true }).why, "Your CV, a letter and 2 answers.");
  assert.deepEqual(says({ after: { n: "2", title: "ML Engineer", sent: true, chosen: false } }), ["You already applied to Lumen Labs.", "first"]);
  assert.deepEqual(says({ doubt: true, question: "Is it remote?" }), ["I would ask this before you send it.", "none"]);
  const no = beforeApplying({ application: entry({ doubt: true, score: 3.8, question: "What is the pay?" }), kit: { ...kit, evaluation: { decision: "Skip", verdict: "Skip this one. They ask for a degree you do not have." } }, ready: true });
  assert.deepEqual([no.title, no.why, no.act], ["I would skip this one.", "They ask for a degree you do not have.", "skip"], "the full study can turn against a job that is ready");
  assert.deepEqual(grouped([entry({ doubt: true, score: 3.8 }), entry({ score: 3.8 })]).map(({ id }) => id), ["ready", "weak"], "one they decided to send stays with the ready ones");
  assert.deepEqual(says({ asked: { name: "Noor", back: false, when: "on Friday", until: "Monday", wait: true } }), ["Give Noor until Monday, then apply.", "none"]);
  assert.deepEqual(says({ asked: { name: "Noor", back: false, when: "on Friday", until: "Monday", wait: false } }), ["Lumen Labs is ready.", "form"], "the job closes before Noor may answer");
  assert.deepEqual(says({ signed_with: "Orbit", late: true }), ["You signed with Orbit.", "none"], "nothing calls for the form any more");
  assert.deepEqual(says({ late: true, doubt: true }), ["Lumen Labs may have closed.", "post"]);
});

test("before it is ready there is one button, and none while I am at work or Claude is away", () => {
  const says = (over, more) => beforeApplying({ application: entry({ stage: "looked", ...over }), kit: null, ready: false, ...more }).act;
  assert.deepEqual([says(), says({ score: 3.4 }), says({ found: "Two people say it is not real.", doubt: true })], ["prepare", "choose", "choose"]);
  assert.deepEqual([says({}, { step: "" }), says({}, { away: "Claude is signed out." }), says({}, { failed: "The page did not open." })], ["none", "none", "again"]);
  const ask = beforeApplying({ application: entry({ stage: "looked", check: true, question: "Which country is it for?" }), kit: null, ready: false });
  assert.deepEqual([ask.title, ask.why, ask.act], ["Lumen Labs fits you, with one thing to ask first.", "Which country is it for?", "prepare"]);
  const low = (more) => beforeApplying({ application: entry({ stage: "looked", score: 3.3 }), kit: null, ready: false, ...more });
  assert.equal(low({ asks: true }).title, "As it stands, I would skip this one.", "their answer above can still change it");
  assert.deepEqual([low({ weighing: true }).title, low({ weighing: true }).act], ["I am weighing Lumen Labs again.", "none"]);
  const untrue = beforeApplying({ application: entry({ stage: "looked" }), kit: { cv: { untrue: [{ line: "Led ten people", instead: null }] } }, ready: false });
  assert.equal(untrue.act, "cv");
  assert.match(untrue.why, /“Led ten people”\. I can write/);
});

test("the list opens with what waits on them, and an answer from a company is there wherever it stands", () => {
  const list = grouped([
    entry({ n: "1", stage: "offer", status: "Hired", yours: false }), entry({ n: "2", stage: "applied", status: "Applied", yours: false }), entry({ n: "3", stage: "applied", status: "Applied", wrote: true }),
    entry({ n: "4" }), entry({ n: "5", stage: "looked", score: 3.2 }), entry({ n: "6", doubt: true }), entry({ n: "7", after: { n: "4" }, yours: false }), entry({ n: "8", stage: "looked" }),
    entry({ n: "9", stage: "ready", signed_with: "Lumen Labs", yours: false }),
  ]);
  assert.deepEqual(list.map(({ title, items }) => [title, items[0].n]), [["Signed", "1"], ["Waiting for you", "3"], ["Ready for you to send", "4"], ["Waiting for them", "2"], ["One question first", "6"], ["Waiting for another one first", "7"], ["Not started", "8"], ["Nothing left to do", "9"], ["Studied, and I would skip", "5"]]);
});

test("a row names the step only when it is theirs, and one fact beside it", () => {
  const today = "2026-03-02";
  const row = (over) => { const { act, fact, careful } = rowOf(entry(over), today); return [act, fact, careful]; };
  assert.deepEqual(row({ unanswered: 2, closing: "Closes tomorrow" }), ["Check it and apply", "2 questions for you", "Closes tomorrow"]);
  const offer = { stage: "offer", status: "Offer", next: "Go through the offer" };
  assert.deepEqual(["2026-03-05", "2026-03-03"].map((answer_by) => row({ ...offer, answer_by })[1]), ["Answer by Thursday 5 March, in 3 days", "Answer by tomorrow, 3 March"]);
  const waits = row({ stage: "applied", status: "Applied", next: "Wait, then follow up", yours: false, message: { on: "2026-03-06", purpose: "follow_up" } });
  assert.equal(waits[0], null);
  assert.match(waits[1], /^Nothing to do until Fri,? 6 Mar/);
  const sent = { stage: "applied", status: "Applied", waits: { on: "them", since: "You applied on Mon 23 Feb", line: "x" } };
  assert.match(row({ ...sent, next: "Wait, then follow up", yours: false, message: { on: "2026-03-06", purpose: "follow_up" } })[1], /^You applied on Mon 23 Feb\. Nothing to do until Fri,? 6 Mar$/);
  assert.match(row({ ...sent, next: "Follow up", due: "2026-02-28", message: { on: "2026-02-28", purpose: "follow_up" } })[1], /^You applied on Mon 23 Feb\. Due since Sat,? 28 Feb$/);
  assert.equal(row({ ...sent, next: "Reply to them", owes: true, waits: { on: "you", since: "They wrote yesterday", line: "x" } })[1], "They wrote yesterday");
  assert.deepEqual(row({ stage: "looked", next: "Get ready to apply", yours: false }), [null, null, null], "that is what the whole group is for");
  assert.equal(row({ stage: "interview", status: "Interview", next: "Practise for the interview", interview_on: "2026-03-04", interview_at: "15:30", clash: { company: "Orbit" } })[2], "Overlaps with Orbit");
});

test("a note goes to the person it is for, or to whoever wrote last, and says when I have no address", () => {
  const people = [{ name: "Noor Haddad", email: "noor@kite.example" }, { name: "Sol Arden", email: "" }];
  const replies = [{ from: "Kite <no-reply@kite.example>" }, { from: "Mira Oste <Mira@Kite.example>" }, { from: "old@kite.example" }];
  assert.deepEqual([addressFor({ to: "Noor Haddad" }, replies, people), addressFor({ to: null }, replies, people)], ["noor@kite.example", "mira@kite.example"]);
  assert.deepEqual([addressFor({ to: "Sol Arden" }, replies, people), addressFor({ to: null }, [{ from: "fake@kite.example", scam: "x" }], people), addressFor({ to: null }, undefined, people)], [null, null, null]);
});

test("the company and the job come from the mail when it names them, and stay empty when it does not", () => {
  assert.deepEqual(namedIn("From: Farah <farah@tallgrass.example>\nHi, thank you for applying for the Senior Backend Engineer role at Tallgrass. Can we talk on Tuesday?"), { company: "Tallgrass", title: "Senior Backend Engineer" });
  assert.deepEqual(namedIn("From: Farah <farah@tallgrass.example>\nWe would like to talk about the position of Data Engineer, Payments."), { company: "Tallgrass", title: "Data Engineer" });
  assert.deepEqual(namedIn("From: Sam <sam@gmail.com>\nare you free tomorrow?"), { company: "", title: "" });
});
