import assert from "node:assert/strict";
import { test } from "node:test";
import { daysIn, languageOf, papersIn, papersLine } from "../../src/lib/their-language.mjs";

test("the language of what a company wrote is read from its small words, and is English when I cannot tell", () => {
  const says = {
    de: "Bitte geben Sie uns bis Freitag Bescheid, ob Ihnen der Termin passt.", fr: "Pouvez-vous nous donner votre réponse avant vendredi ?", es: "¿Puede darnos su respuesta antes del viernes?",
    pt: "Gostaríamos de convidar você para uma conversa com a nossa equipe.", it: "Siamo lieti di invitarla a un colloquio con il nostro team per la posizione.", nl: "Kun je ons voor vrijdag laten weten of je komt?",
    en: "Please let us know by Friday if the time works for you.",
  };
  for (const [lang, text] of Object.entries(says)) assert.equal(languageOf(text), lang, text);
  for (const text of ["", null, "Offer: 48 LPA", "Backend Engineer, Berlin"]) assert.equal(languageOf(text), "en");
});

test("a day and an hour go into a message in its own language", () => {
  const time = "Friday 8 January at 14:30";
  assert.deepEqual(["en", "de", "fr", "es", "pt", "it", "nl"].map((lang) => daysIn(time, lang)), [time, "Freitag, 8. Januar, um 14:30 Uhr", "vendredi 8 janvier à 14h30", "viernes 8 de enero a las 14:30", "sexta-feira, 8 de janeiro às 14:30", "venerdì 8 gennaio alle 14:30", "vrijdag 8 januari om 14:30 uur"]);
  assert.equal(daysIn("Der Termin am Friday 8 January at 14:30 Berlin time passt mir.", "de"), "Der Termin am Freitag, 8. Januar, um 14:30 Uhr (Ortszeit Berlin) passt mir.");
  assert.equal(daysIn("Friday 9 January 2027", "de"), "Friday 9 January 2027", "a weekday that does not fit its day stays as they gave it");
});

test("the language a post names for a paper is found, and only for a paper", () => {
  const post = (line) => Object.values(papersIn(`Build our API.\n\n${line}`));
  for (const [line, letter, cv] of [
    ["Please send a German cover letter and an English CV.", "de", "en"], ["Bitte schicke dein Anschreiben auf Deutsch und deinen Lebenslauf auf Englisch.", "de", "en"],
    ["Anschreiben (Deutsch), Lebenslauf (Englisch)", "de", "en"], ["Submit your CV/resume in English using the form below.", null, "en"], ["Please submit your resume and application in English", "en", "en"],
    ["Wir freuen uns auf deine Bewerbung in deutscher Sprache.", "de", "de"], ["Merci d'envoyer votre CV et votre lettre de motivation en anglais.", "en", "en"], ["Stuur je motivatiebrief in het Nederlands.", "nl", null],
  ]) assert.deepEqual(post(line), [letter, cv], line);
  for (const line of ["Excellent written and verbal communication skills in English.", "Sehr gute Deutsch- und Englischkenntnisse", "Send us your CV if you have good skills in English.", "Send your CV in English or German.", "You build web applications in English and German.", "Your German is good. Send us your CV."]) assert.deepEqual(post(line), [null, null], line);
});

test("the page of a job says the language of the papers in one line, and nothing when it is plain", () => {
  const german = "Wir suchen eine Person für unser Team. Du baust mit uns die Dienste und schreibst die Tests für die Kunden.";
  assert.equal(papersLine("We look for an engineer. You build the services with our team.", "I build tools for the team."), null);
  assert.equal(papersLine(`${german} Bitte schicke das Anschreiben auf Deutsch und den Lebenslauf auf Englisch.`, null), "They ask for the letter in German and the CV in English.");
  assert.equal(papersLine(`${german} Bewerbung bitte auf Englisch.`, null), "They ask for the letter and the CV in English.");
  assert.equal(papersLine(german, "Ich habe die Dienste mit einer Kollegin gebaut."), "The post is in German, and so is your letter. It names no language for the CV.");
  assert.equal(papersLine(german, null), "The post is in German, so I write the letter in German. It names no language for the CV.");
});
