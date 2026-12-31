// Each way an employer's form is built today, on my own copies of them. Everyone here is made up, and nothing may be sent.
//
// Run from web/: node --experimental-strip-types --test tests/lib/apply-layouts.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { toolRequired } from "../../../tests/required-tools.mjs";
import "../helpers/web-ts-alias-loader.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const folder = mkdtempSync(join(tmpdir(), "apply-layouts-"));
const cv = join(folder, "cv.pdf");
writeFileSync(cv, "%PDF-1.4\n");
const profile = { candidate: { full_name: "Tara Quill", email: "tara@example.test", phone: "+91 90000 00000", linkedin: "linkedin.example.test/tara", location: "Pune, India" }, location: { country: "India", needs_visa_in: ["Poland"] } };
const { extractForm } = await import("../../src/lib/apply/extract.ts");
const { fillSession } = await import("../../src/lib/apply/session.ts");
const { readAnswers } = await import("../../src/lib/apply/diagnose.ts");
const { fillValues, matchFields, unwritten } = await import("../../src/lib/apply/match-answers.mjs");
const { pastAnswers } = await import("../../src/lib/apply/past-fields.mjs");
const past = { jobs: [{ title: "Data Engineer", company: "Farco", place: "Pune", from: { year: 2021, month: 3 }, to: null, now: true, dates: "Mar 2021 - Present", did: ["Built it"] }], schools: [], languages: [], skills: "" };

const seen = [];
let browser;
const server = createServer((req, res) => {
  if (req.url !== "/favicon.ico") seen.push(`${req.method} ${req.url}`);
  const name = req.url.slice(1);
  if (!/^[a-z]+$/.test(name) || name === "submitted") return res.writeHead(404).end();
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(readFileSync(join(here, `../fixtures/layout-${name}.html`)));
});
before(async () => {
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  browser = await chromium.launch({ channel: "chrome", headless: true }).catch((err) => { if (toolRequired("browser")) throw err; });
});
after(async () => {
  await browser?.close();
  server.close();
  rmSync(folder, { recursive: true, force: true });
});

/** Read the form, fill it as the app would, and say what is in it afterwards. */
async function fill(name, answers = [], more = {}, before = {}) {
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  page.setDefaultNavigationTimeout(30_000); // the first page of a cold browser is slow on a busy computer
  await page.goto(`http://127.0.0.1:${server.address().port}/${name}`, { waitUntil: "load" });
  seen.length = 0;
  const frame = page.frames().at(-1); // the form, also when it stands in a frame of the page
  const { fields } = await extractForm(frame);
  const questions = matchFields({ fields, kit: { answers: [{ question: "Which of these have you used?", answer: "Python, Kafka" }, ...answers.map(([question, answer]) => ({ question, answer, from_you: true }))] }, profile: { ...profile, ...more }, history: pastAnswers(fields, { ...past, ...before }).answers });
  const id = `layout-${name}`;
  globalThis.__coApplySessions.set(id, { id, url: page.url(), title: "", fields, page, frame, createdAt: Date.now() });
  const { steps, issues } = await fillSession(id, fillValues({ questions, profile }), fields, cv, "Tara-Quill-CV.pdf");
  globalThis.__coApplySessions.delete(id);
  const there = Object.values(await readAnswers(frame));
  const files = await frame.locator("input[type=file]").evaluateAll((all) => all.map((box) => box.files[0]?.name ?? null));
  const typed = await frame.locator("input:not([type=file], [type=hidden], [type=submit]), textarea, select").evaluateAll((all) => Object.fromEntries(all.filter((box) => (/^(checkbox|radio)$/.test(box.type) ? box.checked : box.value)).map((box) => [box.name || box.id, box.value]).map(([key, value], i, all) => [key, all.filter(([other]) => other === key).map(([, one]) => one).join(", ")])));
  assert.deepEqual(seen, [], "nothing left the page");
  await page.close();
  return { fields, questions, steps, issues, there, files, typed, asked: fields.map(({ label, type, required }) => `${label}${required ? " (needed)" : ""}: ${type}`) };
}
const layout = (name, about, check, answers, more, before) => test(`${name}: ${about}`, async (t) => (browser ? check(await fill(name, answers, more, before)) : t.skip("Chrome did not start")));

