// "Is it true?" beside a line of a CV: one yes for words that they typed, and none for mine. The look and the PDF are in cv.browser.test.mjs.
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";
import { makeDemo } from "../../../agent/demo.mjs";
import { knownOf } from "../../../agent/told.mjs";

process.chdir(fileURLToPath(new URL("../..", import.meta.url))); // the app finds the agent from the folder it runs in

test("a claim that is new is asked about line by line, and a yes is taken for words they typed and never for mine", async (t) => {
  const root = path.join(mkdtempSync(path.join(tmpdir(), "callback-true-")), "files");
  t.after(() => rmSync(path.dirname(root), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  await makeDemo(root, { pdfs: false });
  process.env.CALLBACK_ROOT = root;
  const { saveKit } = await import("../../../agent/kits.mjs");
  mkdirSync(path.join(root, "output"), { recursive: true });
  copyFileSync(path.join(root, "data", "cv-approved.json"), path.join(root, "output", "001.json"));
  writeFileSync(path.join(root, "output", "001.html"), "");
  saveKit("1", { cv: { json: "output/001.json", html: "output/001.html", pdf: "output/001.pdf" } }, root);
  const { openCv, saveCv } = await import("../../src/lib/cv-page/server.ts");
  for (const n of [null, "1"]) {
    const { cv, version } = await openCv(n);
    const [first, second] = [0, 1].map((at) => cv.experience[at].bullets.length);
    cv.experience[0].bullets.push("Taught 47 engineers to read a report");
    cv.experience[1].bullets.push("Wrote 58 guides for new engineers");
    const ask = async (vouch) => (await saveCv(n, version, cv, vouch)).problems.map(({ path: at, title, vouch: words }) => [at, title, words]);
    const [led, wrote] = [[`experience.0.bullets.${first}`, "“47 engineers” is new to me. Is it true?", "Taught 47 engineers to read a report"], [`experience.1.bullets.${second}`, "“58 guides” is new to me. Is it true?", "Wrote 58 guides for new engineers"]];
    assert.deepEqual(await ask(), [led, wrote], `CV ${n}`);
    assert.deepEqual(await ask([led[2]]), [wrote], "each line has its own yes");
    assert.deepEqual(await ask(["Taught 47 engineers"]), [led, wrote], "a yes is for a whole line that is on the page");
    globalThis.callbackWays.add(led[2]);
    assert.deepEqual(await ask([led[2]]), [[led[0], "“47 engineers” is new to me.", undefined], wrote], "what I wrote is not true because it was pressed");
    globalThis.callbackWays.clear();
    assert.doesNotMatch(knownOf(root) + readFileSync(path.join(root, "cv.md"), "utf8"), /47 engineers|58 guides/, "nothing is kept while the page is not saved");
  }
  // A figure in the place of another one: on the CV of a job, a yes puts the line of their history right, and never leaves both there.
  const { cv, version } = await openCv("1");
  const history = readFileSync(path.join(root, "cv.md"), "utf8");
  const at = cv.experience[0].bullets.findIndex((line) => /\b310\b/.test(line));
  const was = cv.experience[0].bullets[at];
  const now = (cv.experience[0].bullets[at] = was.replace("310 adjusters", "450 teams"));
  const plain = history.replace(/^- .*310 adjusters.*$/m, `- ${was}`);
  assert.ok(plain.includes(`- ${was}\n`));
  writeFileSync(path.join(root, "cv.md"), plain);
  assert.equal((await saveCv("1", version, cv)).problems.find(({ title }) => /450/.test(title)).vouch, now, "their history has this line, so a yes changes it there");
  writeFileSync(path.join(root, "cv.md"), plain.replace(was, "It is used by 310 adjusters every week"));
  const other = (await saveCv("1", version, cv)).problems.find(({ title }) => /450/.test(title));
  assert.deepEqual([other.title, other.vouch, /Change it there first/.test(other.why)], ["“450 teams” is new to me.", undefined, true], "a yes that would leave both figures in their history is not offered");
});

test("a CV that I printed again with newer details of theirs is the one they opened, and one with other words is not", async (t) => {
  const root = path.join(mkdtempSync(path.join(tmpdir(), "callback-again-")), "files");
  t.after(() => rmSync(path.dirname(root), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  await makeDemo(root, { pdfs: false });
  process.env.CALLBACK_ROOT = root;
  const { saveKit } = await import("../../../agent/kits.mjs");
  const [main, mine] = [["data", "cv-approved.json"], ["output", "001.json"]].map((at) => path.join(root, ...at));
  mkdirSync(path.join(root, "output"), { recursive: true });
  copyFileSync(main, mine);
  writeFileSync(path.join(root, "output", "001.html"), "");
  saveKit("1", { cv: { json: "output/001.json", html: "output/001.html", pdf: "output/001.pdf" } }, root);
  const { openCv, saveCv } = await import("../../src/lib/cv-page/server.ts");
  const { cv, version } = await openCv("1");
  cv.experience[0].bullets.push("Taught 47 engineers to read a report");
  const change = (file, how) => { const page = JSON.parse(readFileSync(file, "utf8")); how(page); writeFileSync(file, JSON.stringify(page)); };
  for (const file of [main, mine]) change(file, (page) => { page.candidate.phone = "+91 90000 11111"; page.experience[0].dates = "Jan 2021 - Present"; });
  const saved = await saveCv("1", version, cv);
  assert.deepEqual([saved.stale, saved.problems?.map(({ vouch }) => vouch)], [undefined, ["Taught 47 engineers to read a report"]]);
  change(mine, (page) => { page.experience[0].bullets[0] = "Leads the search team"; });
  assert.equal((await saveCv("1", version, cv)).stale, true);
});
