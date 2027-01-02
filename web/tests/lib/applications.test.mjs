import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { GIVE_THEM } from "../../../agent/network.mjs";
import { plus } from "../../../agent/timeline.mjs";
import { cpuMs } from "../../../tests/helpers/cpu-ms.mjs";
import { addressFor, addressIn, arranged, asksTime, beforeApplying, callWords, clock, clockAt, doubtsOnce, grouped, hintUnder, leftUnsaid, namedIn, offerTurn, passedWords, pasteAt, pasteName, referenceNote, rowOf, senderIn, showRest, stillNew, toMove, toWhom, unnamed, whoComes } from "../../src/lib/applications.mjs";

const entry = (over = {}) => ({ n: "1", job_id: "a1b2c3d4e5f6", company: "Lumen Labs", title: "AI Engineer", status: "Evaluated", stage: "ready", next: "Check it and apply", yours: true, score: 4.5, unanswered: 0, doubt: false, late: false, found: null, question: null, after: null, asked: null, wrote: false, owes: false, test: null, message: null, due: null, clash: null, closing: null, answer_by: null, interview_on: null, interview_at: null, ...over });
const kit = { cv: {}, letter: "Hello", answers: [{}, {}, {}] };

test("above a reply stands what it leaves out, and what they can do", () => {
  assert.equal(leftUnsaid(["what you earn now"]), "They also asked for what you earn now, and this reply does not say it. Add it if you want them to know.");
  assert.match(leftUnsaid(["the names of two references", "your notice"]), /^They also asked for the names of two references and your notice, /);
});

test("each person at a talk has their own role, and the times are not asked for a second time", () => {
  assert.deepEqual(whoComes({ with: ["Mina Rao", "Tom Weir"], roles: ["Talent Partner"], does: [{ who: "Tom Weir", what: "leads the data team" }] }), [{ name: "Mina Rao", does: null }, { name: "Tom Weir", does: "leads the data team" }]);
  assert.deepEqual(whoComes({ with: ["Mina Rao"], roles: ["Talent Partner"] }), [{ name: "Mina Rao", does: "Talent Partner" }]);
  assert.deepEqual(whoComes({ with: ["Mina Rao", "Tom Weir"], roles: ["Talent Partner"] }).map(({ does }) => does), [null, null], "whose job that is, nobody said");
  const times = [{ theirs: "Tuesday 5 January at 15:00" }, { theirs: "Thursday 7 January at 11:00" }];
  assert.deepEqual(["Choose Tuesday 5 January at 15:00 or Thursday 7 January at 11:00", "Tell them which of these times works", "Pick a slot", "Tell them your notice period", "Send your CV by 5 January", "Choose Tuesday 5 January at 15:00 or Thursday 7 January at 11:00 and confirm by the end of Monday 4 January"].map((ask) => asksTime(ask, times)), [true, true, true, false, false, false]);
});

test("a time is written one way, from a clock or from a moment", () => {
  assert.deepEqual(["07:00", "12:05", "00:30"].map(clock), ["7 am", "12:05 pm", "12:30 am"]);
  assert.equal(clockAt(new Date(2026, 0, 5, 14, 2).toISOString()), "2:02 pm");
});

