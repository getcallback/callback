// Where they live beyond the city: which boxes ask for it, what goes in each, and that nothing but a form gets it.
// Run from web/: node --test tests/lib/apply-address.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { addressPart } from "../../src/lib/apply/address.mjs";
import { copyList, matchByMeaning, matchFields, renewed, unwritten } from "../../src/lib/apply/match-answers.mjs";
import { pastAnswers, questionKey } from "../../src/lib/apply/past-fields.mjs";
import { sensitiveCategory } from "../../src/lib/apply/sensitive-questions.mjs";

const lives = (location, city) => ({ candidate: { full_name: "Ada Test", email: "ada@example.test", location: city }, location });
const PUNE = lives({ street: "12 Example Road", postcode: "411001", state: "Maharashtra", city: "Pune", country: "India" }, "Pune, India");
const BERLIN = lives({ street: "Beispielstraße 5a", postcode: "01067", city: "Dresden", country: "Germany" }, "Dresden, Germany");
const AUSTIN = lives({ street: "7 Sample Ave", postcode: "78701", state: "TX", city: "Austin", country: "United States" }, "Austin, TX");
const fields = (labels) => labels.map((label, id) => ({ id: String(id), type: "text", required: false, ...(typeof label === "string" ? { label } : label) }));
const match = (profile, ...labels) => matchFields({ fields: fields(labels), kit: null, profile });
const filled = (...given) => match(...given).map(({ value }) => value);

test("which part of an address a label asks for", () => {
  const read = (labels) => labels.split("|").map((label) => addressPart(questionKey(label)));
  const all = (part, labels) => assert.deepEqual([...new Set(read(labels))], [part], labels);
  all("whole", "Address|Current address *|What is your home address?|Anschrift|Adresse|Dirección|Endereço|Adres|Address (Street, City, State, Zip)");
  all("street", "Street|Street address|Address line 1|Straße und Hausnummer|Straße, Nr.|Rue|N° et rue|Calle y número|Straat en huisnummer");
  all("number", "House number|Hausnummer|Huisnummer|Street number");
  all("postcode", "ZIP|Zip/Postal Code|Postcode|PIN code|PLZ|Code postal|Código postal|CEP");
  all("state", "State|State/Province|State / UT|Bundesland|Provincia|Which state do you live in?");
  all("other", "Permanent address|Correspondence address");
  all(null, "Email address|IP address|Company address|PIN|State your notice period|United States|Estado civil|How do you address technical debt?|City|Region");
});

test("each box gets its part, and one box for the whole address gets all of it", () => {
  assert.deepEqual(filled(PUNE, "Street address", "City", "State", "PIN code"), ["12 Example Road", "Pune", "Maharashtra", "411001"]);
  assert.deepEqual(filled(BERLIN, "Straße", "Hausnummer", "PLZ", "Ort"), ["Beispielstraße", "5a", "01067", "Dresden"]);
  assert.deepEqual(filled(BERLIN, "Address", "Postcode"), ["Beispielstraße 5a", "01067"], "beside the postcode, the address is the street");
  assert.deepEqual([PUNE, BERLIN, AUSTIN].map((who) => filled(who, "Address")[0]), ["12 Example Road, Pune, Maharashtra 411001, India", "Beispielstraße 5a, 01067 Dresden, Germany", "7 Sample Ave, Austin, TX 78701, United States"]);
  assert.deepEqual(filled(BERLIN, "PLZ / Ort"), ["01067 Dresden"]);
});

test("a state is found in a list under its name or its letters, and only a state of the United States has letters", () => {
  const list = (...options) => ({ label: "State", type: "select", options });
  assert.deepEqual(filled(AUSTIN, list("Tennessee", "Texas")), ["Texas"]);
  assert.deepEqual(filled({ ...AUSTIN, location: { ...AUSTIN.location, state: "Texas" } }, list("TN", "TX")), ["TX"]);
  assert.deepEqual(filled({ ...AUSTIN, location: { ...AUSTIN.location, state: undefined } }, "State"), ["TX"], "the place they live in says it");
  const [other] = match(PUNE, list("Texas", "Utah"));
  assert.deepEqual([other.value, other.note], ["", "None of these is plainly Maharashtra."]);
});

test("what they did not tell stays empty and is named, and never goes to the writer", () => {
  const nothing = lives({ city: "Pune", country: "India" }, "Pune, India");
  const asked = match(nothing, "Address", "Postcode", "State", "Address line 2", "Why do you want to work here?");
  assert.deepEqual(asked.map(({ value }) => value), ["", "", "", "", ""]);
  assert.deepEqual(asked.slice(0, 3).map(({ note }) => note), ["street", "postcode", "state"].map((name) => `I do not know your ${name}. Tell me once under You, and I fill it in.`));
  assert.match(match(PUNE.location && lives({ ...PUNE.location, postcode: undefined }, "Pune, India"), "Address")[0].note, /your postcode/, "half an address is no address");
  assert.deepEqual(unwritten(asked).map(({ label }) => label), ["Why do you want to work here?"]);
  assert.equal(unwritten(match(nothing, ...Array.from({ length: 3000 }, (_, i) => `Why do you like number ${i}?`))).length, 80, "a page that asks thousands does not use up their Claude plan");
});

