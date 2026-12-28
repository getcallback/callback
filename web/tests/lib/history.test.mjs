import assert from "node:assert/strict";
import test from "node:test";
import { changeHistory, findJob, readHistory } from "../../src/lib/you/history.mjs";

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

test("a file saved on Windows can be changed like any other", () => {
  const saved = CV.replaceAll("\n", "\r\n");
  const [{ items: [job] }] = readHistory(saved);
  assert.equal(changeHistory(saved, job.text, job.text.replace("the reports", "the bills")), CV.replace("the reports", "the bills"));
  assert.equal(changeHistory(saved, job.text, ""), changeHistory(CV, job.text, ""));
});

test("the job of a CV is found in the history, also when its date is an older one", () => {
  const twice = CV.replace("### Fernway -- Pune\n\n**Intern**\n2022 - 2023", "### Northwind -- Pune\n\n**Engineer**\n2022 - 2023");
  const find = (cv, job) => findJob(readHistory(cv), job)?.text.split("\n").slice(2, 4).join(" ");
  assert.equal(find(twice, { company: "Northwind", title: "Engineer", dates: "2022 - 2023" }), "**Engineer** 2022 - 2023");
  assert.equal(find(CV, { company: "Fernway", title: "Intern", dates: "2021 - 2023" }), "**Intern** 2022 - 2023");
  assert.equal(findJob(readHistory(CV), {}), null);
  assert.equal(findJob(readHistory(CV), { company: "Oakline", title: "Engineer", dates: "" }), null);
});
