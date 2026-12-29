import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { howToMend, loadPortalsDocument, PortalsConfigError, watchedCompanies } from "../../src/lib/portals-config.mjs";

const dir = mkdtempSync(path.join(tmpdir(), "callback-portals-"));
const file = path.join(dir, "portals.yml");
after(() => rmSync(dir, { recursive: true, force: true }));

test("a portals.yml that is missing, or that cannot be used, is refused and left as it is", () => {
  assert.throws(() => loadPortalsDocument(file), PortalsConfigError);
  for (const broken of ["tracked_companies: [Acme\ntitle_filter: custom", "just-a-string\n", "2024-01-01\n"]) {
    writeFileSync(file, broken, "utf8");
    assert.throws(() => loadPortalsDocument(file), PortalsConfigError, broken);
    assert.equal(readFileSync(file, "utf8"), broken);
  }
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

test("a mistake in portals.yml is named with its line and what stands there, so they can mend it alone", () => {
  const said = (/** @type {string} */ text) => { writeFileSync(file, text); try { loadPortalsDocument(file); return ""; } catch (err) { return howToMend(/** @type {PortalsConfigError} */ (err)); } };
  assert.match(said('title_filter:\n  positive: ["AI"\n  negative: []\n'), /portals\.yml in your Callback folder.* I stop at line 3, "negative: \[\]"\. The mistake is there or a little above it\./);
  assert.match(said('title_filter:\n  negative: []\nbroken: [one\n\n'), /I stop at line 3, "broken: \[one"/, "a bracket that nobody closed is found at the end of the file");
  assert.match(said("title_filter:\r\n\tpositive: [AI]\r\n"), /line 2, "positive: \[AI\]"\. It begins with a tab/);
  assert.doesNotMatch(said("- just\n- a list\n"), /line/);
});
