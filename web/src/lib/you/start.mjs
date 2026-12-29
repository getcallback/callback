/** The first run: from three short answers to the files the engine reads. */
import { currencyIn, homeCurrency } from "../money.mjs";
export { inDigits } from "../money.mjs";

/**
 * `roles` are what the user wants to be called. `titles` are what the search looks for in a job's
 * title; "+" means both words, in any order.
 */
export const TRACKS = [
  { id: "ai", name: "AI and ML", about: "Agents, LLM products, machine learning in production", roles: ["AI Engineer", "Machine Learning Engineer"], titles: ["AI + Engineer", "ML + Engineer", "Machine Learning", "LLM", "GenAI", "Generative AI", "Applied AI", "Agentic", "MLOps"] },
  { id: "research", name: "Research", about: "Training, evaluation and papers, in code", roles: ["Research Engineer", "Applied Scientist"], titles: ["Research Engineer", "Research Scientist", "Applied Scientist", "AI Research", "Member of Technical Staff", "Deep Learning"] },
  { id: "forward", name: "Working at customers (forward deployed)", about: "You build it with the customer, at their place", roles: ["Forward Deployed Engineer", "AI Solutions Engineer"], titles: ["Forward Deployed", "Deployed Engineer", "Deployment Engineer", "Solutions Engineer", "AI + Solutions"] },
  { id: "backend", name: "Backend", about: "Services, APIs and databases", roles: ["Backend Engineer", "Software Engineer"], titles: ["Backend", "Back-end", "Back End", "Software Engineer", "Software Developer", "SDE", "Software Development Engineer", "API Engineer"] },
  { id: "frontend", name: "Frontend", about: "What people see and touch", roles: ["Frontend Engineer"], titles: ["Frontend", "Front-end", "Front End", "UI Engineer", "Web + Engineer", "React"] },
  { id: "fullstack", name: "Full-stack", about: "Both, end to end", roles: ["Full-Stack Engineer", "Product Engineer"], titles: ["Full Stack", "Full-Stack", "Fullstack", "Product Engineer", "Founding + Engineer"] },
  { id: "mobile", name: "Mobile", about: "Apps for Android and iPhone", roles: ["Mobile Engineer", "Android Engineer", "iOS Engineer"], titles: ["Mobile + Engineer", "Mobile + Developer", "Android", "iOS", "React Native", "Flutter"] },
  { id: "platform", name: "Keeping systems running (platform, SRE)", about: "Cloud, servers and tools for other developers", roles: ["Platform Engineer", "Site Reliability Engineer"], titles: ["Platform Engineer", "Infrastructure", "DevOps", "Site Reliability", "SRE", "Cloud + Engineer", "Developer Experience"] },
  { id: "data", name: "Data", about: "Pipelines, warehouses and analysis", roles: ["Data Engineer", "Data Scientist", "Data Analyst"], titles: ["Data Engineer", "Data Scientist", "Analytics Engineer", "Data Platform", "Data + Engineer", "Data Analyst", "BI + Analyst", "BI + Developer", "BI + Engineer", "Power BI", "Business Intelligence", "Data Analytics", "Analytics + Analyst"] },
  { id: "security", name: "Security", about: "Keeping products, clouds and people safe", roles: ["Security Engineer", "Application Security Engineer"], titles: ["Security + Engineer", "Application Security", "Product Security", "Cloud Security", "Penetration Tester", "DevSecOps"] },
];

/**
 * The same work as it is posted where jobs are not in English, for the titles that the words above do not find. Only titles
 * in common use: a wrong one fills the list with jobs of another kind.
 * Where a title differs for women and men, it is cut to the part they share: "Ingenier" finds "Ingeniera" and "Ingeniero".
 * @type {{ countries: string[], titles: Record<string, string[]> }[]}
 */
