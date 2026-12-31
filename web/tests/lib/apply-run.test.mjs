// The apply page's server side, from opening the form to handing it over. Everyone here is made up.
//
// Run from web/: node --experimental-strip-types --test tests/lib/apply-run.test.mjs
// With a real browser and a form served from this machine: APPLY_UPLOAD_BROWSER_TEST=1 in front.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import "../helpers/web-ts-alias-loader.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const session = pathToFileURL(join(here, "../../src/lib/apply/session.ts")).href;

// Everything real except how the form is opened: the URL guard rightly refuses this machine's own addresses.
register(`data:text/javascript,${encodeURIComponent(`
  const opener = 'export * from ${JSON.stringify(session)}; export const openSession = (...args) => globalThis.__openForm(...args); export const hiddenBrowser = async () => ({ hidden: true, close: async () => { globalThis.__hiddenClosed += 1; } });';
  export function resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
    if (specifier === "./session" && context.parentURL?.endsWith("/run.ts")) return { url: "data:text/javascript," + encodeURIComponent(opener), shortCircuit: true };
    return nextResolve(specifier, context);
  }
`)}`, import.meta.url);

process.chdir(join(here, "../..")); // the app finds the engine from the folder it runs in
const root = mkdtempSync(join(tmpdir(), "apply-run-"));
const CV = "output/cv-ada-test.pdf";
const answers = [{ question: "Why do you want to work here?", answer: "Your forms\nare honest.", needs_you: false, options: [] }, { question: "What is your expected pay?", answer: "What the role pays", needs_you: false, options: [] }];
const kitFile = join(root, "data/applications/007.json");
const before_env = { root: process.env.CALLBACK_ROOT, path: process.env.PATH };
for (const dir of ["config", "data/applications", "output", "bin"]) mkdirSync(join(root, dir), { recursive: true });
writeFileSync(join(root, "config/profile.yml"), "candidate:\n  full_name: Ada Person\n  email: ada@example.test\nlocation:\n  city: Testville\n  needs_sponsorship: false\n");
const tracker = "| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n| 3 | 2026-01-01 | Acme | Test Engineer | 4.5/5 | Evaluated | ✅ | [7](../reports/007-acme-2026-01-01.md) | |\n";
writeFileSync(join(root, "data/applications.md"), tracker);
writeFileSync(join(root, CV), "%PDF-1.4\n");
writeFileSync(join(root, "output/cv-ada-test.json"), JSON.stringify({ experience: [{ role: "Tester", company: "Farco", dates: "Mar 2024 - Now", bullets: ["Built 9 forms"] }] }));
writeFileSync(join(root, "bin/claude"), "#!/bin/sh\nexit 1\n", { mode: 0o755 }); // no real Claude, so matching by meaning fails and the page asks instead
process.env.CALLBACK_ROOT = root;
process.env.PATH = `${join(root, "bin")}:${process.env.PATH}`;
after(() => {
  if (before_env.root === undefined) delete process.env.CALLBACK_ROOT;
  else process.env.CALLBACK_ROOT = before_env.root;
  process.env.PATH = before_env.path;
  rmSync(root, { recursive: true, force: true });
});

const { GET, POST } = await import("../../src/app/api/apply/[n]/route.ts");
const { closeApply, leaveSent, openForms } = await import("../../src/lib/apply/run.ts");
const params = Promise.resolve({ n: "7" });
const post = async (body) => {
  const res = await POST(new Request("http://localhost/api/apply/7", { method: "POST", body: JSON.stringify(body) }), { params });
  return res.status === 204 ? null : { status: res.status, ...(await res.json()) };
};
const state = async () => (await (await GET(new Request("http://localhost/api/apply/7"), { params })).json()).state;
async function until(...phases) {
  for (;;) {
    const now = await state();
    if (phases.includes(now.phase)) return now;
    assert.notEqual(now.phase, "stopped", JSON.stringify(now.stop));
    await new Promise((resolve) => { setTimeout(resolve, 50); });
  }
}

beforeEach(async () => {
  await closeApply("7");
  writeFileSync(kitFile, JSON.stringify({ n: "007", company: "Acme", url: "https://jobs.example.test/7", letter: "I build test forms.", answers, cv: { pdf: CV, json: "output/cv-ada-test.json" } }));
});

test("a site the app may not fill in stops with its name and everything to copy", async () => {
  globalThis.__openForm = async () => ({ unsupported: { vendor: "workday", label: "Workday" } });
  await post({ do: "open" });
  const { stop, copy, cv } = await until("stopped");
  assert.deepEqual(stop, { code: "own-account", name: "Workday" });
  assert.deepEqual(copy.map((group) => group.title), ["About you", "Job 1: Farco", "Your letter", "Questions"], "the jobs are the ones on the CV of this job");
  assert.deepEqual(copy.at(-1).lines.flat().slice(-2).map((row) => row.label), answers.map((a) => a.question));
  assert.equal(cv.name, "Ada-Person-Test-Engineer-CV.pdf");
});

test("a site that keeps software out says so, not that they need an account there", async () => {
  globalThis.__openForm = async () => ({ unsupported: { vendor: "refused", label: "LinkedIn" } });
  await post({ do: "open" });
  assert.deepEqual((await until("stopped")).stop, { code: "refused", name: "LinkedIn" });
});

