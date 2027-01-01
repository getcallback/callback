/** The language a company writes in, and the few texts to it that are always the same, in that language. */

/** Small words that a text in this language is full of. A word of two languages stands under both. */
const SMALL = /** @type {[Lang, Set<string>][]} */ (Object.entries({
  en: "the and of to you your we our for with is are this that will be have from at on as if",
  de: "und ich der die das mit nicht ein eine einen einem einer von wir uns ist für zu zum zur bis auf den dem sie ihnen ihre ihr im am",
  fr: "le la les des du de et vous nous votre notre une un pour avec est dans au aux que sur ce",
  es: "el la los las de del y usted su sus un una para con es nos por que en al se",
  pt: "o os a as um uma de do da dos das e você seu sua para com é não que em no na ao por",
  it: "il lo la gli di del della e un una per con è che le i ci si nel sono da al",
  nl: "het een en van de wij we je jij u uw jouw met voor op niet is ons onze dat te bij om",
}).map(([lang, words]) => [lang, new Set(words.split(" "))]));

/** @typedef {"en" | "de" | "fr" | "es" | "pt" | "it" | "nl"} Lang */
/** The language of what a company wrote. English when I cannot tell. @param {string | null | undefined} text @returns {Lang} */
export function languageOf(text) {
  const words = String(text ?? "").toLowerCase().normalize("NFC").match(/\p{L}+/gu) ?? [];
  const [[lang, most], [, next]] = SMALL.map(([name, small]) => /** @type {[Lang, number]} */ ([name, words.filter((word) => small.has(word)).length])).sort((a, b) => b[1] - a[1]);
  return most > next && most * 10 > words.length ? lang : "en";
}

/** A day as people write it in this language: "Friday 8 January", "Freitag, 8. Januar", "vendredi 8 janvier". @param {string} day @param {Lang} lang @param {Intl.DateTimeFormatOptions} [more] */
export const dayIn = (day, lang, more) => new Date(`${day}T00:00`).toLocaleDateString({ en: "en-GB", pt: "pt-BR" }[/** @type {string} */ (lang)] ?? lang, { weekday: "long", day: "numeric", month: "long", ...more })
  .replace(lang === "es" ? "," : "\0", "").replace(/(?<!\d)1(?= \p{L})/u, lang === "fr" ? "1er" : "$&");

/**
 * No line says "Sie" or "du", so it fits both. `job`: the title. `day`: from `dayIn`.
 * @typedef {{ hello: (name: string | null) => string, thanks: string, wanted: string, no: string, again: string, yes: string, first: (day: string) => string, sign: string, stay: string, time: (day: string) => string, keepsNo: string, keepsOut: (job: string) => string, took: string, offer: (job: string) => string, mine: (job: string) => string }} Says
 * @type {Record<Exclude<Lang, "en">, Says>}
 */