const LOCAL = [
  { countries: ["Germany", "Austria", "Switzerland"], titles: { ai: ["KI + Entwickler", "KI + Engineer", "KI + Ingenieur"], backend: ["Software + Entwickler", "Software + Ingenieur", "Anwendungsentwickler"], frontend: ["Webentwickler", "Web-Entwickler"], mobile: ["App + Entwickler", "Mobile + Entwickler"], platform: ["Cloud + Entwickler"], data: ["Datenanalyst", "Dateningenieur", "Datenwissenschaftler", "BI + Entwickler"], security: ["Penetrationstester", "IT-Sicherheitsspezialist", "IT-Sicherheitsexpert", "IT-Sicherheitsingenieur"] } },
  { countries: ["France", "Belgium", "Luxembourg", "Switzerland"], titles: { ai: ["Ingénieur + IA", "Développeu + IA", "Ingénieur + Intelligence Artificielle"], backend: ["Ingénieur + Logiciel", "Développeu + Logiciel", "Études et Développement"], frontend: ["Développeu + Web", "Intégrateur Web", "Intégratrice Web"], mobile: ["Développeu + Mobile"], platform: ["Ingénieur + Cloud"], data: ["Analyste + Données", "Analyste + Data", "Ingénieur + Données", "Ingénieur + Data", "Développeu + BI"], security: ["Ingénieur + Cybersécurité", "Analyste + Cybersécurité", "Ingénieur + Sécurité Informatique"] } },
  { countries: ["Spain", "Mexico", "Argentina", "Colombia", "Chile", "Peru", "Ecuador", "Uruguay", "Costa Rica"], titles: { ai: ["Ingenier + IA", "Desarrollador + IA", "Ingenier + Inteligencia Artificial"], backend: ["Ingenier + Software", "Desarrollador + Software", "Analista Programador"], frontend: ["Desarrollador + Web", "Programador + Web"], mobile: ["Desarrollador + Móvil", "Desarrollador + Mobile"], platform: ["Ingenier + Cloud"], data: ["Analista + Datos", "Ingenier + Datos", "Científic + Datos", "Inteligencia de Negocios", "Analista + BI", "Desarrollador + BI"], security: ["Ingenier + Ciberseguridad", "Analista + Ciberseguridad", "Especialista + Ciberseguridad", "Analista + Seguridad Informática"] } },
  { countries: ["Portugal", "Brazil"], titles: { ai: ["Engenheir + IA", "Desenvolvedor + IA", "Engenheir + Inteligência Artificial"], backend: ["Engenheir + Software", "Desenvolvedor + Software", "Desenvolvedor + Sistemas", "Programador + Software"], frontend: ["Desenvolvedor + Web", "Programador + Web"], mobile: ["Desenvolvedor + Mobile"], platform: ["Engenheir + Cloud", "Analista + Cloud"], data: ["Analista + Dados", "Engenheir + Dados", "Cientista de Dados", "Analista + BI", "Desenvolvedor + BI"], security: ["Analista + Cibersegurança", "Engenheir + Cibersegurança", "Analista + Segurança da Informação"] } },
  { countries: ["Italy"], titles: { ai: ["Sviluppat + AI", "Sviluppat + Intelligenza Artificiale"], backend: ["Sviluppat + Software", "Ingegner + Software", "Analista Programmatore", "Analista Programmatrice"], frontend: ["Sviluppat + Web", "Programmatore + Web", "Programmatrice + Web"], mobile: ["Sviluppat + App", "Sviluppat + Mobile"], platform: ["Sistemista + Cloud"], data: ["Analista + Dati", "Analista + BI", "Sviluppat + BI"], security: ["Specialista + Sicurezza Informatica", "Analista + Sicurezza Informatica"] } },
  { countries: ["the Netherlands", "Belgium"], titles: { ai: ["AI + Ontwikkelaar"], backend: ["Software + Ontwikkelaar", "Applicatieontwikkelaar"], frontend: ["Webdeveloper", "Webontwikkelaar"], mobile: ["App + Ontwikkelaar"], data: ["Data + Analist", "BI + Analist", "BI + Ontwikkelaar"] } },
  { countries: ["Poland"], titles: { ai: ["Programist + AI", "Inżynier + AI"], backend: ["Inżynier + Oprogramowania", "Programist + Python"], frontend: ["Programist + Web"], mobile: ["Programist + Mobilnych"], data: ["Analit + Danych", "Inżynier + Danych", "Analizy Danych", "Analit + BI", "Programist + BI"], security: ["Inżynier + Cyberbezpieczeństwa", "Specjalist + Cyberbezpieczeństwa", "Analit + Cyberbezpieczeństwa"] } },
];
/** The titles of this work in the language of these countries, or in every language. @param {{ id: string }[]} tracks @param {string[]} [countries] */
export const localTitles = (tracks, countries) => LOCAL.filter((local) => !countries || countries.some((country) => local.countries.includes(placeName(country))))
  .flatMap(({ titles }) => tracks.flatMap(({ id }) => titles[id] ?? []));

