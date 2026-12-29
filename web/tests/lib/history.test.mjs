import assert from "node:assert/strict";
import test from "node:test";
import { aboveParts, changeHistory, changeThing, readHistory, signed, unreadable } from "../../src/lib/you/history.mjs";

const CV = `# CV -- Mira Example

**Email:** mira@example.com

## Work Experience

### Northwind -- Pune

**Engineer**
Jan 2024 - Now

- Built **the order screens**
- Moved the reports

### Fernway -- Pune

**Intern**
2022 - 2023

- Wrote tests

## Projects

- **Kite** (Open Source) -- A small thing
  that flies
- **Room finder** -- Finds a room

## Summary

Builds things.

Second paragraph.
`;

test("every job, project and paragraph is one thing, with all of its lines", () => {
  assert.deepEqual(readHistory(CV).map(({ name, items }) => [name, items.map(({ title, sub }) => [title, sub])]), [
    ["Work Experience", [["Northwind", "Engineer · Jan 2024 - Now"], ["Fernway", "Intern · 2022 - 2023"]]],
    ["Projects", [["Kite", "A small thing that flies"], ["Room finder", "Finds a room"]]],
    ["Summary", [["Builds things.", ""], ["Second paragraph.", ""]]],
  ]);
  for (const { items } of readHistory(CV)) for (const { text } of items) assert.ok(CV.includes(text), text);
  assert.deepEqual(readHistory(""), []);
});

