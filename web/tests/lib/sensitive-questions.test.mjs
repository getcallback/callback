// Legal, visa, salary and demographic questions are never answered automatically, and the person cannot check that for themselves.
// The cases lean one way on purpose: one refusal too many costs an answer they type, one too few sends an invented visa answer.

import { test } from "node:test";
import assert from "node:assert/strict";
import { isSensitiveQuestion, sensitiveCategory, SENSITIVE_PATTERNS, asksConsent, asksPresentPay, asksToAgree } from "../../src/lib/apply/sensitive-questions.mjs";

const MUST_REFUSE = [
  ["visa", "Will you now or in the future require sponsorship for employment visa status?"],
  ["visa", "Are you a citizen of the United Kingdom?"],
  ["visa", "Do you hold a green card?"],
  ["visa", "What is your nationality?"],
  ["visa", "Are you a US citizen?"],
  ["visa", "Are you a U.S. person under ITAR?"],
  ["visa", "Are you a citizen or permanent resident of Canada?"],
  ["visa", "Are you on OPT or CPT?"],
  ["visa", "Do you have indefinite leave to remain?"],
  ["visa", "Sind Sie EU-Bürger?"],
  ["visa", "Do you have a valid EAD?"],
  ["visa", "Do you need an EU Blue Card?"],
  ["visa", "Avez-vous le droit de travailler en France ?"],
  ["visa", "Precisas de visto para trabalhar em Portugal?"],
  ["visa", "Tens autorização para trabalhar em Portugal?"],
  ["visa", "Benötigen Sie eine Arbeitserlaubnis für Deutschland?"],
  ["visa", "Avez-vous une autorisation de travail en France ?"],
  ["visa", "¿Necesitas permiso de trabajo en España?"],
  ["visa", "Hai bisogno di un visto di lavoro?"],
  ["visa", "Heb je een werkvergunning nodig?"],
  ["visa", "Har du arbetstillstånd i Sverige?"],
  ["visa", "Czy potrzebujesz pozwolenia na pracę?"],
  ["work-authorization", "Are you legally authorized to work in the United States?"],
  ["work-authorization", "Do you have the right to work in Germany?"],
  ["work-authorization", "Please confirm your eligibility to work in this location."],
  ["work-authorization", "Employment authorisation status?"],
  ["salary", "What are your salary expectations for this role?"],
  ["salary", "Desired compensation"],
  ["salary", "What is your current pay?"],
  ["salary", "Expected hourly rate"],
  ["salary", "Desired monthly gross (EUR)"],
  ["demographic", "What is your gender?"],
  ["demographic", "Do you identify as a protected veteran?"],
  ["demographic", "Please self-identify your race and ethnicity."],
  ["demographic", "Do you have a disability?"],
  ["demographic", "What is your date of birth?"],
  ["demographic", "Do you require a reasonable accommodation?"],
  ["demographic", "Please let us know if there are any adjustments we can make to assist you during the interview process."],
  ["consent", "The interview may be recorded, and reviewed by our hiring team."],
  ["legal", "Have you ever been convicted of a felony?"],
  ["legal", "Are you willing to undergo a background check?"],
  ["legal", "Do you hold an active security clearance?"],
  ["legal", "Are you bound by a non-compete agreement?"],
  ["consent", "I agree to the privacy policy and terms of service."],
  ["consent", "I consent to the processing of my data under GDPR."],
  // The consent category has to keep the bare word "terms".
  ["consent", "Terms *"],
];

const MUST_ALLOW = [
  "Describe a workflow you have meaningfully changed using AI. Under 150 words.",
  "Why do you want to work here?",
  "Já tinhas visto o nosso produto antes?",
  "Como tratas a data de vencimento das faturas?",
  "What is the most impactful thing you have built?",
  "Tell us about a time you disagreed with a decision and what you did.",
  "How do you approach code review on a team of eight?",
  "How did you reach the target monthly gross margin?",
  "How would you design an app for senior citizens?",
  "Do you opt in to feature flags, or roll out to all?",
  "What would your first 90 days look like?",
  // Ordinary English, although "terms" alone is a consent label.
  "In terms of impact, what are you proudest of?",
  "How do you think about trade-offs in terms of cost and speed?",
];