test("an engine error keeps its reason, and trying again starts over", async () => {
  globalThis.__openForm = async () => { throw Object.assign(new Error("sign in first"), { code: "login-wall" }); };
  await post({ do: "open" });
  assert.equal((await until("stopped")).stop.code, "login-wall");
  globalThis.__openForm = async () => { throw new Error("page.goto: net::ERR_NAME_NOT_RESOLVED"); };
  assert.equal((await post({ do: "open" })).state.phase, "opening");
  assert.equal((await until("stopped")).stop.code, "unreachable");
  globalThis.__openForm = async () => { throw Object.assign(new Error("Claude is busy right now. Try again in a few minutes."), { busy: true }); };
  await post({ do: "open" });
  assert.deepEqual((await until("stopped")).stop, { code: "claude", name: "Claude is busy right now." }, "the form is not at fault");
});

test("nothing is filled before the form is open, and no action submits", async () => {
  assert.equal((await post({ do: "fill" })).status, 409);
  assert.equal((await post({ do: "submit" })).status, 400);
  assert.equal(await state(), null);
});

test("a form does not get a CV with a line they put right after the form was opened", async (t) => {
  t.after(() => clearTimeout(globalThis.__coIdleTimer)); // it closes an empty browser in five minutes
  let typed = false;
  globalThis.__openForm = async () => {
    globalThis.__coApplySessions.set("x7", { id: "x7", fields: [], createdAt: Date.now(), page: { isClosed: () => false }, frame: { url: () => "", locator: () => { typed = true; throw new Error("the form was touched"); } }, context: { close: async () => {} } });
    return { id: "x7", fields: [], issues: [] };
  };
  await post({ do: "open" });
  assert.equal((await until("ready")).cv.state, "unasked");
  const kit = JSON.parse(readFileSync(kitFile, "utf8"));
  writeFileSync(kitFile, JSON.stringify({ ...kit, cv: { ...kit.cv, untrue: [{ line: "Taught 150 pupils", instead: "Taught 180 pupils" }] } }));
  await post({ do: "fill" });
  assert.deepEqual([(await until("stopped")).stop, typed], [{ code: "untrue" }, false]);
});

test("an update waits for a form that is open, and not for one that was sent, closed or never opened", (t) => {
  t.after(() => globalThis.__applyRuns.delete("7"));
  const open = (state, more = {}) => { globalThis.__applyRuns.set("7", { state, ...more }); return openForms(); };
  assert.deepEqual([open({ phase: "ready" }), open({ phase: "opening" }), open({ phase: "handed", sent: "2027-01-05" }), open({ phase: "ready", closed: true }), open({ phase: "stopped" }), open({ phase: "ready" }, { ended: true })], [true, true, false, false, false, false]);
});

test("a form that I read ahead is closed again untouched, and opens later without another question to Claude", { skip: process.platform === "win32" && "a script cannot stand in for a program there" }, async (t) => {
  const claude = join(root, "bin/claude");
  const was = readFileSync(claude, "utf8");
  t.after(() => { writeFileSync(claude, was); clearTimeout(globalThis.__coIdleTimer); delete globalThis.__applyAhead; });
  const asked = join(root, "asked");
  writeFileSync(claude, `#!/bin/sh\n[ "$1" = auth ] && exit 1\ncat > /dev/null\necho x >> '${asked}'\necho '${JSON.stringify({ type: "result", is_error: false, structured_output: { pairs: [{ field: 0, prepared: 0, option: null }] }, usage: {} })}'\n`);
  const calls = () => (existsSync(asked) ? readFileSync(asked, "utf8").trim().split("\n").length : 0);
  const opened = [];
  let label = "What draws you to us?";
  globalThis.__hiddenClosed = 0;
  globalThis.__openForm = async (_url, _onPageOpen, hidden) => {
    const id = `x${opened.push(Boolean(hidden))}`;
    const fields = [{ id: "co1", label, type: "textarea" }];
    const touched = () => { throw new Error("the form was touched"); };
    globalThis.__coApplySessions.set(id, { id, fields, createdAt: Date.now(), page: { isClosed: () => false }, frame: { url: () => "", locator: touched }, context: { close: async () => {} } });
    return { id, fields, issues: [] };
  };
  const ahead = async () => { await post({ do: "ahead" }); await globalThis.__applyAhead.reading; };
  const open = async () => { await closeApply("7"); await post({ do: "open" }); return (await until("ready")).questions[0].value; };
  await ahead();
  assert.deepEqual([opened, globalThis.__hiddenClosed, globalThis.__coApplySessions.has("x1"), await state(), calls()], [[true], 1, false, null, 1]);
  await ahead();
  assert.equal(opened.length, 1, "it is read once, however often they come back");
  assert.deepEqual([await open(), calls(), opened], [answers[0].answer, 1, [true, false]]);

  // Another letter, or another question on their form: what I had is not right any more.
  await closeApply("7");
  await ahead();
  writeFileSync(kitFile, JSON.stringify({ ...JSON.parse(readFileSync(kitFile, "utf8")), letter: "I build other forms." }));
  await open();
  assert.equal(calls(), 3);
  await closeApply("7");
  await ahead();
  label = "What do you want to build here?";
  await open();
  assert.equal(calls(), 5);
});

