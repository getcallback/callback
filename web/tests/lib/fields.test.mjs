// What they change in the fields of Your work, on files as people really have them: what nobody touched stays to the letter.
import assert from "node:assert/strict";
import test from "node:test";
import { fieldsOf, inFile, withFields, wordsOf } from "../../src/lib/you/fields.mjs";
import { changeHistory, readHistory } from "../../src/lib/you/history.mjs";
import { jobsOf } from "../../../agent/cv-text.mjs";
import { firstCv } from "../../../agent/grow.mjs";
import { withheldEntries } from "../../../engine/verify-cv-facts.mjs";

const JOB = `### Northwind Traders -- Pune

**Engineer**
Jan 2022 - Now

- Built **the order screens** for 40 shops
- Moved the reports`;
const work = "Work Experience";
const says = (text, part = work) => fieldsOf(text, part).map(({ kind, value }) => [kind, value]);
/** The lines after one field got other words. */
const change = (text, was, now, part = work) => {
  const fields = fieldsOf(text, part);
  assert.ok(fields.some(({ value }) => value === was), `no field says "${was}"`);
  return withFields(text, fields.map((field) => (field.value === was ? { ...field, value: now } : field)), part);
};

/** Files that nobody made for a program. */
const ODD = {
  "our own layout": `# CV -- Mira Example\n\n**Email:** mira@example.com\n\n## Work Experience\n\n${JOB}\n\n### Fernway -- Pune\n\n**Intern**\n2021 - 2022\n\n- Wrote tests\n\n## Projects\n\n- **Kite** (Open Source) -- A small thing\n  that flies\n- **Room finder** -- Finds a room\n- **[Lark](https://example.com/lark_(1))** (2023): Sings\n\n## Education\n\n- B.Tech, Example Institute (2017 - 2021), 8.4 of 10\n  - Thesis: *Tables that explain themselves*\n\n## Skills\n\n- **Search:** Hybrid search, _reranking_, \`pgvector\`\n- **Languages**: Marathi, English\n`,
  "stars for the list, long dashes, two spaces at the ends": "## Employment\n\n### Kite Labs — Berlin  \n**Senior Engineer**  \n03/2020 – heute  \n* Built the *new* editor  \n* Cut the bill by 30 %  \n\n\n### Lark GmbH\n*Werkstudent*\n2018 – 2020\n* Tests\n",
  "a job with projects in it, as many CVs in India have": "## Work Experience\n\n### Example Services -- Hyderabad\n\n**Consultant**\nJun 2019 - Mar 2024\n\n- Joined as a trainee\n\n**Bank portal** (client: a bank, 6 people)\nEnvironment: Java 8, Oracle, _Struts_\n\n- Wrote the login\n    - with a second step\n    - and a lock after 5 tries\n- Fixed 200 bugs\n\n**Insurance app**\nJan 2023 - Mar 2024\n**Tools:** Kotlin\n\n1. Planned it\n2. Built it\n",
  "pasted from a web page, where a wrapped line starts with a space that does not break": "## Experience\n\n### Northwind\n\n**Engineer**\n2021 - 2023\n\n- Moved the shops\n\u00a0\u00a0to one till\n- Wrote tests",
  "a table, a note to themselves, code and a rule": "## Experience\n\n### Northwind\n\n<!-- ask Rhea for the exact\n     number -->\n\n| Year | Shops |\n|---|---|\n| 2022 | 40 |\n\n```sh\n## not a heading\nmake all\n```\n\n---\n\n- Shipped it\n> They said it was good\n",
  "no lists, only sentences": "## Experience\n\n### Northwind, Engineer, 2020 - 2022\nI built the order screens that forty shops use every day, and I kept them\nup for two years with one other person.\nTechnologies: Go, Rust\nEngineer of the year\n\n## About me\n\nBuilds things.\n\nSecond paragraph with C++, a 5*3*2 grid and snake_case_names.\n",
  "tabs, dots and boxes": "## Work experience\n### Northwind\n**Engineer**\t\n2020-2022\n•\tBuilt it\n•\tMoved it\n\t-\tdeep down\n- [ ] Ask for a letter\n-\n- \n",
  "other alphabets": "## Work Experience\n\n### 北風商事 -- 東京\n\n**エンジニア**\n2021 - present\n\n- 注文画面を**作った**\n- साल में ४० दुकानें जोड़ीं\n",
  "signs that are none": "## Projects\n\n- **Kite \\* Lark** -- 2 ** 3 is 8, and a * b\n- ** not bold ** at all\n- **Half open\n- [no link] (at all) and a\\_b\n- **A sentence that starts loud** and goes on\n- ***Very loud***\n",
  "jobs as plain lines": "## Experience\n**Engineer**, Northwind, 2020 - 2022\n- Built it\n\n**Intern**, Fernway, 2019\n\n- Tested it\n",
};

