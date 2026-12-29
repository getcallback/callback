/**
 * A question in German, French, Spanish, Portuguese or Dutch about their notice, the day they can start or their right to work.
 * It is read as the English one that asks the same, so there is one set of rules, and the answer goes back into its language.
 * As in English, one word I do not know leaves the question to them: "unbefristet", "EU" and "zum Quartalsende" change the answer.
 */
import { questionKey } from "./past-fields.mjs";
import { othersIn } from "./told-once.mjs";

/** Without its accents, which people leave out, and which a form in capitals has none of. */
const plain = (/** @type {string} */ text) => questionKey(text).normalize("NFD").replace(/\p{M}/gu, "");

/**
 * `words` are all that such a question can be asked with. `list` turns the words of a choice into English, in this order.
 * @typedef {{ code: string, words: string, need: RegExp, permit: RegExp, start: RegExp, notice: RegExp, units: [RegExp, string][], list: [RegExp, string][], yes: string, no: string, none: string, now: string, days: (n: number) => string, after: (n: number) => string }} Language
 */
const either = (/** @type {number} */ n, /** @type {string} */ one, /** @type {string} */ more) => `${n} ${n === 1 ? one : more}`;
/** @type {Language[]} */
const LANGUAGES = [
  {
    code: "de",
    words: "wie lang lange viel viele ist sind was welche welcher welches welchem wann ab zu bis zum zur in an am im der die das den dem des ein eine einen einem einer ihre ihr ihren ihrer deine dein deinen deiner sie du haben hast besitzen besitzt verfugen verfugst uber liegt vor vorhanden betragt aktuelle aktuellen derzeitige derzeitigen gesetzliche vertragliche kundigungsfrist tag tage tagen woche wochen monat monate monaten bei uns fur und oder konnen konnten kannst konntest anfangen beginnen starten fruhestens fruhester fruhestmoglicher fruhestmogliches fruhestmogliche fruhestmoglichen nachstmoglicher moglicher mogliches gewunschter gewunschtes eintrittstermin eintrittsdatum starttermin startdatum termin datum zeitpunkt verfugbar waren warst gultige gultigen arbeitserlaubnis arbeitsgenehmigung arbeitsberechtigung berechtigt befugt durfen darfst arbeiten legal um visum visa sponsoring visumsponsoring visumssponsoring sponsor benotigen benotigst brauchen brauchst jetzt zukunft kunftig zukunftig land stelle position hier bitte angeben",
    need: /^(?:benotig|brauch)(?:en sie|st du)\b.*\b(?:visum|visa|\w*sponsor\w*|arbeits(?:erlaubnis|genehmigung|berechtigung))\b/,
    permit: /^(?:(?:haben|besitzen) sie|(?:hast|besitzt) du|verfugen sie uber|verfugst du uber|liegt)\b.*\barbeits(?:erlaubnis|genehmigung|berechtigung)\b|^(?:gultige )?arbeits(?:erlaubnis|genehmigung|berechtigung)\b.*\bvorhanden$|^(?:durfen sie|darfst du)\b.*\barbeiten$|^(?:sind sie|bist du) (?:berechtigt|befugt)\b.*\barbeiten$/,
    start: /\b(?:wann|welche[mnrs] (?:datum|termin|zeitpunkt)) (?:(?:konnen|konnten) sie|(?:kannst|konntest) du)\b.*\b(?:anfangen|beginnen|starten)\b|\bwann (?:(?:sind|waren) sie|(?:bist|warst) du)\b.*\bverfugbar\b|\beintrittstermin\b|^verfugbar ab$|\b(?:fruhest|nachst|moglich|gewunscht)\w* (?:start(?:termin|datum)|eintrittsdatum)\b/,
    notice: /\bkundigungsfrist\b/,
    units: [[/\btage?n?\b/, "days"], [/\bwochen?\b/, "weeks"], [/\bmonate?n?\b/, "months"]],
    list: [[/\b(?:ab )?(?:sofort|umgehend)\b/, "immediately"], [/\bkeine?(?: kundigungsfrist)?\b/, "none"], [/\b(?:mehr|langer) als\b|\buber\b/, "more than"], [/\b(?:weniger|kurzer) als\b|\bunter\b/, "less than"], [/^bis(?: zu)?\b|\b(?:maximal|hochstens)\b/, "up to"], [/\b(?:und|oder) (?:mehr|langer)\b/, "or more"], [/^(?:mindestens|ab)\b/, "at least"], [/\bbis\b/, "to"], [/^in\b/, " "], [/\bein(?:e[nmr]?)?\b/, "one"], [/\bzwei\b/, "two"], [/\bdrei\b/, "three"], [/\bvier\b/, "four"], [/\bkundigungsfrist\b/, " "]],
    yes: "Ja", no: "Nein", none: "Keine", now: "Ich kann sofort anfangen", days: (n) => either(n, "Tag", "Tage"), after: (n) => `Nach meiner Kündigungsfrist von ${either(n, "Tag", "Tagen")}`,
  },
  {
    code: "fr",
    words: "quel quelle est la le les l votre vos ton ta duree delai de du d des preavis combien temps jour jours semaine semaines mois en a au aux partir quand vous tu etes es disponible pour pouvez pourriez peux pourrais commencer debuter demarrer date debut prise poste disponibilite souhaitee possible plus tot avez as aurez un une permis travail valide autorise autorisee autorisation e travailler legalement droit disposez possedez besoin visa sponsor sponsoring parrainage necessitez maintenant ou l avenir actuel actuelle dans ce pays seriez serez",
    need: /^(?:(?:avez|aurez) vous\b.*\bbesoin|as tu\b.*\bbesoin|necessitez vous)\b.*\b(?:visa|sponsor\w*|parrainage|(?:permis|autorisation) de travail)\b/,
    permit: /^(?:avez|disposez|possedez) vous (?:d )?une? (?:permis|autorisation) de travail\b|^(?:etes vous|es tu) (?:legalement )?autorisee? (?:e )?a travailler\b|^(?:avez vous|as tu) le droit de travailler\b/,
    start: /\bquand (?:(?:pouvez|pourriez) vous|(?:peux|pourrais) tu)\b.*\b(?:commencer|debuter|demarrer)\b|\bquand (?:(?:etes|seriez|serez) vous|es tu) disponible\b|^(?:votre )?date de (?:disponibilite|prise de poste)\b|^(?:votre )?date de debut (?:souhaitee|possible)\b/,
    notice: /\bpreavis\b/,
    units: [[/\bjours?\b/, "days"], [/\bsemaines?\b/, "weeks"], [/\bmois\b/, "months"]],
    list: [[/\b(?:immediate?ment|immediate?|tout de suite|des maintenant)\b/, "immediately"], [/\b(?:aucun|pas de)(?: preavis)?\b/, "none"], [/\bplus (?:de|d)\b/, "more than"], [/\bmoins (?:de|d)\b/, "less than"], [/^jusqu a\b|\bmaximum\b/, "up to"], [/\b(?:et|ou) plus\b/, "or more"], [/\bau moins\b/, "at least"], [/\ba\b/, "to"], [/^(?:dans|de)\b/, " "], [/\bune?\b/, "one"], [/\bdeux\b/, "two"], [/\btrois\b/, "three"], [/\bquatre\b/, "four"], [/\b(?:de )?preavis\b/, " "]],
    yes: "Oui", no: "Non", none: "Aucun", now: "Je peux commencer immédiatement", days: (n) => either(n, "jour", "jours"), after: (n) => `Après mon préavis de ${either(n, "jour", "jours")}`,
  },
  {
    code: "es",
    words: "cual es tu su el la los las un una de del en a al periodo plazo preaviso cuanto cuantos tiempo dia dias semana semanas mes meses tienes tiene necesitas necesita necesitaras dar debes actual cuando puedes podrias puede podria empezar comenzar incorporarte incorporarse iniciar fecha inicio incorporacion disponible disponibilidad posible deseada mas temprana estas esta estarias estaria para trabajar permiso trabajo valido vigente dispones dispone cuentas cuenta con autorizado autorizada autorizacion o legalmente visado visa patrocinio sponsor ahora futuro este pais puesto aqui requieres requiere",
    need: /^(?:necesitas|necesita|necesitaras|requieres|requiere)\b.*\b(?:visado|visa|patrocinio|sponsor\w*|(?:permiso|autorizacion) de trabajo)\b/,
    permit: /^(?:tienes|tiene|dispones de|dispone de|cuentas con|cuenta con) (?:un |una )?(?:permiso|autorizacion) (?:de trabajo|para trabajar)\b|^(?:estas|esta) (?:legalmente )?autorizad[oa] .*\btrabajar\b/,
    start: /\bcuando (?:puedes|podrias|puede|podria) (?:empezar|comenzar|incorporar[ts]e|iniciar)\b|\bcuando (?:estas|estarias|esta|estaria) disponible\b|^fecha de (?:incorporacion|disponibilidad)\b|^fecha de inicio (?:posible|deseada|disponible)\b/,
    notice: /\bpreaviso\b/,
    units: [[/\bdias?\b/, "days"], [/\bsemanas?\b/, "weeks"], [/\bmes(?:es)?\b/, "months"]],
    list: [[/\b(?:inmediat[oa]|inmediatamente|de inmediato|incorporacion inmediata|ya)\b/, "immediately"], [/\b(?:ningun[oa]?|sin)(?: preaviso)?\b/, "none"], [/\bmas de\b/, "more than"], [/\bmenos de\b/, "less than"], [/^hasta\b|\bmaximo\b/, "up to"], [/\bo mas\b/, "or more"], [/\b(?:al menos|minimo)\b/, "at least"], [/\ba\b/, "to"], [/^(?:en|de)\b/, " "], [/\buna?\b/, "one"], [/\bdos\b/, "two"], [/\btres\b/, "three"], [/\bcuatro\b/, "four"], [/\b(?:de )?preaviso\b/, " "]],
    yes: "Sí", no: "No", none: "Ninguno", now: "Puedo empezar de inmediato", days: (n) => either(n, "día", "días"), after: (n) => `Después de mi preaviso de ${either(n, "día", "días")}`,
  },
  {
    code: "pt",
    words: "qual e o a os as seu sua teu tua de do da em no na um uma periodo prazo aviso previo quanto quantos tempo dia dias semana semanas mes meses atual tem precisa precisara cumprir quando pode poderia podes voce comecar iniciar data inicio disponivel disponibilidade possivel desejada mais cedo esta estaria para trabalhar permissao autorizacao trabalho valida possui autorizado autorizada legalmente visto patrocinio sponsor necessita agora ou futuro neste pais nesta vaga aqui",
    need: /^(?:voce )?(?:precisa|precisara|necessita)\b.*\b(?:visto|patrocinio|sponsor\w*|(?:permissao|autorizacao) de trabalho)\b/,
    permit: /^(?:voce )?(?:tem|possui) (?:uma )?(?:permissao|autorizacao) (?:valida )?(?:de trabalho|para trabalhar)\b|^(?:voce )?esta (?:legalmente )?autorizad[oa] .*\btrabalhar\b/,
    start: /\bquando (?:voce )?(?:pode|poderia|podes)(?: voce)? (?:comecar|iniciar)\b|\bquando (?:voce )?(?:esta|estaria) disponivel\b|^data de disponibilidade\b|^data de inicio (?:possivel|desejada|disponivel)\b/,
    notice: /\baviso previo\b/,
    units: [[/\bdias?\b/, "days"], [/\bsemanas?\b/, "weeks"], [/\bmes(?:es)?\b/, "months"]],
    list: [[/\b(?:imediat[oa]|imediatamente|de imediato)\b/, "immediately"], [/\b(?:nenhum|sem)(?: aviso previo)?\b/, "none"], [/\bmais de\b/, "more than"], [/\bmenos de\b/, "less than"], [/^ate\b|\bmaximo\b/, "up to"], [/\bou mais\b/, "or more"], [/\b(?:pelo menos|minimo)\b/, "at least"], [/\ba\b/, "to"], [/^(?:em|de)\b/, " "], [/\buma?\b/, "one"], [/\b(?:dois|duas)\b/, "two"], [/\btres\b/, "three"], [/\bquatro\b/, "four"], [/\b(?:de )?aviso previo\b/, " "]],
    yes: "Sim", no: "Não", none: "Nenhum", now: "Posso começar imediatamente", days: (n) => either(n, "dia", "dias"), after: (n) => `Após o meu aviso prévio de ${either(n, "dia", "dias")}`,
  },
  {
    code: "nl",
    words: "wat is de het een je jouw uw u jij hoe lang hoeveel opzegtermijn in dag dagen week weken maand maanden huidige heb hebt heeft wanneer vanaf per kun kunt kan zou kunnen beginnen starten startdatum gewenste mogelijke vroegst vroegste beschikbaar ben bent bij ons geldige werkvergunning voor mag werken legaal gerechtigd bevoegd om te visum visumsponsoring sponsoring sponsor nodig nu of toekomst dit land deze functie hier",
    need: /^(?:heb|hebt|heeft) (?:je|jij|u)\b.*\b(?:visum\w*|werkvergunning|sponsor\w*)\b.*\bnodig\b/,
    permit: /^(?:heb|hebt|heeft) (?:je|jij|u) een (?:geldige )?werkvergunning\b(?!.*\bnodig\b)|^mag (?:je|jij|u)\b.*\bwerken$|^(?:ben|bent) (?:je|jij|u) (?:gerechtigd|bevoegd)\b.*\bwerken$/,
    start: /\bwanneer (?:kun|kunt|kan|zou) (?:je|jij|u)\b.*\b(?:beginnen|starten)\b|\bwanneer (?:ben|bent) (?:je|jij|u) beschikbaar\b|^beschikbaar (?:vanaf|per)$|^(?:gewenste|mogelijke|vroegst mogelijke|vroegste) startdatum$/,
    notice: /\bopzegtermijn\b/,
    units: [[/\bdag(?:en)?\b/, "days"], [/\b(?:week|weken)\b/, "weeks"], [/\bmaand(?:en)?\b/, "months"]],
    list: [[/\b(?:per |vanaf )?(?:direct|onmiddellijk|meteen)\b/, "immediately"], [/\bgeen(?: opzegtermijn)?\b/, "none"], [/\b(?:meer|langer) dan\b/, "more than"], [/\b(?:minder|korter) dan\b/, "less than"], [/^tot\b|\b(?:maximaal|hoogstens)\b/, "up to"], [/\bof (?:meer|langer)\b/, "or more"], [/\bminimaal\b/, "at least"], [/\btot\b/, "to"], [/^(?:in|over)\b/, " "], [/\been\b/, "one"], [/\btwee\b/, "two"], [/\bdrie\b/, "three"], [/\bvier\b/, "four"], [/\bopzegtermijn\b/, " "]],
    yes: "Ja", no: "Nee", none: "Geen", now: "Ik kan direct beginnen", days: (n) => either(n, "dag", "dagen"), after: (n) => `Na mijn opzegtermijn van ${either(n, "dag", "dagen")}`,
  },
];
/** Asked for a yes or no: "Haben Sie eine Kündigungsfrist?" */
const YES_OR_NO = /^(?:haben|hast|ist|sind|bist|konnen|kannst|gibt|avez|as|etes|est|pouvez|tienes|tiene|esta|estas|puedes|puede|tem|possui|pode|voce|heb|hebt|heeft|ben|bent|kun|kunt|kan|moet) /;