layout("greenhouse", "a button named Attach takes its group's name, and the CV goes to the CV only", ({ asked, files, typed }) => {
  assert.deepEqual(asked, ["First Name (needed): text", "Email (needed): text", "Resume/CV* (needed): file", "Cover Letter: file", "LinkedIn Profile: text"]);
  assert.deepEqual(files, ["Tara-Quill-CV.pdf", null]);
  assert.deepEqual(typed, { first_name: "Tara", email: "tara@example.test", question_1: "https://linkedin.example.test/tara" });
});

layout("lever", "tick boxes and choices that share a name keep their question", ({ asked, files, typed }) => {
  assert.deepEqual(asked, ["Resume/CV ✱ (needed): file", "Full name✱ (needed): text", "Email✱ (needed): email", "What did you build last?✱ (needed): textarea", "Which of these have you used?✱ (needed): checkbox", "Can you travel twice a year?✱ (needed): radio"]);
  assert.deepEqual(files, ["Tara-Quill-CV.pdf"]);
  assert.deepEqual(typed, { name: "Tara Quill", email: "tara@example.test", "cards[1][field1]": "Python, Kafka" });
});

layout("ashby", "a file box that is not drawn still gets the CV, and the one that reads a CV into the form does not", ({ asked, files }) => {
  assert.deepEqual(asked, ["Name (needed): text", "Email (needed): email", "Resume (needed): file", "Why Northwind?: textarea"]);
  assert.deepEqual(files, [null, "Tara-Quill-CV.pdf"]);
});

layout("workday", "its file box is found, and its box for robots is neither shown nor filled", ({ asked, files, typed }) => {
  assert.deepEqual(asked, ["First Name* (needed): text", "Phone Number* (needed): text", "Resume/CV: file"]);
  assert.deepEqual(files, ["Tara-Quill-CV.pdf"]);
  assert.deepEqual(typed, { "legalName--firstName": "Tara", phoneNumber: "+91 90000 00000" });
});

// The next ones are my own copies too, made from what I know of these sites. None of them was read from a real one.
layout("recruitee", "the flag at the phone is no question, and a tile over a file box takes its name from the heading", ({ asked, files, typed }) => {
  assert.deepEqual(asked, ["Full name* (needed): text", "Email address* (needed): email", "Phone number* (needed): tel", "CV or resume* (needed): file", "Cover letter: file", "Do you need a visa to work in Poland?* (needed): radio", "What is your notice period?: text", "Yes, Northwind may keep my details for one year.* (needed): checkbox"]);
  assert.deepEqual(files, ["Tara-Quill-CV.pdf", null]);
  assert.deepEqual(typed, { "candidate.name": "Tara Quill", "candidate.email": "tara@example.test", "candidate.phone": "+91 90000 00000", "candidate.openQuestionAnswers.0.flag": "true" }, "what they agree to is theirs to tick");
});

layout("smartrecruiters", "parts inside parts give their names, and their file box the heading over it", ({ asked, files, typed }) => {
  assert.deepEqual(asked, ["First name* (needed): text", "Last name* (needed): text", "Email* (needed): text", "Confirm your email* (needed): text", "City: select", "Phone number: tel", "Resume: file", "Let the company know about your interest in working there: textarea", "I have read the privacy notice and I agree. (needed): checkbox"]);
  assert.deepEqual(files, ["Tara-Quill-CV.pdf"]);
  assert.deepEqual(Object.values(typed), ["Tara", "Quill", "tara@example.test", "tara@example.test", "Pune, Maharashtra, India", "+91 90000 00000"]);
});

