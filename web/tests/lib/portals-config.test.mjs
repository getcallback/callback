import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as yaml from "js-yaml";
import { loadPortalsDocument, PortalsConfigError, watchedCompanies } from "../../src/lib/portals-config.mjs";

const TEMPLATE = fileURLToPath(new URL("../../../templates/portals.example.yml", import.meta.url));

const LOCK = fileURLToPath(new URL("../../../engine/pipeline-lock.mjs", import.meta.url));
const HAS_LOCK = existsSync(LOCK);
const writeText = (file, text) => writeFileSync(file, text, "utf8");

const fixtureDirs = [];

function fixture() {
  const dir = mkdtempSync(path.join(tmpdir(), "callback-portals-"));
  fixtureDirs.push(dir);
  const file = path.join(dir, "portals.yml");
  const template = path.join(dir, "portals.example.yml");
  writeFileSync(template, "title_filter:\n  positive: [Template Role]\nsources:\n  acme: true\n", "utf8");
  return { file, template };
}

after(() => {
  for (const dir of fixtureDirs) rmSync(dir, { recursive: true, force: true });
});

test("a missing user config seeds from the shipped template", () => {
  const { file, template } = fixture();
  const result = loadPortalsDocument(file, template);

  assert.equal(result.seeded, true);
  assert.deepEqual(result.doc.title_filter, { positive: ["Template Role"] });
  assert.deepEqual(result.doc.sources, { acme: true });
});

test("malformed user YAML is rejected instead of replaced with the template", () => {
  const { file, template } = fixture();
  const malformed = "tracked_companies: [Acme\ntitle_filter: custom";
  writeFileSync(file, malformed, "utf8");

  assert.throws(
    () => loadPortalsDocument(file, template),
    (error) => error instanceof PortalsConfigError && error.kind === "invalid-user-config",
  );
  assert.equal(readFileSync(file, "utf8"), malformed);
});

test("a scalar user document is rejected as an invalid mapping", () => {
  const { file, template } = fixture();
  writeFileSync(file, "just-a-string\n", "utf8");

  assert.throws(
    () => loadPortalsDocument(file, template),
    (error) => error instanceof PortalsConfigError && error.kind === "invalid-user-config",
  );
});

test("a YAML timestamp scalar is rejected as an invalid mapping", () => {
  const { file, template } = fixture();
  writeFileSync(file, "2024-01-01\n", "utf8");

  assert.throws(
    () => loadPortalsDocument(file, template),
    (error) => error instanceof PortalsConfigError && error.kind === "invalid-user-config",
  );
});

test("an invalid seed template is an installation error, not a user conflict", () => {
  const { file, template } = fixture();
  writeFileSync(template, "title_filter: [broken\n", "utf8");

  assert.throws(
    () => loadPortalsDocument(file, template),
    (error) => error instanceof PortalsConfigError && error.kind === "invalid-template",
  );
});

test("watchedCompanies lists scanned companies first, then paused ones, with the careers host", () => {
  const doc = {
    tracked_companies: [
      { name: "Globex", careers_url: "https://jobs.example.test/globex", enabled: false },
      { name: "Acme AI", careers_url: "https://careers.acme.example/jobs" },
      { name: "Initech", api: "https://boards-api.example.test/initech" },
      { careers_url: "https://nameless.example" },
      "not a company",
    ],
  };
  assert.deepEqual(watchedCompanies(doc), [
    { name: "Acme AI", enabled: true, host: "careers.acme.example" },
    { name: "Initech", enabled: true, host: "boards-api.example.test" },
    { name: "Globex", enabled: false, host: "jobs.example.test" },
  ]);
  assert.deepEqual(watchedCompanies({ title_filter: {} }), []);
});

// /api/portals used to write yaml.dump(doc), which drops every comment and
// every commented-out "# - name:" company block a user enables by uncommenting.
const commentLines = (text) => text.split("\n").filter((l) => l.trim().startsWith("#"));

// Another writer (the employer picker, discover-ats) reads portals.yml, works,
// then writes it back under the portals.yml lock. A filter save that lands in
// between must wait for it, or one of the two writes is lost.
const SEEDED = "tracked_companies:\n  - name: Acme\n    careers_url: https://example.com/jobs\ntitle_filter:\n  positive: [Old Role]\n";

async function otherWriterHoldsLock(file, lockModule) {
  const { withPipelineLock } = await import(pathToFileURL(lockModule).href);
  let started;
  const ready = new Promise((resolve) => { started = resolve; });
  const done = withPipelineLock(file, async () => {
    const before = readFileSync(file, "utf8");
    started();
    await new Promise((resolve) => setTimeout(resolve, 300));
    writeText(file, before.replace("tracked_companies:\n", "tracked_companies:\n  - name: Globex\n    careers_url: https://example.org/careers\n"));
  }, { timeoutMs: 5_000, retryMs: 20 });
  await ready;
  return { done };
}