test("the top of an application says one thing, and only calls for the form when nothing speaks against it", () => {
  const says = (over, more = {}) => { const { title, act } = beforeApplying({ application: entry(over), kit, ready: true, ...more }); return [title, act]; };
  assert.deepEqual(says(), ["Your application to Lumen Labs is ready.", "form"]);
  assert.equal(beforeApplying({ application: entry({ unanswered: 1 }), kit, ready: true }).why, "Read the CV and the letter, then open their form.");
  assert.deepEqual([kit, { ...kit, letter_doubts: ["Rust"] }].map((papers) => beforeApplying({ application: entry({}), kit: papers, ready: true, first: "Noor" }).why), ["Ask Noor before you open their form.", "One thing in it is not clear from Your work. Check it below, then ask Noor."], "the line leads where the button leads");
  assert.deepEqual(says({ weak: true }), ["Your application to Lumen Labs needs a little more from you.", "better"], "it is not ready while I think that they would say no");
  assert.equal(beforeApplying({ application: entry({}), kit: { ...kit, letter: "", letter_unasked: true, answers: [{}] }, ready: true }).why, "Their form has no place for a letter. Read the CV, then open their form.");
  const unproven = { ...kit, cv: { new_wording: ["Ran the move to Kafka"] }, answers: [{ doubts: ["Rust"] }, {}] };
  assert.match(beforeApplying({ application: entry({}), kit: unproven, ready: true }).why, /2 things in it are not clear from Your work\. Check them below/);
  assert.match(beforeApplying({ application: entry({}), kit: { ...kit, letter_doubts: ["Rust"] }, ready: true }).why, /One thing in it is not clear from Your work\. Check it below, then open/);
  const twice = ["40%", "4", "I cut the time by 40%, for 3.5 million people.", { claim: "Led the 12 engineers", line: "Worked with 12 engineers" }, "12", "3"];
  assert.deepEqual(doubtsOnce(twice), ["4", ...twice.slice(2, 4), "3"], "a figure in a sentence that is there already is not said again, and 3 is not 3.5");
  assert.match(beforeApplying({ application: entry({}), kit: { ...kit, letter_doubts: twice.slice(0, 1).concat(twice[2]) }, ready: true }).why, /One thing in it is not clear/);
  assert.deepEqual(says({ found: "It pays too little.", doubt: true }), ["Check this before you send it.", "doubt"], "letting it go stands beside their form");
  assert.deepEqual(says({ after: { n: "2", title: "ML Engineer", sent: true, chosen: false } }), ["You already applied to Lumen Labs.", "first"]);
  assert.deepEqual(says({ doubt: true, question: "Is it remote?" }), ["I would ask this before you send it.", "none"]);
  const no = beforeApplying({ application: entry({ doubt: true, score: 3.8, question: "What is the pay?" }), kit: { ...kit, evaluation: { decision: "Skip", verdict: "Skip this one. They ask for a degree you do not have." } }, ready: true });
  assert.deepEqual([no.title, no.why, no.act], ["I would skip this one.", "They ask for a degree you do not have.", "skip"], "the full study can turn against a job that is ready");
  const close = beforeApplying({ application: entry({ doubt: true, score: 3.7 }), kit: { ...kit, evaluation: { decision: "Consider", verdict: "It uses your React, and frontend is only one part of it." } }, ready: true });
  assert.deepEqual([close.title, close.why, close.act], ["This one comes close. It is no clear yes.", "It uses your React, and frontend is only one part of it.", "doubt"]);
  assert.deepEqual(grouped([entry({ doubt: true, score: 4.2 }), entry({ doubt: true, skip: true, score: 4.2 })]).map(({ id }) => id), ["doubt", "weak"], "the list says what the page says");
  assert.deepEqual(grouped([entry({ doubt: true, score: 3.8 }), entry({ score: 3.8 })]).map(({ id }) => id), ["ready", "weak"], "one they decided to send stays with the ready ones");
  assert.deepEqual(grouped([entry({ doubt: true, score: 3.8, near: true })]).map(({ id }) => id), ["ready"], "and so does one I wrote because nothing came closer");
  assert.deepEqual(says({ asked: { name: "Noor", back: false, when: "on Friday", until: "Monday", wait: true } }), ["Give Noor until Monday, then apply.", "none"]);
  assert.deepEqual(says({ asked: { name: "Noor", back: false, when: "on Friday", until: "Monday", wait: false } }), ["Your application to Lumen Labs is ready.", "form"], "the job closes before Noor may answer");
  assert.deepEqual(says({ signed_with: "Orbit", late: true }), ["You signed with Orbit.", "none"], "nothing calls for the form any more");
  assert.deepEqual(says({ late: true, doubt: true }), ["Lumen Labs may have closed.", "post"]);
});