layout("icims", "a star behind a label needs an answer, and a list that is a link is chosen", ({ asked, files, typed, issues }) => {
  assert.deepEqual(asked, ["Resume* (needed): file", "First Name (needed): text", "Last Name (needed): text", "Email (needed): text", "Type: select", "Number: text", "Country: select", "Available from: select", "Day: select", "Year: select"]);
  assert.deepEqual(files, ["Tara-Quill-CV.pdf"]);
  assert.deepEqual(typed, { "PersonProfileFields.FirstName": "Tara", "PersonProfileFields.LastName": "Quill", "PersonProfileFields.Email": "tara@example.test", "-1_PersonProfileFields.AddressCountry": "IN" });
  assert.deepEqual(issues, []);
});

layout("workdaylists", "a list that is a button has its label as its name, and a date the box around it", ({ asked, typed, issues, steps, fields }) => {
  assert.deepEqual(asked, ["How Did You Hear About Us?* (needed): select", "Have you worked for Northwind before?* (needed): radio", "Country* (needed): select", "Phone Device Type* (needed): select", "Phone Number* (needed): text", "Job Title* (needed): text", "Company* (needed): text", "From month* (needed): text", "From year* (needed): text"]);
  assert.deepEqual(typed, { phoneNumber: "+91 90000 00000", jobTitle: "Data Engineer", companyName: "Farco", "workExperience-4--startDate-dateSectionMonth-input": "03", "workExperience-4--startDate-dateSectionYear-input": "2021" });
  assert.equal(steps.find((step) => step.fieldId === fields[2].id).ok, true, "the country is chosen");
  assert.deepEqual(issues.map(({ code, labels }) => [code, labels]), [["required-empty", ["Have you worked for Northwind before?*", "Phone Device Type*"]], ["fill-unverified", ["How Did You Hear About Us?*"]]]);
});

layout("mui", "a list that is a box of its own is one question, not two, and says its choice in any letters", ({ asked, typed, issues, there }) => {
  assert.deepEqual(asked, ["Full name * (needed): text", "Country * (needed): select", "employee_number: text", "Interview language: select", "Resume: file"]);
  assert.deepEqual([typed, issues], [{ full: "Tara Quill", country: "India" }, []]);
  assert.ok(there.includes("日本語"), there.join());
});

layout("company", "traps stay empty and out of sight, and a file nobody named is left to the person", ({ asked, files, typed, questions }) => {
  assert.deepEqual(asked, ["Your name * (needed): text", "Email * (needed): email", "Your CV * (needed): file", ": file"]);
  assert.deepEqual(files, ["Tara-Quill-CV.pdf", null]);
  assert.deepEqual(typed, { fullname: "Tara Quill", mail: "tara@example.test" });
  assert.deepEqual(questions.filter((q) => q.by_hand).map((q) => q.label), ["A file with no name"]);
});

layout("choices", "choices that the page draws itself are read, chosen once and looked at again", ({ asked, there, questions, steps, issues, fields }) => {
  assert.deepEqual(asked, ["Full name * (needed): text", "Email * (needed): email", "Can you travel twice a year? * (needed): radio", "Which shift suits you?: radio", "Do you drive?: radio", "Which of these have you used?: checkbox", "I have worked from home before: checkbox",
    "How many people did you lead?: radio", "Do you work at Tolva now?: radio", "Do you know anybody here?: radio", "I have read the privacy notice: checkbox", "Anything else?: textarea"]);
  assert.deepEqual(fields.filter(({ options }) => options?.length).map(({ options }) => options.join("|")), ["Yes|No", "Early|Late", "Often|Never", "Python|Cobol|Kafka", "None|1 to 5|6 or more", "Yes|No", "Yes|No"]);
  assert.deepEqual(there, ["Tara Quill", "tara@example.test", "Yes", "Late", "Never", "Python, Kafka", "yes", "1 to 5"]);
  assert.deepEqual(questions.filter((q) => q.by_hand).map((q) => q.label), ["I have read the privacy notice"]);
  const lost = fields.filter(({ label }) => /work at Tolva|know anybody/.test(label)).map(({ id }) => id); // one takes no press, and to press the other would send the form
  assert.deepEqual(steps.filter(({ ok }) => !ok).map(({ fieldId }) => fieldId), lost);
  assert.deepEqual(issues.flatMap(({ ids }) => ids ?? []).sort(), [...lost].sort());
}, [["Can you travel twice a year?", "Yes"], ["Which shift suits you?", "Late"], ["Do you drive?", "Never"], ["I have worked from home before", "yes"], ["How many people did you lead?", "1 to 5"], ["Do you work at Tolva now?", "No"], ["Do you know anybody here?", "No"]]);

