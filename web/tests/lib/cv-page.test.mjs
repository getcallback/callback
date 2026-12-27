import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { addAfter, byFacts, joinWithPrevious, lineSaying, moveItem, removeItem, splitBullet, withEdits } from "../../src/lib/cv-page/edits.mjs";
import { historyOf, namedIn, putOnPage, standing } from "../../src/lib/cv-page/left-out.mjs";
import { orderOf, paperHtml, paperText, runsOf, splitLine, toHtml, toMarkdown, toggleBold } from "../../src/lib/cv-page/paper.mjs";
import { inWords } from "../../src/lib/cv-page/problems.mjs";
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
  projects: [{ name: "[Kite](https://example.com/kite): Fast Builds", badge: "2026 - Present", description: "**70 builds** a day." }, { name: "Plain Tool", description: "No date." }],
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
      .replace(/<span data-path="skills\.\d+\.category">(.*?)<\/span>:<\/span>/g, "$1:</span>").replace(/<span data-path="skills\.\d+\.items">(.*?)<\/span><\/div>/g, "$1</div>")
      .replace(/ data-(?:path|item|fact)="[^"]*"/g, "");
    assert.equal(flat(ours), flat(body));
  }
});

test("the page as text has every word of it, a line for each bullet, and no markup", () => {
  const cv = { candidate: { name: "Tara Quill", title: "Backend engineer", email: "tara@example.com" }, experience: [{ company: "Lumen & Co", role: "Engineer", dates: "2022 - Now", bullets: ["Cut **search to 600 ms**", "Built the [cache](https://x.example)"] }], skills: [{ category: "Languages", items: "Go | SQL" }] };
  assert.equal(paperText(cv), "Tara Quill\nBackend engineer\ntara@example.com\n\nWork Experience\nEngineer Lumen & Co\n2022 - Now\n- Cut search to 600 ms\n- Built the cache\n\nSkills\nLanguages: Go | SQL");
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
  assert.equal(saved.projects.length, 2);
  const summed = (summary) => withEdits(CV, { ...CV, summary }, [CV]);
  assert.deepEqual([summed(" Teaches  **Python** ").summary, "summary" in summed(" "), "summary" in saved], ["Teaches **Python**", false, false]);
});

test("a need stays with its line while the line is edited, and loses it when the line goes", () => {
  const proof = CV.experience[0].bullets[0];
  const edited = structuredClone(CV);
  edited.experience[0].bullets = ["Ran evals", "Built a **timetable checker** that cut review from **3 days to 2 hours**."];
  assert.equal(lineSaying(edited, proof), "experience.0.bullets.1");
  assert.equal(lineSaying(removeItem(edited, "experience.0.bullets.1"), proof), null);
  assert.deepEqual(["Mar 2023 – Present; Aug 2020 - Feb 2023", "Jan 2019 - Present", null, "BSc in Physics, Pune University"].map((quote) => byFacts(CV, quote)), ["dates", null, null, "studies"], "how long they worked is on the page as dates");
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
  const [headline, title] = inWords({ unsupportedFacts: [{ kind: "headline", value: "Tech Lead", title: "It names no title.", why: "Start with Engineer." }, { kind: "title", value: "sole owner", line: cv.experience[1].bullets[0] }] }, cv);
  assert.deepEqual([headline, title.path, title.title], [{ path: "candidate.title", title: "It names no title.", why: "Start with Engineer." }, "experience.1.bullets.0", 'Your history does not say that you were "sole owner".']);
});