/** @type {[code: string, english: string][] | undefined} */
let codes;
/** What a country is called in another language, as it stands in a key. @param {string} country @param {string} language */
function called(country, language) {
  const names = (/** @type {string} */ code) => new Intl.DisplayNames(code, { type: "region", fallback: "none" });
  codes ??= (() => { const [letters, en] = [[..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"], names("en")]; return letters.flatMap((a) => letters.map((b) => /** @type {[string, string]} */ ([a + b, plain(en.of(a + b) ?? "")]))).filter(([, name]) => name); })();
  const key = plain(country);
  const [code] = codes.find(([, name]) => name === (/^(?:the )?usa?$/.test(key) ? "united states" : key === "uk" ? "united kingdom" : key.replace(/^the /, ""))) ?? [];
  return [key, plain((code && names(language).of(code)) ?? ""), ...(code === "US" ? ["usa"] : [])].filter(Boolean);
}

/** The words of a choice in English, or as they were when one of them is unknown. */
function listed(/** @type {string} */ option, /** @type {Language} */ { list, units, yes, no }) {
  if (/\d[.,/]\d|[<>≤≥]/.test(option)) return option;
  const key = plain(option.replace(/(\d)\s*[-–]\s*(?=\d)/g, "$1 # ")); // a key keeps this sign, and loses the dash
  if (key === plain(yes)) return "Yes";
  if (key === plain(no)) return "No";
  const found = /** @type {string[]} */ ([]);
  const rest = [...list, ...units].reduce((left, [from, to]) => left.replace(new RegExp(from, "g"), () => `<${found.push(to) - 1}>`), key);
  return /\p{L}/u.test(rest) ? option : rest.replace(/<(\d+)>/g, (_, at) => found[Number(at)]).replace("#", "to").replace(/\s+/g, " ").trim();
}

/** `value`, which is one of the few that `noticeAnswer` and the answer about a permit can give, in the language of the form. Null when it is in their own words. */
function said(/** @type {string} */ value, /** @type {Language} */ { code, yes, no, none, now, days, after }) {
  const later = `${now[0].toLowerCase()}${now.slice(1)}`;
  const fixed = /** @type {Record<string, string>} */ ({ Yes: yes, No: no, None: none, "I can start now": now, "None, I can start now": `${none}, ${later}` })[value];
  if (fixed || /^\d+$/.test(value)) return fixed ?? value;
  const [, notice, n] = value.match(/^(After my notice period of )?(\d+) days?$/) ?? [];
  if (n) return (notice ? after : days)(Number(n));
  const [, day, month, year] = value.match(/^(?:(\d{1,2}) )?([A-Z][a-z]+) (\d{4})$/) ?? [];
  const at = month ? Date.parse(`${day ?? 1} ${month} ${year} UTC`) : NaN;
  return Number.isNaN(at) ? null : new Intl.DateTimeFormat(code === "pt" ? "pt-BR" : code, { ...(day && { day: "numeric" }), month: "long", year: "numeric", timeZone: "UTC" }).format(at);
}

/**
 * @template {{ label: string, type?: string, options?: string[] }} F
 * @param {F} field @param {{ location?: { country?: string, authorized_in?: string[], needs_visa_in?: string[] } } | null | undefined} profile @param {string} [company]
 * @returns {{ field: F, back: <A extends { value?: string | null, note?: string } | null>(answer: A) => A | { suggestion: string, note: string } } | null} Null for a question that is none of these, or in English
 */
export function fromAbroad(field, profile, company) {
  if (field.type === "checkbox") return null;
  const key = plain(field.label);
  const { country, authorized_in, needs_visa_in } = profile?.location ?? {};
  const [can, needed] = [authorized_in ?? [], needs_visa_in ?? []];
  for (const language of LANGUAGES) {
    const kind = /** @type {const} */ (["need", "permit", "start", "notice"]).find((one) => language[one].test(key));
    if (!kind || (/start|notice/.test(kind) && YES_OR_NO.test(key))) continue;
    const places = [...new Set([country, ...can, ...needed])].filter(Boolean).map((place) => /** @type {[string, string[]]} */ ([String(place), called(String(place), language.code)]));
    const named = places.filter(([, names]) => names.some((name) => new RegExp(`\\b${name}\\b`).test(key)));
    const names = places.flatMap(([, all]) => all).sort((a, b) => b.length - a.length);
    if (named.length > 1 || othersIn(key, language.words, [company && plain(company), ...names]).length) continue;
    const there = named[0]?.[0] ?? "the country of this position";
    const units = language.units.filter(([unit]) => unit.test(key)).map(([, unit]) => unit);
    const label = kind === "need" ? `Do you need a visa to work in ${there}?` : kind === "permit" ? `Are you authorized to work in ${there}?`
      : kind === "start" ? "When can you start?" : units.length ? `Notice period in ${units.join(" or ")}` : "What is your notice period?";
    const options = field.options?.map((option) => listed(option, language));
    return {
      field: { ...field, label, ...(options && { options }) },
      back: (answer) => {
        if (!answer?.value) return answer;
        const at = options?.indexOf(answer.value) ?? -1;
        const value = at >= 0 ? field.options?.[at] : said(answer.value, language);
        return value ? { ...answer, value } : { suggestion: answer.value, note: "This is what you told me, in your own words. The form is in another language." };
      },
    };
  }
  return null;
}