layout("jazzhr", "boxes to tick with a name each are one question, but for those to agree to", ({ asked, fields, typed }) => {
  assert.deepEqual(asked, ["Full name* (needed): text", "Email* (needed): email", "Can you work on weekends?* (needed): checkbox", "Do you live near Pune?* (needed): checkbox", "Which of these have you used?* (needed): checkbox", "I have a laptop of my own: checkbox", "I agree to the terms: checkbox"]);
  assert.deepEqual(fields.map(({ options }) => options?.join("|")).filter(Boolean), ["Yes|No", "Yes", "Python|Cobol|Kafka"]);
  assert.deepEqual(typed, { n: "Tara Quill", m: "tara@example.test", "q7-2": "No", "s.0": "918c", "s.2": "aa01" });
}, [["Can you work on weekends?", "No"]]);

layout("gem", "choices without a name belong to the words over them", ({ asked, fields, there }) => {
  assert.deepEqual(asked, ["Full name: text", "Email: text", "Can you travel twice a year? * (needed): radio", "Where would you like to work? * (needed): radio"]);
  assert.deepEqual(fields.flatMap(({ options }) => (options ? [options.join("|")] : [])), ["Yes|No", "Pune|Delhi|At home"]);
  assert.deepEqual(there, ["Tara Quill", "tara@example.test", "No", "At home"]);
}, [["Can you travel twice a year?", "No"], ["Where would you like to work?", "At home"]]);

layout("teamtailor", "the word for a screen reader behind a star is no part of the name", ({ asked, typed }) => {
  assert.deepEqual(asked, ["Do you live in Testland now?* We can only hire people who do. (needed): radio", "First name* (needed): text", "Nachname* (needed): text", "Email* (needed): email", "Portfolio* (needed): text"]);
  assert.deepEqual(typed, { "c[first_name]": "Tara", "c[last_name]": "Quill", "c[email]": "tara@example.test" });
});

layout("workable", "the box that hands on the choice of a list is no question, and says that the list is needed", ({ asked }) => {
  assert.deepEqual(asked, ["Full name (needed): text", "Email (needed): email", "Which shift suits you? (needed): select"]);
});

layout("units", "a unit beside a box is part of the question, and so is the name around the boxes of one pay", ({ asked, typed }) => {
  assert.deepEqual(asked, ["Full name: text", "Email: email", "Notice period (weeks) * (needed): number", "Expected salary (€ per year): number", "Expected gross salary (€): number", "Expected CTC (in LPA): number", "Years with Kafka: number", "Country Code: text", "Phone Number (needed): text", "Desired salary: amount* (needed): text", "Desired salary: currency* (needed): select", "Desired salary: payment period* (needed): select"]);
  assert.deepEqual(typed, { n: "Tara Quill", m: "tara@example.test", w: "4", p: "60000", g: "60000", d: "+91", h: "90000 00000", c: "EUR", t: "per year" }, "the two lists show their first choice by themselves");
}, [], { cover_letter: { notice_period_days: 28 }, compensation: { target_range: "€60,000", currency: "EUR" } });