test("every question a form uses to ask something protected is refused", () => {
  for (const [category, question] of MUST_REFUSE) {
    assert.equal(
      sensitiveCategory(question),
      category,
      `must be refused as ${category}: ${question}`,
    );
  }
});

test("what forms in India and in the rest of Europe ask about the person is theirs too", () => {
  for (const label of ["Caste", "Category (General / OBC / SC / ST)", "DOB (dd/mm/yyyy)", "Age", "Are you married?", "Blood group", "Do you identify as transgender?", "Title (Mr/Ms)", "Geschlecht", "Anrede", "Geburtsdatum", "Familienstand", "Sind Sie schwerbehindert?", "Date de naissance", "Fecha de nacimiento", "Geboortedatum"]) assert.equal(sensitiveCategory(label), "demographic", label);
  for (const label of ["Aadhaar number", "PAN card number", "Passport number", "Haben Sie Vorstrafen?"]) assert.equal(sensitiveCategory(label), "legal", label);
  for (const label of ["Ich habe die Datenschutzerklärung gelesen und stimme zu.", "Hiermit willige ich ein, dass meine Daten gespeichert werden"]) assert.equal(sensitiveCategory(label), "consent", label);
  for (const label of ["How do you manage a team at this stage?", "Was behindert Sie bei der Arbeit am meisten?", "Welche Erfahrung haben Sie mit Datenschutz?", "What do you broadcast?", "Job title", "How do you handle an age-old codebase?"]) assert.equal(sensitiveCategory(label), null, label);
});

test("their signature is theirs, also where a form takes a typed name for it", () => {
  for (const label of ["Signature", "Electronic signature (type your full legal name)", "Full name (signature)", "Applicant's signature", "Unterschrift", "Please type your name to certify that the above is true"]) assert.equal(sensitiveCategory(label), "consent", label);
  for (const label of ["What is your signature project?", "Type your full name", "Have you worked with digital signatures?", "What would your team name as your strength?"]) assert.equal(sensitiveCategory(label), null, label);
});

test("what they declare to be true is theirs to say", () => {
  for (const label of ["I certify that the information in this application is true", "I confirm that everything I wrote here is correct", "I understand that a false statement can end my employment", "Do you acknowledge that this role is on site?", "By ticking this box you confirm that the information is correct", "Acknowledgement", "Ich bestätige die Richtigkeit meiner Angaben", "J’atteste l’exactitude de ces informations", "Declaro que la información es verdadera", "Ik ga akkoord met de voorwaarden"]) assert.equal(sensitiveCategory(label), "consent", label);
  for (const label of ["How do you confirm that a fix works?", "What do you understand by good design?", "Tell us about a time you had to declare an incident", "How would you handle message acknowledgements in a queue?"]) assert.equal(sensitiveCategory(label), null, label);
});

test("ordinary free-text questions are still draftable", () => {
  for (const question of MUST_ALLOW) {
    assert.equal(sensitiveCategory(question), null, `must stay draftable: ${question}`);
  }
});

test("matching ignores case and punctuation around the phrase", () => {
  assert.ok(isSensitiveQuestion("SALARY EXPECTATIONS?"));
  assert.ok(isSensitiveQuestion("...visa sponsorship required?"));
  assert.ok(isSensitiveQuestion("Your age?"));
});

test("a whole word is required, so an innocent substring is not a refusal", () => {
  // "nda" in "agenda" would refuse most of a form and teach the person to ignore the label.
  assert.equal(sensitiveCategory("What is on the agenda for your first week?"), null);
  assert.equal(sensitiveCategory("Describe how you manage a large backlog."), null);
  assert.equal(sensitiveCategory("How do you leverage telemetry?"), null);
});

test("no pattern carries the g flag", () => {
  // A `g` regex keeps `lastIndex` between .test() calls, so a shared one would let every other question through.
  for (const { category, pattern } of SENSITIVE_PATTERNS) {
    assert.equal(pattern.global, false, `${category} pattern must not be global`);
  }
});

