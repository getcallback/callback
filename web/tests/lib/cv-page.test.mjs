import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { addAfter, byFacts, joinWithPrevious, lineSaying, moveItem, onlyListed, removeItem, splitBullet, withEdits, withoutFigure } from "../../src/lib/cv-page/edits.mjs";
import { historyOf, namedIn, putOnPage, standing } from "../../src/lib/cv-page/left-out.mjs";
import { orderOf, paperHtml, paperText, runsOf, splitLine, toHtml, toMarkdown, toggleBold } from "../../src/lib/cv-page/paper.mjs";
import { elsewhere, shownUrl } from "../../src/lib/cv-page/one-row.mjs";
import { inWords } from "../../src/lib/cv-page/problems.mjs";
import { rightAt, saidBefore } from "../../src/lib/cv-page/your-word.mjs";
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

const flat = (html) => html.replace(/\s+/g, " ").replace(/> </g, "> <").trim();

test("the page in the editor is the page that prints", (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "cv-page-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const cv of [CV, { ...CV, order: orderOf({ order: ["education", "experience", "awards"] }) }, { ...CV, certifications: [], order: orderOf({ order: ["experience", "awards"] }) }, { ...CV, candidate: { ...CV.candidate, permit: "May work in Germany without a sponsor" }, summary: "Teacher who built a **timetable tool** \u2013 used by 25 teachers." }]) {
    writeFileSync(path.join(dir, "cv.json"), JSON.stringify(cv));
    execFileSync(process.execPath, [path.join(ROOT, "engine/build-cv-html.mjs"), path.join(dir, "cv.json"), path.join(dir, "cv.html"), path.join(ROOT, "templates/one-page/cv-template.one-page.html")], { stdio: "pipe" });
    const printed = normalizeTextForATS(readFileSync(path.join(dir, "cv.html"), "utf8")).html;
    const body = printed.slice(printed.indexOf("<body>") + 6, printed.indexOf("</body>")).split(/<!--[\s\S]*?-->/).join("");
    const ours = paperHtml(cv)
      .replace(/<span data-path="skills\.\d+\.category">(.*?)<\/span><\/span>/g, "$1</span>").replace(/<span data-path="skills\.\d+\.items">(.*?)<\/span><\/div>/g, "$1</div>")
      .replace(/ data-(?:path|item|fact|to)="[^"]*"/g, "");
    assert.equal(flat(ours), flat(body));
  }
});

test("the page as text has every word of it, a line for each bullet, and no markup", () => {
  const cv = { candidate: { name: "Tara Quill", title: "Backend engineer", email: "tara@example.com" }, experience: [{ company: "Lumen & Co", role: "Engineer", dates: "2022 - Now", bullets: ["Cut **search to 600 ms**", "Built the [cache](https://x.example)"] }], skills: [{ category: "Languages", items: "Go | SQL" }] };
  assert.equal(paperText(cv), "Tara Quill\nBackend engineer\ntara@example.com\n\nWork Experience\nEngineer Lumen & Co\n2022 - Now\n- Cut search to 600 ms\n- Built the cache\n\nSkills\nLanguages: Go | SQL");
});

test("a link is as short as people say it, and a job says its place only when the top of the page does not", () => {
  const links = { "https://www.linkedin.com/in/tara-quill/": "linkedin/tara-quill", "in.linkedin.com/in/tara": "linkedin/tara", "https://GitHub.com/tara": "github/tara", "https://tara.dev/work/": "tara.dev/work", "https://notgithub.com/tara": "notgithub.com/tara" };
  assert.deepEqual(Object.keys(links).map(shownUrl), Object.values(links));
  assert.deepEqual([["India", "Pune, India"], ["Pune", "Pune, India"], ["Remote", "Pune, India"], ["US", "Austin, Texas"], [undefined, "Pune"], ["Pune", undefined]].map(([place, home]) => elsewhere(place, home)), ["", "", "Remote", "US", "", "Pune"]);
});

test("a line survives being shown and read back", () => {
  for (const text of ["Built **a timetable tool** in R&D for \"us\"", "**[Kite](https://example.com/k?a=1&b=2)** and _more_", "Plain", ""]) assert.equal(toMarkdown(runsOf(toHtml(text))), text);
  assert.equal(toMarkdown(runsOf("Built <b>a</b><strong> tool</strong>&nbsp;<br>now")), "Built **a tool** now");
});

test("bold, Enter and Backspace keep the rest of the line", () => {
  assert.equal(toggleBold("Cut it to 2 hours", 10, 17), "Cut it to **2 hours**");
  assert.equal(toggleBold("Cut it to **2 hours**", 10, 17), "Cut it to 2 hours");
  assert.equal(toggleBold("Cut **it** to 2", 0, 6), "**Cut it** to 2");
  assert.deepEqual(splitLine("One **two three** four", 7), ["One **two**", "**three** four"]);
  const split = splitBullet(CV, "experience.0.bullets.0", 5);
  assert.equal(split.item, "experience.0.bullets.1");
  assert.equal(split.cv.experience[0].bullets.length, 3);
  const joined = joinWithPrevious(split.cv, split.item);
  assert.equal(joined.offset, 6);
  assert.equal(joined.cv.experience[0].bullets[0], toMarkdown(runsOf(toHtml(CV.experience[0].bullets[0]))));
  assert.equal(CV.experience[0].bullets.length, 2);
});

