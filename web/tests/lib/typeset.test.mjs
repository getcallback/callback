import assert from "node:assert/strict";
import { test } from "node:test";
import { ended, spoken, typeset } from "../../src/lib/typeset.mjs";

test("the agent's quotes are curled, and what is looked up is left alone", () => {
  assert.deepEqual(typeset({ why: "It's \"your\" work ('24 too), 5 'agents'", company: "Dr. Reddy's", n: 3, none: null, list: ["don't"] }), {
    why: "It\u2019s \u201cyour\u201d work (\u201924 too), 5 \u2018agents\u2019", company: "Dr. Reddy's", n: 3, none: null, list: ["don\u2019t"],
  });
});

test("a question shown by its code name is said in words, and a real question is left alone", () => {
  assert.deepEqual(["smsConsent", "whatsAppConsent", "notice_period", "linkedInUrl"].map(spoken), ["SMS consent", "WhatsApp consent", "Notice period", "LinkedIn URL"]);
  for (const label of ["Name", "Are you open to iOS work?", "LinkedIn", "email", "0to1Work"]) assert.equal(spoken(label), label);
});

test("a sentence that ends with the name of a company has one full stop, and dots of their own stay", () => {
  assert.deepEqual(typeset(["You still work at Mock Metals Pvt. Ltd.. What was your last month there?", "You promised Mock & Co..", "And then...", "Look in ../mock"]), ["You still work at Mock Metals Pvt. Ltd. What was your last month there?", "You promised Mock & Co.", "And then...", "Look in ../mock"]);
});

test("a sentence gets one full stop, also when what it quotes ended in one", () => {
  assert.deepEqual(["The page is gone", "It asks for an answer \u201cwithin 24 hours.\u201d", "Is it real?", "It says \u201cnow\u201d"].map(ended), ["The page is gone.", "It asks for an answer \u201cwithin 24 hours.\u201d", "Is it real?", "It says \u201cnow\u201d."]);
});
