import assert from "node:assert/strict";
import test from "node:test";
import { visaAnswers } from "../../../agent/sponsor.mjs";
import { asMeant } from "../../src/lib/as-meant.mjs";
import { loadYaml } from "../../src/lib/core/yaml-document.mjs";
import { readNotes, setField } from "../../src/lib/you/notes.mjs";
import { readSearch } from "../../src/lib/you/search.mjs";

test("a settings file they changed by hand is read as they meant it: an emptied part is not there, and one word is a list of one", () => {
  const search = asMeant(loadYaml("tracked_companies:\n  # - name: Acme\njob_boards: [ ]\ntitle_filter:\n  positive: Backend\nlocation_filter:\n"));
  assert.deepEqual(search, { job_boards: [], title_filter: { positive: ["Backend"] } });
  assert.deepEqual(readSearch(loadYaml("title_filter:\n  positive: Backend\nlocation_filter:\ntracked_companies:\n")), { titles: ["Backend"], places: [], companies: [], boards: [] });

  const profile = "candidate:\n  full_name: Asha Rao\ntarget_roles:\n  primary: Backend Engineer\nnarrative:\n  superpowers: Calm on call\ncompensation:\nlocation:\n";
  const { roles, strengths, goal } = readNotes(profile, "");
  assert.deepEqual([roles, strengths, goal], [["Backend Engineer"], ["Calm on call"], ""]);
  assert.deepEqual(visaAnswers(asMeant(loadYaml(profile)).location), visaAnswers());
  assert.equal(visaAnswers(asMeant(loadYaml("location:\n  authorized_in: India")).location)[0].name, "India");
  assert.equal(loadYaml(setField(profile, "compensation", "minimum", "₹40 lakh")).compensation.minimum, "₹40 lakh", "and the emptied part can be filled in again");
  assert.deepEqual(asMeant({ candidate: { phone: null }, cv: { max_pages: 2 } }), { candidate: { phone: null }, cv: { max_pages: 2 } });
  assert.deepEqual([asMeant(null), asMeant(["a"])], [{}, {}]);
});
