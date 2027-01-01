import assert from "node:assert/strict";
import { test } from "node:test";
import { fillValues, matchFields, withTheirs } from "../../src/lib/apply/match-answers.mjs";
import { pastAnswers } from "../../src/lib/apply/past-fields.mjs";

// Everyone here is made up.
const past = {
  jobs: [
    { title: "Tester", company: "Farco", place: "Testville", dates: "Mar 2024 - Now", from: { year: 2024, month: 3 }, to: null, now: true, did: ["- Built 9 forms", "- Cut errors"] },
    { title: "Helper", company: "Oldco", place: "", dates: "2019 - Feb 2022", from: { year: 2019, month: null }, to: { year: 2022, month: 2 }, now: false, did: [] },
  ],
  schools: [{ school: "Example Institute", degree: "BSc", subject: "Physics", result: "8.4/10", dates: "2019", from: null, to: { year: 2019, month: null }, now: false }],
  languages: [], skills: "Python, Docker",
};
const fields = (...all) => all.map((field, i) => ({ id: `f${i}`, type: "text", ...(typeof field === "string" ? { label: field } : field) }));
const said = (all, used) => { const { answers } = pastAnswers(all, past, used); return all.map(({ id }) => { const a = answers.get(id); return a && (a.value || a.note || null); }); };

test("each job on the form gets one job of the CV, with its dates as each field takes them", () => {
  const job = ["Job Title*", "Company*", "Location", { label: "I currently work here", type: "checkbox" }, "From (MM/YYYY)", "To", { label: "Role Description", type: "textarea" }];
  assert.deepEqual(said(fields(...job, ...job)), [
    "Tester", "Farco", "Testville", "Yes", "03/2024", "You work there now, so this stays empty.", "- Built 9 forms\n- Cut errors",
    "Helper", "Oldco", null, "No", "2019", "February 2022", null,
  ]);
  const months = { label: "Start date month", type: "select", options: ["Jan", "Feb", "Mar"] };
  assert.deepEqual(said(fields("Company", "Title", months, { label: "Start date year", type: "number" }, { label: "Description", type: "textarea", maxLength: 20 })), ["Farco", "Tester", "Mar", "2024", "- Built 9 forms"], "whole lines only");
  assert.deepEqual(said(fields("Company", "Title", { label: "Start date", type: "date" })), ["Farco", "Tester", "Your CV says March 2024, and the form wants a day too."], "no day is made up");
  assert.deepEqual(said(fields("School", "Degree", "Field of Study", "Overall Result (GPA)", "Start year", "Graduation year")), ["Example Institute", "BSc", "Physics", "8.4/10", null, "2019"]);
  assert.deepEqual(said(fields("Company", "Title", "End date"), { jobs: 2, schools: 0 }), Array(3).fill("Your CV has 2 jobs, and this asks for one more."));
});

test("a job they told me they left is not where they work now, whatever the CV says", () => {
  const { answers } = pastAnswers(fields("Company", "I currently work here", "To", "Current company"), { ...past, jobs: [{ ...past.jobs[0], now: false, left: true }] });
  assert.deepEqual([...answers.values()].map(({ value, note }) => value ?? note), ["Farco", "No", "You told me that you left, and your CV does not say when."]);
});

test("a question about where they work gets the name, and nothing else", () => {
  for (const label of ["Where have you most recently worked?", "Where do you currently work?*", "What company do you work for now?", "Most recent employer"]) assert.deepEqual(said(fields(label)), ["Farco"], label);
  assert.deepEqual(said(fields("Where have you worked?", "Where do you work best?", "Where did you last work in a team?")), [undefined, undefined, undefined], "these want more than a name");
  const left = { ...past, jobs: past.jobs.map((job) => ({ ...job, now: false })) };
  const asked = fields("Where did you last work?", "Where do you work?");
  assert.deepEqual(asked.map(({ id }) => pastAnswers(asked, left).answers.get(id)?.value), ["Farco", undefined], "without a job, only the last one can be named");
});