test("nothing is read ahead while a form is open, nor on a site that I may not fill in", async (t) => {
  t.after(() => { clearTimeout(globalThis.__coIdleTimer); delete globalThis.__applyAhead; globalThis.__coApplySessions.delete("other"); globalThis.__applyRuns.delete("8"); });
  const opened = [];
  globalThis.__openForm = async (_url, _onPageOpen, hidden) => { opened.push(Boolean(hidden)); return { unsupported: { vendor: "refused", label: "LinkedIn" } }; };
  globalThis.__coApplySessions.set("other", { id: "other", page: { isClosed: () => false }, context: { close: async () => {} } });
  globalThis.__applyRuns.set("8", { state: { phase: "filled" }, sessionId: "other" });
  await post({ do: "ahead" });
  await globalThis.__applyAhead?.reading;
  assert.deepEqual(opened, []);
  globalThis.__coApplySessions.delete("other"); // they closed its window
  await post({ do: "ahead" });
  await globalThis.__applyAhead.reading;
  assert.deepEqual([opened, await state()], [[true], null]);
  await post({ do: "open" });
  assert.deepEqual((await until("stopped")).stop, { code: "refused", name: "LinkedIn" }, "it is said when they ask for the form");
});

test("an answer typed on the form keeps what the agent saved at that moment", async (t) => {
  t.after(() => { clearTimeout(globalThis.__coIdleTimer); globalThis.__applyRuns.delete("7"); });
  const field = { id: "car", label: "Do you have a car?", type: "text" };
  globalThis.__applyRuns.set("7", { state: { phase: "ready", questions: [field] }, sessionId: "x7" });
  // The agent has read the file, and writes a moment later.
  const code = `const [, kits, file] = process.argv; const { asOneStep, readJson, writeWhole } = await import(kits);
    asOneStep(file, () => { const now = readJson(file); process.stdout.write("read"); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500); writeWhole(file, JSON.stringify({ ...now, answers: [...now.answers, { question: "Do you have a badge?", answer: "No" }] })); });`;
  const agent = spawn(process.execPath, ["--input-type=module", "-e", code, new URL("../../../agent/kits.mjs", import.meta.url).href, kitFile], { stdio: ["ignore", "pipe", "inherit"] });
  const over = once(agent, "exit");
  await once(agent.stdout, "data");
  await post({ do: "answer", id: "car", value: "Yes" });
  await over;
  assert.deepEqual(JSON.parse(readFileSync(kitFile, "utf8")).answers.slice(answers.length).map((a) => [a.question, a.answer]), [["Do you have a badge?", "No"], ["Do you have a car?", "Yes"]]);
});

test("a form that is open follows what they change under You", async (t) => {
  const profile = join(root, "config/profile.yml");
  const was = readFileSync(profile, "utf8");
  t.after(() => { writeFileSync(profile, was); clearTimeout(globalThis.__coIdleTimer); });
  const fields = [{ id: "notice", label: "Notice period", type: "text", required: true }];
  globalThis.__openForm = async () => {
    globalThis.__coApplySessions.set("n7", { id: "n7", fields, createdAt: Date.now(), page: { isClosed: () => false }, frame: { url: () => "" }, context: { close: async () => {} } });
    return { id: "n7", fields, issues: [] };
  };
  const notice = (days) => writeFileSync(profile, `${was}cover_letter:\n  notice_period_days: ${days}\n`);
  notice(60);
  await post({ do: "open" });
  assert.equal((await until("ready")).questions[0].value, "60 days");
  notice(30);
  assert.equal((await state()).questions[0].value, "30 days");
});

test("what they typed about a referee is not kept as an answer about themselves", async (t) => {
  t.after(() => { clearTimeout(globalThis.__coIdleTimer); globalThis.__applyRuns.delete("7"); });
  const run = { state: { phase: "ready", questions: [{ id: "mine", label: "Email", type: "email" }, { id: "theirs", label: "Email", type: "email", another: true }] }, sessionId: "x7" };
  globalThis.__applyRuns.set("7", run);
  await post({ do: "answer", id: "theirs", value: "referee@example.test" });
  assert.deepEqual([run.state.questions[1].value, JSON.parse(readFileSync(kitFile, "utf8")).answers.length], ["referee@example.test", answers.length]);
});

test("a window stays for a while after they say it was sent, with the form as it was, and none stays for ever", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const closed = [];
  const open = (n, sent, windowClosed = false) => {
    const page = { isClosed: () => false };
    globalThis.__coApplySessions.set(n, { id: n, page, context: { close: async () => { closed.push(n); } }, createdAt: Date.now() });
    globalThis.__applyRuns.set(n, { state: { phase: "filled", shown: true, sent, closed: windowClosed }, sessionId: n });
  };
  open("7", null);
  open("8", "Thank you for applying");
  leaveSent("8");
  open("9", null, true);
  leaveSent("9");
  assert.equal(globalThis.__applyRuns.has("9"), false, "no window to come back to");
  globalThis.__coApplySessions.delete("9");
  await post({ do: "sent" });
  assert.deepEqual([(await state()).phase, (await state()).closed], ["filled", false], "a press too early, and Undo leads back to the same form");
  assert.equal(globalThis.__applyRuns.has("8"), false, "their page said it, so the next time starts from a new form");
  t.mock.timers.tick(60 * 60_000);
  assert.deepEqual(closed, []);
  t.mock.timers.tick(61 * 60_000);
  assert.deepEqual(closed.sort(), ["7", "8"]);
  assert.equal((await state()).closed, true, "and the page says that its window is gone");
});

