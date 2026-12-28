// The handoff decision is what the person can lose an application over: a
// required sponsorship, work-authorization, or compensation answer left blank,
// or a résumé the page said it would attach.
//
// Run (from web/): node --test tests/lib/apply-handoff-gate.test.mjs

import assert from "node:assert/strict";
import { test } from "node:test";
import { handoffAllowed, screeningKind } from "../../src/lib/apply/handoff-gate.mjs";

const sponsorship = { id: "visa", type: "select", label: "Will you require visa sponsorship?", required: true };
const salary = { id: "pay", type: "text", label: "Desired salary", required: true };
const resume = { id: "cv", type: "file", label: "Resume/CV", required: false };

function decide(over) {
  return handoffAllowed({ fields: [sponsorship], answers: { visa: "No" }, ...over });
}

test("a required sponsorship answer left blank holds the employer form", () => {
  const allowed = decide({ answers: { visa: "" } });
  assert.equal(allowed, false);
});

test("whitespace is still an empty sponsorship answer", () => {
  assert.equal(decide({ answers: { visa: "  " } }), false);
});

test("a stated sponsorship answer lets the employer form open", () => {
  const allowed = decide({ answers: { visa: "No" } });
  assert.equal(allowed, true);
});

test("identity questions stay out of the gate even when they are required and empty", () => {
  const labels = [
    "Are you a U.S. citizen?",
    "Gender",
    "Race",
    "Disability status",
    "Veteran status",
    "Are you authorized to work on a permanent basis?",
    "Are you a permanent resident?",
  ];
  for (const label of labels) {
    assert.equal(screeningKind(label), null, label);
    const allowed = handoffAllowed({
      fields: [{ id: "eeo", type: "select", label, required: true }],
      answers: { eeo: "" },
    });
    assert.equal(allowed, true, label);
  }
});

test("salary history is not a compensation question this page fills", () => {
  for (const label of ["Salary history", "Current salary", "Previous compensation history", "Current compensation", "Previous pay", "Last compensation"]) {
    assert.equal(screeningKind(label), null, label);
    const allowed = handoffAllowed({
      fields: [{ id: "hist", type: "text", label, required: true }],
      answers: { hist: "" },
    });
    assert.equal(allowed, true, label);
  }
});

test("a required compensation answer left blank holds the employer form", () => {
  const allowed = handoffAllowed({ fields: [salary], answers: { pay: "" } });
  assert.equal(allowed, false);
});

test("years of experience is not invented and does not hold the form by itself", () => {
  assert.equal(screeningKind("Years of experience"), null);
  const allowed = handoffAllowed({
    fields: [{ id: "yrs", type: "number", label: "Years of experience", required: true }],
    answers: { yrs: "" },
  });
  assert.equal(allowed, true);
});

test("an optional screening question left blank does not hold the form", () => {
  const allowed = handoffAllowed({
    fields: [{ ...sponsorship, required: false }],
    answers: { visa: "" },
  });
  assert.equal(allowed, true);
});

test("a screening answer that did not land on the employer form holds the handoff", () => {
  const allowed = handoffAllowed({
    fields: [salary],
    answers: { pay: "The posted range" },
    unmetLabels: ["Desired salary"],
  });
  assert.equal(allowed, false);
});

test("work authorization uses the same hold as sponsorship", () => {
  for (const label of ["Work authorization", "Are you authorised to work in this country?", "Are you legally authorized to work here?", "Are you eligible to work?"]) {
    assert.equal(screeningKind(label), "authorization", label);
    const allowed = handoffAllowed({
      fields: [{ id: "auth", type: "select", label, required: true }],
      answers: { auth: "" },
    });
    assert.equal(allowed, false, label);
  }
});

test("an optional résumé with no resolved file does not hold the form", () => {
  const allowed = handoffAllowed({
    fields: [resume],
    answers: {},
    cvAttached: false,
    steps: [],
  });
  assert.equal(allowed, true);
});

test("a required résumé with no resolved file holds the form", () => {
  const allowed = handoffAllowed({
    fields: [{ ...resume, required: true }],
    cvAttached: false,
  });
  assert.equal(allowed, false);
});

test("a claimed résumé that attached does not hold the form", () => {
  const allowed = handoffAllowed({
    fields: [resume],
    cvAttached: true,
    steps: [{ fieldId: "cv", ok: true }],
  });
  assert.equal(allowed, true);
});

test("a claimed résumé that failed to attach holds the form", () => {
  const allowed = handoffAllowed({
    fields: [resume],
    cvAttached: true,
    steps: [{ fieldId: "cv", ok: false }],
  });
  assert.equal(allowed, false);
});

test("a résumé the live form still reports empty holds the form even after an ok step", () => {
  const allowed = handoffAllowed({
    fields: [{ ...resume, required: true }],
    cvAttached: true,
    steps: [{ fieldId: "cv", ok: true }],
    unmetLabels: ["Resume/CV"],
  });
  assert.equal(allowed, false);
});

test("a cover letter upload is left to the person", () => {
  const allowed = handoffAllowed({
    fields: [{ id: "letter", type: "file", label: "Cover letter", required: true }],
    cvAttached: false,
  });
  assert.equal(allowed, true);
});

test("one unmet label holds every required field that shares it", () => {
  const fields = [
    { id: "visa-a", type: "select", label: "Will you require visa sponsorship?", required: true },
    { id: "visa-b", type: "select", label: "Will you require visa sponsorship?", required: true },
  ];
  const allowed = handoffAllowed({
    fields,
    answers: { "visa-a": "No", "visa-b": "No" },
    unmetLabels: ["Will you require visa sponsorship?"],
  });
  assert.equal(allowed, false);
});