test("every thing in every file goes back to the letter when nothing changed", () => {
  for (const [name, cv] of Object.entries(ODD)) {
    const parts = readHistory(cv);
    assert.ok(parts.length, name);
    for (const { name: part, items } of parts) for (const { text } of items) {
      assert.ok(cv.includes(text), `${name}: ${text}`);
      assert.equal(withFields(text, fieldsOf(text, part), part), text, name);
      assert.equal(withFields(text, [], part), text, "a field that did not come back is no reason to lose it");
    }
  }
});

test("a change of one field touches that field and nothing else, in every file", () => {
  let tried = 0;
  for (const [name, cv] of Object.entries(ODD)) for (const { name: part, items } of readHistory(cv)) for (const { text } of items) {
    const fields = fieldsOf(text, part);
    for (const field of fields) {
      const value = field.kind === "dates" ? "Feb 2015 - Mar 2016" : field.kind === "raw" ? "| new |" : `${field.value} and more`.trim();
      const next = withFields(text, fields.map((one) => (one === field ? { ...one, value } : one)), part);
      const now = fieldsOf(next, part);
      assert.ok(now.some((one) => one.value === value), `${name}: “${value}” is not in\n${next}`);
      assert.deepEqual(now.filter((one) => one.value !== value).map((one) => one.value), fields.filter((one) => one !== field && one.value !== value).map((one) => one.value), `${name}: “${field.value}” changed more than itself in\n${next}`);
      // Every line but the one of the field is there, in its order.
      const [before, after] = [text.split("\n"), next.split("\n")];
      let same = 0;
      while (same < before.length && before[same] === after[same]) same += 1;
      let end = 0;
      while (end < before.length - same && before.at(-1 - end) === after.at(-1 - end)) end += 1;
      assert.ok(before.length - same - end <= field.value.length / 20 + 3, `${name}: ${field.value}`);
      assert.equal(changeHistory(cv, text, next), cv.replace(text, () => next), name);
      tried += 1;
      // Emptied, it is gone, and all the others are there. The first line of a list is not, while there are lines under it.
      if (!(field === fields[0] && field.kind === "line") && !/^(?:company|name|raw)$/.test(field.kind) && field.value && fields.length > 1 && fields.some((one) => one !== field && one.value)) {
        const less = withFields(text, fields.map((one) => (one === field ? { ...one, value: "" } : one)), part);
        assert.deepEqual(fieldsOf(less, part).flatMap((one) => one.value || []), fields.flatMap((one) => (one === field ? [] : one.value || [])), `${name}: “${field.value}” took more with it:\n${less}`);
      }
    }
  }
  assert.ok(tried > 80, `${tried}`);
});

test("a job is where, what, when and what they did, and what the file does not say has an empty place", () => {
  assert.deepEqual(says(JOB), [["company", "Northwind Traders"], ["place", "Pune"], ["role", "Engineer"], ["dates", "Jan 2022 - Now"], ["line", "Built the order screens for 40 shops"], ["line", "Moved the reports"]]);
  const bare = "### Northwind\n\n- Built it";
  assert.deepEqual(says(bare), [["company", "Northwind"], ["place", ""], ["role", ""], ["dates", ""], ["line", "Built it"]]);
  const filled = fieldsOf(bare, work).map((field) => ({ ...field, value: { place: "Pune", role: "Engineer", dates: "2022 - now" }[field.kind] ?? field.value }));
  assert.equal(withFields(bare, filled, work), "### Northwind -- Pune\n\n**Engineer**\n2022 - now\n\n- Built it");
  assert.equal(change(JOB, "Pune", ""), JOB.replace(" -- Pune", ""));
  assert.equal(change(JOB, "Engineer", "Senior Engineer"), JOB.replace("**Engineer**", "**Senior Engineer**"));
  assert.throws(() => change(JOB, "Northwind Traders", " "), /Write where you worked/);
  assert.throws(() => change(JOB, "Jan 2022 - Now", "a while ago"), /I cannot read these dates/);
});

test("projects, skills and everything else in a list", () => {
  const [made, able] = ["Projects", "Skills"];
  assert.deepEqual(says("- **Kite** (Open Source) -- A small thing\n  that flies", made), [["name", "Kite"], ["kind", "Open Source"], ["about", "A small thing that flies"]]);
  assert.deepEqual(says("- **Search:** Hybrid search, `pgvector`", able), [["name", "Search"], ["about", "Hybrid search, pgvector"]]);
  assert.deepEqual(says("- **Led the team** through a move", made), [["line", "Led the team through a move"]], "a sentence that starts in bold is no name");
  assert.equal(change("- **Kite** -- Flies", "", "2024", made), "- **Kite** (2024) -- Flies");
  assert.equal(change("- **Kite** (2024) -- Flies", "2024", "", made), "- **Kite** -- Flies");
  assert.equal(change("- **Kite** (2024) -- Flies", "Flies", "", made), "- **Kite** (2024)");
});