layout("keka", "the CV goes in, a unit in its own box counts, and what only a calendar takes stays with the person", ({ asked, typed, files, questions, issues }) => {
  assert.deepEqual(asked, ["Resume: file", "First Name * (needed): text", "Last Name * (needed): text", "Email * (needed): email", "Additional Documents: file", "Portfolio, 10MB max: file", "Date of Birth * (needed): text", "Experience (years) * (needed): number", "Experience (months)* (needed): select",
    "Current Salary (INR) * (needed): number", "Expected Salary (INR) * (needed): number", "Last Salary: currency: select", "Last Salary (AED): number", "Available To Join (in days) * (needed): number", "Current Location * (needed): text",
    "Company Name: text", "Designation: text", "Currently working here: checkbox", "Date of Joining: text", "Date of Relieving: text", "Location: text", "Course: text", "Branch/ Specialization: text", "Start of Course: text", "End of Course: text", "University/ College: text", "Location: text",
    "Last/ Current Employer: text", "How soon you can join if selected? * (needed): text", "By applying, you hereby accept the data processing terms: checkbox"]);
  assert.deepEqual(files, ["Tara-Quill-CV.pdf", null, null]);
  assert.deepEqual(typed, { firstName: "Tara", lastName: "Quill", email: "tara@example.test", "workExperience.years": "5", "workExperience.months": "6", "": "Years, Months", "currentSalary.currency": "INR", "expectedSalary.currency": "INR", "expectedSalary.amount": "40,00,000", "lastSalary.currency": "AED", "fields.availability.answer": "60", "fields.currentLocation.answer": "Pune, India",
    "ExperienceDetails[0].companyName": "Farco", "ExperienceDetails[0].designation": "Data Engineer", "ExperienceDetails[0].isCurrentlyWorking": "on", "ExperienceDetails[0].location": "Pune", "EducationDetails[0].degree": "B.Tech", "EducationDetails[0].branch": "Computer Science", "EducationDetails[0].university": "Pune Institute", q0: "Farco", q1: "After my notice period of 60 days" });
  assert.deepEqual(questions.filter((q) => q.by_hand === "choose").map((q) => [q.label, q.note]), [["Date of Birth", "This is personal, so I never fill it in."], ["Date of Joining", "Your CV says March 2021, and the form wants a day too."], ["Start of Course", "Your CV says 2016, and the form wants a day too."]]);
  assert.equal(questions.find((q) => q.label === "End of Course").note, "Your CV says 2020, and the form wants a day too.");
  assert.deepEqual(issues.map(({ code }) => code), ["required-empty"], "their date of birth and their pay now are theirs to give");
}, [], { candidate: { ...profile.candidate, years_of_experience: 5.5 }, cover_letter: { notice_period_days: 60 }, compensation: { target_range: "₹40 lakh", currency: "INR" } },
  { schools: [{ school: "Pune Institute", degree: "B.Tech", subject: "Computer Science", result: "", from: { year: 2016, month: null }, to: { year: 2020, month: null }, now: false, dates: "2016 - 2020" }] });

test("a file the page threw away is said not to be attached, and one it took and cleared is", async (t) => {
  if (!browser) return t.skip("Chrome did not start");
  for (const [does, codes] of [["", ["fill-mismatch"]], ["document.querySelector('p').textContent = this.files[0].name;", []]]) {
    const page = await browser.newPage();
    await page.setContent(`<label>Resume <input type="file" onchange="${does} this.value = ''"></label><p></p>`);
    const { fields } = await extractForm(page.mainFrame());
    globalThis.__coApplySessions.set("cleared", { id: "cleared", url: "about:blank", title: "", fields, page, frame: page.mainFrame(), createdAt: Date.now() });
    const { issues } = await fillSession("cleared", {}, fields, cv, "Tara-Quill-CV.pdf");
    globalThis.__coApplySessions.delete("cleared");
    assert.deepEqual(issues.map((issue) => issue.code), codes);
    await page.close();
  }
});

test("a question I could not read is left to the person, never answered", () => {
  const [question] = matchFields({ fields: [{ id: "co0", type: "radio", label: "", required: true, options: ["Yes", "No"] }], kit: {}, profile });
  assert.equal(question.label, "A question I could not read");
  assert.deepEqual(unwritten([question]), []);
});

layout("files", "the button of a file box or a label further out says which file it wants, and a label can say \"Enter\"", ({ asked, files, typed }) => {
  assert.deepEqual(asked, ["Enter Full Name: text", "Email: email", "Enter Mobile No.: text", "What is your current location?: text", "Upload Resume: file", "Cover Letter: file", ": file"]);
  assert.deepEqual(files, ["Tara-Quill-CV.pdf", null, null]);
  assert.deepEqual(typed, { n: "Tara Quill", m: "tara@example.test", p: "+91 90000 00000", w: "Pune, India" });
});