const SAYS = {
  de: {
    hello: (name) => `Guten Tag${name ? ` ${name}` : ""},`,
    thanks: "Vielen Dank für das Angebot und für die Zeit, die sich alle genommen haben.", wanted: "Vielen Dank für das Angebot und für den Wunsch, dass ich bleibe.",
    no: "Ich habe gründlich darüber nachgedacht und nehme es nicht an.", again: "Vielleicht ergibt sich später noch einmal ein Gespräch.",
    yes: "Ich nehme es gern so an, wie es geschrieben ist", first: (day) => `, mit dem ${day} als erstem Arbeitstag`, sign: "Ich freue mich auf die Unterlagen zur Unterschrift.",
    stay: "Ich bleibe also. Über eine schriftliche Bestätigung freue ich mich.",
    time: (day) => `Ich möchte meine Antwort gern bis ${day}, geben. Ist das möglich?`,
    keepsNo: "Ich habe mich entschieden, bei meinem jetzigen Arbeitgeber zu bleiben, und nehme es deshalb nicht an.", keepsOut: (job) => `Ich habe mich entschieden, bei meinem jetzigen Arbeitgeber zu bleiben, und ziehe meine Bewerbung für die Stelle „${job}“ zurück.`, took: "Vielen Dank für die Zeit, die sich alle genommen haben.",
    offer: (job) => `Angebot: ${job}`, mine: (job) => `Meine Bewerbung: ${job}`,
  },
  fr: {
    hello: (name) => `Bonjour${name ? ` ${name}` : ""},`,
    thanks: "Merci beaucoup pour cette offre et pour le temps que vous m'avez accordé.", wanted: "Merci beaucoup pour cette offre et pour votre souhait de me garder.",
    no: "Après mûre réflexion, j'ai décidé de ne pas l'accepter.", again: "J'espère que nous aurons l'occasion de nous reparler.",
    yes: "Je l'accepte telle qu'elle est écrite", first: (day) => `, avec le ${day} comme premier jour`, sign: "Merci de m'envoyer les documents à signer.",
    stay: "Je reste donc. Merci de me le confirmer par écrit.",
    time: (day) => `Je souhaiterais vous donner ma réponse au plus tard le ${day}. Est-ce possible pour vous ?`,
    keepsNo: "J'ai décidé de rester chez mon employeur actuel et je ne l'accepte donc pas.", keepsOut: (job) => `J'ai décidé de rester chez mon employeur actuel et je retire donc ma candidature au poste « ${job} ».`, took: "Merci beaucoup pour le temps que vous m'avez accordé.",
    offer: (job) => `Offre : ${job}`, mine: (job) => `Ma candidature : ${job}`,
  },
  es: {
    hello: (name) => `Buenos días${name ? `, ${name}` : ""}:`,
    thanks: "Muchas gracias por la oferta y por el tiempo que me han dedicado.", wanted: "Muchas gracias por la oferta y por querer que me quede.",
    no: "Lo he pensado bien y he decidido no aceptarla.", again: "Espero que volvamos a hablar más adelante.",
    yes: "La acepto tal como está escrita", first: (day) => `, con el ${day} como primer día`, sign: "Quedo a la espera de los documentos para firmar.",
    stay: "Así que me quedo. Les agradecería una confirmación por escrito.",
    time: (day) => `Me gustaría darles mi respuesta a más tardar el ${day}. ¿Es posible?`,
    keepsNo: "He decidido seguir en mi empresa actual, así que no la acepto.", keepsOut: (job) => `He decidido seguir en mi empresa actual, así que retiro mi candidatura al puesto «${job}».`, took: "Muchas gracias por el tiempo que me han dedicado.",
    offer: (job) => `Oferta: ${job}`, mine: (job) => `Mi candidatura: ${job}`,
  },
  pt: {
    hello: (name) => `Olá${name ? `, ${name}` : ""},`,
    thanks: "Agradeço a proposta e o tempo que me dedicaram.", wanted: "Agradeço a proposta e o desejo de que eu continue na empresa.",
    no: "Pensei bem e decidi não aceitar.", again: "Espero que possamos voltar a conversar mais adiante.",
    yes: "Aceito a proposta tal como está escrita", first: (day) => `, com ${day} como primeiro dia`, sign: "Aguardo os documentos para assinar.",
    stay: "Fico, portanto. Agradeço uma confirmação por escrito.",
    time: (day) => `Gostaria de dar a minha resposta até ${day}. É possível?`,
    keepsNo: "Decidi continuar na empresa onde trabalho, por isso não a aceito.", keepsOut: (job) => `Decidi continuar na empresa onde trabalho, por isso retiro a minha candidatura à vaga “${job}”.`, took: "Agradeço o tempo que me dedicaram.",
    offer: (job) => `Proposta: ${job}`, mine: (job) => `Minha candidatura: ${job}`,
  },
  it: {
    hello: (name) => `Buongiorno${name ? ` ${name}` : ""},`,
    thanks: "Grazie per l'offerta e per il tempo che mi avete dedicato.", wanted: "Grazie per l'offerta e per il desiderio di tenermi con voi.",
    no: "Ci ho pensato bene e ho deciso di non accettarla.", again: "Spero che ci sarà occasione di risentirci.",
    yes: "La accetto così come è scritta", first: (day) => `, con inizio ${day}`, sign: "Resto in attesa dei documenti da firmare.",
    stay: "Quindi resto. Vi chiedo una conferma per iscritto.",
    time: (day) => `Vorrei dare la mia risposta entro ${day}. È possibile?`,
    keepsNo: "Ho deciso di restare dove lavoro ora, quindi non la accetto.", keepsOut: (job) => `Ho deciso di restare dove lavoro ora, quindi ritiro la mia candidatura per la posizione “${job}”.`, took: "Grazie per il tempo che mi avete dedicato.",
    offer: (job) => `Offerta: ${job}`, mine: (job) => `La mia candidatura: ${job}`,
  },
  nl: {
    hello: (name) => (name ? `Beste ${name},` : "Goedendag,"),
    thanks: "Hartelijk dank voor het aanbod en voor de tijd die iedereen voor mij heeft genomen.", wanted: "Hartelijk dank voor het aanbod en voor de wens dat ik blijf.",
    no: "Ik heb er goed over nagedacht en neem het niet aan.", again: "Hopelijk spreken we elkaar later nog eens.",
    yes: "Ik neem het graag aan zoals het op papier staat", first: (day) => `, met ${day} als mijn eerste werkdag`, sign: "Ik ontvang graag de documenten om te tekenen.",
    stay: "Ik blijf dus. Ik ontvang hiervan graag een schriftelijke bevestiging.",
    time: (day) => `Ik geef graag uiterlijk ${day} mijn antwoord. Is dat mogelijk?`,
    keepsNo: "Ik heb besloten bij mijn huidige werkgever te blijven en neem het daarom niet aan.", keepsOut: (job) => `Ik heb besloten bij mijn huidige werkgever te blijven en trek daarom mijn sollicitatie voor de functie ‘${job}’ in.`, took: "Hartelijk dank voor de tijd die iedereen voor mij heeft genomen.",
    offer: (job) => `Aanbod: ${job}`, mine: (job) => `Mijn sollicitatie: ${job}`,
  },
};
/** The texts for a company that writes in `lang`, or null for the English ones, which stand where they are used. @param {Lang} lang */
export const saysIn = (lang) => (lang === "en" ? null : SAYS[lang]);