test("the page of an offer opens with whose turn it is, and the last day comes first", () => {
  const today = new Date("2027-01-07T10:00");
  const turn = (over) => { const { title, why } = offerTurn({ company: "Brindle", keeps: false, agreed: null, answer_by: null, answer_at: null, waits: { on: "you", since: null, line: "x" }, ...over }, today); return [title, why]; };
  const wrote = { on: "them", since: "You wrote on Tue 5 Jan", line: "x" };
  assert.deepEqual(turn({ answer_by: "2027-01-12" }), ["They want your answer by Tuesday 12 January, in 5 days.", ""]);
  assert.deepEqual(turn({ answer_by: "2027-01-08", waits: wrote }), ["They want your answer tomorrow.", "You wrote on Tue 5 Jan, and they have not answered. If you need longer, ask today."], "it runs out whatever they have asked");
  assert.equal(turn({ answer_by: "2027-01-08", waits: { ...wrote, since: "You asked for more time today", time: true } })[1], "You asked for more time today, and they have not answered.");
  assert.deepEqual(turn({ answer_by: "2027-01-07", answer_at: "18:00" }), ["They want your answer today, at 6 pm their time.", "Make sure that they have your yes or no before the day is over."]);
  assert.deepEqual(turn({ answer_by: "2027-01-05" }), ["They wanted your answer by Tuesday 5 January.", "Ask them if the offer still stands."]);
  assert.deepEqual([turn({}), turn({ waits: wrote })], [["Brindle waits for your answer.", "I found no last day for it."], ["You are waiting for Brindle.", "You wrote on Tue 5 Jan."]]);
  assert.equal(turn({ agreed: "2027-01-06" })[0], "You said yes to Brindle.");
  assert.doesNotMatch(turn({ agreed: "2027-01-06" })[1], /resign/, "they may have no job to resign from");
});

test("the list goes by its groups, by a day, by their last word or by the company, and what is done rests behind one button", () => {
  const all = [
    entry({ n: "1", company: "Orbit", heard: "2026-03-01", message: { purpose: "follow_up", on: "2026-03-09" } }), entry({ n: "2", company: "Åland Rail", heard: null }), entry({ n: "3", company: "Brindle", heard: "2026-03-04", stage: "offer", status: "Offer", answer_by: "2026-03-05" }),
    entry({ n: "4", company: "Kite", stage: "closed", status: "Rejected", yours: false, heard: "2026-03-03" }), entry({ n: "5", company: "Moor", stage: "looked", score: 3.2 }), entry({ n: "6", company: "Pell", stage: "looked", score: 3.1 }),
  ];
  const by = (sort, more) => arranged(all, { sort, all: false, today: "2026-03-02", ...more }).parts.map(({ items }) => items.map(({ n }) => n).join(""));
  assert.deepEqual([by("first"), by("day"), by("word"), by("company")], [["3", "12"], ["312"], ["312"], ["231"]], "without a day or a word it comes last");
  assert.equal(showRest(arranged(all, { sort: "day", all: false, today: "2026-03-02" }).rest), "Show 2 I would skip and 1 closed");
  assert.deepEqual([by("word", { all: true }), arranged(all, { sort: "word", all: true, today: "2026-03-02" }).rest], [["341256"], []]);
});

test("before it is ready there is one button, and none while I am at work or Claude is away", () => {
  const says = (over, more) => beforeApplying({ application: entry({ stage: "looked", ...over }), kit: null, ready: false, ...more }).act;
  assert.deepEqual([says(), says({ score: 3.4 }), says({ found: "Two people say it is not real.", doubt: true })], ["prepare", "choose", "choose"]);
  assert.deepEqual([says({}, { step: "" }), says({}, { away: "Claude is signed out." }), says({}, { failed: "The page did not open." }), says({}, { failed: "They have closed this job.", final: true })], ["none", "none", "again", "stuck"], "what Claude refuses still has a way on");
  const ask = beforeApplying({ application: entry({ stage: "looked", check: true, question: "Which country is it for?" }), kit: null, ready: false });
  assert.deepEqual([ask.title, ask.why, ask.act], ["Lumen Labs fits you, with one thing to ask first.", "Which country is it for?", "prepare"]);
  const hard = beforeApplying({ application: entry({ stage: "looked", maybe: "The work is what you want. They ask for two years more than you have." }), kit: null, ready: false });
  assert.deepEqual([hard.title, hard.why, hard.act], ["Lumen Labs is worth a try.", "The work is what you want. They ask for two years more than you have.", "prepare"]);
  const low = (more) => beforeApplying({ application: entry({ stage: "looked", score: 3.3 }), kit: null, ready: false, ...more });
  assert.equal(low({ asks: true }).title, "As it stands, I would skip this one.", "their answer above can still change it");
  assert.deepEqual([low({ weighing: true }).title, low({ weighing: true }).act], ["I am weighing Lumen Labs again.", "none"]);
  const untrue = beforeApplying({ application: entry({ stage: "looked" }), kit: { cv: { untrue: [{ line: "Led ten people", instead: null }] } }, ready: false });
  assert.equal(untrue.act, "cv");
  assert.equal(beforeApplying({ application: entry({ stage: "looked", job_id: null }), kit: null, ready: false }).act, "add", "without a link nothing here can read the post again");
  assert.match(untrue.why, /“Led ten people”\. I can write/);
});