test("their highest degree is one they finished, and of a kind I can place", () => {
  const [bachelor] = past.schools;
  const school = (degree, more = {}) => ({ ...bachelor, school: `${degree} School`, degree, ...more });
  const asked = fields("Highest Qualification Held *", { label: "Highest level of education", type: "select", options: ["High school", "Bachelor’s degree", "Master’s degree", "PhD"] }, "College/ University Name");
  const answered = (...schools) => [...pastAnswers(asked, { ...past, schools }).answers.values()].map(({ value }) => value);
  assert.deepEqual(answered(bachelor), ["BSc", "Bachelor’s degree", "Example Institute"]);
  assert.deepEqual(answered(bachelor, school("M.Tech")), ["M.Tech", "Master’s degree", "M.Tech School"]);
  assert.deepEqual(answered(school("MBA", { now: true }), school("PhD", { to: { year: 2999, month: null } }), bachelor), ["BSc", "Bachelor’s degree", "Example Institute"], "one they are still at is not held");
  assert.deepEqual(answered(bachelor, school("Diploma in Design")), [], "nobody can say which is higher");
  const exams = ["HSC", "S.S.C.", "Class XII (CBSE)", "10th", "12th Standard", "Higher Secondary Certificate", "Intermediate, MPC", "AISSCE"].map((exam) => school(exam));
  assert.deepEqual(answered(...exams, bachelor), ["BSc", "Bachelor’s degree", "Example Institute"], "a school exam is below every degree");
  assert.deepEqual(answered(...exams), [], "two exams of a school say nothing about which is higher");
  for (const course of ["Google Data Analytics Certificate", "Full Stack Bootcamp"]) assert.deepEqual(answered(school(course), school("HSC")), [], `${course} is no degree`);
  for (const course of ["12 Month PG Diploma in Management", "10-week Programme in Data Science"]) assert.deepEqual(answered(school(course), bachelor), [], `${course} is no school exam`);
  assert.deepEqual(answered(school("HSC (M.S. Board)"), bachelor), ["BSc", "Bachelor’s degree", "Example Institute"], "M.S. is the state here, and no Master of Science");
  assert.deepEqual(said(fields("College/ University Name")), [undefined], "which one, the form does not say");
  const survey = { label: "What is your highest level of education completed?", type: "radio", options: ["BSc or BA", "Advanced degree", "Decline to self-identify"] };
  assert.deepEqual(said(fields(survey, { ...survey, options: survey.options.slice(0, 2) })), [undefined, "BSc or BA"], "a survey about who they are stays theirs");
});

test("the same words about something else are left alone", () => {
  assert.deepEqual(said(fields("Referee name", "Company", "Title", "Email")), Array(4).fill(undefined), "a referee has a company too");
  assert.deepEqual(said(fields("Start date", "Location", "Current company", "Skills")), [undefined, undefined, "Farco", "Python, Docker"]);
  assert.deepEqual(said(fields("Position", "First name", "Last name", "City", "Start date")), Array(5).fill(undefined), "the job they apply for, and when they could start");
  assert.equal(said(fields("Job title", "Start date", "End date", "Description"))[0], said(fields("Job title", "Company", "Start date"))[0], "a job they had, on a form that calls the company something else");
  assert.equal(said(fields("Company", "Title", "From", "To", "Location")).at(-1), undefined, "after the dates it is where they live");
});

test("the place of a job or a school is never the one where they live", () => {
  const at = ["Your CV says “Testville”.", "Your CV does not say where this job is."];
  assert.deepEqual(said(fields("Company", "Title", "City", "Country", "From", "To")).slice(2, 4), ["Testville", at[0]]);
  assert.deepEqual(said(fields("School", "City", "Country", "Degree", "Graduation year")), ["Example Institute", ...Array(2).fill("Your CV does not say where this school is."), "BSc", "2019"]);
  const job = ["Company", "Title", "From", "To", "Location", "Country"];
  assert.deepEqual(said(fields(...job, ...job)).filter((_, i) => i % 6 > 3), ["Testville", at[0], null, at[1]], "each job has the field, so the last one is no other question");
  assert.deepEqual(said(fields("Company", "Title", "From", "To", "Location", "Description")).slice(-2), ["Testville", "Built 9 forms. Cut errors"]);
  assert.deepEqual(said(fields("Company", "Title", "From", "To", "Country", "Why us?")).slice(-2), [undefined, undefined], "after the last dates it is where they live");
  assert.deepEqual(said(fields("Name", "City", "Country", "School", "Degree")).slice(0, 3), Array(3).fill(undefined));
});

test("what the CV says is typed, and on a later page neither over their words nor with a doubt in it", () => {
  const all = fields("Company", "Job title", "Start date year", "End date year", "Why us?", "How would you test a form?");
  const kit = { company: "Acme", answers: [{ question: "Why us?", answer: "I led 90 people.", options: [], doubts: [{ quote: "90 people" }] }, { question: "How would you test a form?", answer: "By hand first.", options: [] }] };
  const questions = matchFields({ fields: all, kit, profile: {}, history: pastAnswers(all, past).answers });
  assert.deepEqual(questions.slice(0, 4).map((q) => [q.value, q.from, q.yours]), [["Farco", "cv", false], ["Tester", "cv", false], ["2024", "cv", false], ["", "cv", false]]);
  const later = withTheirs(questions, { f0: "Farco Group", f1: "tester" });
  assert.deepEqual(later.map((q) => [q.value, q.suggestion, q.there]), [["", "Farco", "Farco Group"], ["Tester", undefined, "tester"], ["2024", undefined, undefined], ["", undefined, undefined], ["", "I led 90 people.", undefined], ["By hand first.", undefined, undefined]]);
  assert.deepEqual(fillValues({ questions: later.filter((q) => !q.there), profile: {} }), { f2: "2024", f5: "By hand first." });
});