/** "Noor", or null when it does not read like a first name: "Hi Ms," is worse than "Hello,". @param {string | null | undefined} name */
export const firstName = (name) => String(name ?? "").split(/[\s,]+/)[0].match(/^(?!(?:M[RrSsXx]|M[Rr][Ss]|Miss|D[Rr]|Prof|Professor|Shri|Smt|Herr|Frau)$)\p{Lu}[\p{L}'’-]+$/u)?.[0] ?? null;
/** German and Italian go on in small letters after the comma of the greeting. None of these texts begins with a noun. */
const GOES_ON = /** @type {Lang[]} */ (["de", "it"]);
/** @param {string} text @param {Lang} lang */
export const afterHello = (text, lang) => (GOES_ON.includes(lang) ? text[0].toLowerCase() + text.slice(1) : text);
/** A text that is always the same, as a message: with a greeting before it, and their own name under it when I know it. @param {string} text @param {{ to?: string | null, me?: string }} names @param {Lang} [lang] */
export const asMessage = (text, { to = null, me = "" }, lang = "en") => [greeting(to, lang), afterHello(text, lang), me].filter(Boolean).join("\n\n");
/** @param {string | null} name @param {Lang} lang */
export const greeting = (name, lang) => saysIn(lang)?.hello(name) ?? (firstName(name) ? `Hi ${firstName(name)},` : "Hello,");

/** What I leave for them to fill in, in the language of the text it stands in. @type {Record<Lang, { fact: string, number: string }>} */
const GAPS = {
  en: { fact: "[I could not find this part in your history: say what is true]", number: "[your number]" },
  de: { fact: "[Dazu habe ich nichts gefunden: hier einsetzen, was stimmt]", number: "[Zahl einsetzen]" },
  fr: { fact: "[Je n'ai rien trouvé à ce sujet : à compléter avec ce qui est vrai]", number: "[chiffre à compléter]" },
  es: { fact: "[No encontré nada sobre esto: completar con lo que es cierto]", number: "[completar la cifra]" },
  pt: { fact: "[Não encontrei nada sobre isto: completar com o que é verdade]", number: "[completar o número]" },
  it: { fact: "[Non ho trovato nulla su questo: completare con ciò che è vero]", number: "[inserire il numero]" },
  nl: { fact: "[Hierover heb ik niets gevonden: vul in wat klopt]", number: "[vul het getal in]" },
};
/** The gap for a text like this one. @param {string} text @param {"fact" | "number"} kind */
export const gapIn = (text, kind) => GAPS[languageOf(text)][kind];

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const AN_ENGLISH_DAY = new RegExp(`\\b(?:((?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day),? )?(\\d{1,2}) (${MONTHS.join("|")})(?: (\\d{4}))?(?: at (\\d{1,2}:\\d{2})(?: (\\p{Lu}[\\p{L} -]*?) time)?)?(?![\\p{L}\\d])`, "gu");
const CLOCK = /** @type {Record<Exclude<Lang, "en">, [at: (time: string) => string, there: (place: string) => string]>} */ ({
  de: [(time) => `, um ${time} Uhr`, (place) => ` (Ortszeit ${place})`], fr: [(time) => ` à ${time.replace(":", "h")}`, (place) => ` (heure de ${place})`],
  es: [(time) => ` a las ${time}`, (place) => ` (hora de ${place})`], pt: [(time) => ` às ${time}`, (place) => ` (horário de ${place})`],
  it: [(time) => ` alle ${time}`, (place) => ` (ora di ${place})`], nl: [(time) => ` om ${time} uur`, (place) => ` (tijd in ${place})`],
});
/** Days and hours that I write in English, as this language says them: "Friday 8 January at 14:30" is "Freitag, 8. Januar, um 14:30 Uhr". @param {string} text @param {Lang} lang */
export function daysIn(text, lang) {
  if (lang === "en") return text;
  const [at, there] = CLOCK[lang];
  return text.replace(AN_ENGLISH_DAY, (all, weekday, day, month, year, time, place) => {
    const on = (/** @type {number} */ y) => `${y}-${String(MONTHS.indexOf(month) + 1).padStart(2, "0")}-${day.padStart(2, "0")}`;
    const named = (/** @type {string} */ date) => new Date(`${date}T00:00`).toLocaleDateString("en-GB", { weekday: "long" }) === weekday;
    // Without a year, any year that has this weekday on this day names it right.
    const date = year ? on(Number(year)) : Array.from({ length: 28 }, (_, i) => on(2024 + i)).find((one) => !weekday || named(one));
    if (!date || (weekday && !named(date))) return all; // the two do not go together, and only they can say which is wrong
    return `${dayIn(date, lang, { ...(!weekday && { weekday: undefined }), ...(year && { year: "numeric" }) })}${time ? at(time) : ""}${place ? there(place) : ""}`;
  });
}

const NAMES = /** @type {Record<Lang, string>} */ ({ en: "English", de: "German", fr: "French", es: "Spanish", pt: "Portuguese", it: "Italian", nl: "Dutch" });
/** Each language as a post in any of them names it. */
const NAMED = /** @type {[Lang, string][]} */ (Object.entries({
  en: "english|englisch(?:e[mnrs]?)?|anglais|inglés|inglês|inglese|engels(?:e)?", de: "german|deutsch(?:e[mnrs]?)?|allemand|alemán|alemão|tedesco|duits(?:e)?", fr: "french|französisch(?:e[mnrs]?)?|français|francés|francês|francese|frans(?:e)?",
  es: "spanish|spanisch(?:e[mnrs]?)?|espagnol|español|espanhol|spagnolo|spaans(?:e)?", pt: "portuguese|portugiesisch(?:e[mnrs]?)?|portugais|portugués|português|portoghese|portugees", it: "italian|italienisch(?:e[mnrs]?)?|italien|italiano|italiaans(?:e)?", nl: "dutch|niederländisch(?:e[mnrs]?)?|néerlandais|neerlandés|neerlandês|holandês|olandese|nederlands(?:e)?",
}));
const ANY = NAMED.map(([, words]) => words).join("|");
const LETTER = "(?:cover|motivation(?:al)?) letters?|letters? of motivation|anschreiben|motivationsschreiben|lettre de motivation|carta de (?:presentación|motivación|apresentação|motivação)|lettera di (?:presentazione|motivazione)|motivatiebrief|sollicitatiebrief";
const CV = "cvs?|résumés?|resumes?|curricul(?:um|a)(?: vitae)?|lebensl(?:auf|äufe)|currículum|currículo";
/** All of it: "Please send your application in English." */
const ALL = "applications?|application (?:documents|materials)|bewerbung(?:en|sunterlagen)?|unterlagen|candidature|dossier|candidatura|solicitud|sollicitatie";
/** "Send your CV if your skills in English are good" names no language for the CV. */
const SKILL = /skill|fluen|knowledge|kenntnis|speak|proficien|level|niveau|compétence|conocimiento|conhecimento|conoscenza|kennis/i;
/** The language this line names for a paper: "a German cover letter", "CV in English", "Lebenslauf (Englisch)". None where it leaves the choice. @param {string} line @param {string} paper @returns {Lang | null} */
function namedFor(line, paper) {
  const before = line.match(new RegExp(`(?<!\\p{L})(${ANY})(?:[- ]language|sprachige[mnrs]?)? (?:${paper})(?!\\p{L})`, "iu"));
  const after = before ? null : line.match(new RegExp(`(?<!\\p{L})(?:${paper})(?!\\p{L})(.{0,60}?)(?:\\(|(?<!\\p{L})(?:in|auf|en|em|op) (?:(?:das|der|the|het) )?)(${ANY})(?!\\p{L})(?!\\s*(?:or|oder|ou|of|o|/)\\s*(?:(?:in|auf|en|em) )?(?:${ANY})(?!\\p{L}))`, "iu"));
  const word = before?.[1] ?? (after && !SKILL.test(after[1]) ? after[2] : null);
  return word ? NAMED.find(([, words]) => new RegExp(`^(?:${words})$`, "i").test(word))?.[0] ?? null : null;
}
/** The languages a post asks for the letter and the CV in, null for one it does not name. @param {string | null | undefined} post @returns {{ letter: Lang | null, cv: Lang | null }} */
export function papersIn(post) {
  const lines = String(post ?? "").normalize("NFC").split(/[.!?;\n]+/);
  const find = (/** @type {string} */ paper) => lines.map((line) => namedFor(line, paper)).find(Boolean) ?? null;
  // An application is also what a developer builds, so it counts only where the line tells them to send it.
  const all = lines.filter((line) => /\b(?:submit|send|apply|please|upload)\b|(?<!web)bewerb|unterlagen|candidat|dossier|solicitud|sollicit/i.test(line)).map((line) => namedFor(line, ALL)).find(Boolean) ?? null;
  return { letter: find(LETTER) ?? all, cv: find(CV) ?? all };
}
export const languageName = (/** @type {Lang} */ lang) => NAMES[lang];

/** What the page of a job says about the language of the papers. Null when nothing about it is worth a line. @param {string | null | undefined} post @param {string | null | undefined} letter the one that is written */
export function papersLine(post, letter) {
  const asked = papersIn(post);
  if (asked.letter && asked.letter === asked.cv) return `They ask for the letter and the CV in ${NAMES[asked.letter]}.`;
  if (asked.letter || asked.cv) return `They ask for ${[asked.letter && `the letter in ${NAMES[asked.letter]}`, asked.cv && `the CV in ${NAMES[asked.cv]}`].filter(Boolean).join(" and ")}.`;
  const theirs = languageOf(post);
  if (theirs === "en") return null;
  const mine = letter ? languageOf(letter) : null;
  return `The post is in ${NAMES[theirs]}, ${!mine ? `so I write the letter in ${NAMES[theirs]}` : mine === theirs ? "and so is your letter" : `and your letter is in ${NAMES[mine]}`}. It names no language for the CV.`;
}
