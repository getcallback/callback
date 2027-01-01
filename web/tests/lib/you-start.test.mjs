import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { loadYaml } from "../../../engine/lib/yaml-document.mjs";
import { buildPortals, normalizeAnswers } from "../../../engine/onboard-write.mjs";
import { buildTitleFilter } from "../../../engine/title-keywords.mjs";
import { homeCurrency, readPay, sayMoney } from "../../src/lib/money.mjs";
import { alsoSays, answersFor, companiesIn, contactFrom, isEmail, isLinkedIn, localTitles, looser, notesFor, onePhone, placeName, readForm, spacedPhone, tidyLink, TRACKS, yearsAsked } from "../../src/lib/you/start.mjs";
import { changeNote, readNotes } from "../../src/lib/you/notes.mjs";

const form = { name: "Asha Example", email: "asha@example.com", country: "India", cities: ["Pune", "Pune"], remote: true, tracks: ["ai", "backend"], years: "4", goal: "40 LPA", floor: "30 LPA", rules: ["No regular night shifts"] };

test("reads contact lines from the top of a CV", () => {
  const found = contactFrom("# CV -- Asha Example\n\n**Email:** asha@example.com\n**GitHub:** github.com/asha\n");
  assert.equal(found.full_name, "Asha Example");
  assert.equal(found.github, "github.com/asha");
  assert.equal(found.phone, "");
});

test("the box for LinkedIn takes a link to LinkedIn only, because a form asks for that one", () => {
  assert.deepEqual(["linkedin.com/in/asha", "https://in.linkedin.com/in/asha", "https://www.linkedin.com/in/asha"].map(isLinkedIn), [true, true, true]);
  assert.deepEqual(["https://github.com/asha", "https://asha.example", "linkedin.com", "notlinkedin.com/in/asha"].map(isLinkedIn), [false, false, false, false]);
});

test("a pasted profile link loses what the share button added, and a name alone becomes the link", () => {
  assert.equal(tidyLink("https://www.linkedin.com/in/asha-example/?utm_source=share&utm_medium=member_desktop"), "https://www.linkedin.com/in/asha-example");
  assert.equal(tidyLink("https://github.com/asha?tab=repositories"), "https://github.com/asha");
  assert.deepEqual([tidyLink("@asha", "github"), tidyLink("asha-example", "linkedin"), tidyLink("asha", "portfolio")], ["github.com/asha", "linkedin.com/in/asha-example", "asha"]);
  assert.equal(tidyLink("https://asha.example/?page=2", "portfolio"), "https://asha.example/?page=2");
  assert.deepEqual([tidyLink("https://github.com/asha/search,", "github"), tidyLink("asha.example;", "portfolio"), tidyLink("Remote.", "places")], ["https://github.com/asha/search", "asha.example", "Remote."], "a comma copied along from a list is no part of a link");
  assert.equal(tidyLink("asha-example,", "linkedin"), "linkedin.com/in/asha-example", "nor of a name");
  assert.equal(contactFrom("**LinkedIn:** [Asha](https://linkedin.com/in/asha/?trk=x)\n**GitHub:** asha\n").linkedin, "[Asha](https://linkedin.com/in/asha)");
  assert.equal(contactFrom("**GitHub:** asha\n").github, "github.com/asha");
  assert.equal(contactFrom("# CV\n").github, "");
});

test("says what is missing instead of writing half a profile", () => {
  for (const [change, words] of [[{ tracks: [] }, /kind of work/], [{ email: "asha" }, /email/], [{ years: "" }, /years/], [{ remote: false, cities: [] }, /city/], [{ goal: "a lot" }, /pay/]]) {
    assert.match(readForm({ ...form, ...change }).error, words);
  }
});