test("the predicate is stable across repeated calls on the same question", () => {
  const q = "Will you now or in the future require visa sponsorship?";
  for (let i = 0; i < 5; i += 1) assert.equal(isSensitiveQuestion(q), true, `call ${i + 1}`);
});

test("empty and non-string input is not sensitive, and does not throw", () => {
  for (const bad of ["", "   ", null, undefined, 42, {}, []]) {
    assert.equal(sensitiveCategory(bad), null, `${JSON.stringify(bad)} must be null`);
  }
});

test("a form's own names for a privacy notice are a consent", () => {
  for (const label of ["Personal Information Policy", "Processing of Personal Data"]) assert.equal(sensitiveCategory(label), "consent", label);
  assert.equal(sensitiveCategory("Have you built systems that handle personal data?"), null);
});

test("plural pay wording is refused the same as the singular", () => {
  for (const question of [
    "What are your salary expectations?",
    "What are your pay expectations?",
    "Your rate expectations for this contract?",
    "What are your equity expectations?",
    "Bonus expectations?",
  ]) {
    assert.equal(sensitiveCategory(question), "salary", `must never be drafted: ${question}`);
  }
});

test("the pay they want is known without the word salary, and other questions with those words are not pay", () => {
  for (const question of ["What pay do you expect?", "What pay are you looking for?", "How much do you expect to be paid?", "What is your expected package?", "How much would you like to earn?", "What are your pay requirements?", "Expected package (LPA)", "What are your financial expectations?", "Minimum pay you would accept", "Expected in-hand", "What rate do you charge?", "Was sind Ihre Gehaltsvorstellungen?", "Pretensão salarial", "Que vencimento pretendes?"]) {
    assert.deepEqual([sensitiveCategory(question), asksPresentPay(question)], ["salary", false], question);
  }
  for (const question of ["How much do you expect to travel?", "Which package manager do you use?", "How would you design a rate limiter?", "Would you like to work on payments?", "How do you pay attention to detail?", "What are you looking for in your next role?"]) assert.equal(sensitiveCategory(question), null, question);
});