test("a line that is gone, one that is new, and a list pasted into one box", () => {
  const fields = fieldsOf(JOB, work);
  const without = (n) => withFields(JOB, fields.map((field, i) => (i === n ? { ...field, value: "" } : field)), work);
  assert.equal(without(4), JOB.replace("- Built **the order screens** for 40 shops\n", ""), "the next one moves up, under its empty line");
  assert.equal(without(5), JOB.replace("\n- Moved the reports", ""));
  const plus = (...values) => withFields(JOB, [...fields, ...values.map((value) => ({ at: null, kind: "line", value }))], work);
  assert.equal(plus("Taught two evenings", "", "- Wrote tests"), `${JOB}\n- Taught two evenings\n- Wrote tests`);
  assert.equal(withFields(JOB, fields.toSpliced(5, 0, { at: null, kind: "line", value: "In the middle" }), work), JOB.replace("\n- Moved", "\n- In the middle\n- Moved"));
  assert.equal(change(JOB, "Moved the reports", "Moved the reports\n• Wrote tests\n\n- Taught"), `${JOB}\n- Wrote tests\n- Taught`);
  const numbered = "### Kite\n**Engineer**\n2020 - 2021\n1. Planned it\n2. Built it";
  assert.equal(withFields(numbered, [...fieldsOf(numbered, work), { at: null, kind: "line", value: "Sold it" }], work), `${numbered}\n3. Sold it`);
  const empty = "### Kite\n\n**Engineer**\n2020 - 2021";
  assert.equal(withFields(empty, [...fieldsOf(empty, work), { at: null, kind: "line", value: "Built it" }, { at: null, kind: "line", value: "Sold it" }], work), `${empty}\n\n- Built it\n- Sold it`);
  assert.equal(withFields("- One thing", [{ at: 0, kind: "line", value: "One thing\nAnother" }], "Awards"), "- One thing\n- Another");
  const loose = "### Kite\n\n**Engineer**\n2020\n\n- A\n\n- B";
  assert.equal(withFields(loose, [...fieldsOf(loose, work), { at: null, kind: "line", value: "C" }], work), `${loose}\n\n- C`);
});

test("bold words and links stay on the words they were on", () => {
  const line = "Cut **wrong answers from 14% to 3%** with [a search index](https://example.com/i) and `pgvector`";
  assert.equal(wordsOf(line), "Cut wrong answers from 14% to 3% with a search index (https://example.com/i) and pgvector");
  for (const [from, to, now] of [
    ["3%", "5%", line.replace("3%", "5%")],
    ["Cut ", "We cut ", line.replace("Cut ", "We cut ")],
    ["wrong answers", "wrong and late answers", line.replace("wrong answers", "wrong and late answers")],
    [" to 3%", "", line.replace(" to 3%**", "**")],
    ["wrong answers from 14% to 3%", "the bill", line.replace("**wrong answers from 14% to 3%**", "the bill")],
    ["a search index", "an index", line.replace("a search index", "an index")],
    ["https://example.com/i", "https://example.com/j", line.replace("com/i", "com/j")],
    [" (https://example.com/i)", "", line.replace("[a search index](https://example.com/i)", "a search index")],
    [" and pgvector", "", line.replace(" and `pgvector`", "")],
  ]) assert.equal(inFile(line, wordsOf(line).replace(from, to)), now, `${from} > ${to}`);
  assert.equal(inFile("**Engineer**", "Staff Engineer, Search"), "**Staff Engineer, Search**");
  assert.equal(inFile("**Engineer**", "Lead"), "**Lead**");
  assert.equal(inFile("a **b** c", "d e f"), "d e f");
  assert.equal(inFile("plain", "with **signs** of their own"), "with **signs** of their own", "who knows the signs can still type them");
  // Whatever they type, those are the words that are read back.
  const words = ["Cut", "wrong", "3%", " ", "(", "https://a.b/c", ")", "the", "-", ","];
  for (let seed = 1, n = 0; n < 400; n += 1) {
    const said = Array.from({ length: 1 + (n % 14) }, () => words[(seed = (seed * 48271) % 2147483647) % words.length]).join(n % 2 ? " " : "").replace(/\s+/g, " ").trim();
    if (said) assert.equal(wordsOf(inFile(line, said)), wordsOf(said), said);
  }
});

