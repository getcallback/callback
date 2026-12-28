import assert from "node:assert/strict";
import test from "node:test";
import { changeHistory, readHistory, signed } from "../../src/lib/you/history.mjs";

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

test("a file saved on Windows can be changed like any other", () => {
  const saved = CV.replaceAll("\n", "\r\n");
  const [{ items: [job] }] = readHistory(saved);
  assert.equal(changeHistory(saved, job.text, job.text.replace("the reports", "the bills")), CV.replace("the reports", "the bills"));
  assert.equal(changeHistory(saved, job.text, ""), changeHistory(CV, job.text, ""));
});