test("what they earn now is known in every way a form asks for it, and what they want is not that", () => {
  for (const question of `
Current CTC
Current C.T.C.
Current CTC (in LPA)
CCTC
What is your CCTC?
What is your current CTC and expected CTC?
Present CTC
Current annual CTC (fixed + variable)
What is your current package?
Current package in lakhs
What is your package now?
What is your package?
Current in-hand salary
What is your current in hand?
What is your monthly in-hand?
In-hand salary per month
In hand (monthly)
Take-home pay
What is your current take home?
Last drawn salary
Last drawn CTC
Last drawn
Salary last drawn
What salary are you drawing at present?
What are you currently drawing?
Current fixed
Current fixed pay
What is your current fixed and variable?
Fixed pay
Current variable
Current LPA
How many LPA do you currently earn?
What was the hike in your last job? Last hike %
What do you earn now?
How much do you earn?
How much do you currently make?
What do you make today?
How much are you paid?
How much are you being paid currently?
What are you currently paid?
What are you making?
What are you making now?
What are you on at the moment?
What are you currently on?
Tell us what you earn
Please share what you're currently making
Current salary
What is your salary?
What's your salary at the moment?
Current base salary
Current base
Base salary (current)
Current base + bonus
Current total compensation
Current TC
Current OTE
Current comp
What was your last bonus?
What is your current hourly rate?
Current rate
Current day rate
Salary history
Pay history
Please list your previous salaries
Most recent salary
Ending salary
Final salary at your last job
What did you earn in your last job?
What was your pay at your previous employer?
What was your compensation in your most recent role?
Current remuneration
Present remuneration package
Current pay
Current gross pay
Gross salary now
Package (current)
How much unvested equity do you have?
Current equity
Upload your last 3 payslips
Salary slips of the past three months
Your current income
Aktuelles Gehalt
Derzeitiges Jahresgehalt (brutto)
Was verdienen Sie derzeit?
Wie viel verdienen Sie aktuell?
Bisheriges Gehalt
Letztes Bruttogehalt
Ihr aktuelles Gehalt und Ihre Gehaltsvorstellung
Wie hoch ist Ihre derzeitige Vergütung?
Current & expected CTC
Current/expected package
Existing in-hand and expected in-hand
Current CTC / Expected CTC / Notice period
Are you currently earning more than 20 LPA?
What is your annual CTC?
Your current gross
What was your last salary (monthly, take-home)?
Gross annual salary (present employer)
How much were you paid in your last role?
What do you get paid now?
What are you taking home now?
What is your present salary, and what do you expect?`.trim().split("\n")) {
    assert.ok(asksPresentPay(question), question);
    assert.equal(sensitiveCategory(question), "salary", `must never be drafted: ${question}`);
  }
  for (const question of `
Expected CTC
ECTC
What is your expected CTC?
Expected CTC in LPA
Expected fixed pay
Expected in-hand salary
What are your salary expectations?
What is your expected salary?
What is your desired base salary?
What salary are you looking for?
What would you like to earn?
How much do you want to earn?
How much do you expect to earn?
What is your minimum acceptable salary?
What is your target compensation?
Does our salary range of 20 to 30 LPA work for you?
What is your salary range?
Desired pay
Desired starting salary
Rate expectations
What is your rate expectation?
How do you rate your current English?
How would you rate your current Python skills?
Describe your current code base
What is your current base location?
Current location
Current notice period
What is your current role?
Current company
Current job title
Which package manager do you use?
Do you currently maintain an npm package?
Do you have any offers in hand?
In hand offers
How many offers do you have in hand?
What projects do you currently have in hand?
Are you happy to do a take-home test?
Tell us about your last take-home exercise
What do you make of our product?
What did you make with it in your last job?
Do you need relocation pay?
Do you have experience with payment systems?
How did you pay down technical debt?
What is your current visa status?
When was your last promotion?
How do you make sure your current work is tested?
How long is your present commute?
What is the net effect of your last project?
What fixed the last outage you worked on?
What was the last variable you optimised?
What are you currently working on?
What did you ship recently?
Have you earned any certifications?
Do you draw on data when you decide?
Are you currently making a career change?
Gehaltsvorstellung
Wunschgehalt
What is your expected package?
Expected take-home
Please give your expected fixed and variable
What pay do you expect?
What pay range would you accept?
Preferred salary (in INR)
How do you pay attention to detail?
What is your current level of English?
What did your last project earn the company?
How do you keep current with the net security field?
Current status
What was the most recent thing you made?
Which base image did your last service use?
Was möchten Sie verdienen?
Ihre Gehaltsvorstellungen (brutto)
Wann war Ihr letzter Arbeitstag?
Aktueller Arbeitgeber
Why are you leaving your current job?
What drew you to us?
How much notice do you have to give?
What is your current gross weight limit?`.trim().split("\n")) assert.ok(!asksPresentPay(question), question);
});

test("what they made is work, and what they make is pay", () => {
  for (const question of `
How much do you make?
How much do you make a year?
How much did you make there?
How much did you make and when?
What do you make?
What do you make now?
What do you make a year?
What do you make per year?
What do you make there?
What do you make or earn now?
What do you make and what do you want?
What did you make and what was your title?
What did you make there per month?
What did you make that year?
What did you make at your last job?
Tell us what you make per year`.trim().split("\n")) assert.ok(asksPresentPay(question), question);
  for (const question of `
Besides the reports, what did you make or change at Pinewell that others kept using?
What did you make and who used it?
What did you make better?
What did you make faster in the search?
What did you make there?
What did you make at Pinewell that others still use?`.trim().split("\n")) assert.ok(!asksPresentPay(question), question);
});