test("the list opens with what waits on them, and an answer from a company is there wherever it stands", () => {
  const list = grouped([
    entry({ n: "1", stage: "offer", status: "Hired", yours: false }), entry({ n: "2", stage: "applied", status: "Applied", yours: false }), entry({ n: "3", stage: "applied", status: "Applied", wrote: true }),
    entry({ n: "4" }), entry({ n: "5", stage: "looked", score: 3.2 }), entry({ n: "6", doubt: true }), entry({ n: "7", after: { n: "4" }, yours: false }), entry({ n: "8", stage: "looked" }),
    entry({ n: "9", stage: "ready", signed_with: "Lumen Labs", yours: false }),
  ]);
  assert.deepEqual(list.map(({ title, items }) => [title, items[0].n]), [["Signed", "1"], ["Waiting for you", "3"], ["Ready for you to send", "4"], ["Waiting for them", "2"], ["One question first", "6"], ["Waiting for another one first", "7"], ["Not ready yet", "8"], ["Nothing left to do", "9"], ["Studied, and I would skip", "5"]]);
});

test("one that nobody answered is in a folded group of its own, and back with the others once they write", () => {
  const silent = (over = {}) => entry({ stage: "closed", status: "Discarded", yours: false, no_answer: true, next: "They never answered", ...over });
  assert.deepEqual(grouped([silent(), silent({ n: "2", no_answer: false, next: "You closed it" }), silent({ n: "3", wrote: true, yours: true })]).map(({ title, rests, items }) => [title, rests, items[0].n]), [["Waiting for you", undefined, "3"], ["No answer", "without an answer", "1"], ["Closed", "closed", "2"]]);
  assert.deepEqual(rowOf(silent(), "2026-03-02"), { act: null, fact: null, careful: null }, "the group says it");
});