test("when their form was open is noted for the question about it, and when they closed its window", async (t) => {
  t.after(() => { clearTimeout(globalThis.__coIdleTimer); globalThis.__coApplySessions.delete("w7"); globalThis.__applyRuns.delete("7"); });
  let closed = false;
  const page = { isClosed: () => closed, bringToFront: async () => {}, url: () => "" };
  globalThis.__coApplySessions.set("w7", { id: "w7", page, handedOff: true, context: { close: async () => {} }, createdAt: Date.now() });
  globalThis.__applyRuns.set("7", { n: "7", state: { phase: "filled", shown: false, sent: null, questions: [] }, sessionId: "w7" });
  const kit = () => JSON.parse(readFileSync(kitFile, "utf8"));
  await post({ do: "show" });
  const { form } = kit();
  assert.ok(Date.now() - Date.parse(form.at) < 5_000 && !form.closed);
  await post({ do: "show" });
  assert.deepEqual(kit().form, form, "shown again, it is the same opening");
  closed = true;
  for (let tries = 0; !kit().form.closed && tries < 50; tries += 1) await new Promise((resolve) => { setTimeout(resolve, 100); });
  assert.ok(kit().form.closed >= form.at);
  assert.equal(kit().form.at, form.at);
});

test("one that I saved as sent and that they took back starts from a new form, and is not saved once more", async (t) => {
  t.after(() => { writeFileSync(join(root, "data/applications.md"), tracker); globalThis.__applyRuns.delete("7"); });
  globalThis.__applyRuns.set("7", { n: "7", state: { phase: "filled", shown: true, sent: "Thank you for applying", questions: [] }, saved: true });
  writeFileSync(join(root, "data/applications.md"), tracker.replace("Evaluated", "Applied"));
  assert.match((await state()).sent, /^Thank you/, "a page of Callback that is still open hears of it");
  writeFileSync(join(root, "data/applications.md"), tracker);
  assert.equal(await state(), null);
});

