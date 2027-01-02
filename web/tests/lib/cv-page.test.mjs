import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { cleanDesign, readable, styleOf, tighter } from "../../src/lib/cv-page/design.mjs";
import { addAfter, addBullet, addTo, afterSave, around, byFacts, canSay, cutAcross, factsIn, format, has, hide, joinWithPrevious, lineNear, lineSaying, moveItem, moveTogether, moveWords, onlyListed, opened, pastedLines, putIn, putLines, removeItem, removeTogether, runsAt, setAt, setRuns, splitBullet, strangerOn, textAt, together, withEdits, withLookOf, withoutFigure, withPlaces } from "../../src/lib/cv-page/edits.mjs";
import { historyOf, inBold, namedIn, offPage, putBack, putOnPage, standing } from "../../src/lib/cv-page/left-out.mjs";
import { orderOf, paperHtml, paperText, runsOf, toHtml, toMarkdown } from "../../src/lib/cv-page/paper.mjs";
import { between, elsewhere, shortPlace, shownUrl, siteText } from "../../src/lib/cv-page/one-row.mjs";
import { copiedHtml, dressed, runsFrom } from "../../src/lib/cv-page/pasted.mjs";
import { inWords, missingOn } from "../../src/lib/cv-page/problems.mjs";
import { factPutRight, rightAt, saidBefore, swaps, takeOut } from "../../src/lib/cv-page/your-word.mjs";
import { firstCv } from "../../../agent/grow.mjs";
import { normalizeTextForATS } from "../../../engine/generate-pdf.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

const CV = {
  lang: "en", page_format: "a4",
  candidate: { name: "Asha Rao", title: "AI Engineer who ships", phone: "+91 90000 00000", email: "asha@example.com", linkedin: { url: "https://www.linkedin.com/in/asha-rao/", display: "linkedin/asha-rao" }, portfolio: { url: "asha.example" }, location: "Pune, India" },
  sections: { awards: "Talks & Awards" },
  experience: [
    { company: "Lumen & Co", role: "Senior Engineer", location: "India", dates: "Mar 2023 - Present", context: "A 40-person rail company.", bullets: ["Built a **timetable checker** that cut review from **3 days to 2 hours**; “quoted” – it's R&D {live}.", "Ran evals → 97% recall… with [Harness](https://example.com/a_(b)?x=1&y=2) · daily"] },
    { company: "Lumen & Co", role: "Engineer", dates: "Aug 2020 - Feb 2023", bullets: ["Shipped `snake_case_name` and _one_ search-and-rank service for €2M."] },
  ],
  projects: [{ name: "[Kite](https://example.com/kite): Fast Builds", badge: "2026 - Present", description: "**70 builds** a day.", bullets: ["Chose a queue over a timer, so **no build waits**", "Used by 2 teams"] }, { name: "Plain Tool", description: "No date." }],
  education: [{ title: "BSc in Physics", org: "Pune University", year: "2018 - 2021", description: "First in class." }],
  certifications: [{ title: "ML Basics", url: "https://example.com/ml" }, { title: "SQL", org: "Acme", year: "2024" }],
  awards: [{ title: "[A Paper](https://example.com/p)", org: "Example Journal" }, { title: "Won 1st of 9 teams" }],
  skills: [{ category: "Agents & Tools", items: "MCP | Tool-Calling" }, { category: "Data", items: "SQL | dbt" }],
};

// Names that end in brackets, as many companies and schools have them.
const BRACKETS = { ...CV, experience: [{ ...CV.experience[0], company: "Lumen (rail software)", location: "Oslo" }, { ...CV.experience[1], location: "Pune" }], education: [{ title: "BTech in Physics", org: "Institute of Technology (NHU)", location: "Varanasi", year: "2021" }, { title: "School (science)", location: "Pune", year: "2017" }, { title: "Diploma (part-time)", org: "City College", location: "Pune" }] };

const flat = (html) => html.replace(/\s+/g, " ").replace(/> </g, "> <").trim();