const INDIA_RULES = ["No IT services or outsourcing companies", "No bond or training agreement, where leaving early costs money", "No six-day weeks", "No regular night shifts", "No consulting companies"];
const RULES = ["No consulting or outsourcing companies", "No jobs that need a move to another country", "No regular night or weekend shifts", "No gambling or crypto companies", "No jobs where a PhD is required"];
/** Limits people often have, to pick from. @param {string} country */
export const rulesFor = (country) => (country === "India" ? INDIA_RULES : RULES);

/**
 * How someone may work in a country. Only they know, so I ask and never work it out. `can`: they have permission to
 * work there. `needs`: a new employer needs one for them first. A permit that goes with the employer is both.
 */
export const RIGHTS = [
  { id: "free", name: "No permit needed", can: true, needs: false },
  { id: "open", name: "I have one, and can work for anyone", can: true, needs: false },
  { id: "tied", name: "I have one, for one employer only", can: true, needs: true },
  { id: "need", name: "I need one", can: false, needs: true },
];
/** A country as a sentence says it: "the United States". @param {string} country */
export const placeName = (country) => (/^(united|netherlands|philippines|czech)/i.test(country) ? `the ${country.replace(/^the /i, '')}` : country);
/**
 * Where a new employer has to file or apply before someone on such a permit can start, by the pages of USCIS, gov.uk, the
 * IND and MOM. In Germany the person applies, and after a year on an EU Blue Card only says so. Anywhere else I do not know.
 */
const EMPLOYER_FIRST = /^(?:the )?(?:US|United States|UK|United Kingdom|Netherlands|Singapore)$/;
/** @param {{ where: string, can?: boolean, needs?: boolean }} row */
export const rightWords = ({ where, can, needs }) => (can && needs ? `Your permit in ${where} is for one employer only${EMPLOYER_FIRST.test(where) ? ". A new employer has to sponsor you before you can start." : ", so a new job there may need approval before you can start."}`
  : can ? `You can work in ${where} for any employer.` : needs ? `You need a work permit in ${where}.` : `You have not told me if you need a work permit in ${where}, so I leave that for you on forms.`);