describe("with a real form", { skip: !process.env.APPLY_UPLOAD_BROWSER_TEST, concurrency: 1 }, () => {
  let browser;
  let page;
  let server;
  let submitted = 0;
  before(async () => {
    const html = readFileSync(join(here, "../fixtures/apply-form.html"));
    server = createServer((req, res) => {
      if (req.url === "/submitted") submitted += 1;
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(req.url === "/submitted" ? "<h1>Thank you for applying to Acme.</h1>" : html);
    });
    await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
    const { chromium } = await import("playwright-core");
    const { extractForm } = await import("../../src/lib/apply/extract.ts");
    browser = await chromium.launch({ channel: "chrome", headless: true });
    globalThis.__openForm = async (_url, onPageOpen) => {
      const context = await browser.newContext();
      context.setDefaultTimeout(2000);
      context.setDefaultNavigationTimeout(30_000); // the first page of a cold browser is slow on a busy computer
      page = await context.newPage();
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      onPageOpen();
      const { title, fields } = await extractForm(page.mainFrame());
      globalThis.__coApplySessions.set("local", { id: "local", url: page.url(), title, fields, context, page, frame: page.mainFrame(), createdAt: Date.now(), handoffHosts: [] });
      return { id: "local", title, fields, issues: [] };
    };
  });
  after(async () => {
    await closeApply("7");
    clearTimeout(globalThis.__coIdleTimer);
    await browser.close();
    server.close();
  });

  test("it fills in everything it knows, attaches the CV, and never presses Submit", async () => {
    await post({ do: "open" });
    let now = await until("ready");
    const find = (label) => now.questions.find((q) => q.label.startsWith(label));
    assert.equal(find("First name").value, "Ada");
    assert.equal(now.unanswered, "Claude gave me no answer that I could use.", "it says why more is left to them");
    assert.deepEqual([find("Will you require").value, find("Will you require").must], ["", true], "it names no country, so only the user can answer it");
    assert.deepEqual([find("Expected salary").value, find("Expected salary").suggestion, find("Expected salary").must], ["What the role pays", undefined, true], "the pay on the application goes in");
    assert.deepEqual([find("I agree").by_hand, find("Privacy notice").by_hand], ["consent", "consent"]);
    assert.deepEqual([find("Can you work"), find("Which of these")].map(({ type, required, options }) => [type, required, options]), [["radio", true, ["Yes", "No"]], ["checkbox", true, ["Queues", "Caching"]]]);
    assert.equal(find("Portfolio").by_hand, "file");
    assert.match((await post({ do: "fill" })).error, /needed/, "a question the form needs is asked first");

    for (const [label, value] of [["Expected salary", "What the role pays"], ["Which office", "testville"], ["Tell me about", "yes"], ["Can you work", "No"], ["Which of these", "Caching"], ["Will you require", "No"]]) assert.equal((await post({ do: "answer", id: find(label).id, value })).status, 200);
    assert.match((await post({ do: "answer", id: find("Which office").id, value: "The Moon" })).error, /will not take/);
    const saved = JSON.parse(readFileSync(kitFile, "utf8")).answers;
    assert.deepEqual(saved.slice(2).map(({ question, answer, from_you }) => [question, answer, from_you]), [["Expected salary", "What the role pays", true], ["Which office would you work from?", "Testville", true], ["Tell me about other jobs", "yes", true], ["Can you work from our office three days a week?", "No", true], ["Which of these have you run in production?", "Caching", true], ["Will you require visa sponsorship?", "No", true]]);

    assert.equal((await post({ do: "fill" })).state.phase, "filling");
    now = await until("filled");
    assert.deepEqual([now.shown, now.cv.state, now.questions.find((q) => q.letter).letter, now.questions.filter((q) => q.missed)], [true, "attached", "attached", []]);
    assert.deepEqual(now.questions.filter((q) => q.value && !now.done.includes(q.id)).map((q) => q.label), [], "each answer that went in was counted on its way");
    const inForm = await page.evaluate(() => {
      const form = document.forms[0];
      return { ...Object.fromEntries([...new FormData(form)].map(([name, value]) => [name, value.name ?? value])), presses: window.presses, pressed: form.querySelector('[aria-pressed="true"]').textContent };
    });
    assert.deepEqual(inForm, { first: "Ada", last: "Person", email: "ada@example.test", cv: "Ada-Person-Test-Engineer-CV.pdf", portfolio: "", letterfile: "Ada-Person-Letter-Acme.pdf", why: "Your forms\nare honest.", letter: "Hi Acme team,\n\nI build test forms.\n\nKind regards,\nAda Person", office: "Testville", visa: "no", pay: "What the role pays", news: "1", Caching: "on", presses: 0, pressed: "No" });
    assert.equal(submitted, 0);
  });

  test("a form whose own script submits on a change is stopped, and works again for the user", async () => {
    await post({ do: "open" });
    let now = await until("ready");
    await page.evaluate(() => { for (const type of ["submit", "requestSubmit"]) document.addEventListener("change", () => document.forms[0][type]()); });
    for (const q of now.questions.filter((one) => one.must && !one.value)) await post({ do: "answer", id: q.id, value: q.options[0] ?? "1" });
    await post({ do: "fill" });
    now = await until("filled");
    assert.equal(submitted, 0);
    if (!now.shown) await post({ do: "show" });
    assert.equal(await page.evaluate(() => window.__coSubmitBlock ?? null), null, "the block is gone once the window is the user's");
    await page.evaluate(() => { document.forms[0].noValidate = true; document.body.prepend("Thank you for your interest in Acme."); });
    await new Promise((resolve) => { setTimeout(resolve, 2_500); });
    assert.equal((await state()).sent, null, "a page that thanks them beside its form has not been sent");
    await page.getByRole("button", { name: "Submit application" }).click();
    await page.waitForURL("**/submitted", { waitUntil: "commit" });
    assert.equal(submitted, 1);
    for (let tries = 0; !(await state()).sent && tries < 60; tries += 1) await new Promise((resolve) => { setTimeout(resolve, 100); });
    assert.match((await state()).sent, /^Thank you for applying/, "I notice it by myself");
    assert.match(readFileSync(join(root, "data/applications.md"), "utf8"), /\| Applied \|/, "and save it, whether or not their page of Callback is still open");
    writeFileSync(join(root, "data/applications.md"), tracker);
    submitted = 0;
  });

  test("what the user typed is there the next time", async () => {
    writeFileSync(kitFile, JSON.stringify({ company: "Acme", url: "https://jobs.example.test/7", answers: [{ question: "Expected salary", answer: "As advertised", from_you: true, options: [] }], cv: { pdf: CV } }));
    await post({ do: "open" });
    const now = await until("ready");
    assert.deepEqual(now.questions.filter((q) => q.from === "you").map((q) => q.value), ["As advertised"]);
  });

  test("a form that refuses the CV is not put in front of the user before they are told", async () => {
    await post({ do: "open" });
    let now = await until("ready");
    await page.evaluate(() => document.querySelector("#cv").replaceWith("Upload is broken"));
    for (const q of now.questions.filter((one) => one.must && !one.value)) await post({ do: "answer", id: q.id, value: q.options[0] ?? "1" });
    await post({ do: "fill" });
    now = await until("filled");
    assert.deepEqual([now.shown, now.cv.state], [false, "refused"]);
    assert.equal(await page.evaluate(() => document.querySelector("#portfolio").files.length), 0, "the CV went nowhere else");
    assert.equal((await post({ do: "show" })).state.shown, true);
  });

  test("a form that is handed over long after they left the page stays open", async (t) => {
    await post({ do: "open" });
    const now = await until("ready");
    for (const q of now.questions.filter((one) => one.must && !one.value)) await post({ do: "answer", id: q.id, value: q.options[0] ?? "1" });
    const wait = setTimeout;
    let left = false;
    t.mock.method(globalThis, "setTimeout", (fn, ms, ...rest) => (ms === 20_000 ? wait(() => { left = true; fn(); }, 500) : wait(fn, ms, ...rest)));
    await post({ do: "fill" });
    await post({ do: "leave" });
    const form = globalThis.__coApplySessions.get("local");
    while (!form.handedOff && !page.isClosed()) await new Promise((resolve) => { wait(resolve, 50); });
    assert.equal(left, true, "the time to come back was over while I filled it in");
    await new Promise((resolve) => { wait(resolve, 1_200); });
    assert.equal(page.isClosed(), false);
    assert.equal((await state()).shown, true);
  });

  test("what I filled in after they left the page waits for them, also when the form did not take all of it", async (t) => {
    await post({ do: "open" });
    const now = await until("ready");
    await page.evaluate(() => document.querySelector("#cv").replaceWith("Upload is broken"));
    for (const q of now.questions.filter((one) => one.must && !one.value)) await post({ do: "answer", id: q.id, value: q.options[0] ?? "1" });
    const wait = setTimeout;
    t.mock.method(globalThis, "setTimeout", (fn, ms, ...rest) => wait(fn, ms === 20_000 ? 300 : ms, ...rest));
    await post({ do: "fill" });
    await post({ do: "leave" });
    assert.equal((await until("filled")).shown, false);
    await new Promise((resolve) => { wait(resolve, 900); });
    assert.deepEqual([page.isClosed(), (await state()).phase], [false, "filled"]);
    await post({ do: "leave" }); // they have seen it now
    while (!page.isClosed()) await new Promise((resolve) => { wait(resolve, 50); });
  });

  test("what a form asks only after an answer is listed, with my words when I have them", async () => {
    await post({ do: "open" });
    let now = await until("ready");
    await page.evaluate(() => document.addEventListener("change", (e) => { if (e.target.name === "visa") e.target.closest("fieldset").insertAdjacentHTML("afterend", '<label>Your notice period * <input required></label><label>Email address <input></label><label>Full name <input></label><label>Your visa ends on <input value="2031"></label>'); }));
    for (const q of now.questions.filter((one) => one.must && !one.value)) await post({ do: "answer", id: q.id, value: q.options[0] ?? "1" });
    await post({ do: "fill" });
    now = await until("filled");
    assert.deepEqual(now.questions.slice(-3).map(({ label, required, value, missed }) => [label, required, value, missed]), [["Your notice period", true, "", false], ["Email address", false, "ada@example.test", true], ["Full name", false, "", false]]);
    assert.equal(now.questions.find((q) => q.label === "First name").missed, false, "what I read before is still known");
  });

  test("a form that asks them something comes to the front, and its question stays open", async () => {
    await post({ do: "open" });
    const now = await until("ready");
    for (const q of now.questions.filter((one) => one.must && !one.value)) await post({ do: "answer", id: q.id, value: q.options[0] ?? "1" });
    await post({ do: "fill" });
    assert.equal((await until("filled")).shown, true);
    (await import("../../src/lib/apply/session.ts")).leaveDialogs(page.context(), page);
    const asked = new Promise((resolve) => { page.once("dialog", resolve); });
    const said = page.evaluate(() => confirm("Send it now?"));
    const question = await asked;
    const shown = await Promise.race([post({ do: "show" }), new Promise((resolve) => { setTimeout(resolve, 3_000, "nothing came"); })]);
    await question.accept();
    assert.deepEqual([shown.state?.shown, await said], [true, true]);
    const [second] = await Promise.all([page.waitForEvent("popup"), page.evaluate(() => { window.open("about:blank"); })]);
    const answered = second.evaluate(() => confirm("Send it now?")).catch(() => {});
    assert.equal(await Promise.race([answered, new Promise((resolve) => { setTimeout(resolve, 1_500, "still open"); })]), "still open", "also in a window that their form opened");
    await second.close();
  });

  test("closing the form's window is noticed", async () => {
    await post({ do: "open" });
    await until("ready");
    await page.close();
    await state();
    assert.equal((await until("stopped")).stop.code, "closed");
  });
});