test("a row names the step only when it is theirs, and one fact beside it", () => {
  const today = "2026-03-02";
  const row = (over) => { const { act, fact, careful } = rowOf(entry(over), today); return [act, fact, careful]; };
  assert.deepEqual(row({ unanswered: 2, closing: "Closes tomorrow" }), ["Check it and apply", "2 questions for you", "Closes tomorrow"]);
  const offer = { stage: "offer", status: "Offer", next: "Go through the offer" };
  assert.deepEqual(["2026-03-05", "2026-03-03"].map((answer_by) => row({ ...offer, answer_by })[1]), ["Answer by Thursday 5 March, in 3 days", "Answer by tomorrow, 3 March"]);
  assert.equal(row({ ...offer, answer_by: "2026-03-03", answer_at: "18:00" })[1], "Answer by tomorrow, 3 March, at 6 pm their time");
  assert.equal(row({ ...offer, yours: false, waits: { on: "them", since: "You wrote yesterday" }, answer_by: "2026-03-05" })[1], "They want to hear by Thursday 5 March, in 3 days", "their day runs also while they have the word");
  const asked = { ...offer, answer_by: "2026-03-05", test: { due: "tomorrow at 6 pm", hours_left: 30 } };
  assert.deepEqual([row({ ...asked, next: "Do their test" })[1], row({ ...asked, test: { ...asked.test, later: true } })[1]], ["Due tomorrow at 6 pm", "Answer by Thursday 5 March, in 3 days"], "of a test and an offer, what is due first");
  assert.equal(row({ stage: "applied", status: "Assessment", next: "Do their test", test: { due: "with no deadline I know of", hours_left: null }, waits: { on: "you", since: "They sent the test yesterday", line: "x" } })[1], "They sent the test yesterday", "a test without a last day is not due");
  const sent = { stage: "applied", status: "Applied", waits: { on: "them", since: "You applied on Mon 23 Feb", line: "x" } };
  assert.deepEqual(row({ ...sent, next: "Wait, then follow up", yours: false, message: { on: "2026-03-06", purpose: "follow_up" } }), [null, "You applied on Mon 23 Feb", null], "the group says that I tell them when it is time");
  assert.match(row({ ...sent, next: "Follow up", due: "2026-02-28", message: { on: "2026-02-28", purpose: "follow_up" } })[1], /^Due since Sat,? 28 Feb$/, "one day, the one that matters");
  assert.equal(row({ ...sent, next: "Reply to them", owes: true, waits: { on: "you", since: "They wrote yesterday", line: "x" } })[1], "They wrote yesterday");
  assert.deepEqual(row({ stage: "looked", next: "Get my application ready", yours: false }), [null, "Get my application ready", null], "every row says what is next");
  assert.equal(row({ stage: "looked", next: "Write a new CV", untrue: "stopped", yours: false })[0], "Write a new CV");
  const looked = (work) => rowOf(entry({ stage: "looked", next: "Get my application ready", yours: false }), today, work);
  assert.deepEqual([looked("running"), looked("failed")], [{ act: null, fact: "I am getting it ready", careful: null }, { act: "Try again", fact: "I stopped halfway", careful: null }], "what I am at shows on its row");
  assert.equal(row({ stage: "interview", status: "Interview", next: "Practise for the interview", interview_on: "2026-03-04", interview_at: "15:30", clash: { company: "Orbit" } })[2], "Overlaps with Orbit");
  assert.deepEqual(row({ stage: "interview", status: "Interview", next: "Practise for the interview", interview_on: "2026-03-04", interview_at: "15:30", clash: { company: "Orbit", asked: true, sent: "You asked for another time" } }).slice(1), [`${callWords("2026-03-04", "15:30")}. You asked for another time`, null], "as Today says, and no warning any more");
  assert.match(row({ stage: "interview", status: "Interview", next: "Practise for the interview", interview_on: "2026-03-04", interview_at: "11:30", interview_there: "14:30 in Lisbon" })[1], / at 11:30 am your time \(14:30 in Lisbon\)$/, "whose time it is, once the company wrote another one");
  const both = { stage: "interview", status: "Interview", yours: true, interview_on: "2026-03-03", interview_at: null, message: null, clash: null };
  const facts = [["Practise for the interview", true], ["Do their test", false]].map(([next, later]) => row({ ...both, next, test: { due: "on Monday", hours_left: 90, later } })[1]);
  assert.match(facts[0], /3 Mar/, "of a test and an interview, the one they do next");
  assert.equal(facts[1], "Due on Monday");
});

test("the box for what a company wrote is open when nothing else can happen, and at the top when I need it", () => {
  const at = (over, kit = null) => pasteAt(entry({ stage: "applied", status: "Applied", ...over }), kit, "2026-03-02");
  const note = (purpose, on) => ({ message: { purpose, on, why: "x" } });
  assert.deepEqual([at(note("follow_up", "2026-03-06")), at({}), at({ message: { stop: "They have your two notes." } })], ["open", "open", "open"]);
  assert.deepEqual([at(note("follow_up", "2026-03-02")), at({ status: "Interview" }), at({ status: "Interview", interview_on: "2026-03-04", ...note("sooner", "2026-03-01") })], ["folded", "folded", "folded"]);
  assert.deepEqual([at({ ...note("reply", "2026-03-02"), owes: true }), at({ ...note("follow_up", "2026-03-06"), owes: true }), at(note("reply", "2026-03-02"))], ["folded", "folded", "top"], "they wrote, and I have not seen it");
  assert.deepEqual([at({ test: { due: null } }), at({ test: { due: null } }, { test: { what: "x" } })], ["top", "folded"]);
  assert.equal(at({ ...note("follow_up", "2026-03-06"), person: { name: "Noor Haddad", title: null, written: true } }), "folded", "a note to somebody there is still theirs to send");
});

test("two interviews at one hour: the page can write to one of them, until one was asked", () => {
  const kit = { replies: [{ kept: true, text: "See you on Thursday at 11.", interview: { on: "2026-03-05" } }, { kept: true, text: "Thank you.", interview: null }] };
  const at = (over, had = kit) => toMove(entry({ status: "Interview", interview_on: "2026-03-05", owes: false, clash: { n: "2", company: "Quill", asked: false, say: "" }, ...over }), had);
  assert.deepEqual([at({}), at({ clash: null }), at({ clash: { asked: true } }), at({ owes: true }), at({}, null)], ["See you on Thursday at 11.", null, null, null, null]);
});