/** A real day, written YYYY-MM-DD. @param {string} day */
export const isDay = (day) => /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day)) && new Date(day).toISOString().startsWith(day);
/** With its year always, for a text that is kept and read later. @param {string} day */
export const longDate = (day) => new Date(`${day}T00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

/** @param {number} days the most they would go in, each week */
export const officeWords = (days) => `at most ${days} ${days === 1 ? "day" : "days"} a week in the office`;

/** One address and nothing beside it: a comma or a "mailto:" that came along when they copied it would be on every CV. @param {string} said */
export const isEmail = (said) => /^[^\s@,;:<>/]+@[^\s@,;:<>/]+\.[^\s@.,;:<>/]+$/.test(said);

const PROFILES = { linkedin: "linkedin.com/in/", github: "github.com/" };
/**
 * A LinkedIn or GitHub link without what a share button adds to it. When it is only their name there, the whole link. A link of theirs also loses a comma behind it.
 * @param {string} link @param {string} [kind] which of the two it was asked for as
 */
export const tidyLink = (link, kind = "") => {
  const bare = /^(?:linkedin|github|portfolio)$/.test(kind) ? link.replace(/[\s,;.]+$/, "") : link;
  return kind in PROFILES && /^@?[\w-]+$/.test(bare) ? `${PROFILES[/** @type {keyof typeof PROFILES} */ (kind)]}${bare.replace("@", "")}`
    : bare.replace(/((?:linkedin|github)\.com\/[^\s?#)]*?)\/*(?:[?#][^\s)]*)?(?=[\s)]|$)/gi, "$1");
};

/** @param {string} link */
export const isLinkedIn = (link) => /^(?:https?:\/\/)?(?:[\w-]+\.)*linkedin\.com\/\S/i.test(link);

/** The source of someone with no CV, who said what they did in their own words. */
export const TOLD = "what you told me";

/** Name and contact lines, from the top of a CV in the shape import-cv.md writes. @param {string} cv */
export function contactFrom(cv) {
  const line = (/** @type {string} */ name) => cv.match(new RegExp(`^\\*\\*${name}:\\*\\*\\s*(.+)$`, "im"))?.[1].trim() ?? "";
  return {
    full_name: cv.match(/^# (?!CV\s*(?:--|—|:)\s*$)(?:CV\s*(?:--|—|:)\s*)?(.+)$/m)?.[1].trim() ?? "", email: line("Email"), phone: line("Phone"), location: line("Location"),
    linkedin: tidyLink(line("LinkedIn"), "linkedin"), github: tidyLink(line("GitHub"), "github"), portfolio_url: line("Portfolio"),
  };
}

/** Ten figures in a row are hard to read and to dial: "4165550142" is "416 555 0142". A number in groups stays as it is. @param {string} phone */
export const spacedPhone = (phone) => phone.replace(/^(\+1|\+91)?-?([2-9]\d{2})(\d{3})(\d{4})$/, (_, code, ...parts) => [code, ...(code === "+91" ? [`${parts[0]}${parts[1].slice(0, 2)}`, `${parts[1].slice(2)}${parts[2]}`] : parts.slice(0, 3))].filter(Boolean).join(" "));

const text = (/** @type {unknown} */ value, max = 200) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");
const list = (/** @type {unknown} */ value) => (Array.isArray(value) ? [...new Set(value.map((entry) => text(entry)).filter(Boolean))].slice(0, 20) : []);
/** What someone said, with the day they said it and what they were asked. @typedef {{ words: string, on: string, ask: string }} Said */
const said = (/** @type {unknown} */ value) => (Array.isArray(value) ? value.flatMap((entry) => (entry?.words ? [{ words: text(entry.words, Infinity), on: text(entry.on, 10), ask: text(entry.ask, Infinity) }] : [])) : []);
const days = (/** @type {unknown} */ value) => (typeof value === "number" && value >= 0 && value <= 365 ? Math.round(value) : null);

/** Does this kind of work have the title they named? Each word of an entry starts a word of it. @param {{ titles: string[] }} track @param {string} title */
const has = ({ titles }, title) => titles.some((entry) => entry.split(" + ").every((part) => ` ${title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")}`.includes(` ${part.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")}`)));

/**
 * The form as it is used below, or what is missing from it.
 * @param {Record<string, any>} form
 */
export function readForm(form) {
  const want = {
    name: text(form.name), email: text(form.email), phone: spacedPhone(text(form.phone)), linkedin: text(form.linkedin), github: text(form.github), portfolio: text(form.portfolio), location: text(form.location),
    country: text(form.country), /** Which of RIGHTS they gave for each country. */ permits: /** @type {Record<string, string>} */ (form.permits ?? {}), permitEnds: isDay(text(form.permitEnds)) ? text(form.permitEnds) : null, cities: list(form.cities), remote: form.remote === true, /** The countries their remote work would be done from. */ from: form.remote === true ? (list(form.from).length ? list(form.from) : [text(form.country)]) : [], /** The one their pay is asked for in. */ base: text(form.base) || text(form.country),
    tracks: list(form.tracks).flatMap((id) => TRACKS.filter((track) => track.id === id)), years: Number(form.years), /** How many of them were doctoral research. Null without a doctorate. */ doctorate: typeof form.doctorate === "number" ? form.doctorate : null, goal: text(form.goal), payWords: text(form.payWords, 300), floor: text(form.floor), office: days(form.office),
    // Worded like the ones habits.mjs adds, so a job is held to it in the same way.
    rules: [...list(form.rules), ...(form.office ? [`No jobs with ${form.office + 1} or more days in the office`] : [])],
    current: text(form.current), /** Do they have a job now? */ working: form.working === true, notice: days(form.notice), start: text(form.start), leaving: said(form.leaving), more: said(form.more), companies: said(form.companies), place: said(form.place), proof: text(form.proof, 500), corrected: said(form.corrected),
  };
  // Work outside the eight kinds, in their own words.
  if (form.own?.role) want.tracks.push({ id: "own", name: text(form.own.role), about: text(form.own.role), roles: [text(form.own.role)], titles: list(form.own.titles).length ? list(form.own.titles) : [text(form.own.role)] });
  // The titles they named themselves say it better than the ones I have for that kind of work. One of no kind I know is looked for by its own name.
  const named = list(form.titles);
  want.tracks = want.tracks.map((track) => { const theirs = named.filter((title) => has(track, title)); return theirs.length ? { ...track, roles: theirs } : track; });
  const others = named.filter((title) => !want.tracks.some((track) => has(track, title)));
  if (others.length) want.tracks.unshift({ id: "named", name: others.join(", "), about: "In their own words", roles: others, titles: others });
  if (!want.tracks.length) return { error: "Pick at least one kind of work." };
  if (!want.name) return { error: "Tell me your name." };
  if (!isEmail(want.email)) return { error: want.email ? "That email address does not look right." : "I need your email address for your CV." };
  if (!want.country) return { error: "Tell me which country you work from." };
  if (!want.remote && !want.cities.length) return { error: "Add a city, or say you will work remotely." };
  if (form.years === "" || !Number.isFinite(want.years) || want.years < 0 || want.years > 60) return { error: "Give your years of experience as a number." };
  if (want.goal && !/\d/.test(want.goal)) return { error: "Tell me the pay you want, as a number. A rough one is fine." };
  return { want };
}

/** Every country they would work in: the ones they were asked about a permit for. @param {Want} want */
const landsOf = (want) => (Object.keys(want.permits).length ? Object.keys(want.permits) : [want.country]);

/** @typedef {NonNullable<ReturnType<typeof readForm>["want"]>} Want */

const placesOf = (/** @type {Want} */ want) => [want.remote ? `Remote from ${want.from.map(placeName).join(" or ")}` : "", want.cities.length ? `an office in ${want.cities.join(" or ")}${want.office ? `, ${officeWords(want.office)}` : ""}` : ""].filter(Boolean).join(", or ").replace(/^an/, "An");

/** Under this, a first job is still what they look for. Someone with a doctorate, or about to have one, is past that. @param {{ years: number | null, doctorate?: number | null }} them */
export const isNew = ({ years, doctorate = null }) => years !== null && years < 1.5 && doctorate === null;
/** Years of doctoral research are work, and not every employer counts them, so they are always named. @param {{ years: number | null, doctorate?: number | null }} them */
export function yearsWords({ years, doctorate = null }) {
  if (years === null) return `years not given${doctorate === null ? "" : ", and a doctorate"}`;
  const count = (/** @type {number} */ all, /** @type {string} */ what) => {
    const [n, unit] = all < 2 && !Number.isInteger(all) ? [Math.max(1, Math.round(all * 12)), "month"] : [all, "year"];
    return `${n} ${unit}${n === 1 ? "" : "s"} of ${what}`;
  };
  if (!doctorate) return `${count(years, "experience")}${doctorate === null ? "" : " and a doctorate"}`;
  if (years === doctorate) return count(years, "doctoral research");
  return years > doctorate ? `${count(years, "experience")}, ${doctorate} of them in doctoral research` : `${count(years, "experience")} and ${count(doctorate, "doctoral research")}`;
}
/** How a job for someone new is posted. Their kind of work alone finds almost none of these: "Graduate Engineer Trainee", "SDE 1". */
const FIRST_JOBS = [
  ...["Junior", "Graduate", "Trainee", "Fresher", "Entry"].flatMap((level) => ["Software", "Engineer", "Developer"].map((work) => `${level} + ${work}`)),
  "New Grad", "Associate Software", "Associate Engineer", "Associate Developer", "word:Software Engineer I", "word:Software Engineer 1", "word:SDE I", "word:SDE 1", "word:SDE-1",
];
/** For somebody who has had no job yet. The template leaves internships out for everybody else. */
const INTERNSHIPS = ["word:Intern", "Internship"].flatMap((level) => ["Software", "Engineer", "Developer"].map((work) => `${level} + ${work}`));
const isFirstJob = (/** @type {Want} */ want) => isNew(want) && !want.working;
const NO_PAY = "Not decided yet";

/** What onboard-write.mjs takes. @param {Want} want */
export function answersFor(want) {
  const roles = [...new Set(want.tracks.flatMap((track) => track.roles))];
  return {
    candidate: { full_name: want.name, email: want.email, location: want.location || [want.cities[0], want.country].filter(Boolean).join(", "), phone: want.phone, linkedin: want.linkedin, github: want.github, portfolio_url: want.portfolio, years_of_experience: want.years },
    target_roles: roles,
    compensation: { target_range: want.goal || NO_PAY, currency: currencyIn(want.goal, homeCurrency(want.base)) ?? homeCurrency(want.base), minimum: want.floor, location_flexibility: placesOf(want) },
    // The posts are read by these places, so a country they want to work from remotely is one of them.
    location: { country: want.country, city: [...new Set([...want.cities, ...want.from.filter((name) => name !== want.country)])].join(" and ") },
    // The strongest proof in the introduction they agreed with.
    narrative: { exit_story: want.leaving.map(({ words }) => words).join(" "), superpowers: want.proof ? [want.proof] : [] },
    archetypes: want.tracks.map((track, i) => ({ name: track.roles[0], level: "", fit: i === 0 ? "primary" : "secondary" })),
    portals: { positive: [...new Set([...want.tracks.flatMap((track) => track.titles), ...localTitles(want.tracks, [want.country, ...Object.keys(want.permits)]), ...(isNew(want) ? FIRST_JOBS : []), ...(isFirstJob(want) ? INTERNSHIPS : [])])], countries: [...new Set([...landsOf(want).filter((name) => name === want.country), ...want.from])], cities: want.cities, remote_regions: want.remote ? ["Worldwide", "Global"] : [] },
  };
}

/** What stands under "Your Exit Narrative" until they say it. */
export const NO_REASON_YET = "Not written yet. Never invent a reason for leaving.";
export const inTheirWords = (/** @type {Said[]} */ all) => all.map(({ words, on, ask }) => `${ask ? `Asked "${ask}" ` : ""}${on ? `Said by them on ${on}: ` : ""}"${words}"`).join("\n\n");
const experience = (/** @type {Want} */ want) => (isNew(want) ? "New to the work" : yearsWords(want));

/** modes/_profile.md and modes/_brief.md: what the agent reads before it judges any job. @param {Want} want */
export function notesFor(want) {
  const roles = want.tracks.flatMap((track) => track.roles);
  const rules = want.rules.map((rule) => `- ${rule}`).join("\n");
  const office = want.cities.length ? `- An office in ${want.cities.join(" or ")}${want.office ? `, ${officeWords(want.office)}` : ""}: score **${want.remote ? "4.5" : "5.0"}**.` : "- An office job: score **2.5**. They want to work remotely.";
  const from = want.from.join(" or ") || want.country;
  const place = `${want.remote ? `- Remote, open to people living in ${from}: score **5.0**.\n` : ""}${office}
