// Notice, start date and work permit on a form in German, French, Spanish, Portuguese or Dutch.
// Run from web/: node --test tests/lib/apply-abroad.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { matchFields, rightToWork } from "../../src/lib/apply/match-answers.mjs";

const profile = {
  candidate: { full_name: "Ada Test" },
  location: { country: "Germany", authorized_in: ["Germany", "France", "Spain", "Portugal", "Netherlands"], needs_visa_in: ["United Kingdom"] },
  cover_letter: { notice_period_days: 60 },
};
const kit = { company: "Nordlicht", answers: [], evaluation: { where: { countries: ["Germany"] } } };
const ask = (label, more = {}, who = {}) => matchFields({ fields: [{ id: 0, type: "text", label, required: false, options: [], ...more }], kit, profile: { ...profile, ...who } })[0];
const said = (label, more, who) => ask(label, more, who).value;
const pick = (label, options, who) => said(label, { type: "select", options }, who);

test("the notice and the day they can start are answered in the language of the form", () => {
  for (const [label, value] of Object.entries({
    "Kündigungsfrist": "60 Tage", "Wie lange ist Ihre aktuelle Kündigungsfrist?": "60 Tage", "Kündigungsfrist in Tagen": "60", "Frühestmöglicher Eintrittstermin": "Nach meiner Kündigungsfrist von 60 Tagen", "Wann können Sie bei Nordlicht anfangen?": "Nach meiner Kündigungsfrist von 60 Tagen",
    "Quelle est la durée de votre préavis ?": "60 jours", "PREAVIS": "60 jours", "Quand pouvez-vous commencer ?": "Après mon préavis de 60 jours",
    "¿Cuál es tu periodo de preaviso?": "60 días", "¿Cuándo podrías incorporarte?": "Después de mi preaviso de 60 días",
    "Qual é o seu período de aviso prévio?": "60 dias", "Quando você pode começar?": "Após o meu aviso prévio de 60 dias",
    "Wat is je opzegtermijn?": "60 dagen", "Wanneer kun je beginnen?": "Na mijn opzegtermijn van 60 dagen",
  })) assert.equal(said(label), value, label);
  const [free, month, own] = [{ notice_period_days: 0 }, { start_from: "June 2027" }, { start_from: "after my exams in May" }].map((cover_letter) => ({ cover_letter, location: { country: "Germany" } }));
  assert.deepEqual([said("Kündigungsfrist", {}, free), said("Préavis", {}, free), said("Wann können Sie anfangen?", {}, free)], ["Keine, ich kann sofort anfangen", "Aucun, je peux commencer immédiatement", "Ich kann sofort anfangen"]);
  assert.deepEqual(["Wann können Sie anfangen?", "¿Cuándo puedes empezar?"].map((label) => said(label, {}, month)), ["Juni 2027", "junio de 2027"]);
  const offered = ask("Wann können Sie anfangen?", {}, own);
  assert.deepEqual([offered.value, offered.suggestion], ["", "after my exams in May"], "their own words are theirs to put into German");
});

test("one choice of a list is the one that holds their notice, and one I cannot read is never taken", () => {
  assert.equal(pick("Kündigungsfrist", ["Sofort", "Bis zu 1 Monat", "1 bis 2 Monate", "Mehr als 3 Monate"]), "1 bis 2 Monate");
  assert.equal(pick("Kündigungsfrist", ["keine", "1-3 Monate", "> 3 Monate"]), "1-3 Monate");
  assert.equal(pick("Kündigungsfrist", ["Keine Kündigungsfrist", "1 Monat"], { cover_letter: { notice_period_days: 0 } }), "Keine Kündigungsfrist");
  assert.equal(pick("Préavis", ["Aucun", "1 mois", "Plus de 3 mois", "2 mois"]), "2 mois");
  assert.equal(pick("Preaviso", ["Inmediato", "15 días", "Hasta 2 meses"]), "Hasta 2 meses");
  assert.equal(pick("Opzegtermijn", ["Geen", "1 maand", "Meer dan 1 maand"]), "Meer dan 1 maand");
  assert.equal(pick("Kündigungsfrist", ["2 Monate zum Quartalsende", "6 Wochen zum Monatsende"]), "");
  assert.equal(pick("Kündigungsfrist", ["1,2 Monate", "> 2 Monate"]), "", "neither 2 months nor exactly 2");
  assert.equal(pick("Notice period", ["1.2 months"]), "", "the same in English");
});

test("whether they may work there is answered with their own yes or no", () => {
  const may = ["Haben Sie eine gültige Arbeitserlaubnis für Deutschland?", "Dürfen Sie in Deutschland arbeiten?", "Liegt eine Arbeitserlaubnis vor?", "Avez-vous un permis de travail valide en France ?", "Êtes-vous autorisé(e) à travailler en France ?", "¿Tienes permiso de trabajo en España?", "¿Estás autorizado/a para trabajar en España?", "Você tem autorização de trabalho em Portugal?", "Heb je een geldige werkvergunning voor Nederland?", "Mag je in Nederland werken?"];
  const need = ["Benötigen Sie ein Visum, um in Deutschland zu arbeiten?", "Benötigen Sie eine Arbeitserlaubnis?", "Avez-vous besoin d'un permis de travail en France ?", "Avez-vous besoin d'un visa pour travailler en France ?", "¿Necesitas permiso de trabajo en España?", "Precisa de visto para trabalhar em Portugal?", "Heb je een werkvergunning nodig om in Nederland te werken?"];
  const [yes, no] = [/^(?:Ja|Oui|Sí|Sim)$/, /^(?:Nein|Non|No|Não|Nee)$/];
  for (const label of may) assert.match(said(label), yes, label);
  for (const label of need) assert.match(said(label), no, label);
  assert.equal(said(may[0], { type: "radio", options: ["Ja", "Nein"] }), "Ja");
  const abroad = { location: { country: "India", authorized_in: ["India"], needs_visa_in: ["Germany"] } };
  assert.equal(said(need[0], { type: "radio", options: ["Ja", "Nein"] }, abroad), "Ja");
  assert.equal(said(may[0], {}, abroad), "", "how they say that they need one is theirs");
  assert.deepEqual(rightToWork({ label: may[0], options: ["Ja", "Nein"] }, { profile, kit }), { about: true, answer: "Ja", note: "None of their choices is plainly yours." }, "the letter and the answers are written with the same");
});

test("a word that changes the question leaves it to them", () => {
  for (const label of ["Besitzen Sie eine unbefristete Arbeitserlaubnis?", "Haben Sie eine Arbeitserlaubnis für die EU?", "Sind Sie berechtigt, in der Schweiz zu arbeiten?", "Haben Sie ein gültiges Visum?", "Benötigen Sie kein Visum?", "Kündigungsfrist zum Quartalsende?", "Haben Sie eine Kündigungsfrist?", "Eintrittsdatum", "Date de début", "Avez-vous le droit de travailler en Suisse ?", "Kündigungsfrist Ihrer Mitarbeiter"]) assert.equal(said(label), "", label);
});