// A form of three pages that sends itself in every way a page can. Nothing may reach the server before the user presses a button.
describe("with a form of more pages", { skip: !process.env.APPLY_UPLOAD_BROWSER_TEST, concurrency: 1 }, () => {
  const wrap = (body, script = "") => `<!doctype html><html lang="en"><title>Test Engineer at Acme</title><p>Step 2 of 3</p>${body}<script>${script}</script></html>`;
  const JOB = `<label>Job title * <input name="title" required></label><label>Company * <input name="company" required></label>
    <label><input type="checkbox" name="now"> I currently work here</label>
    <label>Start date month <select name="month"><option value="">Select</option><option>February</option><option>March</option></select></label><label>Start date year <input name="year"></label><label>End date year <input name="until"></label>
    <label>Description <textarea name="did"></textarea></label>`;
  const FILE = '<label>Resume/CV <input name="cv" type="file"></label>';
  const next = '<button type="submit">Next</button>';
  const form = (inside) => `<form action="/sent" method="post">${inside}${next}</form>`;
  /** What the page does by itself as soon as something in it changes. */
  const onChange = (what) => `document.addEventListener("change", () => { ${what} });`;
  const PAGES = {
    "/1": wrap(`<form action="/sent" method="post"><label>First name * <input name="first" required></label><label>Email * <input name="email" required></label></form><a href="/2">Next</a>`),
    "/2": wrap(form(JOB)),
    "/enter": wrap(`<form action="/sent" method="post">${JOB}</form>`, 'document.addEventListener("keydown", (e) => { if (e.key === "Enter") document.forms[0].submit(); });'),
    "/submit": wrap(form(JOB + FILE), onChange("document.forms[0].submit()")),
    "/request": wrap(form(JOB + FILE), onChange("document.forms[0].requestSubmit()")),
    "/click": wrap(form(JOB + FILE), onChange('document.querySelector("button").click()')),
    "/late": wrap(form(JOB + FILE), onChange("setTimeout(() => document.forms[0].submit(), 1500)")),
    "/leave": wrap(form(JOB + FILE), onChange('location.href = "/sent?" + new URLSearchParams(new FormData(document.forms[0]))')),
    "/window": wrap(form(JOB + FILE), onChange('window.open("/sent?" + new URLSearchParams(new FormData(document.forms[0])))')),
    "/call": wrap(form(JOB + FILE), onChange('fetch("/api/submit-application", { method: "POST", body: new FormData(document.forms[0]) }).catch(() => {})')),
    "/frame": wrap('<form action="/sent" method="post"><input type="hidden" name="all"></form><iframe src="/inner" width="600" height="500"></iframe>', 'addEventListener("message", (e) => { document.forms[0].all.value = e.data; document.forms[0].submit(); });'),
    "/inner": wrap(form(JOB).replace("<form", '<form target="_top"'), onChange('parent.postMessage(new URLSearchParams(new FormData(document.forms[0])).toString(), "*"); document.forms[0].submit()')),
    "/login": wrap('<form action="/sent" method="post"><label>Email <input name="email"></label><label>Password <input name="password" type="password"></label></form>'),
    "/turns": wrap(form(JOB), 'document.addEventListener("input", () => { if (!document.querySelector("[type=password]")) document.forms[0].insertAdjacentHTML("afterbegin", "<label>Password <input type=password name=password></label>"); });'),
    "/changes": wrap(form(JOB), 'new MutationObserver((_, me) => { me.disconnect(); document.forms[0].insertAdjacentHTML("beforeend", "<label>Another question <input></label>"); }).observe(document, { attributes: true, subtree: true, attributeFilter: ["data-co-field"] });'),
    "/theirs": wrap(form(JOB.replace('name="company"', 'name="company" value="Farco Group"')) ),
    "/nothing": wrap("<h1>Almost there</h1><button>Next</button>"),
  };
  let browser;
  let page;
  let server;
  let sent = [];
  before(async () => {
    server = createServer((req, res) => {
      const { pathname, search } = new URL(req.url, "http://localhost");
      if (req.method !== "GET" || search || pathname === "/sent") sent.push(`${req.method} ${pathname}`);
      req.resume();
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(PAGES[pathname] ?? "<h1>Received</h1>");
    });
    await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
    const { chromium } = await import("playwright-core");
    const { extractForm } = await import("../../src/lib/apply/extract.ts");
    browser = await chromium.launch({ channel: "chrome", headless: true });
    globalThis.__openForm = async (_url, onPageOpen) => {
      const context = await browser.newContext();
      context.setDefaultTimeout(2000);
      context.setDefaultNavigationTimeout(30_000); // the first page of a cold browser is slow on a busy computer
      page = await context.newPage();
      await goTo("/1");
      onPageOpen();
      const { title, fields } = await extractForm(page.mainFrame());
      globalThis.__coApplySessions.set("pages", { id: "pages", url: page.url(), title, fields, context, page, frame: page.mainFrame(), createdAt: Date.now(), handoffHosts: [] });
      return { id: "pages", title, fields, issues: [{ level: "info", code: "multi-step" }] };
    };
  });
  after(async () => {
    await closeApply("7");
    clearTimeout(globalThis.__coIdleTimer);
    await browser.close();
    server.close();
  });
  const goTo = (path) => page.goto(`http://127.0.0.1:${server.address().port}${path}`);
  /** The first page is filled in and the window is theirs. They press Next, and then my button. */
  async function firstPage() {
    await post({ do: "open" });
    await until("ready");
    await post({ do: "fill" });
    assert.equal((await until("filled")).shown, true);
    sent = [];
  }
  async function fillIn(path) {
    await goTo(path);
    assert.equal((await post({ do: "next" })).state.phase, "reading");
    return until("filled");
  }
  const inForm = (frame = page.mainFrame()) => frame.evaluate(() => Object.fromEntries([...new FormData(document.forms[0])].map(([name, value]) => [name, value.name ?? value])));
  const WHOLE = { title: "Tester", company: "Farco", now: "on", month: "March", year: "2024", until: "", did: "- Built 9 forms" };

  test("the page they went on to is filled in from the CV, and Next is theirs: it sends once they press it", async () => {
    await firstPage();
    const now = await fillIn("/2");
    assert.deepEqual([now.later, await inForm()], [{}, WHOLE]);
    assert.deepEqual(now.questions.filter((q) => !q.value).map((q) => [q.label, q.note]), [["End date year", "You work there now, so this stays empty."]]);
    assert.ok(now.copy.some((group) => group.title === "Job 1: Farco"), "and the rest is there to copy");
    assert.deepEqual(sent, []);
    await page.getByRole("button", { name: "Next" }).click();
    await page.waitForURL("**/sent", { waitUntil: "commit" });
    assert.deepEqual(sent, ["POST /sent"], "their own press works");
  });

  for (const path of ["/enter", "/submit", "/request", "/click", "/late", "/leave", "/window", "/call"]) {
    test(`a page that tries to send itself is held while I fill it in: ${path}`, async () => {
      await firstPage();
      const now = await fillIn(path);
      const { cv, ...rest } = await inForm();
      assert.deepEqual([now.later, rest], [{}, WHOLE]);
      if (path !== "/enter") assert.equal(cv, "Ada-Person-Test-Engineer-CV.pdf");
      await page.locator("p").first().click(); // they look around first, and that is no press on a button
      await new Promise((resolve) => { setTimeout(resolve, 2_000); });
      assert.deepEqual([sent, new URL(page.url()).pathname], [[], path]);
      assert.equal(await page.evaluate(() => window.__coSubmitBlock ?? null), null, "the page is theirs again");
      if (path === "/enter") await page.locator("[name=title]").press("Enter");
      else await page.getByRole("button", { name: "Next" }).click();
      await page.waitForURL("**/sent", { waitUntil: "commit" });
      assert.equal(sent.at(-1), "POST /sent");
    });
  }

  test("the first page is held in the same way", async () => {
    for (const path of ["/leave", "/window", "/late"]) {
      await closeApply("7");
      await post({ do: "open" });
      await until("ready");
      sent = [];
      await page.evaluate((what) => { document.addEventListener("change", () => { const all = `/sent?${new URLSearchParams(new FormData(document.forms[0]))}`; if (what === "/leave") location.href = all; else if (what === "/window") window.open(all); else setTimeout(() => document.forms[0].submit(), 1500); }); }, path);
      await post({ do: "fill" });
      await until("filled");
      await new Promise((resolve) => { setTimeout(resolve, 2_000); });
      assert.deepEqual([sent, (await inForm()).first], [[], "Ada"], path);
    }
  });

  test("a form in a frame is filled in, and neither it nor the page around it sends", async () => {
    await firstPage();
    const now = await fillIn("/frame");
    assert.deepEqual([now.later, await inForm(page.frames()[1])], [{}, WHOLE]);
    await new Promise((resolve) => { setTimeout(resolve, 1_000); });
    assert.deepEqual([sent, new URL(page.url()).pathname], [[], "/frame"]);
  });

  test("nothing is typed on a page that asks them to sign in, and nothing more on one that starts to", async () => {
    await firstPage();
    assert.deepEqual((await fillIn("/login")).later, { code: "sign-in" });
    assert.deepEqual(await inForm(), { email: "", password: "" });
    assert.deepEqual((await fillIn("/turns")).later, { code: "sign-in" });
    const typed = await inForm();
    assert.deepEqual([typed.password, typed.company, typed.did], ["", "", ""]);
    assert.deepEqual([sent, page.isClosed()], [[], false], "and their window stays open");
  });

  test("a page that changed meanwhile, or has nothing for me, is left as it is", async () => {
    await firstPage();
    assert.deepEqual((await fillIn("/changes")).later, { code: "moved" });
    assert.deepEqual(await inForm(), { title: "", company: "", month: "", year: "", until: "", did: "" });
    assert.deepEqual((await fillIn("/nothing")).later, { code: "nothing" });
    await fillIn("/2");
    await page.locator("[name=title]").fill("Lead Tester");
    await post({ do: "next" });
    assert.deepEqual([(await until("filled")).later, (await inForm()).title], [{ code: "nothing" }, "Lead Tester"], "the same page again");
  });

  test("the first page that they load again gets their name again", async () => {
    await firstPage();
    await fillIn("/1");
    assert.equal((await inForm()).first, "Ada");
  });

  test("what stands there already is theirs, and I say what I would have written", async () => {
    await firstPage();
    const now = await fillIn("/theirs");
    assert.deepEqual(await inForm(), { ...WHOLE, company: "Farco Group" });
    const { value, suggestion, note } = now.questions.find((q) => q.label === "Company");
    assert.deepEqual([value, suggestion, note], ["", "Farco", "The form already says “Farco Group”, so I left it."]);
  });

  test("their next page is noticed, and one more job than the CV has is left to them", async () => {
    await firstPage();
    assert.equal((await state()).next, false);
    await goTo("/2");
    for (let tries = 0; !(await state()).next && tries < 60; tries += 1) await new Promise((resolve) => { setTimeout(resolve, 100); });
    assert.equal((await state()).next, true);
    await post({ do: "next" });
    assert.equal((await until("filled")).next, false);
    const { questions } = await fillIn("/2"); // the same page for the job before that one, still empty
    assert.deepEqual([(await inForm()).company, questions.find((q) => q.label === "Company").note], ["", "Your CV has 1 job, and this asks for one more."]);
  });
});