- An office in another city: score **3.0**.
${want.remote ? `- Remote with no country given, or "worldwide": score **4.0** and ask whether ${from} is allowed.` : "- A remote job: score **2.5**. They want to work in an office."}
- Closed to people living in ${from}: score **1.0**.${landsOf(want).includes(want.country) ? "" : `\n- A job in ${want.country}: score **2.0**. They live there now, and picked only places in other countries.`}`;
  const tracks = want.tracks.map((track) => `| **${track.roles.join(" / ")}** | ${track.about} |`).join("\n");
  const pay = [`- **Target:** ${want.goal || NO_PAY}.`, want.payWords ? `- **In their own words:** "${want.payWords}" Ask for the figure that is for this kind of job.` : "", want.floor ? `- **Walk-away:** ${want.floor}. Never tell an employer that.` : "", want.current ? `- **Current pay:** ${want.current}. Private: never tell an employer.` : "", "- **Pay not stated** is not a mark against a job. Keep it and ask."].filter(Boolean).join("\n");
  const level = isNew(want) ? `${experience(want)}. A junior, graduate, trainee or fresher job is exactly what they look for, so never pass one over for that.${isFirstJob(want) ? " They have no job yet, so a paid internship is worth it too, after the jobs that stay." : ""} A job that asks for two years or more is a stretch.`
    : want.doctorate !== null ? `${experience(want)}. A research or applied science job counts a doctorate in full, and a post that asks for a PhD or for years of work means them too. Another employer may count only a part of it: such a job is a fit when the work is, and I say what those years were. A junior, trainee or fresher job is below their level, unless it is for people with a new PhD.`
    : `${experience(want)}. A job that asks for up to one year more is a natural fit. Two or more is a stretch.`;
  const profile = `# What the agent knows about ${want.name}