test("a job title and the name of a project in a job stay ones when every word of them is new", () => {
  const [job, inside] = ["### Kite -- Pune\n\n**Engineer** (contract)\n2020 - 2022\n\n- Built it", "### Kite\n\n**Engineer**\n2020 - 2022\n\n**Bank portal** (6 people)\n\n- Built it"];
  const next = change(job, "Engineer (contract)", "Team lead");
  assert.equal(next, job.replace("**Engineer** (contract)", "**Team lead**"));
  assert.equal(jobsOf(`## ${work}\n\n${next}\n`)[0].role, "Team lead", "a job without a title is on no CV");
  assert.equal(change(inside, "Bank portal (6 people)", "Shop app"), inside.replace("**Bank portal** (6 people)", "**Shop app**"));
});

test("a job that no employer may see stays hidden when they fill in its title and dates", () => {
  const hidden = "### Secret Shop -- Pune\n<!-- visibility: hidden -->\n\n- Sold things";
  const next = withFields(hidden, fieldsOf(hidden, work).map((field) => ({ ...field, value: { role: "Clerk", dates: "2010 - 2011" }[field.kind] ?? field.value })), work);
  assert.equal(next, "### Secret Shop -- Pune\n<!-- visibility: hidden -->\n\n**Clerk**\n2010 - 2011\n\n- Sold things");
  assert.equal(withheldEntries(`## ${work}\n\n${next}\n`).length, 1);
});

test("signs that mean something in the file do not move words into another field", () => {
  const kite = "- **Kite** -- Flies";
  const cv = (line) => firstCv(`## Projects\n\n${line}\n`).projects;
  assert.equal(change(kite, "", "(2023)", "Projects"), "- **Kite** (2023) -- Flies");
  assert.deepEqual(cv(change(kite, "", "Open Source (MIT)", "Projects")), [{ name: "Kite", badge: "Open Source (MIT)", description: "Flies" }]);
  assert.deepEqual(says(change(JOB, "Northwind Traders", "Northwind \u2014 a Lark company")).slice(0, 2), [["company", "Northwind - a Lark company"], ["place", "Pune"]]);
  assert.deepEqual(says(change(JOB, "Pune", "Pune -- from home")).slice(0, 2), [["company", "Northwind Traders"], ["place", "Pune - from home"]]);
  // A paragraph with an empty line in it is still about this project, and no project of its own.
  assert.deepEqual(cv(change(kite, "Flies", "Flies.\n\nCarries mail\n- twice a day", "Projects")), [{ name: "Kite", badge: "", description: "Flies. Carries mail twice a day" }]);
  assert.equal(change("- **Languages:** Go", "Go", "Go,\nRust\n\u2022 C", "Skills"), "- **Languages:** Go, Rust, C");
  assert.equal(inFile("Cut **the bill** by 30%", "Cut the bill by 30%\n\n## Thanks\nto all"), "Cut **the bill** by 30% ## Thanks to all", "one line of the file stays one");
  const wrapped = "I built the order screens that forty shops use every day, and I\nkept them up for two years.";
  assert.deepEqual(says(change(wrapped, wordsOf(wrapped), "I built the screens, and I kept them up for two years.", "Summary"), "Summary"), [["text", "I built the screens, and I kept them up for two years."]], "fewer words in a paragraph over two lines are still one");
  assert.equal(change(JOB, "Moved the reports", "Moved the reports\n-----\nWrote tests"), `${JOB}\n- Wrote tests`, "a rule in what they paste has no words, and would be a line that no box shows");
  const below = "### Kite\n**Engineer**\n2020\n-\n  Wrote tests";
  assert.equal(change(below, wordsOf("\n  Wrote tests"), "Wrote 40 tests"), "### Kite\n**Engineer**\n2020\n- Wrote 40 tests", "words below their sign: without the space it is no list");
  const bare = "### Kite\n**Engineer**\n2020\n-";
  assert.equal(withFields(bare, [...fieldsOf(bare, work), { at: null, kind: "line", value: "Sold it" }], work), `${bare}\n- Sold it`, "without its space it is no line of a list");
  assert.deepEqual(says("### Kite\u2028Labs -- Pune\n\n- Built it").slice(0, 2), [["company", "Kite\u2028Labs"], ["place", "Pune"]], "a line break of another program in a title");
});

test("the first line is not taken from the lines under it, which would go to the thing above", () => {
  const cv = "## Education\n\n- M.Tech, Example Institute (2023)\n- B.Tech, Sample College (2021)\n  - Thesis: Tables\n";
  const [, { text }] = readHistory(cv)[0].items;
  assert.throws(() => change(text, "B.Tech, Sample College (2021)", "", "Education"), /press Delete/);
  assert.equal(change(text, "Thesis: Tables", "", "Education"), "- B.Tech, Sample College (2021)");
  assert.equal(withFields("- One\n- Two", [{ at: 0, value: "" }], "Awards"), "- Two", "two lines of their own");
});