test("the page in the editor is the page that prints", (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "cv-page-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const theirs = { ...CV, more: [{ id: "own1", name: "Outside work & more", lines: ["**Rows** a boat", "Sings"] }], hidden: ["awards", "summary"] };
  for (const cv of [CV, { ...CV, order: orderOf({ order: ["education", "experience", "awards"] }) }, { ...CV, certifications: [], order: orderOf({ order: ["experience", "awards"] }) }, { ...CV, candidate: { ...CV.candidate, permit: "May work in Germany without a sponsor" }, summary: "Teacher who built a **timetable tool** \u2013 used by 25 teachers." },
    BRACKETS,
    { ...theirs, hidden: ["own1"] },
    { ...CV, experience: CV.experience.map((job, n) => ({ ...job, dates: ["April 2023 - Present", "08/2020 - March 2023"][n] })) },
    { ...CV, projects: [{ name: "Night Bus Map", badge: "", description: "" }], skills: [{ category: "", items: "SQL | dbt" }] },
    { ...CV, projects: [{ name: "Night Bus Map", badge: "", description: "\uF0A3 Saved ₹2.4 crore and ₩40 a rider, and found the ﬁle" }] },
    { ...theirs, summary: "Hidden", order: orderOf({ ...theirs, order: ["skills", "own1", "experience"] }), design: { size: 8.4, bullet: "dash", color: "#1d4ed8" }, marks: { Sings: [[0, 5, { c: "#1d4ed8" }]] } }]) {
    writeFileSync(path.join(dir, "cv.json"), JSON.stringify(cv));
    execFileSync(process.execPath, [path.join(ROOT, "engine/build-cv-html.mjs"), path.join(dir, "cv.json"), path.join(dir, "cv.html"), path.join(ROOT, "templates/one-page/cv-template.one-page.html")], { stdio: "pipe" });
    const printed = normalizeTextForATS(readFileSync(path.join(dir, "cv.html"), "utf8")).html;
    const body = printed.slice(printed.indexOf("<body>") + 6, printed.indexOf("</body>")).split(/<!--[\s\S]*?-->/).join("");
    const ours = paperHtml(opened(cv)).replace(/ data-(?:path|item|fact|to)="[^"]*"/g, "");
    assert.equal(flat(ours), flat(body));
    if (cv.design) assert.match(printed, /<html [^>]*style="--font-size: 8\.4pt; --bullet: &quot;\\2013\\a0\\a0&quot;; --accent-color: #1d4ed8"[^>]* data-marks="&#123;&quot;Sings&quot;/);
    else assert.doesNotMatch(printed, /<html [^>]*(?:style|data-marks)=/);
  }
});

test("a place after a name in brackets follows a comma, so no two brackets stand in a row", () => {
  const words = paperText(opened(BRACKETS));
  for (const line of ["Lumen (rail software), Oslo", "Lumen & Co (Pune)", "Institute of Technology (NHU), Varanasi", "School (science), Pune", "City College (Pune)"]) assert.ok(words.includes(line), `${line}\n${words}`);
});

test("dates written in many ways are written one way on the page, and nowhere else", () => {
  const dated = (...dates) => ({ ...CV, projects: [], experience: dates.slice(0, -1).map((words, n) => ({ company: `Firm ${n}`, role: "Engineer", dates: words, bullets: [`Line ${n}`] })), education: [{ title: "BSc", org: "A school", year: dates.at(-1) }] });
  const seen = (...dates) => { const cv = opened(dated(...dates)); return [...cv.experience.map((job) => job.dates), cv.education[0].year]; };
  assert.deepEqual(seen("April 2024 - 11/2026", "08/2020 - March 2022", "2018 - Dec. 2019", "2008-12", "Since May 2023", "Summer 2016", "2012-2017"), ["Apr 2024 – Nov 2026", "Aug 2020 – Mar 2022", "2018 – Dec 2019", "2008-12", "May 2023 – Present", "Summer 2016", "2012 – 2017"], "no month that they did not give, and what can mean two things stays");
  for (const alike of [["04/2024 - 11/2026", "2018 - 12/2019", "2012 - 2017"], ["May 2024 - now", "January 2020 - April 2024", "2016"], ["Mar. 2020 – Aug. 2021", "May 2018 – Jan. 2020", ""]]) assert.deepEqual(seen(...alike), alike, "theirs are alike, so theirs stay");
  const stored = dated("April 2024 - 11/2026", "08/2020 - March 2022", "2012 - 2017");
  const page = opened(stored);
  assert.equal(strangerOn(stored, page, [stored]), null);
  assert.deepEqual(withEdits(stored, setAt(page, "experience.0.bullets.0", "Better"), [stored]).experience.map((job) => [job.dates, job.bullets[0]]), [["April 2024 - 11/2026", "Better"], ["08/2020 - March 2022", "Line 1"]], "the file keeps their way");
  assert.deepEqual(offPage(page, stored), []);
  assert.equal(putBack({ ...page, experience: page.experience.slice(0, 1) }, stored, { list: "experience", at: 1 }).cv.experience[1].dates, "Aug 2020 – Mar 2022");
  assert.equal(byFacts(page, "08/2020 - March 2022"), "dates");
  const history = "## Work Experience\n\n### Firm 1\n\n**Engineer**\n08/2020 - March 2022\n\n- Line 1\n";
  assert.equal(factPutRight(history, { company: "Firm 1", role: "Engineer", dates: "Aug 2020 – Mar 2022" }, { dates: "Aug 2020 – May 2022" }), history.replace("08/2020 - March 2022", "Aug 2020 – May 2022"));
});

test("the room between the margins is a whole px, as a browser prints it", () => {
  const mm = 96 / 25.4;
  assert.deepEqual([between(210 * mm, 2 * 9.7 * mm), between(816, 2 * 9.7 * mm), between(816, 96), between(210 * mm, 24 * mm), between(210 * mm, 15 * mm)], [721, 743, 720, 704, 738]);
});

test("the page as text has every word of it, a line for each bullet, and no markup", () => {
  const cv = { candidate: { name: "Tara Quill", title: "Backend engineer", email: "tara@example.com", linkedin: { url: "https://www.linkedin.com/in/tara-example/", display: "linkedin/tara-example" } }, experience: [{ company: "Lumen & Co", role: "Engineer", dates: "2022 - Now", bullets: ["Cut **search to 600 ms**", "Built the [cache](https://x.example/a?b=1&c=2)"] }], skills: [{ category: "Languages", items: "Go | SQL" }] };
  assert.equal(paperText(cv), "Tara Quill\nBackend engineer\ntara@example.com | linkedin.com/in/tara-example\n\nWork Experience\nEngineer, Lumen & Co\n2022 - Now\n- Cut search to 600 ms\n- Built the cache (x.example/a?b=1&c=2)\n\nSkills\nLanguages: Go | SQL", "each address is one that opens");
});

test("a link is as short as people say it, and a job says its place only when the top of the page does not", () => {
  const links = { "https://www.linkedin.com/in/tara-quill/": "linkedin/tara-quill", "in.linkedin.com/in/tara": "linkedin/tara", "https://GitHub.com/tara": "github/tara", "https://tara.dev/work/": "tara.dev/work", "https://notgithub.com/tara": "notgithub.com/tara" };
  assert.deepEqual(Object.keys(links).map(shownUrl), Object.values(links));
  assert.deepEqual([{ url: "https://noor.dev/", display: "noor.dev/" }, { url: "https://noor.dev/" }, { url: "x", display: "linkedin.com/in/tara/" }].map(siteText), ["noor.dev/", "noor.dev", "linkedin/tara"], "a slash stays while they type what comes after it");
  assert.deepEqual([["India", "Pune, India"], ["Pune", "Pune, India"], ["Remote", "Pune, India"], ["US", "Austin, Texas"], [undefined, "Pune"], ["Pune", undefined], ["Halle (Saale)", "Leipzig, Germany"], ["Remote (India)", "Pune"]].map(([place, home]) => elsewhere(place, home)), ["", "", "Remote", "US", "", "Pune", "Halle, Saale", "Remote, India"]);
});

test("a line survives being shown and read back", () => {
  for (const text of ["Built **a timetable tool** in R&D for \"us\"", "**[Kite](https://example.com/k?a=1&b=2)** and _more_", "Plain", ""]) assert.equal(toMarkdown(runsOf(toHtml(text))), text);
  assert.equal(toMarkdown(runsOf("Built <b>a</b><strong> tool</strong>&nbsp;<br>now")), "Built **a tool** now");
  assert.deepEqual(["2 ** 3 is <b>eight</b>", "**Cut** the <b>wait</b>", "Two ** alone"].map((html) => toMarkdown(runsOf(html))), ["2 * 3 is **eight**", "**Cut** the **wait**", "Two ** alone"], "stars they type do not turn the bold of the line inside out");
  assert.equal(toMarkdown(runsOf("Shipped <em>twice </em>a<em> </em>year")), "Shipped _twice_ a year", "with a space inside, the marks of italics would be signs on the page");
});

test("bold, Enter and Backspace keep the rest of the line", () => {
  const line = (text) => ({ ...CV, summary: text });
  const bold = (text, start, end) => format(line(text), [{ path: "summary", start, end }], { bold: true }).summary;
  assert.equal(bold("Cut it to 2 hours", 10, 17), "Cut it to **2 hours**");
  assert.equal(bold("Cut it to **2 hours**", 10, 17), "Cut it to 2 hours");
  assert.equal(bold("Cut **it** to 2", 0, 6), "**Cut it** to 2");
  assert.deepEqual(splitBullet({ ...CV, experience: [{ ...CV.experience[0], bullets: ["One **two three** four"] }] }, "experience.0.bullets.0", 7).cv.experience[0].bullets, ["One **two**", "**three** four"]);
  const split = splitBullet(CV, "experience.0.bullets.0", 5);
  assert.equal(split.item, "experience.0.bullets.1");
  assert.equal(split.cv.experience[0].bullets.length, 3);
  const joined = joinWithPrevious(split.cv, split.item);
  assert.equal(joined.offset, 6);
  assert.equal(joined.cv.experience[0].bullets[0], toMarkdown(runsOf(toHtml(CV.experience[0].bullets[0]))));
  assert.equal(CV.experience[0].bullets.length, 2);
});

test("a look belongs to the words it was given, and goes where they go", () => {
  const path = "experience.0.bullets.0";
  const page = { ...CV, experience: [{ ...CV.experience[0], bullets: ["Cut the wait from 9 days to 2", "Wrote the guide"] }] };
  const [wait] = [{ path, start: 8, end: 12 }];
  const blue = format(page, [wait], { color: "#1d4ed8" });
  assert.deepEqual([blue.experience[0].bullets[0], blue.marks], ["Cut the wait from 9 days to 2", { "Cut the wait from 9 days to 2": [[8, 12, { c: "#1d4ed8" }]] }], "the words stay plain, for every check that reads them");
  const both = format(blue, [wait], { underline: true });
  assert.deepEqual([has(both, wait, { underline: true }), has(format(both, [wait], { underline: true }), wait, { underline: true })], [true, false]);
  assert.deepEqual(putIn(blue, path, 0, 3, [{ text: "Shortened", bold: false, em: false, href: null, look: null }]).marks, { "Shortened the wait from 9 days to 2": [[14, 18, { c: "#1d4ed8" }]] });
  const split = splitBullet(blue, path, 10).cv;
  assert.deepEqual(split.marks, { "Cut the wa": [[8, 10, { c: "#1d4ed8" }]], "it from 9 days to 2": [[0, 2, { c: "#1d4ed8" }]] });
  assert.deepEqual(joinWithPrevious(split, "experience.0.bullets.1").cv.marks, { "Cut the wa it from 9 days to 2": [[8, 10, { c: "#1d4ed8" }], [11, 13, { c: "#1d4ed8" }]] });
  assert.deepEqual([format(both, [{ path, start: 0, end: 29 }], { clear: true }).marks, format(page, [{ path: "experience.0.role", start: 0, end: 6, heavy: true }], { bold: true }).marks], [{}, { "Senior Engineer": [[0, 6, { w: 400 }]] }], "a title is bold already, so Bold makes it light");
  const saved = withEdits(page, { ...blue, experience: [{ ...blue.experience[0], bullets: ["Cut the wait  from 9 days to 2 "] }], marks: { "Cut the wait  from 9 days to 2 ": [[8, 18, { c: "#1d4ed8", x: "url(a)" }]], "Not on the page": [[0, 3, { u: 1 }]], "Wrote the guide": [[0, 5, { c: "#ffffff", s: 9 }]] } }, [page]);
  assert.deepEqual(saved.marks, { "Cut the wait from 9 days to 2": [[8, 17, { c: "#1d4ed8" }]] }, "tidy, on a line that is there, and never white");
  const typed = setRuns(blue, path, [...runsAt(blue, path), { text: " – “yes”… €5", bold: false, em: false, href: null, look: null }]);
  assert.deepEqual([typed.experience[0].bullets[0], has(typed, wait, { bold: true }), Object.values(typed.marks)], ["Cut the wait from 9 days to 2 - \"yes\"... EUR 5", false, [[[8, 12, { c: "#1d4ed8" }]]]], "a dash the keyboard put in takes no colour away");
});

test("two lines with the same words each have a look of their own, wherever they go", () => {
  const all = (path) => [{ path, start: 0, end: 99 }];
  const looks = (cv) => ["experience.0.company", "experience.1.company"].map((path) => runsAt(cv, path)[0].look);
  const [blue, red] = [{ c: "#1d4ed8" }, { c: "#b42318" }];
  const one = format(CV, all("experience.1.company"), { color: blue.c });
  assert.deepEqual([looks(one), one.marks], [[null, blue], { "Lumen & Co": [[0, 10, blue, 1]] }]);
  const both = format(one, all("experience.0.company"), { color: red.c });
  assert.deepEqual(looks(both), [red, blue]);
  assert.deepEqual(looks(moveItem(both, "experience.0", 1).cv), [blue, red], "a job that moves takes its look along");
  assert.deepEqual(removeItem(both, "experience.0").marks, { "Lumen & Co": [[0, 10, blue]] }, "one that is left alone needs no number");
  assert.deepEqual(looks(setRuns(both, "experience.0.company", runsOf("Lumen"))), [null, blue]);
  assert.deepEqual(looks(withEdits(CV, JSON.parse(JSON.stringify(both)), [CV])), [red, blue], "saved as they are");
  assert.deepEqual(looks({ ...CV, marks: { "Lumen & Co": [[0, 10, blue]] } }), [blue, blue], "a CV saved before looks as it did");
  const twice = format({ ...CV, summary: "Used by 2 teams" }, all("projects.0.bullets.1"), { underline: true });
  assert.deepEqual([runsAt(hide(twice, "summary"), "projects.0.bullets.1")[0].look, runsAt(hide(hide(twice, "summary"), "summary", false), "projects.0.bullets.1")[0].look], [{ u: 1 }, { u: 1 }], "a section that goes or comes back above it changes nothing");
});

test("a heading with its usual name can have a look, and keeps its name", () => {
  const underlined = format(CV, [{ path: "sections.certifications", start: 0, end: 14 }], { underline: true });
  assert.deepEqual([textAt(underlined, "sections.certifications"), underlined.marks], ["Certifications", { Certifications: [[0, 14, { u: 1 }]] }]);
  assert.equal(textAt(putIn(CV, "sections.certifications", 14, 14, runsOf(" and courses")), "sections.certifications"), "Certifications and courses");
  const row = format({ ...CV, skills: [{ category: "Certifications", items: "SQL" }] }, [{ path: "skills.0.category", start: 0, end: 14 }], { underline: true });
  assert.deepEqual(Object.values(row.marks), [[[0, 14, { u: 1 }, 0]]], "a row of skills with the same words has a look of its own");
});

test("a look changes no fact: a link leads where it did, and a date is written as it was", () => {
  const cv = { ...CV, candidate: { ...CV.candidate, portfolio: { url: "https://asha.example/cv?from=paper", display: "asha.example" } }, experience: [{ ...CV.experience[0], dates: "Mar 2023 – Present" }] };
  const all = ["candidate.portfolio", "experience.0.dates"].map((path) => ({ path, start: 0, end: 4 }));
  const next = format(cv, all, { underline: true });
  assert.deepEqual([next.candidate.portfolio, next.experience[0].dates, next.marks], [cv.candidate.portfolio, cv.experience[0].dates, { "asha.example": [[0, 4, { u: 1 }]], "Mar 2023 – Present": [[0, 4, { u: 1 }]] }]);
  assert.deepEqual(setRuns(cv, "candidate.portfolio", runsOf("asha.example/work")).candidate.portfolio, { url: "https://asha.example/work", display: "asha.example/work" });
  assert.equal(format(CV, [{ path: "projects.0.name", start: 0, end: 4 }], { href: null }).projects[0].name, "Kite: Fast Builds", "a link they take off is off");
});

test("the place of a job with brackets of its own is changed as it stands on the page, with a comma", () => {
  const cv = { ...CV, experience: [{ ...CV.experience[0], location: "Halle (Saale)" }, CV.experience[1]] };
  const path = "experience.0.location";
  const blue = format(cv, [{ path, start: 7, end: 12 }], { color: "#1d4ed8" });
  assert.deepEqual([blue.experience[0].location, blue.marks], ["Halle (Saale)", { "Halle, Saale": [[7, 12, { c: "#1d4ed8" }]] }], "the words are under the ones that print");
  assert.deepEqual(withEdits(cv, blue, [cv]).marks, blue.marks);
  assert.equal(putIn(cv, path, 12, 12, runsOf(" Nord")).experience[0].location, "Halle, Saale Nord");
});

test("Bold goes on and off in a bullet for words that came from a line which keeps its bold beside them", () => {
  const strong = format(CV, [{ path: "candidate.location", start: 0, end: 4 }], { bold: true });
  const moved = moveWords(strong, { path: "candidate.location", start: 0, end: 4 }, "projects.0.bullets.1", 0).cv;
  const part = { path: "projects.0.bullets.1", start: 0, end: 4 };
  const off = format(moved, [part], { bold: true });
  assert.deepEqual([has(moved, part, { bold: true }), has(off, part, { bold: true }), off.projects[0].bullets[1]], [true, false, "Pune Used by 2 teams"]);
  assert.equal(format(off, [part], { bold: true }).projects[0].bullets[1], "**Pune** Used by 2 teams");
});

test("bold and italics change no word: a star of their own stays, and a part of italic words shows no marks", () => {
  const path = "projects.0.bullets.1";
  const line = (text) => ({ ...CV, projects: [{ ...CV.projects[0], bullets: ["First", text] }] });
  const words = (cv) => runsAt(cv, path).map((run) => run.text).join("");
  const grade = format(line("Got an A* in maths"), [{ path, start: 7, end: 9 }], { bold: true });
  assert.deepEqual([words(grade), has(grade, { path, start: 7, end: 9 }, { bold: true }), has(grade, { path, start: 0, end: 3 }, { bold: true })], ["Got an A* in maths", true, false]);
  assert.deepEqual(words(format(grade, [{ path, start: 7, end: 9 }], { bold: true })), "Got an A* in maths");
  const part = format(line("Wrote _all of_ it"), [{ path, start: 7, end: 9 }], { italic: true });
  assert.deepEqual([words(part), [6, 7, 9].map((at) => has(part, { path, start: at, end: at + 1 }, { italic: true }))], ["Wrote all of it", [true, false, true]]);
});

test("a hidden section comes back where it was, after a move and after a save", () => {
  const cv = { ...CV, order: ["experience", "skills", "projects", "awards", "certifications", "education"] };
  const off = hide(cv, "skills");
  const saved = withEdits(cv, off, [cv]);
  assert.deepEqual(orderOf(hide(saved, "skills", false)), cv.order);
  const moved = moveItem(saved, "order.2", 1).cv; // the awards go over the projects
  assert.deepEqual(orderOf(moved), ["experience", "awards", "projects", "certifications", "education", "skills"], "what is on the page comes first, as the page counts it");
  assert.deepEqual(orderOf(hide(withEdits(cv, moved, [cv]), "skills", false)), ["experience", "skills", "awards", "projects", "certifications", "education"]);
});

test("a save keeps every line, also of a long list", () => {
  const awards = Array.from({ length: 60 }, (_, n) => ({ title: `Paper ${n + 1}` }));
  const bullets = awards.map(({ title }) => title);
  const saved = withEdits(CV, { ...CV, awards, more: [{ id: "own1", name: "Talks", lines: bullets }] }, [CV]);
  assert.deepEqual([saved.awards, saved.more[0].lines], [awards, bullets]);
});

test("a new version keeps what they changed in how the page looks, and has all the rest of its own", () => {
  const was = { ...CV, design: { size: 9 }, marks: { "Plain Tool": [[0, 5, { i: 1 }]] } };
  const mine = format({ ...was, design: { size: 9, margin: 9 }, hidden: ["awards"] }, [{ path: "projects.0.bullets.1", start: 0, end: 4 }], { underline: true });
  const theirs = { ...was, summary: "New words", sections: { awards: "Papers" }, more: [{ id: "own1", name: "Languages", lines: ["Hindi"] }], marks: { "Asha Rao": [[0, 4, { u: 1 }]] } };
  const next = withLookOf(theirs, was, mine);
  assert.deepEqual([next.summary, next.sections, next.more, next.hidden, next.design], ["New words", theirs.sections, theirs.more, ["awards"], { size: 9, margin: 9 }]);
  assert.deepEqual(next.marks, { "Asha Rao": [[0, 4, { u: 1 }]], "Used by 2 teams": [[0, 4, { u: 1 }]] });
  assert.equal(withLookOf(theirs, was, { ...was, marks: undefined }).marks, undefined, "a look they took off stays off");
});

test("a certificate keeps its link when its name is written again, on the page as in the file", () => {
  const typed = setRuns(setRuns(CV, "certifications.0.title", []), "certifications.0.title", runsOf("Machine Learning"));
  assert.deepEqual([typed.certifications[0].url, withEdits(CV, typed, [CV]).certifications[0].url], ["https://example.com/ml", "https://example.com/ml"]);
  assert.equal(withEdits(CV, setRuns(CV, "certifications.0.title", []), [CV]).certifications.length, 1, "one with no words is gone");
});

test("a design is only what can be set, and can be read", () => {
  assert.deepEqual(cleanDesign({ size: 99, margin: 1, lines: "x", bullet: "dash", top: "left", rule: "}body{", color: "#ffff00", ink: "#1e3a5f", font: "Comic Sans" }), { size: 12, margin: 5, bullet: "dash", ink: "#1e3a5f" });
  assert.deepEqual([cleanDesign({ top: "left" }), cleanDesign(null), readable("#ffffff"), readable("#008080"), readable("red")], [undefined, undefined, false, true, false]);
  assert.deepEqual(styleOf({ top: "center", margin: 12 }), { "--top-align": "center", "--page-margin": "12mm" });
  assert.deepEqual([tighter({ size: 10, color: "#1d4ed8" }, 0), tighter({ size: 10, color: "#1d4ed8" }, 1).size, tighter({ size: 7.5 }, 1).size], [{ size: 10, color: "#1d4ed8" }, 8.2, 7.5], "never larger than it was");
});

test("with everything deleted one empty job stays to write in, without the place that the top of the page did not repeat", () => {
  const page = { candidate: { name: "Ana Moss", location: "Leeds" }, experience: [{ role: "Baker", company: "Tin Can", location: "Leeds", dates: "2026", bullets: ["Baked **bread**"] }] };
  const all = ["candidate.name", "candidate.location", "experience.0.role", "experience.0.company", "experience.0.dates", "experience.0.bullets.0"].map((path) => ({ path, start: 0, end: 99 }));
  const { cv: { experience: [{ was, ...job }] } } = cutAcross(page, all);
  assert.deepEqual([job, was.location], [{ role: "", company: "", location: "", dates: "", context: "", bullets: [""] }, "Leeds"]);
});

test("what they pick over several lines goes as one", () => {
  const page = { ...CV, experience: [{ ...CV.experience[0], bullets: ["First line", "Second line", "Third line"] }, CV.experience[1]] };
  const whole = (path) => ({ path, start: 0, end: textAt(page, path).length });
  const one = cutAcross(page, [{ path: "experience.0.bullets.0", start: 6, end: 10 }, whole("experience.0.bullets.1"), { path: "experience.0.bullets.2", start: 0, end: 6 }]);
  assert.deepEqual([one.cv.experience[0].bullets, one.path, one.offset], [["First line"], "experience.0.bullets.0", 6]);
  const project = cutAcross(page, [{ path: "experience.1.bullets.0", start: 7, end: 40 }, ...["projects.1.name", "projects.1.description"].map(whole)]);
  assert.deepEqual(project.cv.projects.map(({ name }) => name), [CV.projects[0].name], "an entry with nothing left goes");
  const own = addTo(page, "own");
  assert.deepEqual([own.item, own.cv.more], ["more.0.name", [{ id: "own1", name: "", lines: [""] }]]);
  assert.equal(addTo(own.cv, "own").cv.more[1].id, "own2");
  assert.deepEqual([addBullet(page, "projects.1.name").cv.projects[1].bullets, addBullet(own.cv, "more.0.name").item, addBullet(page, "summary")], [[""], "more.0.lines.1", null]);
});

test("a list from Word or a web page comes without its marks", () => {
  assert.deepEqual(pastedLines("·\tBuilt  a tool\r\n•\tCut it\r\no\tRan it\n1.\tLed 2 teams\n– Taught\n- Wrote\n▪Sold\n\n \t \n"), ["Built a tool", "Cut it", "Ran it", "Led 2 teams", "Taught", "Wrote", "Sold"]);
  assert.deepEqual(pastedLines("§\tBuilt a tool\n§ 15a InsO: 12 cases"), ["Built a tool", "§ 15a InsO: 12 cases"], "Word has it as a mark, and a law has it too");
  const theirs = ["3. Platz im Wettbewerb", "-40% waste", "on time", "C) is a language"];
  assert.deepEqual(pastedLines(theirs.join("\n")), theirs);
});

test("what they paste keeps its bold, its italics and its links, and nothing else", () => {
  const run = (text, more) => ({ text, bold: false, em: false, href: null, look: null, ...more });
  // As Word sends it: the mark of the list and other spaces are among the words.
  const page = [run("\u00b7"), run("\u00a0\u00a0 "), run("Cut the "), run("slow", { bold: true }), run(" part", { bold: true }), run("\n of it\n\n"), run("\u00b7"), run("Wrote "), run("a guide", { href: "https://example.com/g" }), run(" and "), run("ran", { em: true }), run(" it")];
  const lines = dressed(pastedLines("\u00b7\tCut the slow part of it\n\u00b7\tWrote a guide and ran it\nNot in the page"), page);
  assert.deepEqual(lines.map(toMarkdown), ["Cut the **slow part** of it", "Wrote [a guide](https://example.com/g) and _ran_ it", "Not in the page"]);
  const put = putIn(CV, "experience.0.company", 0, 5, [run("Lyra", { bold: true, href: "https://example.com" })]);
  assert.deepEqual([put.experience[0].company, put.marks], ["Lyra & Co", { "Lyra & Co": [[0, 4, { w: 700 }]] }], "the name of a company stays plain in the file, with its look beside it");
});

test("the bold, italics and links of a page elsewhere are read, and nothing else", () => {
  const read = (html) => runsFrom(html).filter(({ text }) => text.trim()).map(({ text, bold, em, href }) => [text.trim(), bold && "bold", em && "italic", href].filter(Boolean).join(" ")).join(", ");
  assert.equal(read('<meta charset="utf-8"><b style="font-weight:normal" id="docs-internal-guid-1"><span style="font-weight:400;color:#f00;font-size:40pt">Cut it</span><span style="font-weight:700"> by half</span></b>'), "Cut it, by half bold", "Google Docs");
  assert.equal(read(`<style>p{color:red}</style><p class=MsoNormal><b><span style='font-family:"Arial"'>Led</span></b> <i>two</i><br> teams<o:p></o:p><script>window.ran = 1</script></p>`), "Led bold, two italic, teams", "Word");
  assert.equal(read('<a href="https://example.com/a?b=1&amp;c=2" onclick="x()"><strong>R&amp;D</strong></a> <a href="javascript:x()">there</a><img src="https://example.com/x.png" onerror="x()"> and'), "R&D bold https://example.com/a?b=1&c=2, there, and", "a web page");
  assert.equal(read("<b>One <i>two</b> three</i> 3 < 4 &#99999999;"), "One bold, two bold italic, three, 3, 4 &#99999999;", "a page that is not well made");
});

test("what they copy is bold, italic and underlined elsewhere too, also where its look stands beside the words", () => {
  const strong = format(CV, [{ path: "candidate.location", start: 0, end: 4 }], { bold: true });
  assert.equal(copiedHtml(runsAt(format(strong, [{ path: "candidate.location", start: 0, end: 4 }], { underline: true }), "candidate.location")), "<u><b>Pune</b></u>, India");
  assert.equal(copiedHtml(runsOf('<a href="https://example.com/a?b=1&amp;c"><em>R&amp;D</em></a> <strong>now</strong>')), '<a href="https://example.com/a?b=1&amp;c"><i>R&amp;D</i></a> <b>now</b>');
});

test("whole lines pasted before a line do not run into it", () => {
  const cv = { ...CV, experience: [{ ...CV.experience[0], bullets: ["Cut the **slow** part", "Built it"] }] };
  const lines = ["One", "Two"].map((text) => [{ text, bold: false, em: false, href: null, look: null }]);
  const put = (...how) => { const { cv: next, item, offset } = putLines(cv, "experience.0.bullets.0", ...how); return [...next.experience[0].bullets, `${item.slice(-1)}@${offset}`]; };
  assert.deepEqual(put(0, lines, true), ["One", "Two", "Cut the **slow** part", "Built it", "1@3"]);
  assert.deepEqual(put(0, lines.slice(1), true), ["Two", "Cut the **slow** part", "Built it", "0@3"]);
  assert.deepEqual(put(8, lines, false), ["Cut the One", "Two**slow** part", "Built it", "1@3"]);
  assert.deepEqual(put(17, lines, true), ["Cut the **slow** partOne", "Two", "Built it", "1@3"]);
});

test("words they drag move with their looks and one space", () => {
  const cv = { ...CV, experience: [{ ...CV.experience[0], bullets: ["Cut the **slow** part of a review", "Built it"] }] };
  const [one, two] = ["experience.0.bullets.0", "experience.0.bullets.1"];
  const drag = (start, end, to, at) => { const moved = moveWords(cv, { path: one, start, end }, to, at); return moved && [...moved.cv.experience[0].bullets, textAt(moved.cv, to).replaceAll("**", "").slice(moved.start, moved.end)]; };
  assert.deepEqual(drag(8, 12, two, 8), ["Cut the part of a review", "Built it **slow**", "slow"]);
  assert.deepEqual(drag(8, 12, two, 6), ["Cut the part of a review", "Built **slow** it", "slow"]);
  assert.deepEqual(drag(8, 13, one, 0), ["**slow** Cut the part of a review", "Built it", "slow "]);
  assert.deepEqual(drag(8, 12, one, 21), ["Cut the part of **slow** a review", "Built it", "slow"]);
  assert.deepEqual(drag(23, 29, one, 8), ["Cut the review **slow** part of a", "Built it", "review"]);
  assert.deepEqual(drag(8, 10, two, 2), ["Cut the **ow** part of a review", "Bu**sl**ilt it", "sl"], "part of a word goes as it is");
  assert.equal(drag(8, 12, one, 10), null);
  const signs = { ...CV, experience: [{ ...CV.experience[0], bullets: ["Cut review time by 40% in one year", "Knows C++, Go (twice) and Rust"] }] };
  const text = (path, start, end, to, at) => textAt(moveWords(signs, { path, start, end }, to, at).cv, to);
  assert.equal(text(one, 19, 22, one, 4), "Cut 40% review time by in one year");
  assert.equal(text(two, 6, 9, two, 14), "Knows, Go C++ (twice) and Rust");
});

test("what they pick can end in a section of their own", () => {
  const page = { ...CV, more: [{ id: "own1", name: "Outside work", lines: ["Rows a boat", "Sings"] }] };
  const all = (path) => ({ path, start: 0, end: textAt(page, path).length });
  const { cv } = cutAcross(page, ["skills.1.items", "more.0.name", "more.0.lines.0", "more.0.lines.1"].map(all));
  assert.deepEqual([cv.more, cv.skills.length], [[], 2]);
});

test("a school or an issuer they emptied has its line on the page until it is written again, because a save asks for it", () => {
  const drawn = (cv, path) => paperHtml(cv).includes(` data-path="${path}"`);
  for (const path of ["education.0.org", "certifications.1.org"]) {
    const empty = setRuns(CV, path, []);
    assert.deepEqual([missingOn(CV, empty)?.path, drawn(empty, path)], [path, true]);
  }
  assert.equal(drawn(setRuns(CV, "certifications.0.title", runsOf("ML")), "certifications.0.org"), false, "one that was never there has no line");
});

test("the caret stays in a line when the one it was in is not drawn any more", () => {
  const page = { ...CV, experience: [{ ...CV.experience[0], location: "Halle" }] };
  const linesAt = (cv) => [...paperHtml(cv).matchAll(/ data-path="([^"]+)"/g)].map(([, path]) => path);
  const { cv, path } = cutAcross(page, [{ path: "experience.0.location", start: 0, end: 5 }, { path: "experience.0.dates", start: 0, end: 4 }]);
  assert.deepEqual([path, linesAt(cv).includes(path), lineNear(linesAt(page), linesAt(cv), path)], ["experience.0.location", false, "experience.0.company"]);
  assert.equal(lineNear(linesAt(page), linesAt(cv), "experience.0.role"), "experience.0.role");
});

test("a section of their own that they write over from its name on stays, with a line to write in", () => {
  const page = { ...CV, more: [{ id: "own1", name: "Outside work", lines: ["Rows a boat", "Sings"] }] };
  const { cv, path, offset } = cutAcross(page, ["more.0.name", "more.0.lines.0", "more.0.lines.1"].map((path) => ({ path, start: 0, end: textAt(page, path).length })));
  assert.deepEqual(putIn(cv, path, offset, offset, runsOf("Talks")).more, [{ id: "own1", name: "Talks", lines: [""] }]);
});

test("words they write over a whole section are its first line, under the name it had, and never in a heading that a save hides", () => {
  const over = (page, paths, writes) => cutAcross(page, paths.map((path) => ({ path, start: 0, end: textAt(page, path).length })), writes);
  const awards = ["sections.awards", "awards.0.title", "awards.0.org", "awards.1.title"];
  const { cv, path, offset } = over(CV, awards, true);
  assert.deepEqual([putIn(cv, path, offset, offset, runsOf("Won")).awards, cv.sections], [[{ title: "Won", org: "" }], CV.sections]);
  const gone = over(CV, awards);
  assert.deepEqual([gone.cv.awards, gone.cv.sections, gone.path], [[], CV.sections, "sections.awards"], "without new words it only goes");
  const school = over(CV, ["sections.education", "education.0.title", "education.0.org", "education.0.year", "education.0.description"], true);
  assert.deepEqual([school.path, school.cv.education[0].was.title], ["education.0.title", CV.education[0].title], "and a save asks about a school they changed");
  const page = { ...CV, summary: "Builds search." };
  const lines = [...paperHtml(page).matchAll(/ data-path="([^"]+)"/g)].map(([, path]) => path);
  for (const [key, at] of [["summary", "summary"], ["experience", "experience.0.role"]]) {
    const put = cutAcross(page, lines.filter((path) => path === `sections.${key}` || path.startsWith(key)).map((path) => ({ path, start: 0, end: 999 })), true);
    assert.deepEqual([put.path, put.cv.sections], [at, CV.sections]);
  }
});

test("lines of two lists move with all that is around them: whole jobs, or whole sections", () => {
  const jobs = around(CV, ["experience.0.bullets.1", "experience.1.role", "experience.1.bullets.0"]);
  assert.deepEqual(jobs, { list: "experience", from: 0, to: 1, whole: true });
  const page = { ...CV, order: orderOf({ order: ["experience", "projects", "skills"] }) };
  const those = around(page, ["projects.1.description", "sections.skills", "skills.0.category"]);
  assert.deepEqual(those, { list: "order", from: 1, to: 2, whole: true });
  assert.deepEqual(orderOf(moveTogether(page, those, -1)).slice(0, 3), ["projects", "skills", "experience"]);
  assert.deepEqual([around(CV, ["sections.projects", "projects.0.name"])?.list, around(CV, ["candidate.title", "experience.0.role"])], ["order", null], "a heading takes its section with it, and the top of the page stays");
  assert.equal(moveTogether(page, { list: "order", from: 0, to: orderOf(page).length - 1 }, 1), null);
});

test("what an entry can also say has a way onto the page after a save has left it out", () => {
  const saved = withEdits(CV, { ...CV, projects: [{ name: "Kite", description: "" }], awards: [{ title: "Won", org: "" }], skills: [{ category: "", items: "SQL" }] }, [CV]);
  assert.deepEqual(["projects.0.name", "awards.0.title", "skills.0.items", "experience.0.role"].map((path) => canSay(saved, path).map((one) => one.path)), [["projects.0.description", "projects.0.badge"], ["awards.0.org", "awards.0.year"], ["skills.0.category"], []]);
  const drawn = paperHtml(withPlaces(saved));
  for (const path of ["projects.0.description", "projects.0.badge", "awards.0.org", "awards.0.year", "skills.0.category"]) assert.deepEqual([drawn, paperHtml(saved)].map((page) => page.includes(` data-path="${path}"`)), [true, false], `${path} has a place in the editor, and none on paper`);
});

test("Take it out brings back what a line said, and only what was never there goes", () => {
  const [bullet, first] = ["experience.0.bullets.0", CV.experience[0].bullets[0]];
  assert.equal(takeOut(CV, setAt(CV, bullet, first.replace("2 hours", "2 minutes")), { path: bullet }).experience[0].bullets[0], first);
  const added = addBullet(CV, "experience.0.bullets.1");
  assert.deepEqual(takeOut(CV, setAt(added.cv, added.item, "Led 3 teams"), { path: added.item }), CV);
  assert.equal(takeOut(CV, setAt(CV, "candidate.title", "Chief of 40"), { path: "candidate.title" }).candidate.title, CV.candidate.title);
  assert.equal(takeOut(CV, setAt(CV, "skills.1.items", "SQL | COBOL"), { path: "skills.1.items" }).skills[1].items, "SQL | dbt");
  assert.equal(takeOut(CV, setAt(CV, "experience.1.dates", "2019 - 2023"), { path: "experience.1.dates", before: "Aug 2020 - Feb 2023" }).experience[1].dates, "Aug 2020 - Feb 2023");
  const kite = { ...CV, projects: [...CV.projects, { name: "New", description: "Used by 9000 people." }] };
  assert.deepEqual(takeOut(CV, kite, { path: "projects.2.description" }).projects.at(-1), { name: "New", description: "" }, "a project stays when what it does goes");
});

test("a section of their own that has no name yet is not dropped", () => {
  assert.deepEqual(withEdits(CV, { ...CV, more: [{ id: "own1", name: "", lines: ["Rows a boat"] }, { id: "own2", name: "", lines: [""] }] }, [CV]).more, [{ id: "own1", name: "", lines: ["Rows a boat"] }]);
});

test("what a save would leave out is asked for when they wrote something in it", () => {
  const asked = (change) => missingOn(CV, { ...CV, ...change })?.path ?? null;
  const own = (name, lines) => asked({ more: [{ id: "own1", name, lines }] });
  assert.deepEqual([own("Volunteering", [""]), own("Volunteering", []), own("", ["Rows a boat"]), own("", [""]), own("Volunteering", ["Rows a boat"])], ["more.0.lines.0", "more.0.name", "more.0.name", null, null]);
  assert.deepEqual([asked({ projects: [CV.projects[1], { name: " ", description: "Counts stock" }] }), asked({ awards: [{ title: "", org: "Example Journal" }] }), asked({ skills: [{ category: "Data", items: "" }] })], ["projects.1.name", "awards.0.title", "skills.0.items"]);
  assert.deepEqual([asked({ projects: [{ name: "", description: "" }], awards: [{ title: "", org: "" }], skills: [{ category: "", items: "" }] }), asked({ skills: undefined })], [null, null], "what they only began goes without a word");
});

test("dates that end before they begin are asked about, and no other", () => {
  const asked = (dates) => missingOn(CV, { ...CV, experience: [{ ...CV.experience[0], dates }] })?.path ?? null;
  for (const dates of ["2022 - 2020", "Mar 2023 – Jan 2021", "Aug 2021 - Mar 2021", "08/2021 - 03/2021", "03.2021 - 10.2018", "Okt 2021 - März 2021"]) assert.equal(asked(dates), "experience.0.dates", dates);
  for (const dates of ["2020 - 2022", "2021 - 2021", "Mar 2021 - Aug 2021", "Mar 2023 - Present", "März 2021 – Mai 2021", "2022 (school until 2018)", "Jun - Aug 2022", "10/2018 - 02/2021", ""]) assert.notEqual(missingOn(CV, { ...CV, experience: [{ ...CV.experience[0], dates }] })?.title.includes("before it begins"), true, dates);
});

test("a hidden section proves nothing, and has no line to look at", () => {
  assert.equal(lineSaying(CV, "Used by 2 teams"), "projects.0.bullets.1");
  assert.equal(lineSaying({ ...CV, hidden: ["projects"] }, "Used by 2 teams"), null);
  const theirs = { ...CV, more: [{ id: "own1", name: "Outside work", lines: ["Rows a boat"] }], hidden: ["own1"] };
  assert.equal(lineSaying(theirs, "Rows a boat"), null);
  assert.deepEqual(withEdits(CV, theirs, [CV]).hidden, ["own1"], "one of theirs stays hidden once it is saved");
  const without = removeItem(theirs, `order.${orderOf(theirs).indexOf("own1")}`);
  assert.deepEqual([without.more, addTo(without, "own").cv.more[0].id, without.hidden], [[], "own1", []], "a new one is not hidden because an old one was");
  assert.deepEqual([byFacts(CV, "BSc in Physics, Pune University"), byFacts({ ...CV, hidden: ["education"] }, "BSc in Physics, Pune University")], ["studies", null]);
});

test("a link is one on the page, whatever its address", () => {
  const link = (text, href) => toMarkdown([{ text, bold: false, em: false, href, look: null }]);
  assert.equal(link("On call", "https://tara.example/my work"), "[On call](https://tara.example/my%20work)");
  for (const href of ["https://tara.example/a(b", "https://tara.example/a_(b)"]) assert.match(toHtml(link("On call", href)), /^<a href="[^"]+">On call<\/a>$/);
  assert.equal(link("[draft]", "https://tara.example"), "[draft]");
});

test("items move, go and come back, and a job always has a line to click", () => {
  assert.equal(moveItem(CV, "projects.0", -1), null);
  assert.equal(moveItem(CV, "projects.0", 1).cv.projects[1].badge, "2026 - Present");
  assert.deepEqual(removeItem(CV, "experience.1.bullets.0").experience[1].bullets, [""]);
  const [one, none] = [removeItem(CV, "projects.0.bullets.0"), removeItem(removeItem(CV, "projects.0.bullets.0"), "projects.0.bullets.0")];
  assert.deepEqual([one.projects[0].bullets, none.projects[0].bullets, addAfter(CV, "projects.0.bullets.1").cv.projects[0].bullets.length], [["Used by 2 teams"], [], 3]);
  assert.equal(addAfter(CV, "certifications.0"), null);
  assert.deepEqual(addAfter(CV, "awards.0").cv.awards[1], { title: "", org: "" });
  const first = moveItem(CV, "order.1", 0).cv;
  assert.deepEqual([first.order.slice(0, 2), first.moved, orderOf(removeItem(first, "order.0")).at(-1)], [["projects", "experience"], true, "projects"], "a section moves as one, and one that goes is only hidden");
});

test("saving takes only what they changed themselves, and drops empty lines", () => {
  const sent = structuredClone(CV);
  sent.candidate = { name: "Someone Else", title: " New **headline ** " };
  sent.experience[0].location = "Mars";
  sent.experience[0].bullets.push("  ", "Kept");
  sent.experience.push({ company: "Never Worked Here", role: "CEO", dates: "2020", bullets: ["x"] });
  sent.education.push({ title: "PhD", org: "Nowhere", year: "2020" });
  sent.certifications = [{ title: "Made Up" }, { title: "SQL", org: "Acme", year: "2024" }];
  sent.projects.push({ name: "", description: "" });
  const saved = withEdits(CV, sent, [CV]);
  assert.equal(saved.candidate.name, "Asha Rao", "a fact without what it was is not a change they made on the page");
  assert.equal(saved.candidate.title, "New **headline**");
  assert.deepEqual(saved.education, CV.education);
  assert.equal(saved.experience.length, 2);
  assert.equal(saved.experience[0].location, "India");
  assert.equal(saved.experience[0].bullets.length, 3);
  assert.deepEqual(saved.certifications, [CV.certifications[1]]);
  assert.deepEqual(saved.projects, CV.projects);
  const summed = (summary) => withEdits(CV, { ...CV, summary }, [CV]);
  assert.deepEqual([summed(" Teaches  **Python** ").summary, "summary" in summed(" "), "summary" in saved], ["Teaches **Python**", false, false]);
});

test("a fact they change on the page is changed, and says what it was", () => {
  const type = (cv, path, text) => setRuns(cv, path, runsOf(toHtml(text)));
  let sent = type(type(CV, "experience.1.role", "Lead Engineer"), "education.0.year", "2018 - 2022");
  sent = type(type(sent, "candidate.linkedin", "linkedin/asha-r"), "candidate.phone", "");
  const { contact, entries } = factsIn(sent);
  assert.deepEqual(contact, { phone: "", linkedin: { url: "https://www.linkedin.com/in/asha-r", display: "linkedin/asha-r" } });
  assert.deepEqual(entries.map(({ path, was, now }) => [path, was.role ?? was.year, now]), [["experience.1.role", "Engineer", { role: "Lead Engineer" }], ["education.0.year", "2018 - 2021", { year: "2018 - 2022" }]]);
  const saved = withEdits(CV, sent, [CV]);
  assert.deepEqual([saved.experience[1].role, saved.experience[1].was, saved.education[0].year, saved.candidate.linkedin.url, saved.candidate.was], ["Lead Engineer", undefined, "2018 - 2022", "https://www.linkedin.com/in/asha-r", undefined]);
  assert.deepEqual(factsIn(type(sent, "experience.1.role", "Engineer")).entries.length, 1, "put back, it is no change");
  const back = afterSave(CV, sent);
  assert.deepEqual(factsIn(back).entries.map(({ was, now }) => [was.role ?? was.year, now]), [["Lead Engineer", { role: "Engineer" }], ["2018 - 2022", { year: "2018 - 2021" }]], "undo after a save is a change again");
  assert.deepEqual(factsIn(afterSave(sent, sent)), { contact: {}, entries: [] });
  assert.deepEqual(factsIn(withEdits(CV, sent, [CV], { unsaved: true })), { contact, entries: factsIn(sent).entries.map((one) => ({ ...one, was: { ...one.was } })) }, "edits that are brought back are still to be saved");
  assert.deepEqual(factsIn(type(CV, "candidate.name", "")).contact, {}, "nobody has no name");
});

test("a fact put right on the page is put right in the one entry of their history that says it", () => {
  const history = "## Work Experience\n\n### Lumen & Co -- India\n\n**Engineer**\nAug 2020 – Feb 2023\n\n- Was the only Engineer in Pune\n\n### Lumen & Co -- India\n\n**Senior Engineer**\nMar 2023 - Present\n\n- Leads two teams\n\n## Education\n\n- **BSc in Physics**, Pune University (2018 - 2021)\n";
  const was = { company: "Lumen & Co", role: "Engineer", dates: "Aug 2020 - Feb 2023" };
  assert.match(factPutRight(history, was, { role: "Data Engineer", dates: "Aug 2020 - Mar 2023" }), /\*\*Data Engineer\*\*\nAug 2020 - Mar 2023\n\n- Was the only Engineer in Pune/);
  assert.match(factPutRight(history, { title: "BSc in Physics", org: "Pune University", year: "2018 - 2021" }, { year: "2018 - 2022" }), /Pune University \(2018 - 2022\)/);
  assert.equal(factPutRight(history, { ...was, dates: "2019" }, { role: "x" }), null, "no entry says that");
  assert.equal(factPutRight(history + history.replace(/^## .*\n/, ""), was, { role: "x" }), null, "two entries say it");
  assert.equal(factPutRight(history, was, { role: "" }), null, "a job has a title");
  assert.equal(factPutRight(history, { title: "BSc in Physics", org: "Pune University, 2018 - 2020" }, { org: "Pune University", year: "2018 - 2021" }), history, "they put it right in their history first, and only the page is behind");
  const marks = history.replace("(2018 - 2021)", "(2018 - 2021), CGPA 8.1 of 10");
  const page = { title: "BSc in Physics", org: "Pune University", year: "2018 - 2020", description: "CGPA 8.1 of 10" };
  assert.equal(factPutRight(marks, page, { year: "2018 - 2021", description: "CGPA 9.4 of 10" }), null, "marks that their history does not say are asked about");
  assert.equal(factPutRight(marks, page, { year: "2018 - 2021" }), marks);
  const senior = { company: "Lumen & Co", role: "Engineer", dates: "Mar 2023 - Present" };
  assert.equal(factPutRight(history, senior, { role: "Senior Engineer" }), history, "their history says it already");
  assert.match(factPutRight(history, { ...senior, role: "Senior Engineer" }, { role: "Engineer" }), /\*\*Engineer\*\*\nMar 2023/, "a shorter title is not there already");
  const course = "## Certifications\n\n- Orbit Data Analytics (Orbit, 2022)\n";
  const data = { title: "Orbit Data Analytics", org: "Orbit", year: "2022" };
  assert.match(factPutRight(course, data, { org: "Lyra" }), /- Orbit Data Analytics \(Lyra, 2022\)/, "the same word in the title stays");
  assert.match(factPutRight(course, data, { year: "" }), /\(Orbit\)$/m);
  const lab = (place) => `## Work Experience\n\n### Pune Labs${place}\n\n**Engineer**\n2020 - 2021\n\n- Built it\n`;
  const there = { company: "Pune Labs", role: "Engineer", dates: "2020 - 2021", location: "Pune" };
  assert.equal(factPutRight(lab(" -- Pune"), there, { location: "Delhi" }), lab(" -- Delhi"));
  for (const place of [" -- Pune", " (Pune)", ", Pune"]) assert.equal(factPutRight(lab(place), there, { location: "" }), lab(""), "a place can go");
  assert.equal(factPutRight(lab(" -- Pune, Pune"), there, { location: "Delhi" }), null, "it stands there twice");
});

test("edits made before a date was put right keep their job, with the date as it is now", () => {
  const now = structuredClone(CV);
  now.experience[0].dates = "Apr 2023 - Present";
  const edited = structuredClone(CV);
  edited.experience[0].bullets = ["Built it"];
  edited.experience.push({ company: "Made Up", role: "Chief", dates: "2010 - 2020", bullets: ["Ran it all"] });
  assert.deepEqual(withEdits(now, edited, [now]).experience.map(({ dates, bullets }) => [dates, bullets.length]), [["Apr 2023 - Present", 1], ["Aug 2020 - Feb 2023", 1]]);
});

test("a number put right on the page goes to the one line of the history that has the old words", () => {
  const history = `## Work Experience\n\n### Lumen & Co\n\n**Engineer**\nAug 2020 - Feb 2023\n\n- Cut review of timetables from **3 days** to 2 hours\n- Moved 40 dashboards to one warehouse\n\n## Projects\n\n- **Plain Tool** (2024) -- Used by 30 teams every week. [Link](https://example.com/p)\n- **Kite** (2026) -- Runs 70 builds a day for two teams\n`;
  const page = { ...CV, experience: [{ ...CV.experience[1], bullets: ["Cut review of timetables from **3 days** to 2 hours", "Moved 40 dashboards to one warehouse"] }], projects: [{ name: "Plain Tool", description: "Used by 30 teams every week." }, { name: "Kite", description: "Runs 70 builds a day for two teams" }] };
  const typed = (path, words) => { const sent = structuredClone(page); path.split(".").slice(0, -1).reduce((at, key) => at[key], sent)[path.split(".").at(-1)] = words; return [page, sent, path]; };
  const review = typed("experience.0.bullets.0", "Cut review of timetables from **5 days** to 2 hours");
  assert.deepEqual(rightAt(...review, history), { path: "experience.0.bullets.0", start: "- ", was: "Cut review of timetables from **3 days** to 2 hours", now: "Cut review of timetables from **5 days** to 2 hours" });
  assert.equal(rightAt(...typed("projects.1.description", "Runs 90 builds a day for two teams"), history).start, "- **Kite** (2026) -- ");
  assert.equal(rightAt(...typed("projects.0.description", "Used by 50 teams every week."), history), null, "the line has a link that the page does not show");
  assert.equal(rightAt(...review, `${history}\n- Cut review of timetables from **3 days** to 2 hours\n`), null, "it stands there twice");
  assert.equal(saidBefore(...typed("experience.0.bullets.1", "Hired and led nine engineers in Pune")), null, "another claim is not the old one put right");
  assert.equal(saidBefore(page, page, "experience.0.bullets.0"), null, "they did not change it");
});

test("a need stays with its line while the line is edited, and loses it when the line goes", () => {
  const proof = CV.experience[0].bullets[0];
  const edited = structuredClone(CV);
  edited.experience[0].bullets = ["Ran evals", "Built a **timetable checker** that cut review from **3 days to 2 hours**."];
  assert.equal(lineSaying(edited, proof), "experience.0.bullets.1");
  assert.equal(lineSaying(removeItem(edited, "experience.0.bullets.1"), proof), null);
  assert.deepEqual(["Mar 2023 – Present; Aug 2020 - Feb 2023", "Jan 2019 - Present", null, "BSc in Physics, Pune University"].map((quote) => byFacts(CV, quote)), ["dates", null, null, "studies"], "how long they worked is on the page as dates");
  assert.deepEqual([CV.skills[0].items, CV.experience[0].bullets[0]].map((quote) => onlyListed(lineSaying(CV, quote))), [true, false], "a tool in the list of skills proves no work with it");
});

const HISTORY = `# Asha\n\n## Work Experience\n\n### Lumen & Co -- India\n\n**Senior Engineer**\nMar 2023 - Present\n\n- Shipped Redact, a tool that hides rider names in 12 languages.\n\n### Lumen & Co -- India\n\n**Engineer**\nAug 2020 - Feb 2023\n\n- Moved 40 dashboards to one warehouse.\n\n## Projects\n\n- **Glider: Tiny Planner** (2025) -- Plans a week in 3 taps. [Link](https://example.com/g)\n\n## Certifications\n\n- Cloud Basics [Link](https://example.com/c)\n\n## Skills\n\n- **Agents:** MCP, Memory, Planning\n`;

test("what was left out goes back where it belongs", () => {
  const history = historyOf(HISTORY, CV);
  const put = (what) => namedIn(what, history).map((extra) => putOnPage(CV, extra));
  assert.equal(put("Redact, hides rider names")[0].item, "experience.0.bullets.2");
  assert.equal(put("40 dashboards moved to one warehouse")[0].item, "experience.1.bullets.1");
  assert.deepEqual(put("Glider, the tiny planner")[0].cv.projects[2], { name: "[Glider](https://example.com/g): Tiny Planner", badge: "2025", description: "Plans a week in 3 taps." });
  assert.deepEqual(put("Cloud Basics certificate")[0].cv.certifications[2], { title: "Cloud Basics", url: "https://example.com/c" });
  assert.equal(put("Skills: memory, planning")[0].cv.skills[0].items, "MCP | Tool-Calling | Memory | Planning");
  assert.deepEqual(namedIn("Professional summary", history), []);
  const [redact] = namedIn("Redact, hides rider names", history);
  assert.equal(standing(CV, "Redact, hides rider names", redact), "off");
  assert.equal(standing(putOnPage(CV, redact).cv, "Redact, hides rider names", redact), "on");
  assert.equal(standing(CV, "Speed of the timetable checker", null), "detail");
});

test("a job or a project they took off comes back from their history, in its place and in bold", () => {
  const markdown = HISTORY.replace("in 12 languages", "in **12 languages**").replace("Plans a week in 3 taps.", "Plans a week in **3 taps**").replace("- Moved 40", "- Moved **40**").replace(/ \[Link\]\(https:\/\/example.com\/g\)/, "").replace("Mar 2023 - Present", "Mar 2023 – Present");
  const history = inBold(markdown, firstCv(markdown));
  const page = { ...CV, projects: [{ name: "Glider: Tiny Planner", badge: "2025", description: "x" }], experience: [CV.experience[1]], certifications: [], hidden: ["projects"] };
  assert.deepEqual(offPage(page, history).map(({ list, name, about }) => [list, name, about]), [["experience", "Senior Engineer", "Lumen & Co, Mar 2023 – Present"], ["certifications", "Cloud Basics Link", ""]]);
  const [job] = offPage(page, history);
  const { cv, item } = putBack(page, history, job);
  assert.deepEqual([item, cv.experience.map(({ role }) => role), cv.experience[0].bullets], ["experience.0", ["Senior Engineer", "Engineer"], ["Shipped Redact, a tool that hides rider names in **12 languages**."]]);
  const none = { ...page, projects: [], experience: [{ role: "", company: "", dates: "", bullets: [""] }] };
  const [first, second, project] = offPage(none, history);
  assert.deepEqual(putBack(putBack(none, history, second).cv, history, first).cv.experience.map(({ role }) => role), ["Senior Engineer", "Engineer"], "the empty place of a job goes");
  assert.deepEqual([putBack(none, history, project).cv.projects[0].description, putBack(none, history, project).cv.hidden], ["Plans a week in **3 taps**", []], "and its section shows");
  assert.deepEqual([offPage(CV, { experience: [] }), offPage(CV, { ...CV, experience: [{ ...CV.experience[1], dates: "2020 - 2023" }] })], [[], []], "a job with its dates written in another way is on the page");
  // Undo after a save that took the job off: the file does not have it any more.
  const undone = { ...page, experience: [{ ...CV.experience[0] }, CV.experience[1]] };
  assert.deepEqual([strangerOn(page, undone, [page])?.path, strangerOn(page, undone, [history, page]), withEdits(page, undone, [history, page]).experience.length], ["experience.0.role", null, 2]);
});

test("a line that a CV cannot be without is asked for by its name, and a place or a year may go", () => {
  const without = (fact) => ({ ...CV, experience: [CV.experience[0], { ...CV.experience[1], was: { company: "Lumen & Co", role: "Engineer", dates: "Aug 2020 - Feb 2023", location: "Pune" }, location: "Pune", [fact]: "" }] });
  assert.deepEqual([missingOn(CV, CV), missingOn(CV, without("location"))], [null, null]);
  const one = { ...CV, experience: [CV.experience[0]] };
  const none = removeItem(one, "experience.0");
  assert.deepEqual([none.experience.length, missingOn(one, none), withEdits(one, none, [one]).experience], [1, null, []], "the only job can go: its empty place stays to click, and is not saved");
  assert.deepEqual(missingOn(CV, without("dates")), { path: "experience.1.dates", title: "“Aug 2020 - Feb 2023” is gone from the page.", why: "Write it again, or take the whole job off the page." });
  const headless = { ...CV, candidate: { ...CV.candidate, title: " " } };
  assert.deepEqual([missingOn(CV, headless).path, missingOn(headless, headless)], ["candidate.title", null], "one that never had a headline needs none");
});

test("a failed check names the line and the reason", () => {
  const cv = structuredClone(CV);
  cv.experience[1].bullets[0] = "Grew revenue **412%** as sole owner.";
  const [first, second] = inWords({ invented: ["412%"], unsupportedFacts: [{ kind: "scope", value: "sole owner", line: "Grew revenue 412% as sole owner.", sourceLine: "Helped revenue" }], forbidden: [] }, cv);
  assert.equal(first.path, "experience.1.bullets.0");
  assert.match(first.title, /412%/);
  assert.equal(first.why, "", "once their history has it, the line can stay");
  assert.equal(second.path, "experience.1.bullets.0");
  assert.match(second.why, /Helped revenue/);
  assert.equal(second.open, true, "true or not, only they know, so there is a way on");
  const [drift] = inWords({ unsupportedFacts: [{ kind: "drift", value: "grew revenue 412% as sole owner", line: "Grew revenue 412% as sole owner.", sourceLine: '- Helped revenue: Asked "By how much' }] }, cv);
  assert.deepEqual([drift.title, drift.why], ["“Grew revenue 412% as sole owner.” is not what Your work says. Is it true?", "Your work says: “Helped revenue”"], "as it stands on the page, without the question I asked");
  cv.experience[1].bullets.push("Served 1,200 clients in 9 countries", "Hired 9 people");
  assert.deepEqual(inWords({ invented: ["1,200 customers", "9 lands", "200 customers"] }, cv).map(({ path }) => path), ["experience.1.bullets.1", null, null], "the check has its own word for a client, and two lines have a 9");
  const counts = { ...cv, experience: [{ ...cv.experience[0], bullets: ["Trained 1,300 nurses", "Wrote two dashboards", "Rolled it out for 63 hospitals"] }] };
  assert.deepEqual(inWords({ invented: ["1300 nurses", "2 dashboards", "63 hospitals"] }, counts).map(({ path }) => path), [0, 1, 2].map((at) => `experience.0.bullets.${at}`), "a question with no line has no Yes");
  const [headline, title] = inWords({ unsupportedFacts: [{ kind: "headline", value: "Tech Lead", title: "It names no title.", why: "Start with Engineer." }, { kind: "title", value: "sole owner", line: cv.experience[1].bullets[0] }] }, cv);
  assert.deepEqual([headline, title.path, title.title], [{ path: "candidate.title", title: "It names no title.", why: "Start with Engineer." }, "experience.1.bullets.0", "Your work does not say that you were “sole owner”. Is it true?"]);
  const [kept] = inWords({ forbidden: ["sole owner"] }, cv);
  assert.deepEqual([first, second, headline, kept].map(({ claim }) => claim), ["412%", "sole owner", undefined, undefined], "a yes of theirs settles what is new, and never what they asked me to keep out");
});

test("a place with a hyphen stays one word of its row", () => {
  const html = paperHtml({ ...CV, candidate: { ...CV.candidate, location: "Dili, Timor-Leste" } });
  assert.match(html, /<span data-short="Timor-Leste"[^>]*>Dili, /);
});

test("a place that is too long for its row keeps its country, or its city when it ends with a state", () => {
  for (const [place, short] of [["Bengaluru, India (moving to Berlin)", "India (moving to Berlin)"], ["Toronto, ON, Canada", "Canada"], ["Austin, TX, USA", "USA"], ["Baner, Pune, Maharashtra", "Pune"], ["Austin, TX (open to relocate)", "Austin (open to relocate)"], ["Pune", "Pune"], ["Halle (Saale), Germany", "Halle (Saale), Germany"]]) assert.equal(shortPlace(place), short);
});

test("the lines without a number are the ones about work that name no figure, in digits or in words", () => {
  const cv = { candidate: { title: "Engineer" }, summary: "Builds things that people use every day", experience: [{ company: "Kite", role: "Engineer", dates: "", bullets: ["Cut the wait from 9 days to 2", "Halved the cost of each answer", "Wrote the guide that new people read first", "Moved it to S3 in 2024 with the team", "On call"] }], projects: [{ name: "Tern", description: "Draws the tides of a harbour" }], skills: [{ items: "Go and SQL and Kafka" }] };
  assert.deepEqual(withoutFigure(cv).map(({ path }) => path), ["experience.0.bullets.2", "experience.0.bullets.3", "projects.0.description"]);
  const bare = (text) => withoutFigure({ ...cv, projects: [], experience: [{ ...cv.experience[0], bullets: [text] }] }).length > 0;
  assert.deepEqual(["Trained 2000 teachers in the new tool", "Led five engineers through the move", "Doubling the speed of the search page"].map(bare), [false, false, false]);
  assert.deepEqual(["Moved the search page to Go in March 2024", "Ran the office of the school (2021)"].map(bare), [true, true]);
});

test("several bullets, or several whole jobs, move and go as one, and keep their looks", () => {
  const blue = { c: "#0000ff" };
  const cv = { candidate: { name: "Mira Okafor" }, experience: [{ role: "Engineer", company: "Lumen & Co", bullets: ["one", "two", "three", "four"] }, { role: "Tester", company: "Birch", bullets: ["five"] }, { role: "Clerk", company: "Alder", bullets: ["six"] }], marks: { three: [[0, 5, blue]] } };
  const bullets = (page, n = 0) => page.experience[n].bullets;
  const picked = together(["experience.0.bullets.1", "experience.0.bullets.2"]);
  assert.deepEqual(picked, { list: "experience.0.bullets", from: 1, to: 2 });
  const up = moveTogether(cv, picked, -1);
  assert.deepEqual([bullets(up), bullets(moveTogether(cv, picked, 1))], [["two", "three", "one", "four"], ["one", "four", "two", "three"]]);
  assert.equal(runsAt(up, "experience.0.bullets.1")[0].look.c, blue.c);
  assert.deepEqual([moveTogether(cv, picked, -2), moveTogether(cv, picked, 2)], [null, null], "not past the end of the list");
  assert.deepEqual(bullets(removeTogether(cv, picked)), ["one", "four"]);
  assert.deepEqual(bullets(removeTogether(cv, { ...picked, from: 0, to: 3 })), [""], "a job keeps one line to click");

  const jobs = together(["experience.1.role", "experience.1.bullets.0", "experience.2.role"]);
  assert.deepEqual(jobs, { list: "experience", from: 1, to: 2 });
  assert.deepEqual(moveTogether(cv, jobs, -1).experience.map(({ role }) => role), ["Tester", "Clerk", "Engineer"]);
  assert.equal(together(["summary", "experience.0.role"]), null, "what does not stand together stays");
});

test("a figure or a name in the place of another one is a change, and one more beside it is not", () => {
  const was = "Built the search for 6 teams at Kitebird with Postgres.";
  for (const [now, gone] of [["Built the search for 7 teams at Kitebird with Postgres", true], ["Built the search for 6 teams at Kitebird with MySQL", true], ["Built the search for 6 teams and 40 people at Kitebird with Postgres", false], ["Made the search for **6 teams** at Kitebird, with Postgres", false]]) assert.equal(swaps(was, now), gone, now);
  assert.equal(swaps("", "Taught 47 engineers"), false, "a new line takes nothing away");
});