test("the page speaks of a note to somebody there for as many days as the agent does", () => {
  assert.deepEqual([GIVE_THEM, GIVE_THEM + 1].map((days) => stillNew("2026-02-27", plus("2026-02-27", days))), [true, false]);
});

test("a note goes to the person it is for, or to whoever wrote last, and says when I have no address", () => {
  const people = [{ name: "Noor Haddad", email: "noor@kite.example" }, { name: "Sol Arden", email: "" }];
  const replies = [{ from: "Kite <no-reply@kite.example>" }, { from: "Mira Oste <Mira@Kite.example>" }, { from: "old@kite.example" }];
  assert.deepEqual([addressFor({ to: "Noor Haddad" }, replies, people), addressFor({ to: null }, replies, people)], ["noor@kite.example", "mira@kite.example"]);
  assert.deepEqual([addressFor({ to: "Sol Arden" }, replies, people), addressFor({ to: null }, [{ from: "fake@kite.example", scam: "x" }], people), addressFor({ to: null }, undefined, people)], [null, null, null]);
  assert.equal(addressFor({ to: "Mira Oste" }, replies, people), "mira@kite.example", "it stands in what they wrote");
  const greets = (body) => addressFor({ to: null, body }, [{ from: "Tom Reuter <tom@kite.example>" }, ...replies], people);
  assert.deepEqual(["Guten Tag Mira Oste,\n\nja, gern.", "Hi Mira,\n\nYes.", "Sehr geehrte Frau Oste,\n\nja.", "Hola, Noor:\n\nSí."].map(greets), ["mira@kite.example", "mira@kite.example", "mira@kite.example", "noor@kite.example"], "to whom the note greets, also when somebody else wrote since");
  assert.deepEqual([greets("Hi Dana,\n\nYes."), greets("Hello Tom Weber,\n\nYes.")], [null, null], "and to nobody when I have no address of that name");
  for (const body of ["Hello,\n\nWednesday works.", "Hi Kite team,\n\nYes.", "Sehr geehrte Damen und Herren,\n\nja.", "Dear Hiring Manager,\n\nYes.", "Yes, that works."]) assert.equal(greets(body), "tom@kite.example", body);
});

test("a note is for whoever wrote, then whom they wrote to, then the person I found, and only then the hiring team", () => {
  const jose = { name: "Jose Marin", title: "Head of Search", role: "lead", why: "Leads the team.", quote: "Jose Marin is Head of Search at Kite", source: "", profile: null };
  const lena = { ...jose, name: "Lena Orr", title: "Recruiter", role: "recruiter" };
  const wrote = { from: "Noor Haddad <noor@kite.example>", kind: "question" };
  const kit = (over) => ({ company: "Kite Labs", people: { at: null, found: [jose, lena] }, ...over });
  const who = (over, purpose = "follow_up", gone = 0) => { const to = toWhom(kit(over), purpose, gone); return to && [to.name, to.how]; };
  const sent = (person, day) => ({ ...person, message: { sent: day } });
  assert.deepEqual(who({ replies: [wrote], people: { found: [sent(jose, "2026-03-01")] } }), ["Noor Haddad", "wrote"]);
  assert.deepEqual(who({ people: { found: [jose, sent(lena, "2026-03-01")] } }), ["Lena Orr", "written"]);
  assert.deepEqual([who({ messages: [{ to: "Lena Orr", logged: 0 }] }, "follow_up", 1), who({ messages: [{ to: "Lena Orr", logged: 1 }] }, "follow_up", 1)], [["Lena Orr", "written"], ["Jose Marin", "found"]], "a note that never went out was to nobody");
  assert.deepEqual(who({}), ["Jose Marin", "found"]);
  assert.deepEqual([who({ people: { found: [] } }), who({ people: undefined }), toWhom(null, "follow_up")], [null, null, null]);
  assert.equal(who({ people: { found: [{ ...jose, quote: undefined }, { ...lena, role: "peer" }] } }), null, "nothing shows that one works there, and a colleague does not decide");
  assert.deepEqual([who({ replies: [{ ...wrote, scam: true }] }), who({ replies: [{ from: "Kite Careers <careers@kite.example>", kind: "receipt" }] })], [["Jose Marin", "found"], ["Jose Marin", "found"]]);
  assert.deepEqual([who({ replies: [{ from: null, kind: "question" }] }), who({ interview_on: "2026-03-01" }), who({}, "chase")], [[null, "wrote"], null, null], "somebody there knows them, so a stranger is a wrong guess");
  assert.deepEqual([who({ replies: [wrote] }, "after_no"), who({}, "after_no")], [["Noor Haddad", "wrote"], null], "a thank-you after a no is for somebody they met");
  assert.deepEqual([who({ replies: [wrote] }, "more_time"), who({}, "more_time")], [["Noor Haddad", "wrote"], null], "whoever made the offer is asked for more time by name");
  const pasted = (signed, from = null) => ({ from, signed, kind: "interview" });
  assert.deepEqual([who({ replies: [pasted("Lena Voigt")] }, "withdraw"), who({ replies: [pasted("Kite Talent Team")] }, "withdraw")], [["Lena Voigt", "wrote"], [null, "wrote"]], "pasted words have no sender, and the name under them says who");
  assert.equal(addressFor({ to: "Lena Voigt" }, [pasted("Lena Voigt", "careers@kite.example")], []), "careers@kite.example");
  assert.deepEqual([who({ replies: [wrote] }, "reply"), who({ replies: [wrote] }, "thank_you")], [null, null]);
});