test("a second address, or the one of a referee, is not filled with theirs", () => {
  const both = match(PUNE, "Permanent address", "City", "PIN code", "Current address", "City", "PIN code");
  assert.deepEqual(both.map(({ value }) => value), ["", "", "", "12 Example Road", "Pune", "411001"]);
  assert.match(both[0].note, /second address/);
  assert.deepEqual(filled(PUNE, "Full name", "Address", "Postcode", "Emergency contact name", "Address", "Postcode"), ["Ada Test", "12 Example Road", "411001", "", "", ""]);
});

test("the state of an earlier job is not the one they live in", () => {
  const past = { jobs: [{ title: "Engineer", company: "Acme", place: "Austin, TX", did: [], from: "2020-01", to: "2021-01" }], schools: [], languages: [], skills: "" };
  const form = fields(["State", "Company", "Job title", "City", "State", "Start date", "End date"]);
  const answers = matchFields({ fields: form, kit: null, profile: PUNE, history: pastAnswers(form, past).answers });
  assert.deepEqual([answers[0].value, answers[4].value === "Maharashtra"], ["Maharashtra", false]);
});

test("Claude is not shown an address, neither the one they told nor one they typed on a form", async () => {
  let seen = "";
  const kit = { answers: [{ question: "Home address", answer: "99 Typed Lane", from_you: true }, { question: "Why us?", answer: "Maps." }] };
  await matchByMeaning({ questions: match(PUNE, "Tell us about yourself", "Where should we send the laptop?"), kit, profile: PUNE, ask: async (given) => { seen += JSON.stringify(given); return { matches: [] }; } }).catch(() => {});
  assert.ok(seen.includes("Maps."), "it was asked");
  assert.doesNotMatch(seen, /Example Road|411001|Maharashtra|Typed Lane/);
  assert.equal(sensitiveCategory("Permanent address"), "address");
});

test("an open form follows a new address, and the list for filling by hand has it", () => {
  const form = fields(["Address", "Postcode"]);
  const moved = lives({ ...PUNE.location, street: "3 New Street" }, "Pune, India");
  const untold = lives({ city: "Pune", country: "India" }, "Pune, India");
  const [none, before, after] = [untold, PUNE, moved].map((profile) => matchFields({ fields: form, kit: null, profile }));
  assert.deepEqual(renewed(before, after, PUNE, moved).map(({ value }) => value), ["3 New Street", "411001"]);
  assert.deepEqual(renewed(none, before, untold, PUNE).map(({ value }) => value), ["12 Example Road", "411001"], "told while the form was open");
  const rows = copyList({ kit: null, profile: PUNE }).flatMap((group) => group.lines.flat());
  assert.deepEqual(["Street", "Postcode", "State", "Whole address"].map((name) => rows.find(({ label }) => label === name)?.value), ["12 Example Road", "411001", "Maharashtra", "12 Example Road, Pune, Maharashtra 411001, India"]);
});

test("the code of a state is a word in other choices, so it has to be the whole choice", () => {
  const state = (code, ...options) => match(lives({ state: code, country: "United States" }, "Sampleton"), { label: "State", type: "select", options })[0].value;
  assert.equal(state("OR", "Outside the US or Canada", "Texas", "Oregon"), "Oregon");
  assert.equal(state("IN", "I do not live in the United States", "Indiana", "Iowa"), "Indiana");
  assert.equal(state("ME", "Tell me later", "me", "nh"), "me");
  assert.equal(state("OR", "Outside the US or Canada", "Texas"), "", "no choice is theirs");
});

test("the address of a company or of somebody to call is not where they live", () => {
  assert.deepEqual(filled(PUNE, "Company name", "Company address", "Street", "Postcode", "City", "State"), ["", "", "", "", "", ""]);
  assert.deepEqual(filled(PUNE, "Emergency contact name", "Address", "Postcode"), ["", "", ""]);
  assert.deepEqual(filled(PUNE, "Company address", "First name", "Street", "Postcode").slice(2), ["12 Example Road", "411001"], "from their own name on it is theirs again");
  const asked = match(PUNE, "Full name", "Street", "Postcode", "Reference name", "Street", "Postcode");
  assert.deepEqual(asked.map(({ value, another }) => [value, Boolean(another)]).slice(1), [["12 Example Road", false], ["411001", false], ["", false], ["", true], ["", true]], "what they type for the referee is not kept as theirs");
});