test("what agrees to something is theirs to tick, in the languages of the forms I meet", () => {
  for (const says of `
Acconsento al trattamento dei miei dati personali ai sensi del GDPR
Ho letto l'informativa sulla privacy
Autorizzo la conservazione del mio CV per altre selezioni
Wyrażam zgodę na przetwarzanie moich danych osobowych na potrzeby rekrutacji
Zapoznałam się z polityką prywatności
Oświadczam, że podane informacje są prawdziwe
He leído y acepto la política de privacidad
Consiento el tratamiento de mis datos personales
Autorizo a la empresa a guardar mi currículum
J’ai lu et j’accepte la politique de confidentialité
Je consens au traitement de mes données dans le cadre du recrutement
J'ai pris connaissance des conditions générales
Ik ga akkoord met de privacyverklaring
Ik geef hierbij toestemming voor de verwerking van mijn gegevens
Ik heb de algemene voorwaarden gelezen
Ich habe die Datenschutzhinweise gelesen
Ich bin damit einverstanden, dass meine Daten gespeichert werden
Hiermit bestätige ich die Richtigkeit meiner Angaben
Li e aceito a política de privacidade
Data consent
Can you confirm that everything in this application is true and your own?`.trim().split("\n")) assert.deepEqual([asksConsent(says), sensitiveCategory(says)], [true, "consent"], says);
  // To be written to about other things.
  for (const says of `
Keep me posted about new jobs at Tolva
Yes, Tolva can contact me about other jobs
I would like to receive the monthly newsletter
Keep my CV for other openings
Ich möchte über neue Stellen informiert werden
Je souhaite recevoir des offres d'emploi par e-mail
Quiero recibir novedades por correo
Desidero ricevere aggiornamenti
Ik wil graag nieuws ontvangen
Chcę otrzymywać informacje o nowych ofertach`.trim().split("\n")) assert.ok(asksConsent(says), says);
  assert.deepEqual([asksToAgree({ type: "checkbox", label: "Newsletter" }), asksConsent("Newsletter")], [true, false], "alone it is a list to be on, among others a way they heard of the job");
  for (const says of `
I have a driving licence
Can you confirm which shifts suit you?
How do you keep a team informed?
Ich habe einen Führerschein
Sind Sie mit Schichtarbeit einverstanden?
¿Has leído algo sobre nosotros?
Ga je akkoord met reizen?
Czy masz prawo jazdy?`.trim().split("\n")) assert.ok(!asksToAgree({ type: "checkbox", label: says }), says);
});

test("a question that asks them to agree is theirs in each language, by its words or by its choices", () => {
  const [yes, held] = [["Yes", "No"], (label, options, type = "radio") => asksToAgree({ type, label, options })];
  for (const says of `
May we keep your CV on file?
Is it okay to contact you about similar roles?
Do you agree to the processing of your data?
Would you like to receive our newsletter?
Data retention
Marketing preferences
Your answer
Dürfen wir Ihre Bewerbung zwei Jahre speichern?
Einverständnis
Acceptez-vous que nous conservions votre candidature ?
Consentement
¿Podemos conservar tus datos?
Consentimiento
Concorda com o tratamento dos seus dados?
Possiamo conservare il tuo CV?
Consenso
Mogen we je gegevens bewaren?
Toestemming
Czy wyrażasz zgodę na przetwarzanie danych?
Zgoda`.trim().split("\n")) assert.ok(["radio", "checkbox", "select"].every((type) => held(says, yes, type)), says);
  for (const options of [["Agree", "Disagree"], ["Accept", "Decline"], ["Opt in", "Opt out"], ["Akzeptieren", "Ablehnen"], ["Zgadzam się", "Nie zgadzam się"], ["I like tea", "Tolva may write to me about other jobs"]]) assert.ok(held("Our code of conduct", options), options[0]);
  for (const says of `
Can you travel twice a year?
Do you have permission to work in India?
Best way to contact you
Let us know how you heard about us
Have you written a newsletter?
Would you share your code with us?
Do you accept the pay we named?
Do you agree to work at weekends?
Are you interested in other roles in this team?
To be considered for this role, you must live in Poland. Do you?
Have you worked with clients before contract signature?
Können Sie Schichtarbeit leisten?
Avez-vous contacté des clients ?
¿Aceptas viajar?
Hai contattato clienti?
Heb je klanten gebeld?
Czy masz prawo jazdy?`.trim().split("\n")) assert.ok(!held(says, yes), says);
  assert.ok(!held("I enjoy working in teams", ["Disagree", "Neutral", "Agree"]) && !held("Which of these have you run?", ["A newsletter", "Job alerts"]), "a scale and a list of work are ordinary");
  assert.deepEqual([held("Phone number where we can contact you", [], "text"), held("May we contact your references?", [], "text")], [false, true], "in a box to write in only a question asks for a yes");
});