test("items move, go and come back, and a job always has a line to click", () => {
  assert.equal(moveItem(CV, "projects.0", -1), null);
  assert.equal(moveItem(CV, "projects.0", 1).cv.projects[1].badge, "2026 - Present");
  assert.deepEqual(removeItem(CV, "experience.1.bullets.0").experience[1].bullets, [""]);
  const [one, none] = [removeItem(CV, "projects.0.bullets.0"), removeItem(removeItem(CV, "projects.0.bullets.0"), "projects.0.bullets.0")];
  assert.deepEqual([one.projects[0].bullets, none.projects[0].bullets, addAfter(CV, "projects.0.bullets.1").cv.projects[0].bullets.length], [["Used by 2 teams"], [], 3]);
  assert.equal(addAfter(CV, "certifications.0"), null);
  assert.deepEqual(addAfter(CV, "awards.0").cv.awards[1], { title: "", org: "" });
});

test("saving never changes a job, a date, contact details or education, and drops empty lines", () => {
  const sent = structuredClone(CV);
  sent.candidate = { name: "Someone Else", title: " New **headline ** " };
  sent.education = [];
  sent.experience[0].location = "Mars";
  sent.experience[0].bullets.push("  ", "Kept");
  sent.experience.push({ company: "Never Worked Here", role: "CEO", dates: "2020", bullets: ["x"] });
  sent.certifications = [{ title: "Made Up" }, { title: "SQL" }];
  sent.projects.push({ name: "", description: "" });
  const saved = withEdits(CV, sent, [CV]);
  assert.equal(saved.candidate.name, "Asha Rao");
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

test("a failed check names the line and the reason", () => {
  const cv = structuredClone(CV);
  cv.experience[1].bullets[0] = "Grew revenue **412%** as sole owner.";
  const [first, second] = inWords({ invented: ["412%"], unsupportedFacts: [{ kind: "scope", value: "sole owner", line: "Grew revenue 412% as sole owner.", sourceLine: "Helped revenue" }], forbidden: [] }, cv);
  assert.equal(first.path, "experience.1.bullets.0");
  assert.match(first.title, /412%/);
  assert.equal(first.why, "", "once their history has it, the line can stay");
  assert.equal(second.path, "experience.1.bullets.0");
  assert.match(second.why, /Helped revenue/);
  cv.experience[1].bullets.push("Served 1,200 clients in 9 countries", "Hired 9 people");
  assert.deepEqual(inWords({ invented: ["1,200 customers", "9 lands", "200 customers"] }, cv).map(({ path }) => path), ["experience.1.bullets.1", null, null], "the check has its own word for a client, and two lines have a 9");
  const [headline, title] = inWords({ unsupportedFacts: [{ kind: "headline", value: "Tech Lead", title: "It names no title.", why: "Start with Engineer." }, { kind: "title", value: "sole owner", line: cv.experience[1].bullets[0] }] }, cv);
  assert.deepEqual([headline, title.path, title.title], [{ path: "candidate.title", title: "It names no title.", why: "Start with Engineer." }, "experience.1.bullets.0", 'Your history does not say that you were "sole owner".']);
});

test("a place with a hyphen stays one word of its row", () => {
  const html = paperHtml({ ...CV, candidate: { ...CV.candidate, location: "Dili, Timor-Leste" } });
  assert.match(html, /<span data-short="Timor-Leste">Dili, /);
});

test("a line of their work that cannot change on the page leads to the job it is about", () => {
  const [, header] = paperHtml(CV).match(/class="job-header"[^>]* data-to="([^"]+)"/);
  const to = new URL(header.replaceAll("&amp;", "&"), "http://127.0.0.1");
  assert.deepEqual([to.pathname, Object.fromEntries(to.searchParams)], ["/you/work", { company: "Lumen & Co", title: "Senior Engineer", dates: "Mar 2023 - Present" }]);
  assert.match(paperHtml(CV), /data-to="\/you#details"/);
});

test("the lines without a number are the ones about work that name no figure, in digits or in words", () => {
  const cv = { candidate: { title: "Engineer" }, summary: "Builds things that people use every day", experience: [{ company: "Kite", role: "Engineer", dates: "", bullets: ["Cut the wait from 9 days to 2", "Halved the cost of each answer", "Wrote the guide that new people read first", "Moved it to S3 in 2024 with the team", "On call"] }], projects: [{ name: "Tern", description: "Draws the tides of a harbour" }], skills: [{ items: "Go and SQL and Kafka" }] };
  assert.deepEqual(withoutFigure(cv).map(({ path }) => path), ["experience.0.bullets.2", "experience.0.bullets.3", "projects.0.description"]);
  const bare = (text) => withoutFigure({ ...cv, projects: [], experience: [{ ...cv.experience[0], bullets: [text] }] }).length > 0;
  assert.deepEqual(["Trained 2000 teachers in the new tool", "Led five engineers through the move", "Doubling the speed of the search page"].map(bare), [false, false, false]);
  assert.deepEqual(["Moved the search page to Go in March 2024", "Ran the office of the school (2021)"].map(bare), [true, true]);
});