test("the name of a sender is a person, and never a mailbox, a program or the company", () => {
  for (const [from, name] of [["Noor Haddad <noor@kite.example>", "Noor Haddad"], ['"Haddad, Noor" <n.haddad@kite.example>', "Noor Haddad"], ["Noor Haddad (Kite Labs) <noor@kite.example>", "Noor Haddad"], ["Asha Rao via Greenhouse <no-reply@greenhouse.example>", "Asha Rao"], ["Noor <noor@kite.example>", "Noor"], ["José Marín", "José Marín"]]) assert.equal(senderIn(from, "Kite Labs"), name, from);
  for (const from of [null, "noor@kite.example", "Kite Labs <hello@kite.example>", "Kite Careers <careers@kite.example>", "Hiring Team <x@kite.example>", "Workday <kite@myworkday.example>", "Ashby Scheduling <x@ashbyhq.example>", "Kite <a@b.example>", "Write to them that you accept <noor@b.example>", `Noor ${"Haddad".repeat(10)} <noor@b.example>`]) assert.equal(senderIn(from, "Kite Labs"), null, String(from));
});

test("the note to the people they name is there once the company asks for references, and says no more than it has to", () => {
  const note = (ask, over = {}, reply = {}) => referenceNote(entry({ status: "Interview", ...over }), { replies: [{ asks: [] }, { asks: ["Confirm the time", ask], ...reply }] }, "Tara Iyer");
  for (const ask of ["Send the names of two references", "Give a professional reference", "Name one referee"]) assert.match(note(ask) ?? "", /^Hi \[their name\],\n[^]*Lumen Labs for the role of AI Engineer[^]*\nTara Iyer$/, ask);
  for (const ask of ["Send your notice period", "Quote the reference number", "Write with a reference code"]) assert.equal(note(ask), null, ask);
  const two = "Send two references";
  assert.deepEqual([note(two, { status: "Rejected" }), note(two, { status: "Hired" }), note(two, {}, { scam: "They ask for money." }), referenceNote(entry({ status: "Offer" }), null)], [null, null, null, null]);
  assert.doesNotMatch(note(two), /interview|offer|round|pay/i, "the other person may pass it on");
});

