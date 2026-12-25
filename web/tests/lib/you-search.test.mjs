import assert from "node:assert/strict";
import test from "node:test";
import { addBoard, changeSearch, readSearch, switchEntry, tooLoose } from "../../src/lib/you/search.mjs";
import { buildTitleFilter } from "../../../engine/title-keywords.mjs";
import { loadYaml } from "../../src/lib/core/yaml-document.mjs";

const source = `# mine
location_filter:
  always_allow:
    - "India"
  allow: ["India", "Pune", "exact:Remote"]
title_filter:
  # words
  positive:
    - "word:ML"
    - "AI + Engineer"
  negative: ["Sales"]
tracked_companies:
  - name: "Kite: Labs"
    careers_url: https://jobs.example.com/kite # board
    enabled: true
  - name: Lark
    careers_url: https://jobs.example.com/lark
    keywords:
      - agents
    enabled: true
  - name: Finch
    careers_url: https://jobs.example.com/finch
job_boards:
  - { name: Fund, careers_url: "https://fund.example.com", enabled: true }
`;

test("shows words without the scanner's marks, and writes them back with them", () => {
  const read = readSearch(loadYaml(source));
  assert.deepEqual(read.places, ["India", "Pune", "Remote"]);
  assert.deepEqual(read.titles, ["ML", "AI + Engineer"]);
  const next = changeSearch(source, { titles: ["ML", "Data Engineer"], places: ["Remote", "Mumbai"] });
  const doc = loadYaml(next);
  assert.deepEqual(doc.title_filter, { positive: ["word:ML", "Data Engineer"], negative: ["Sales"] });
  assert.deepEqual(doc.location_filter, { always_allow: [], allow: ["exact:Remote", "Mumbai"] });
  assert.match(next, /^# mine/);
});

test("what they add in the search itself is remembered as theirs, for as long as it is there", () => {
  const added = changeSearch(source, { titles: ["ML", "AI + Engineer", "Backend"] });
  assert.deepEqual(loadYaml(added).added_by_hand, { titles: ["Backend"] });
  const both = changeSearch(added, { places: ["India", "Pune", "Remote", "Goa"] });
  assert.deepEqual(loadYaml(both).added_by_hand, { titles: ["Backend"], places: ["Goa"] });
  assert.deepEqual(loadYaml(changeSearch(both, { titles: ["ML"] })).added_by_hand, { titles: [], places: ["Goa"] });
  assert.equal("added_by_hand" in loadYaml(changeSearch(source, { titles: ["ML"] })), false);
  assert.equal("added_by_hand" in loadYaml(changeSearch(source, { titles: ["Backend"] }, { byHand: false })), false);
});

test("a letter alone or half of a + is refused, and R and C stand as words of their own", () => {
  for (const bad of ["a", "+", "QA +", "+ Engineer", "Data + e", "-"]) assert.equal(tooLoose(["Data Engineer", bad]), bad);
  assert.equal(tooLoose(["R", "C++", "C#", "AI + Engineer", "R + Developer", ".NET", "日"]), null);
  const next = changeSearch(source, { titles: ["R", "Developer + C", "AI + Engineer"] });
  assert.deepEqual(loadYaml(next).title_filter.positive, ["word:R", "Developer + word:C", "AI + Engineer"]);
  const keeps = buildTitleFilter(loadYaml(next).title_filter);
  assert.deepEqual(["Nurse", "R Programmer", "Chef Developer", "C Developer"].map(keeps), [false, true, false, true]);
  assert.deepEqual(readSearch(loadYaml(next)).titles, ["R", "Developer + C", "AI + Engineer"]);
});

test("switches one company and leaves every other line alone", () => {
  const off = switchEntry(source, "tracked_companies", "Kite: Labs", false);
  assert.equal(off, source.replace("enabled: true\n  - name: Lark", "enabled: false\n  - name: Lark"));
  assert.equal(loadYaml(switchEntry(source, "tracked_companies", "Lark", false)).tracked_companies[1].enabled, false);
  assert.equal(loadYaml(switchEntry(source, "job_boards", "Fund", false)).job_boards[0].enabled, false);
  const twice = "tracked_companies:\n  - name: Orca\n    careers_url: https://a.example/orca\n    enabled: true\n  # its second board\n  - name: Orca\n    careers_url: https://b.example/orca\n    enabled: true\n";
  assert.equal(readSearch(loadYaml(twice)).companies.length, 1, "a company with two boards is one line");
  assert.equal(switchEntry(twice, "tracked_companies", "Orca", false), twice.replaceAll("enabled: true", "enabled: false"));
  const last = switchEntry(source, "tracked_companies", "Finch", false);
  assert.equal(loadYaml(last).tracked_companies[2].enabled, false, "a list inside the entry before it is not an entry");
  assert.match(last, /^# mine/);
  assert.equal(switchEntry(source, "tracked_companies", "Nobody", false), null);
});

test("a board is added at the top with every other line kept, and can be switched after that", () => {
  const source = "# mine\njob_boards:\n  - name: One   # keep\n    provider: one\n";
  const feed = { name: "Feed", provider: "feed", filters: { loc: ["Pune"] }, enabled: false };
  const text = addBoard(source, feed);
  assert.equal(text.split("\n").filter((line) => source.split("\n").includes(line)).length, source.split("\n").length);
  assert.deepEqual(readSearch(loadYaml(text)).boards.map(({ name, enabled }) => [name, enabled]), [["One", true], ["Feed", false]]);
  const on = switchEntry(text, "job_boards", "Feed", true);
  assert.match(on, /# keep/);
  assert.deepEqual(loadYaml(on).job_boards[0], { ...feed, enabled: true });
  assert.deepEqual(loadYaml(addBoard("a: 1\n", feed)), { a: 1, job_boards: [feed] });
  const first = addBoard("# mine\njob_boards: []\n", feed);
  assert.match(first, /^# mine\n/, "a list that is still empty keeps the notes around it");
  assert.deepEqual(loadYaml(first), { job_boards: [feed] });
});