<!-- This file is yours. An update never changes it. The You page edits it in plain words. -->

## Your Target Roles

| Role | The work |
|------|----------|
${tracks}
${want.more.length ? `\nWhat they want more of. ${inTheirWords(want.more)}\n` : ""}${want.companies.length ? `\n## Companies They Want\n\n${inTheirWords(want.companies)}\n` : ""}
## Your Adaptive Framing

Lead with the work on the CV that is closest to the job.${want.more.length ? ` Where the job has more of it, lead with what they want more of: ${want.more.map(({ words }) => `"${words}"`).join(" ")}` : ""}

## Your Natural Level & Company-Stage Calibration

${level}

## Your Exit Narrative

${want.leaving.length ? `${inTheirWords(want.leaving)}\n\nThis was said to their agent. To an employer, say it kindly and in a sentence.` : NO_REASON_YET}
${want.corrected.length ? `\n${inTheirWords(want.corrected)}\n\nThis was said to their agent about their CV. What the CV does not say, an employer hears only when they ask, kindly and in a sentence.\n` : ""}
## Your Cross-cutting Advantage

Not written yet. Take it from what the CV shows most often, never from the job post.

## Your Portfolio / Demo

${want.portfolio || "None given."}

## Your Comp Targets

${pay}

## Dealbreakers (hard no)