test("a change touches one thing, and the rest of the file stays to the letter", () => {
  const [{ items: jobs }, { items: projects }] = readHistory(CV);
  const next = changeHistory(CV, projects[0].text, "- **Kite** -- Flies");
  assert.equal(next, CV.replace(projects[0].text, "- **Kite** -- Flies"));
  assert.equal(changeHistory(CV, projects[1].text, ""), CV.replace("- **Room finder** -- Finds a room\n", ""));
  assert.equal(changeHistory(CV, projects[0].text, ""), CV.replace(`${projects[0].text}\n`, ""), "the next one of the list moves up, with no gap");
  const without = changeHistory(CV, jobs[0].text, "");
  assert.deepEqual(readHistory(without)[0].items.map(({ title }) => title), ["Fernway"]);
  assert.match(without, /## Work Experience\n\n### Fernway/);
  assert.equal(changeHistory(CV, "- **Gone** -- x", "- y"), null, "somebody changed it meanwhile");
  assert.equal(changeHistory(`${CV}- twice\n- twice\n`, "- twice", "- once"), null);
  assert.equal(changeHistory(CV, " ", "- y"), null);
});

test("a job or a project keeps its first sign, or it would melt into the one above it", () => {
  const [{ items: [job] }, { items: [project] }] = readHistory(CV);
  assert.deepEqual([signed(job.text, job.text.replace("###", "##")), signed(project.text, "Flies"), signed(project.text, "* Flies"), signed("A paragraph", "Another")], [job.text, "- Flies", "* Flies", "Another"]);
  assert.equal(signed(job.text, job.text.replace(/^###.*\n+/, "")), null, "the line that says where they worked is gone");
  assert.equal(signed(job.text, `${job.text}\nWrote the tests`), `${job.text}\n- Wrote the tests`, "nobody has to know the sign of a list");
  assert.equal(signed(project.text, `${project.text}\nTaught two evenings`), `${project.text}\n- Taught two evenings`);
  const [old, tools] = ["### Kite Labs\n2020 - 2022\nEngineer", "### Kite Labs\n2020 - 2022\n- Built it\nTechnologies: Go"];
  assert.equal(signed(old, old.replace("Engineer", "Senior Engineer")), old.replace("Engineer", "Senior Engineer"), "a plain line in other words stays plain");
  assert.equal(signed(tools, `${tools}, Rust`), `${tools}, Rust`);
  assert.equal(signed(tools, tools.replace("Technologies", "Wrote the tests\nTechnologies")), tools.replace("Technologies", "- Wrote the tests\nTechnologies"));
});

test("a file saved on Windows can be changed like any other, and stays one", () => {
  const windows = (text) => text.replaceAll("\n", "\r\n");
  const saved = windows(CV);
  const [{ items: [job] }] = readHistory(saved);
  const longer = `${job.text.replace("the reports", "the bills")}\n- Wrote tests`;
  assert.equal(changeHistory(saved, job.text, longer), windows(CV.replace(job.text, longer)));
  assert.equal(changeHistory(saved, job.text, ""), windows(changeHistory(CV, job.text, "")));
  const mixed = `${CV}\r\n- one more\r\n`;
  assert.equal(changeHistory(mixed, job.text, longer), mixed.replace(job.text, longer), "a line that nobody touched keeps its ending");
});

test("spaces at the end of a line, a mark at the start of the file and no line at its end stay as they are", () => {
  const cv = "\uFEFF## Work Experience\n\n### Kite\n\n- Built it  \n\n\n### Lark\n\n- Sold it";
  const [{ items: [kite, lark] }] = readHistory(cv);
  assert.equal(kite.text, "### Kite\n\n- Built it  ");
  assert.equal(changeHistory(cv, kite.text, kite.text.replace("Built", "Made")), cv.replace("Built", "Made"));
  assert.equal(changeHistory(cv, lark.text, `${lark.text}\n- Kept it`), `${cv}\n- Kept it`);
});

test("a file in another layout shows all that is in it", () => {
  assert.deepEqual(aboveParts(CV), [], "their name and how to reach them are on the You page");
  const other = "# Mira Example\nPune | mira@example.com\n\nBuilds things.\n\n## Fernway\n\n- Wrote tests\n\n# Education\n\n- B.Tech\n";
  assert.deepEqual(aboveParts(other).map(({ name, items }) => [name, items.map(({ text }) => text)]), [["", ["Pune | mira@example.com", "Builds things."]]]);
  assert.deepEqual(readHistory(other).map(({ name, items }) => [name, items.map(({ text }) => text)]), [["Fernway", ["- Wrote tests"]], ["Education", ["- B.Tech"]]], "a big title further down is a part, and no line of what stands above it");
  assert.deepEqual(aboveParts("Only a few words").flatMap(({ items }) => items).map(({ text }) => text), ["Only a few words"]);
});

test("a file with letters that could not be read is never written again", () => {
  const latin = Buffer.from("## Education\n\n- Universit\xe9 de Lyon\n- Lyc\xe9e\n", "latin1").toString("utf8");
  const wide = Buffer.from("## Education\n\n- Lyon\n", "utf16le").toString("utf8");
  assert.deepEqual([latin, wide, CV, "", "Ünï — 東京 🎓"].map(unreadable), [true, true, false, false, false]);
  assert.equal(changeHistory(latin, "- Lyon", "- Paris"), null);
  assert.equal(changeHistory(latin.replace("- Lyc", "- Lyon\n- Lyc"), "- Lyon", "- Paris"), null);
});

test("a title in a remark or in code is no job, so taking a job out never opens or closes the remark", () => {
  const old = "<!--\n### Old Shop\n\n**Clerk**\n2010 - 2011\n\n- Sold things\n-->";
  const cv = `## Work Experience\n\n### Kite\n\n**Engineer**\n\n- Built it\n\n${old}\n\n### Lark\n\n- Tested it\n\n## Notes\n\n\`\`\`sh\n# not a part\n\n- not a line\n\`\`\`\n\n- Read it\n`;
  const [jobs, notes, ...more] = readHistory(cv);
  assert.deepEqual([jobs.items.map(({ title }) => title), notes.items.map(({ title }) => title), more], [["Kite", "Lark"], ["```sh", "Read it"], []]);
  assert.ok(jobs.items[0].text.endsWith(old), "it is shown with the job above it");
  assert.equal(changeThing(cv, { part: "Work Experience", was: jobs.items[1].text }, ""), cv.replace("### Lark\n\n- Tested it\n\n", ""));
  assert.equal(changeThing(cv, { part: "Notes", was: notes.items[0].text }, ""), cv.replace(/```sh[\s\S]*```\n\n/, ""));
});

test("a list that is indented is there too, and a file that starts with a mark can be changed in its first line", () => {
  const cv = "## Skills\n\n  - Go\n  - Rust\n\n## Work Experience\n\n Since 2020 at Kite\n\n### Lark\n- Tested it\n";
  assert.deepEqual(readHistory(cv).map(({ items }) => items.map(({ text }) => text)), [["  - Go\n  - Rust"], [" Since 2020 at Kite", "### Lark\n- Tested it"]]);
  const marked = "\uFEFFMira Example\nPune\n\nBuilds things\n";
  assert.equal(changeThing(marked, { part: "", was: aboveParts(marked)[0].items[0].text }, "Mira Example\nBerlin"), marked.replace("Pune", "Berlin"));
});