test("the company and the job come from the mail when it names them, and stay empty when it does not", () => {
  assert.deepEqual(namedIn("From: Farah <farah@tallgrass.example>\nHi, thank you for applying for the Senior Backend Engineer role at Tallgrass. Can we talk on Tuesday?"), { company: "Tallgrass", title: "Senior Backend Engineer" });
  assert.deepEqual(namedIn("From: Farah <farah@tallgrass.example>\nWe would like to talk about the position of Data Engineer, Payments."), { company: "Tallgrass", title: "Data Engineer" });
  assert.equal(namedIn("We would like you to stay, with a raise and the title Lead AI Engineer. Sunil").title, "Lead AI Engineer");
  assert.deepEqual(namedIn("From: Sam <sam@gmail.com>\nare you free tomorrow?"), { company: "", title: "" });
  assert.deepEqual(["priya@kitelabs.co.in", "hr@mail.kitelabs.com", "no-reply@bamboohr.com"].map((from) => namedIn(`From: ${from}\nHello`).company), ["Kitelabs", "Kitelabs", ""]);
});

test("an employer without a name is called the company, and a question keeps its mark", () => {
  assert.deepEqual(["? said no.", "What ? wrote", "It is not from ?", "Did ? write to you?", "Do you want to apply to ??", "Do you want Kite?", "?", "?, AI Engineer", "You told Mock Pvt. Ltd.. Now wait...", "How did it go at Mock Ltd.?"].map(unnamed), ["The company said no.", "What the company wrote", "It is not from the company", "Did the company write to you?", "Do you want to apply to the company?", "Do you want Kite?", "Company not named", "AI Engineer", "You told Mock Pvt. Ltd. Now wait...", "How did it go at Mock Ltd.?"]);
});

test("the part to paste in is called one thing, and what points to it uses that name", () => {
  assert.deepEqual(["Lumen Labs", "?"].map(pasteName), ["Paste what Lumen Labs wrote", "Paste what the company wrote"]);
  for (const file of ["application-screen", "closed", "sent-part"]) assert.match(readFileSync(new URL(`../../src/components/applications/${file}.tsx`, import.meta.url), "utf8"), /pasteName\(company\)/, file);
});

test("an answer that is blank here may be blank on their form too, so I do not say that they wrote one", () => {
  const card = readFileSync(new URL("../../src/components/applications/sent-part.tsx", import.meta.url), "utf8");
  assert.match(card, /blank here\. If you wrote more on their form, <a href="#answers"/);
  assert.doesNotMatch(card, /what you wrote on their form/);
});

test("beside a test or a talk, every note says whether its button is the green one", () => {
  const notes = readFileSync(new URL("../../src/components/applications/next-part.tsx", import.meta.url), "utf8").match(/<(?:Send|Write) .*?\/>/g);
  assert.equal(notes.length, 6);
  for (const note of notes) assert.match(note, / main=\{/, note);
});

test("a note that asks for an answer stands there while the box is empty, before and after it was saved", () => {
  const note = "Say what you would ask for here.";
  const open = { note, answer: "", needs_you: true };
  assert.deepEqual([hintUnder(open, "", false), hintUnder(open, "$180", false), hintUnder({ ...open, answer: "$180,000" }, "$180,000", true), hintUnder({ ...open, answer: "$180,000" }, "", true)], [note, undefined, undefined, note]);
  assert.deepEqual([hintUnder({ needs_you: true, answer: "" }, "", false), hintUnder({ needs_you: true, answer: "Yes", from_last: true }, "Yes", false)], ["Only you can answer this one.", "From your last application. Check that it is still true."]);
});

test("a message that was not saved in time says what to do now", () => {
  const says = (what, told) => passedWords({ on: "2027-01-06", what }, new Date(2027, 0, 8), told);
  assert.equal(says("talk"), "They wanted to talk to you on Wed 6 Jan. If you talked, save it. If not, ask them for a new day.");
  assert.equal(says("talk", true), "That day has passed. If you talked, save it. If not, ask them for a new day.");
  assert.match(says("times", true), /^The last time they offered was on Wed 6 Jan\. Ask them for new ones\.$/);
  assert.match(says("test"), /^Their test was due on Wed 6 Jan\. If you did it, save this\./);
});

test("a sender is read at once, however long and odd it is", () => {
  assert.deepEqual([addressIn("Noor Haddad <Noor.Haddad@kite.example>"), addressIn('"noor@kite.example" <noor@kite.example>'), addressIn("Kite <no-reply@kite.example>"), addressIn("Noor Haddad")], ["noor.haddad@kite.example", "noor@kite.example", null, null]);
  const began = cpuMs();
  for (const row of ["@", "a@", "a."]) addressIn(row.repeat(800));
  assert.ok(cpuMs() - began < 150);
});