${rules}

## Your Negotiation Scripts

- Ask for their range first. ${want.goal ? `When they press for a number, say: ${want.goal}.` : "They have not settled on a number, so give none."}

## Your Location Policy

${place}
${want.place.length ? `\n${inTheirWords(want.place)}\n` : ""}`;
  const brief = `# ${want.name}: the short version

## Identity
${level} Based in ${want.country}.

## Target Archetypes

${roles.map((role) => `- ${role}`).join("\n")}

## Comp Strategy

${pay}

## Location Scoring
${place}
${want.place.length ? `${inTheirWords(want.place)}\n` : ""}
## Hard DQ Criteria — instant FAIL (< 3.0)
${rules || "- None given."}
`;
  return { profile, brief };
}

const names = (/** @type {{ company: string }[]} */ forms) => new Intl.ListFormat("en-GB").format(forms.map(({ company }) => company));
/** What else changed with a fact: the forms that are ready to send say it too now, or wait for a new answer. A long answer is not repeated. @param {{ company: string, says: string }[]} forms */
export function alsoSays(forms) {
  const [say, wait] = [forms.filter(({ says }) => says), forms.filter(({ says }) => !says)];
  const what = say.length === 1 && /\d/.test(say[0].says) && say[0].says.length <= 24 ? say[0].says : "so";
  return [say.length > 0 && `Your ${say.length === 1 ? `application to ${names(say)} says ${what}` : `applications to ${names(say)} say so`} now too.`, wait.length > 0 && `Your ${wait.length === 1 ? "application" : "applications"} to ${names(wait)} ${wait.length === 1 ? "needs" : "need"} a new answer from you.`].filter(Boolean).join(" ");
}

/** The companies in lines they typed. "Acme, Globex and Initech" are three, or none of them would be avoided. "Acme, Inc." and "Stone and Reed" are one. @param {string[]} lines @param {string[]} [kept] the names on the list already, which stay whole */
export const companiesIn = (lines, kept = []) => [...new Set(lines.flatMap((line) => {
  if (kept.includes(line.trim())) return [line];
  const names = line.split(/[,;](?!\s*(?:inc|incorporated|corp|corporation|co|company|llc|llp|lp|ltd|limited|pvt|private|pte|pty|plc|gmbh|ag|s\.?a|b\.?v|n\.?v)\b)/i);
  return names.length > 1 ? [...names.slice(0, -1), ...names[names.length - 1].split(/\s+and\s+/i)] : names;
}).map((name) => name.trim()).filter(Boolean))];