test("Callback accepts the answers, and the You page can read and change what was written", () => {
  const { want } = readForm(form);
  const answers = normalizeAnswers(answersFor(want));
  assert.equal(answers.compensation.currency, "INR");
  assert.deepEqual(answers.portals.cities, ["Pune"]);
  const { profile: notes, brief } = notesFor(want);
  assert.match(notes, /worldwide": score \*\*4\.0/);
  const office = notesFor({ ...want, remote: false, cities: ["Pune"] });
  assert.match(office.profile, /A remote job: score \*\*2\.5/);
  assert.doesNotMatch(office.profile + office.brief, /worldwide/, "somebody who wants an office gets no good mark for remote work");
  assert.deepEqual(readNotes("candidate: {}\n", notes).rules, ["No regular night shifts"]);
  const { files } = changeNote({ profile: 'compensation:\n  minimum: "30 LPA"\n', notes, brief }, "floor", "32 LPA");
  assert.match(files.notes, /Walk-away:\*\* 32 LPA/);
  assert.match(files.brief, /Walk-away:\*\* 32 LPA/);
});

const typed = (said, country) => readPay(said, { home: homeCurrency(country), own: true });
test("reads pay the way people write it, and says it back their way", () => {
  for (const [said, country, words] of [
    ["40 LPA", "India", "₹40 lakh"], ["40L", "India", "₹40 lakh"], ["4000000", "India", "₹40 lakh"], ["40,00,000", "India", "₹40 lakh"], ["45", "India", "₹45 lakh"], ["1.2 cr", "India", "₹1.2 crore"],
    ["40-45 lakh fixed", "India", "₹40 to 45 lakh fixed"], ["3 lakh a month", "India", "₹36 lakh"], ["$150k", "India", "$150,000"], ["150k", "United States", "$150,000"],
    ["90.000 €", "Germany", "90.000 €"], ["80k-90k", "Germany", "€80,000 to 90,000"], ["7500 per month", "Germany", "€7,500 a month"], ["CHF 140000", "Switzerland", "CHF 140’000"], ["28.000", "Portugal", "28.000 €"], ["2.200 € por mês", "Portugal", "2.200 € a month"], ["35.000 - 40.000 €", "Portugal", "35.000 - 40.000 €"], ["95", "Germany", "€95,000"], ["AED 30,000 a month", "United Arab Emirates", "AED 30,000 a month"],
  ]) assert.equal(typed(said, country)?.words, words, said);
  assert.deepEqual(["sixty five", "one point two crore", "a hundred and twenty thousand", "I have one offer at 40 LPA"].map((said) => typed(said, "India")?.words), ["₹65 lakh", "₹1.2 crore", "₹1.2 lakh", "₹40 lakh"], "said out loud");
  const [kept, again] = ["38.000 €", typed("38.000 €", "Portugal").words].map((said) => typed(said, "Portugal"));
  assert.deepEqual([kept.low, again.low, again.words], [38_000, 38_000, "38.000 €"], "the marks they typed stay, and the figure is the same");
  for (const said of ["a good salary", "100 an hour", "", "₹2 lakh in hand a month", "25000"]) assert.ok(!typed(said, "India")?.low, said);
  for (const [amount, currency] of [[4_500_000, "INR"], [12_345_000, "INR"], [28_000, "EUR"], [145_500, "USD"], [140_000, "CHF"], [240_000, "PLN"], [650_000, "SEK"], [120_000, "SGD"], [180_000, "BRL"]]) assert.equal(readPay(sayMoney(amount, currency)).low, amount, sayMoney(amount, currency));
});

test("the job titles they named themselves come first, in the profile and in the search", () => {
  const read = (titles, tracks = ["data"], rest = {}) => readForm({ ...form, tracks, titles, ...rest }).want;
  const data = answersFor(read(["Data Analyst", "Analytics Engineer"]));
  assert.deepEqual(data.target_roles, ["Data Analyst", "Analytics Engineer"], "not the titles I have for that kind of work");
  const odd = answersFor(read(["Data Analyst", "Geospatial Scientist"]));
  assert.deepEqual(odd.target_roles, ["Geospatial Scientist", "Data Analyst"]);
  assert.ok(odd.portals.positive.includes("Geospatial Scientist"), "a title of no kind I know is looked for by its own name");
  assert.deepEqual(answersFor(read([])).target_roles, TRACKS.find(({ id }) => id === "data").roles);
  assert.deepEqual(answersFor(read(["Geospatial Scientist"], [])).target_roles, ["Geospatial Scientist"], "and is enough without a box");
});

test("internships are in the search of somebody without a job yet, and of nobody else", () => {
  const template = readFileSync(new URL("../../../templates/portals.example.yml", import.meta.url), "utf8");
  const search = (rest) => {
    const { want } = readForm({ ...form, tracks: ["backend"], years: 0.5, ...rest });
    return { fits: buildTitleFilter(loadYaml(buildPortals(template, normalizeAnswers(answersFor(want)))).title_filter), notes: notesFor(want).profile + notesFor(want).brief };
  };
  const first = search({});
  for (const title of ["Software Engineering Intern", "Backend Developer Internship"]) assert.ok(first.fits(title), title);
  assert.ok(!first.fits("Marketing Intern"));
  assert.match(first.notes, /paid internship is worth it too/);
  const chose = (words) => ({ level: [{ ask: "Which?", words, on: "2026-12-24" }] });
  for (const rest of [{ working: true }, { years: 4 }, chose("A job at once")]) {
    const other = search(rest);
    assert.ok(!other.fits("Software Engineering Intern"), JSON.stringify(rest));
    assert.doesNotMatch(other.notes, /internship/);
  }
  assert.match(search(chose("An internship that can become a job")).notes, /internship is worth it too\. A job/, "and what they asked for comes after nothing");
});

test("what they said is kept with its day, what they did not say is not made up, and a new graduate is not passed over", () => {
  const { want } = readForm({ ...form, tracks: [], own: { role: "iOS Engineer", titles: ["iOS", "Swift"] }, years: 0, goal: "", floor: "", current: "₹6 lakh", leaving: [{ words: "I want to own a product", on: "2026-12-24" }] });
  const answers = normalizeAnswers(answersFor(want));
  assert.equal(answers.compensation.target_range, "Not decided yet");
  assert.equal(answers.compensation.currency, "INR");
  assert.ok(answers.portals.positive.includes("Swift"));
  const wanted = buildTitleFilter({ positive: answers.portals.positive });
  for (const title of ["Graduate Engineer Trainee", "Software Developer Trainee (Freshers)", "Associate Software Engineer", "SDE-1, Payments", "Software Engineer I", "Entry Level Developer", "New Grad 2026"]) assert.ok(wanted(title), title);
  for (const title of ["Software Engineer II", "SDE 2", "Associate Director", "Retail Staff, Fresher"]) assert.ok(!wanted(title), title);
  assert.ok(!answersFor({ ...want, years: 4 }).portals.positive.some((title) => /Fresher|SDE/.test(title)));
  const { profile, brief } = notesFor(want);
  assert.match(profile, /Said by them on 2026-12-24: "I want to own a product"/);
  assert.match(profile, /give none/);
  assert.match(profile, /Current pay:\*\* ₹6 lakh. Private/);
  assert.match(brief, /never pass one over/);
});

test("the data choice finds analysts of data, and no other analysts", () => {
  const { target_roles: roles, portals } = answersFor(readForm({ ...form, tracks: ["data"] }).want);
  assert.ok(roles.includes("Data Analyst"));
  const wanted = buildTitleFilter(portals);
  for (const title of ["Senior Data Analyst", "Analyst, Product Analytics", "BI Analyst", "BI Developer", "Senior BI Engineer", "Power BI Consultant", "Business Intelligence Engineer", "Data Analytics Lead", "Data Engineer"]) assert.ok(wanted(title), title);
  for (const title of ["Business Analyst", "Financial Analyst", "Marketing Analytics Manager", "Mobile Engineer", "Bi-lingual Customer Support Agent", "Bi-weekly Cleaner"]) assert.ok(!wanted(title), title);
});

test("the backend choice finds a software engineer whose title is SDE or Software Development Engineer", () => {
  const wanted = buildTitleFilter(answersFor(readForm({ ...form, tracks: ["backend"] }).want).portals);
  for (const title of ["SDE 2", "SDE-III, Payments", "Senior SDE", "Software Development Engineer II", "Sr. Software Development Engineer"]) assert.ok(wanted(title), title);
  for (const title of ["Business Development Engineer", "Sales Development Executive"]) assert.ok(!wanted(title), title);
});

test("where jobs are posted in another language, the usual titles there are looked for too, and other jobs are not", () => {
  const search = (country, track, permits = {}) => answersFor(readForm({ ...form, country, permits, tracks: [track] }).want).portals;
  for (const [country, track, yes, no] of [
    ["Germany", "ai", ["KI-Entwickler (m/w/d)", "KI Engineer"], ["KI-Vertriebsmanager"]],
    ["Germany", "security", ["IT-Sicherheitsexperte", "IT-Sicherheitsexpertin"], ["Sicherheitsmitarbeiter"]],
    ["Austria", "backend", ["Softwareentwickler/in", "Software-Entwicklerin Java", "Anwendungsentwickler"], ["Personalentwickler"]],
    ["Switzerland", "data", ["Datenanalystin", "Analyste de données"], ["Finanzanalyst", "Analyste financier"]],
    ["France", "security", ["INGENIEUR CYBERSECURITE H/F", "Ingénieure sécurité informatique"], ["Ingénieur Sécurité Environnement"]],
    ["Belgium", "frontend", ["Développeuse web", "Intégratrice Web", "Webontwikkelaar"], ["Développeuse commerciale"]],
    ["Spain", "data", ["Analista de Datos", "Científica de Datos", "Ingeniera de Datos", "Analista de BI"], ["Analista Financiero"]],
    ["Colombia", "backend", ["Ingeniera de Software"], ["Ingeniera Civil"]],
    ["Chile", "platform", ["Ingeniero Cloud"], ["Ingeniero en Minas"]],
    ["Peru", "data", ["Analista de Datos"], ["Analista Contable"]],
    ["Mexico", "backend", ["Ingeniero de Software Sr"], ["Ingeniero Civil"]],
    ["Argentina", "mobile", ["Desarrollador/a de aplicaciones móviles"], ["Desarrollador de Negocios"]],
    ["Brazil", "data", ["Analista de Dados Pleno", "Cientista de Dados", "Engenheira de Dados", "Analista de BI"], ["Analista de Marketing"]],
    ["Portugal", "backend", ["Engenheiro(a) de Software", "Programador de Software"], ["Programador CNC"]],
    ["Italy", "backend", ["Sviluppatore Software", "Sviluppatrice Software", "Analista Programmatore"], ["Ingegnere Meccanico"]],
    ["the Netherlands", "data", ["Data-analist"], ["Financieel analist"]],
    ["Poland", "backend", ["Inżynier oprogramowania", "Programista Python", "Programistka Python"], ["Programista CNC"]],
  ]) {
    const wanted = buildTitleFilter({ positive: search(country, track).positive });
    for (const title of yes) assert.ok(wanted(title), `${title} in ${country}`);
    for (const title of no) assert.ok(!wanted(title), `${title} in ${country}`);
  }
  assert.ok(search("Nigeria", "data", { Germany: null, "United Kingdom": "need" }).positive.includes("Datenanalyst"), "also for a country they would move to");
  assert.deepEqual(search("Nigeria", "data", { "United Kingdom": "need" }).positive, TRACKS.find(({ id }) => id === "data").titles);
  for (const track of TRACKS) assert.deepEqual(localTitles([track]).filter(buildTitleFilter({ positive: track.titles })), [], "a word that finds nothing new");
});

test("a country has \"the\" only where a sentence gives it one", () => {
  assert.deepEqual(["Czechia", "Czech Republic", "Netherlands", "the Netherlands", "United States", "India"].map(placeName), ["Czechia", "the Czech Republic", "the Netherlands", "the Netherlands", "the United States", "India"]);
});

test("a title they name brings its kind of work, also when they picked none", () => {
  const kinds = (titles, tracks = []) => readForm({ ...form, titles, tracks }).want.tracks.map(({ id, roles }) => [id, ...roles]);
  assert.deepEqual(kinds(["QA Engineer", "Test Automation Engineer"]), [["testing", "QA Engineer", "Test Automation Engineer"]]);
  assert.deepEqual(kinds(["Senior QA Engineer"], ["data"]).map(([id]) => id), ["testing", "data"]);
  assert.deepEqual([kinds(["Senior Engineering Manager"]), kinds(["Machine Learning Engineering Manager"]), kinds(["Head of Engineering"])].map((all) => all.map(([id]) => id)), [["leading"], ["leading"], ["leading"]], "who leads engineers is not looking for a job as one");
  assert.deepEqual([kinds(["SDET"]), kinds(["Embedded Software Engineer"])], [[["testing", "SDET"]], [["embedded", "Embedded Software Engineer"]]]);
  assert.deepEqual(kinds(["Computer Vision Engineer"], ["backend"]).map(([id]) => id), ["named", "backend"], "one part of a kind is not all of it");
});

test("a title of no kind I know is looked for in every order, and never by the word engineer alone", () => {
  const { titles } = readForm({ ...form, tracks: [], titles: ["Senior Game Developer", "Database Administrator", "Product Manager"] }).want.tracks[0];
  const shows = buildTitleFilter({ positive: titles });
  assert.deepEqual(["Game Engineer II", "Developer, Mobile Games", "Senior DBA", "Admin - Oracle Database", "Database Engineer", "Product Manager, Payments"].filter((title) => !shows(title)), []);
  assert.deepEqual(["Software Engineer", "Game Artist", "System Administrator", "Production Line Manager"].filter(shows), []);
  assert.deepEqual(["UX Researcher / UX Designer", "(WFH) UI Designer", "UX Writer", "Game Designer"].map(buildTitleFilter({ positive: looser("UI/UX Designer") })), [true, true, false, false]);
  for (const title of ["UI/UX Designer", "Product Designer"]) assert.deepEqual(["Senior Product Designer, Payments", "UX Designer", "UI Designer", "Production Designer", "Graphic Designer"].map(buildTitleFilter({ positive: looser(title) })), [true, true, true, false, false], `${title}: one job with several names`);
  assert.deepEqual([looser("Engineer"), looser("Senior Engineer")], [["Engineer"], ["Senior Engineer", "Senior + Software + Engineer"]]);
});

test("one job that is posted under several names is looked for by all of them", () => {
  const finds = (/** @type {string} */ typed) => buildTitleFilter({ positive: readForm({ ...form, tracks: [], titles: [typed] }).want.tracks.flatMap(({ titles }) => titles) });
  const posted = {
    "Solutions Architect": ["Senior Solution Architect", "AI Solutions Architect"], "Solution Architect": ["Solutions Architect, EMEA"], "Software Architect": ["Technical Architect", "Application Architect II"], "Enterprise Architect": ["Enterprise Data Architect"],
    "Systems Administrator": ["Linux System Administrator"], "Systems Engineer": ["System Engineer II"], "Senior Tech Lead": ["Technical Lead, Payments", "Tech Leader"], "Technical Lead": ["Tech Lead - Backend"], "Staff Engineer": ["Staff Software Engineer, Search"],
    "Product Manager": ["Senior Product Owner"], "Technical Product Manager": ["Product Owner, Technical"], "Business Analyst": ["Business Systems Analyst"], "Technical Support Engineer": ["Application Support Engineer", "Engineer, Technical Support"], "Developer Advocate": ["Developer Relations Engineer"],
  };
  for (const [typed, titles] of Object.entries(posted)) assert.deepEqual([typed, ...titles].filter((title) => !finds(typed)(title)), [], typed);
  const other = { "Technical Product Manager": "Product Manager, Growth", "AI Tech Lead": "Technical Lead, Plant", "Tech Lead": "Martech Lead", "Business Analyst": "Business Consulting Risk Analyst", "Technical Support Engineer": "Tunnel Engineer, Construction Support", "Staff Engineer": "Staff Piping Engineer" };
  for (const [typed, title] of Object.entries(other)) assert.equal(finds(typed)(title), false, `${typed} is not ${title}`);
});

test("of two phone numbers the first is taken, and one number with a slash in it stays whole", () => {
  const two = { "+91 90000 00001 / 90000 00002": "+91 90000 00001", "9000000001, 9000000002": "9000000001", "90000 00001 (M) | 080 4000 0001 (R)": "90000 00001", "9123 4567 or 8123 4567": "9123 4567", "(+91) 90000 00001 / 90000 00002": "(+91) 90000 00001", "+91 90000 00001 / (+91) 90000 00002": "+91 90000 00001" };
  for (const [both, first] of Object.entries(two)) assert.equal(onePhone(both), first);
  for (const one of ["0171 / 23456789", "+49 (0)33203 / 12345678", "(0049) (0)176 / 12345678", "+49 1512 0004170", "(416) 555-0142", "416 555 0142, ext. 12345678", "90000 00001/2", ""]) assert.equal(onePhone(one), one);
  assert.equal(contactFrom("**Phone:** +91 90000 00001 / 90000 00002\n").phone, "+91 90000 00001");
  assert.equal(contactFrom("**Phone:**\n**Email:** asha@example.com\n").phone, "", "an empty line is no reason to take the next one");
});

test("ten figures of a phone number in a row get spaces, and any other number stays", () => {
  assert.deepEqual(["9000000001", "900 000 0001", "90000 00001", "+919000000001", "080 4000 0001"].map((phone) => spacedPhone(phone, "India")), ["90000 00001", "90000 00001", "90000 00001", "+91 90000 00001", "080 4000 0001"]);
  assert.deepEqual(["4165550142", "+14165550142", "+919000000001", "+91 90000 00001", "+49 1512 0004170", "0123456789", "(416) 555-0142"].map(spacedPhone), ["416 555 0142", "+1 416 555 0142", "+91 90000 00001", "+91 90000 00001", "+49 1512 0004170", "0123456789", "(416) 555-0142"]);
});

test("companies to avoid written on one line are more than one, and a legal form is part of its name", () => {
  assert.deepEqual(companiesIn(["Acme, Globex and Initech", "Hooli; Umbra", " "]), ["Acme", "Globex", "Initech", "Hooli", "Umbra"]);
  assert.deepEqual(companiesIn(["Acme, Inc.", "Globex, Pvt Ltd", "Stone and Reed", "Acme, Inc."]), ["Acme, Inc.", "Globex, Pvt Ltd", "Stone and Reed"]);
  assert.deepEqual(companiesIn(["Stone, Reed and Partners", "Acme, Globex"], ["Stone, Reed and Partners"]), ["Stone, Reed and Partners", "Acme", "Globex"], "one on the list already stays whole");
  assert.deepEqual(companiesIn(["“Smith, Jones and Reed”", "Stone, Reed and Partners", "\"Acme\""]), ["Smith, Jones and Reed", "Stone, Reed and Partners", "Acme"], "and so does one in quotes");
});

test("an email address goes on every CV, so what came along when they copied it is seen", () => {
  assert.deepEqual(["mira@mail.example", "mira.k+jobs@mail.co.example", "zoë@mail.example"].filter((said) => !isEmail(said)), []);
  assert.deepEqual(["mira@mail.example,", "mira@mail.example.", "<mira@mail.example>", "mailto:mira@mail.example", "mira@@mail.example", "mira@mail.example/m@b.example", "mira@mail"].filter(isEmail), []);
  for (const copied of ["mailto:mira@mail.example", "Mira K. <mira@mail.example>", "mira@mail.example,"]) assert.equal(tidyLink(copied, "email"), "mira@mail.example", copied);
  assert.equal(readForm({ ...form, email: "mailto:mira@mail.example" }).want.email, "mira@mail.example");
});

test("a changed fact says which forms follow it, and never repeats a long answer", () => {
  assert.equal(alsoSays([]), "");
  assert.equal(alsoSays([{ company: "Quillstack", says: "60 days" }]), "Your application to Quillstack says 60 days now too.");
  assert.equal(alsoSays([{ company: "Quillstack", says: "I can start 60 days after I sign, to the end of a month." }]), "Your application to Quillstack says so now too.");
  assert.equal(alsoSays([{ company: "Quillstack", says: "60 days" }, { company: "Fernlight", says: "60" }, { company: "Saltmarsh", says: "" }]), "Your applications to Quillstack and Fernlight say so now too. Your application to Saltmarsh needs a new answer from you.");
});

test("a post that asks for 2 to 4 years is not shown as 2 or more", () => {
  assert.deepEqual([{ min_years: 2, max_years: 4 }, { min_years: 2 }, { min_years: 0.5 }, { min_years: 5, max_years: 4 }].map(yearsAsked), ["2 to 4 years", "2+ years", "0 to 1 year", "5+ years"]);
});
