/**
 * Money, read and written in one place. An amount is read only when the words or the currency say what it is.
 * Otherwise there is no figure, because somebody would say a wrong one out loud on a call.
 */

const ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const SPELLED = new RegExp(`\\b(?:(${TENS.join("|")})(?:[ -](${ONES.slice(1, 10).join("|")}))?|(${ONES.join("|")}))(?: point (${ONES.slice(0, 10).join("|")}))?\\b`, "gi");
const at = (/** @type {string[]} */ words, /** @type {string | undefined} */ word) => words.indexOf(word?.toLowerCase() ?? "");
const counted = (/** @type {string} */ words, from = 0, step = 1) => words.split(" ").map((word, n) => /** @type {[string, number]} */ ([word, from + n * step]));
/** The number words of German and French, for what has a thousand in it: an amount can be written out there, and a smaller word is no figure of theirs. */
const GERMAN = new Map([...counted("null ein zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn achtzehn neunzehn"), ...counted("zwanzig dreißig vierzig fünfzig sechzig siebzig achtzig neunzig", 20, 10), ["dreissig", 30], ["hundert", 100]]);
const FRENCH = new Map([...counted("zéro un deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize"), ...counted("vingt trente quarante cinquante soixante septante huitante nonante", 20, 10), ["vingts", 20], ["cent", 100], ["cents", 100]]);
const anyOf = (/** @type {Map<string, number>} */ words) => [...words.keys()].sort((a, b) => b.length - a.length).join("|");
const TAUSEND = new RegExp(`(?<!\\p{L})((?:(?:${anyOf(GERMAN)})(?:und)?){1,5}) ?tausend((?:(?:und)?(?:${anyOf(GERMAN)})){0,5})(?!\\p{L})`, "giu");
const MILLE = new RegExp(`(?<!\\p{L})((?:(?:${anyOf(FRENCH)})(?:[ -]et)?[ -]){1,6})mille((?:[ -](?:et[ -])?(?:${anyOf(FRENCH)})){0,6})(?!-?\\p{L})`, "giu");
/** Under a thousand: "zweihundertfünfzig" is 250 and "quatre-vingt-dix" is 90. @param {string} said @param {Map<string, number>} words */
const small = (said, words) => (said.toLowerCase().match(new RegExp(anyOf(words), "gu")) ?? []).map((word) => words.get(word) ?? 0)
  .reduce((sum, n) => (n === 100 ? Math.max(1, sum) * n : words === FRENCH && n === 20 && sum % 100 === 4 ? sum + 76 : sum + n), 0);
const thousands = (/** @type {Map<string, number>} */ words) => (/** @type {string} */ _, /** @type {string} */ many, /** @type {string} */ rest) => String(small(many, words) * 1000 + small(rest, words));
/** The same text with its number words as figures: "fifty two" is 52, "one point two" is 1.2, and "two and a half thousand" is 2.5 thousand. In German and French only what has a thousand in it: "siebzigtausend" is 70000. @param {string} text */
export const inDigits = (text) => String(text)
  .replace(TAUSEND, thousands(GERMAN)).replace(MILLE, thousands(FRENCH))
  .replace(/\ba hundred\b/gi, "one hundred")
  .replace(SPELLED, (_, ten, one, alone, tenth) => `${ten ? (at(TENS, ten) + 2) * 10 + Math.max(0, at(ONES, one)) : at(ONES, alone)}${tenth ? `.${at(ONES, tenth)}` : ""}`)
  .replace(/\b(\d+) hundred(?: and)?(?: (\d+))?\b/gi, (_, hundreds, rest) => String(hundreds * 100 + Number(rest ?? 0)))
  .replace(/\b(\d+)[ -]and[ -]a[ -]half(?=[ -]?(?:k|thousand|lakhs?|crores?|million|billion)\b)/gi, "$1.5")
  .replace(/\b(\d+)[ -]thousand(?:,? and)?[ -](\d{1,3})\b(?![.,]?\d|[ -]?(?:%|thousand|lakhs?|crores?|million)\b)/gi, (_, thousands, rest) => String(thousands * 1000 + Number(rest)));

/**
 * How each currency is written, what stands between its thousands and before its cents, and what a year's pay lies between.
 * A number outside that, with no word for its time, is a month's pay, a bonus or a slip, never a year's.
 * shortcut: rough bounds for skilled work in 2026, move them when pay there does.
 * @type {Record<string, { names: string, sign?: string, marks?: string, year: [number, number] }>}
 */
const CURRENCY = {
  INR: { names: "₹ inr rs. rs rupees rupee", sign: "₹", year: [3e5, 5e7] },
  EUR: { names: "€ eur euros euro", sign: "€", year: [1e4, 5e5] },
  GBP: { names: "£ gbp pounds pound", sign: "£", year: [15e3, 6e5] },
  USD: { names: "us$ usd", sign: "$", year: [15e3, 12e5] },
  CAD: { names: "ca$ c$ cad", sign: "C$", year: [2e4, 1e6] },
  AUD: { names: "au$ a$ aud", sign: "A$", year: [3e4, 1e6] },
  NZD: { names: "nz$ nzd", sign: "NZ$", year: [3e4, 1e6] },
  SGD: { names: "sg$ s$ sgd", sign: "S$", year: [3e4, 1e6] },
  HKD: { names: "hk$ hkd", sign: "HK$", year: [2e5, 6e6] },
  AED: { names: "aed dirhams dirham dhs dh", year: [1e5, 3e6] },
  SAR: { names: "sar riyals", year: [1e5, 3e6] },
  QAR: { names: "qar", year: [1e5, 3e6] },
  CHF: { names: "chf", marks: "’.", year: [4e4, 8e5] },
  SEK: { names: "sek", marks: "\u00a0,", year: [25e4, 5e6] },
  NOK: { names: "nok", marks: "\u00a0,", year: [25e4, 5e6] },
  DKK: { names: "dkk", marks: ".,", year: [25e4, 5e6] },
  PLN: { names: "zł pln", marks: "\u00a0,", year: [5e4, 15e5] },
  CZK: { names: "kč czk", marks: "\u00a0,", year: [35e4, 8e6] },
  ILS: { names: "₪ ils nis", sign: "₪", year: [12e4, 3e6] },
  ZAR: { names: "zar", year: [2e5, 6e6] },
  JPY: { names: "¥ jpy yen 円", sign: "¥", year: [2e6, 1e8] },
  BRL: { names: "r$ brl reais", sign: "R$ ", marks: ".,", year: [4e4, 2e6] },
  KES: { names: "kes kshs ksh", year: [5e5, 3e7] },
  NGN: { names: "₦ ngn naira", sign: "₦", year: [15e5, 2e8] },
  GHS: { names: "gh₵ ghs cedis", year: [3e4, 3e6] },
  EGP: { names: "egp", year: [12e4, 15e6] },
  MAD: { names: "mad", year: [6e4, 3e6] },
  RWF: { names: "rwf", year: [3e6, 2e8] },
  UGX: { names: "ugx", year: [12e6, 1e9] },
  TZS: { names: "tzs", year: [9e6, 8e8] },
  ETB: { names: "etb birr", year: [15e4, 1e7] },
  PKR: { names: "pkr", year: [6e5, 6e7] },
  BDT: { names: "৳ bdt taka", sign: "৳", year: [25e4, 2e7] },
  LKR: { names: "lkr", year: [7e5, 6e7] },
  NPR: { names: "npr", year: [25e4, 2e7] },
  // PHP is a language and "try" a word, so only their signs are read here. An answer from there without one still counts.
  PHP: { names: "₱", sign: "₱", year: [2e5, 12e6] },
  TRY: { names: "₺ tl", sign: "₺", marks: ".,", year: [4e5, 3e7] },
  IDR: { names: "idr rp", sign: "Rp ", marks: ".,", year: [5e7, 5e9] },
  VND: { names: "₫ vnd", marks: ".,", year: [1e8, 6e9] },
  MYR: { names: "myr rm", sign: "RM ", year: [3e4, 1e6] },
  THB: { names: "฿ thb baht", sign: "฿", year: [2e5, 1e7] },
  KRW: { names: "₩ krw 원", sign: "₩", year: [25e6, 1e9] },
  CNY: { names: "cny rmb yuan 人民币", year: [8e4, 5e6] },
  TWD: { names: "nt$ twd", sign: "NT$", year: [5e5, 2e7] },
  MXN: { names: "mx$ mxn", sign: "MX$", year: [15e4, 8e6] },
  COP: { names: "cop", marks: ".,", year: [24e6, 2e9] },
  CLP: { names: "clp", marks: ".,", year: [8e6, 3e8] },
  ARS: { names: "ars", marks: ".,", year: [8e6, 1e9] },
  PEN: { names: "s/. pen soles", sign: "S/. ", year: [3e4, 15e5] },
  RON: { names: "ron lei", marks: ".,", year: [5e4, 2e6] },
  HUF: { names: "huf", marks: "\u00a0,", year: [4e6, 15e7] },
  UAH: { names: "₴ uah", sign: "₴", marks: "\u00a0,", year: [3e5, 2e7] },
  RSD: { names: "rsd", marks: ".,", year: [1e6, 5e7] },
  KWD: { names: "kwd", year: [5e3, 2e5] },
  BHD: { names: "bhd", year: [5e3, 2e5] },
  OMR: { names: "omr", year: [5e3, 2e5] },
  ISK: { names: "isk", marks: ".,", year: [4e6, 6e7] },
  GEL: { names: "₾ gel lari", sign: "₾", year: [2e4, 1e6] },
  KZT: { names: "₸ kzt tenge", sign: "₸", marks: "\u00a0,", year: [35e5, 2e8] },
  // CRC is also a checksum and "JD" a job description, so only the colón's sign and the dinar's code are read.
  CRC: { names: "₡ colones", sign: "₡", marks: ".,", year: [4e6, 2e8] },
  JOD: { names: "jod", year: [5e3, 3e5] },
};
/** The country in front of a word that more than one of them uses: "30,000 US dollars". @type {[string, string, string][]} */
const SPOKEN = [
  ["USD", "us|u.s.|american", "dollar|dollars"], ["CAD", "canadian", "dollar|dollars"], ["AUD", "australian", "dollar|dollars"], ["NZD", "nz|new zealand", "dollar|dollars"],
  ["SGD", "singapore", "dollar|dollars"], ["HKD", "hong kong", "dollar|dollars"], ["TWD", "taiwan", "dollar|dollars"], ["GBP", "british", "pound|pounds"], ["CHF", "swiss", "franc|francs"],
  ["INR", "indian", "rupee|rupees"], ["PKR", "pakistani", "rupee|rupees"], ["LKR", "sri lankan", "rupee|rupees"], ["NPR", "nepali|nepalese", "rupee|rupees"], ["JPY", "japanese", "yen"],
  ["SEK", "swedish", "krona|kronor"], ["NOK", "norwegian", "krone|kroner"], ["DKK", "danish", "krone|kroner"], ["ISK", "icelandic", "krona|kronur"], ["PLN", "polish", "zloty|zlotys|złoty"],
  ["MXN", "mexican", "peso|pesos"], ["COP", "colombian", "peso|pesos"], ["CLP", "chilean", "peso|pesos"], ["ARS", "argentine", "peso|pesos"], ["PHP", "philippine", "peso|pesos"], ["ZAR", "south african", "rand"],
];
const BY_NAME = new Map([
  ...Object.entries(CURRENCY).flatMap(([code, { names }]) => names.split(" ").map((name) => /** @type {[string, string]} */ ([name, code]))),
  ...SPOKEN.flatMap(([code, countries, names]) => countries.split("|").flatMap((country) => names.split("|").map((name) => /** @type {[string, string]} */ ([`${country} ${name}`, code])))),
]);
// "$" and "kr" are money of more than one country, so the place says which.
const DOLLARS = ["USD", "CAD", "AUD", "NZD", "SGD", "HKD"];
const LED = new RegExp(`(?<![a-z])(${DOLLARS.join("|")})\\s?$`, "i");
const KRONER = ["SEK", "NOK", "DKK", "ISK"];
const PESOS = ["MXN", "COP", "CLP", "ARS", "PHP"];
// Rupees and lakhs are India's unless the place says another.
const RUPEES = ["INR", "PKR", "LKR", "NPR"];
const LAKHS = [...RUPEES, "BDT"];
const lakhsIn = (/** @type {string | null} */ home) => (home && LAKHS.includes(home) ? home : "INR");

const EURO = /^(?:austria|belgium|bulgaria|croatia|cyprus|estonia|finland|france|germany|greece|ireland|italy|latvia|lithuania|luxembourg|malta|(?:the )?netherlands|portugal|slovakia|slovenia|spain)$/i;
const HOME = /** @type {Record<string, string>} */ ({ india: "INR", "united kingdom": "GBP", uk: "GBP", "united states": "USD", usa: "USD", canada: "CAD", australia: "AUD", "new zealand": "NZD", singapore: "SGD", "hong kong": "HKD", "united arab emirates": "AED", uae: "AED", "saudi arabia": "SAR", qatar: "QAR", switzerland: "CHF", sweden: "SEK", norway: "NOK", denmark: "DKK", poland: "PLN", "czech republic": "CZK", czechia: "CZK", israel: "ILS", "south africa": "ZAR", japan: "JPY", brazil: "BRL", kenya: "KES", nigeria: "NGN", ghana: "GHS", egypt: "EGP", morocco: "MAD", rwanda: "RWF", uganda: "UGX", tanzania: "TZS", ethiopia: "ETB", pakistan: "PKR", bangladesh: "BDT", "sri lanka": "LKR", nepal: "NPR", philippines: "PHP", "the philippines": "PHP", turkey: "TRY", "türkiye": "TRY", indonesia: "IDR", vietnam: "VND", malaysia: "MYR", thailand: "THB", "south korea": "KRW", korea: "KRW", china: "CNY", taiwan: "TWD", mexico: "MXN", colombia: "COP", chile: "CLP", argentina: "ARS", peru: "PEN", romania: "RON", hungary: "HUF", ukraine: "UAH", serbia: "RSD", kuwait: "KWD", bahrain: "BHD", oman: "OMR", iceland: "ISK", georgia: "GEL", kazakhstan: "KZT", "costa rica": "CRC", jordan: "JOD" });
/** What people are paid in there, or null when I do not know. @param {string} country */
export const moneyOf = (country) => (EURO.test(country.trim()) ? "EUR" : HOME[country.trim().toLowerCase()] ?? null);
/** @param {string} country */
export const homeCurrency = (country) => moneyOf(country) ?? "USD";
// "Atlanta, Georgia" is in the United States, so beside a city that name says nothing.
const withoutState = (/** @type {string[]} */ parts) => (parts.length > 1 ? parts.filter((part) => !/^\s*georgia\s*$/i.test(part)) : parts);
/** The same for a place as a post writes it: "Porto, Portugal (hybrid)". @param {string | null | undefined} place */
export const moneyAt = (place) => withoutState(String(place ?? "").split(/[,;/|()]|\s-\s/)).map(moneyOf).findLast(Boolean) ?? null;

// Not \p{L}: with /i that takes seconds to compile, and these are the letters pay is written in.
const LETTER = "[a-zà-öø-ɏ]";
const alone = (/** @type {string} */ name) => `${/^[a-z]/i.test(name) ? `(?<!${LETTER})` : ""}${name.replace(/[$.]/g, "\\$&").replaceAll(" ", "[\\s-]")}${/[a-zà-öø-ɏ]$/i.test(name) ? `(?!${LETTER})` : ""}`;
const SIGN = [...[...BY_NAME.keys()].sort((a, b) => b.length - a.length).map(alone), "\\$", `(?<!${LETTER})(?:dollars?|kr|pesos?)(?!${LETTER})`, `(?<!${LETTER})R(?=\\s?(?:\\d{1,3}[ ,.\\u00a0]\\d{3}|\\d{4}|\\d[\\d.,]*\\s?[km]))`, `(?<!${LETTER})N(?=\\d{1,3}(?:[,.]\\d{3}|[\\d.,]*[km](?!${LETTER})))`].join("|");
const NUMBER = "\\d{1,3}(?:[ \\u00a0\\u202f\\u2009'’]\\d{3})+(?:[.,]\\d{1,2})?(?!\\d)|\\d(?:[\\d.,]*\\d)?";
const UNIT = "k|thousand|tsd\\.?|tausend|tusen|duizend|mila|teur|tys\\.?|[万萬만億亿억]|t(?=\\s?€)|mil(?:le)?|lp[am]|l(?:akhs?|acs?)?|cr(?:ores?)?|m(?:n|io|ln|illions?)?|b(?:n|illions?)?";
const AMOUNT = new RegExp(`(?:(${SIGN})\\s?|(?<!${LETTER}|[\\d.,]))(${NUMBER})(?:,-|/-|\\+(?=\\s?(?:${UNIT})(?!${LETTER})))*\\s?(?:(${UNIT})(?!${LETTER}|\\d))?(?:\\s?(${SIGN})(?!\\s?\\d))?`, "gi");
const ANY_SIGN = new RegExp(SIGN, "gi");
// Letters that are also a word, a road or a job: "OMR, Chennai", "pen testing", "mad about code". They name a currency only beside an amount.
const ALSO_A_WORD = /^(?:omr|pen|mad|cop|ron|lei|ars|sar|nis|dh|rm|rp|clp|try|real|taka|naira|sol|gel|tl)$/i;
const TIMES = /** @type {Record<string, number>} */ ({ k: 1e3, t: 1e3, d: 1e3, l: 1e5, c: 1e7, m: 1e6, b: 1e9, 万: 1e4, 萬: 1e4, 만: 1e4, 億: 1e8, 亿: 1e8, 억: 1e8 });

/** "28.000", "28 000", "28'000" and "28,000" are all twenty eight thousand. "1.2" is not, nor is "1.125" beside a unit. NaN for a shape nobody writes. @param {string} said @param {boolean} unit */
function plainNumber(said, unit) {
  const n = said.replace(/[ \u00a0\u202f\u2009'’]/g, "");
  if (/^\d+$/.test(n)) return Number(n);
  if (unit && /^\d+[.,]\d+$/.test(n)) return /^\d+,\d{3}$/.test(n) ? Number(n.replace(",", "")) : Number(n.replace(",", "."));
  const [, whole, part = ""] = /** @type {RegExpMatchArray} */ (n.match(/^(.*?)(?:[.,](\d{1,2}))?$/));
  // Groups of three, or India's: twos, then three at the end.
  if (/^\d{1,3}(?:([.,])\d{3})(?:\1\d{3})*$/.test(whole) || /^\d{1,2}(?:,\d\d)+,\d{3}$/.test(whole) || /^\d+$/.test(whole)) return Number(`${whole.replace(/[.,]/g, "")}.${part || 0}`);
  return NaN;
}

const PER = /** @type {[string, string][]} */ ([
  ["year", "per annum|annum|p\\.?\\s?a\\.?|annual(?:ly|i[sz]ed)?|year(?:ly)?|yr|jahr(?:es[a-zà-öø-ɏ]*)?|jährlich|(?:par |/\\s?)an|annuel(?:le)?s?|anual(?:es)?|año|ano|annu[oia]|ral|rocznie|jaar(?:lijks)?|år|年収|年俸|年薪|연봉"],
  ["month", "month(?:ly)?|mn?ths?|mo|(?:per |p?/\\s?)m(?:on)?(?![-/²\\d])|mtl\\.|p\\.\\s?m\\.?|pm|pcm|monat(?:lich|s[a-zà-öø-ɏ]*)?|mois|mensuel(?:le)?s?|mes|mês|mensual(?:es)?|mensa(?:l|is)|mese|mensil[ei]|miesięcznie|mies|maand|mån(?:ad(?:en)?|ed(?:en|lig|slønn)?)?|pr md|月給|月収|月薪|월급"],
  ["fortnight", "bi-?weekly|fortnight(?:ly)?|every (?:two|2|other) weeks?"],
  ["half", "semi-?monthly|twice (?:a|per) month"],
  ["week", "week(?:ly)?|wk"],
  ["day", "day|daily|diem|pd|jour|tag(?:essatz)?|tjm|día|dia"],
  ["hour", "hour(?:ly)?|hr|h|ph|stunde|heure|hora|godz|時給|시급"],
]);
/** What each is worth in a year. Hours and days are what one full job holds. */
const IN_A_YEAR = /** @type {Record<string, number>} */ ({ year: 1, month: 12, half: 24, fortnight: 26, week: 52, day: 260, hour: 2080 });
const PERIOD = new RegExp(`(?<!${LETTER})(?:${PER.map(([name, words]) => `(?<${name}>${words})`).join("|")})(?!${LETTER})(?!\\s*(?:bonus|leave|review|raise|increment|appraisal|allowance|performance|variable|holiday|hike|budget|stipend|payroll|off|one))`, "i");
/** Each can be read in one way only. With a stroke in here too, or half a word, a row of thirty of them after a pay was tried in every way there is, and that never ended. */
const FILLER = `(?:gross|brut[a-zà-öø-ɏ]*(?![a-zà-öø-ɏ])|before tax|tax[- ]free|fixed|base|basic|ctc|salary|per|a|an)`;
const NEXT_IS_PERIOD = new RegExp(`^[\\s,;(\\[/–-]*(?:${FILLER}[\\s,/]*)*(?=${PERIOD.source.replace(/\?<\w+>/g, "?:")})`, "i");
const BEFORE_IS_PERIOD = new RegExp(`(?:${PERIOD.source.replace(/\?<\w+>/g, "?:")})[\\s)\\]:]*(?:\\(?(?:${SIGN})\\)?)?[\\s:)–-]*$`, "i");
const MONTHS = new RegExp(`(?<!${LETTER})(?:${PER[1][1]})(?!${LETTER})`, "i");

const NETTO = /(?<![a-zà-öø-ɏ.])(?:nett?[oaei]?s?|in[- ]?hand|take[- ]?home|(?:after|post)[- ]?tax(?:es)?|l[ií]quid[oa]s?|na rękę|手取り)(?![a-zà-öø-ɏ])/i;
/** "60,000 € p.a. net": the stop in "p.a." ends no sentence. */
const NET_AFTER = new RegExp(`^[\\s,(]*(?:p\\.\\s?[am]\\.[\\s,(]*)?${NETTO.source}`, "i");
const LABELS = /** @type {[string, RegExp][]} */ ([
  ["other", /(?<![a-zà-öø-ɏ])(?:variable|bonus(?:es)?|incentives?|sign[- ]?(?:on|ing)|joining|relocation|equity|stock|esops?|options|rsus?|shares|grants?|budget|allowance|stipend|fees?|fund(?:s|ing|ed)?|rais(?:e|ed|ing)|seed|revenue|arr|turnover|spending|bills?|costs?(?![ -]to[ -](?:the[ -])?company)|sav(?:e|es|ed|ing)|valu(?:ation|ed)|insur(?:ance|ed)|cover(?:ed|age)?|gratuity|provident|pf|epf|pension|learning|training|wellness|gym|meals?|lunch|vouchers?|benefits|referral|commission|savings|transactions?|processed|prize|penalty|deposit|equipment|internet|phone|laptop|books?|conferences?|bond|liquidated|budgets?|spend)(?![a-zà-öø-ɏ])/i],
  ["fixed", /(?<![a-zà-öø-ɏ])(?:fixed|base|basic|grundgehalt|fix[eoa]?|fijo)(?![a-zà-öø-ɏ])/i],
  ["total", /(?<![a-zà-öø-ɏ])(?:ctc|total|ote|on[- ]target|package|all[- ]in(?:clusive)?|overall|cost to company|tc)(?![a-zà-öø-ɏ])/i],
]);
const CUT = /[;()[\]\n|•+&]|,(?!\d)|(?<!\bmtl)[.!?](?=\s|$)|\s\/\s|(?<![a-zà-öø-ɏ])(?:plus|and|(?:in|ex)cluding|(?:in|ex)cl\.?|(?:in|ex)clusive|of which|with)(?![a-zà-öø-ɏ])/gi;
const TO = `(?:[-–—−~〜～]|to|till?|until|bis|à|a|al|até|hasta|do|tot|or)`;
const RANGE = new RegExp(`^\\s*(?:(?:gross|brut[a-zà-öø-ɏ]*|p\\.?a\\.?|(?:per |a |an |/\\s?)(?:annum|year|yr|month|mo|hour|hr|day))\\s*)?${TO}\\s*(?:up to\\s*)?$`, "i");
const PAIR = /(?<![a-zà-öø-ɏ])(?:between|entre|zwischen|tra|fra|tussen)\s*$/i;

const SEVERAL = "(?:\\d+(?:[.,]\\d+)?|one|two|three|four|five|six|seven|once|twice)";
const NOT_AFTER_MONEY = "(?<![₹€£¥$\\d.,]\\s?)";
const PAYMENTS = "payments?|instal+ments?|pagas|pagamentos|pagos|salaries|salários|mensilit[àa]|mensualit[ée]s|mensualidades|monatsgeh[aä]lter[n]?|gehälter[n]?|vencimentos|subsídios";
/** Numbers that are never pay: counts, times, shares, levels and dates. Each group that holds how many payments a year has is named `n`. */
const COUNTS = [
  new RegExp(`(?:(?:in|over|across|on|x|×|\\*|em|en|su|sur|auf)\\s*)?(?<![\\d.,])(?<n>1[2-6](?:[.,]\\d)?)\\s*(?:x|×|equal|monthly|\\s)*(?:${PAYMENTS})(?!${LETTER})`, "gi"),
  /(?:(?:(?<![a-zà-öø-ɏ])(?:in|over|across|em|en|su|sur)\s+|[x×*]\s?)(?<n>1[2-6])\s*(?:months?|mn?ths?|mois|meses|mesi|monaten?)(?![a-zà-öø-ɏ])|[x×*]\s?(?<n3>1[2-6])(?![a-zà-öø-ɏ\d.,%]))|(?<![\d.,])(?<n2>1[2-6])\s?[x×](?![a-zà-öø-ɏ\d])/gi,
  /(?<![\d.,])(?:12(?:th)?\s*,\s*)?(?<n>1[34])(?:th|\.ª|\.|er|e|ème|ª|º|a)(?:\s*(?:and|und|et|e|y|&|,|\/|-|\+)\s*(?<n2>14)(?:th|\.ª|\.|e|ème|ª|º|a)?)?[\s-]*(?:months?|monatsgeh[a-zà-öø-ɏ]*|monatslohn|mois|mês|mes|mensilit[a-zà-öø-ɏ]*|salar[a-zà-öø-ɏ]*|pay)(?![a-zà-öø-ɏ])/gi,
  /(?<![a-zà-öø-ɏ])(?<n13>thirteenth)(?:\s*and\s*(?<n14>fourteenth))?\s+months?(?![a-zà-öø-ɏ])/gi,
  /(?<![a-zà-öø-ɏ])(?<paid>paid|payable|credited|disbursed|processed|reviewed|payouts?|payroll|billed)\s+(?:out\s+)?(?:bi-?)?(?:monthly|weekly|fortnightly|quarterly|every (?:month|week|(?:two|2|other) weeks?)|each month)(?![a-zà-öø-ɏ])/gi,
  /(?:\b(?:pre|post|after)[- ]tax )?(?<!\d)40[13]\s?\(?[kb]\)?(?![a-zà-öø-ɏ])/gi,
  /(?<![\d.,])[\d.,]+(?:\s*(?:[-–—]|to)\s*[\d.,]+)?\s*(?:%|per ?cent|percent|prozent|pct)/gi,
  /\b\d{4}-\d\d-\d\d\b|\b\d{1,2}[./]\d{1,2}[./](?:\d{4}|\d\d)\b(?![.,]\d)|\b\d{1,2}:\d\d\b(?:\s?[ap]m)?|\b\d{1,2}\s?[ap]m\b|\b\d+\/\d+\b/gi,
  new RegExp(`(?<!${LETTER})(?:sde|swe|level|grade|band|tier|step|stage|class|phase|round|series|page|section|group|fy|q)[\\s#-]*\\d+(?:\\s*[-–/]\\s*\\d+)?`, "gi"),
  new RegExp(`${NOT_AFTER_MONEY}(?<!${LETTER})(?<!\\bevery (?=(?:two|2) weeks))${SEVERAL}\\+?(?:\\s*(?:[-–—]|to|or)\\s*${SEVERAL}\\+?)?[\\s-]*(?:(?:half|full|working|business|calendar)[\\s-]*)?(?:days?|hours?|hrs?|h|weeks?|months?|mn?ths?|years?|yrs?|times?|tagen?|stunden|wochen|monaten?|jahren?|jours|heures|semaines|mois|ans|días|dias|horas|semanas|meses|años|anos|giorni|ore|mesi|anni|dni|dagen|uur|weken)?(?<=[a-zà-öø-ɏ])(?!${LETTER})(?:\\s*(?:a|an|per|/|each|in the|every|pro|par|por|al|alla)\\s*(?:week|month|day|year|woche|monat|semaine|semana|settimana|mois|mes)(?!${LETTER}))?`, "gi"),
];

/** The text with those numbers struck out, so every place in it stays the same, and how many payments make a year when it says so. @param {string} text */
function withoutCounts(text) {
  let payments = 0;
  let monthly = false;
  const strike = (/** @type {string} */ found, /** @type {any[]} */ ...rest) => {
    const groups = typeof rest.at(-1) === "object" ? rest.at(-1) : {};
    const n = Number((groups.n2 ?? groups.n3 ?? groups.n)?.replace(",", ".") ?? (groups.n14 ? 14 : groups.n13 ? 13 : 0));
    if (n) payments = Math.max(payments, n);
    if (/^(?:paid|payable|credited)/i.test(groups.paid ?? "") && /month/i.test(found)) monthly = true;
    return found.replace(/[^\n]/g, "·");
  };
  return { text: COUNTS.reduce((left, count) => left.replace(count, strike), text), payments: payments || null, monthly };
}

/** @param {string | undefined} name @param {string | null} home */
function codeOf(name, home) {
  if (!name) return null;
  if (/^(?:rs\.?|rupees?)$/i.test(name) && home && RUPEES.includes(home)) return home;
  const known = BY_NAME.get(name.toLowerCase().replace(/[\s-]/g, " "));
  if (known) return known;
  if (/^pesos?$/i.test(name)) return home && PESOS.includes(home) ? home : null;
  if (/^r$/i.test(name)) return home === "ZAR" ? home : null; // "R60 000" is rand, and "R2" can be anything
  if (/^n$/i.test(name)) return "NGN"; // "N500,000", because hardly a keyboard has ₦
  if (/^kr$/i.test(name)) return home && KRONER.includes(home) ? home : null;
  // In a country with a dollar of its own, "$" is that one. In one with a peso, it could be either.
  return home && DOLLARS.includes(home) ? home : "USD";
}

/** Every currency a text names. @param {string} text @param {string | null} home */
const namedIn = (text, home) => new Set([...text.matchAll(ANY_SIGN)].filter(({ 0: name, index }) => !ALSO_A_WORD.test(name) || /\d[\s\u00a0]?$/.test(text.slice(0, index)) || /^[\s\u00a0]?\d/.test(text.slice(index + name.length))).map(([name]) => codeOf(name, home)).concat(/lakh|(?<![a-zà-öø-ɏ])lacs?(?![a-zà-öø-ɏ])|crore|(?<![a-zà-öø-ɏ])lp[am](?![a-zà-öø-ɏ])|\d\s?lp[am](?![a-zà-öø-ɏ])/i.test(text) ? lakhsIn(home) : []).filter(Boolean));
/** The one currency a text names, or null. "CTC" is how India says it. @param {string} text @param {string | null} [home] */
/** "Salary (in EUR or GBP)" names more than one, and this says whether theirs is none of them. */
export const namesOthers = (text, home, currency) => { const all = namedIn(text, home); return all.size > 1 && !all.has(currency); };
export const currencyIn = (text, home = null) => { const all = [...namedIn(text, home)]; return all.length === 1 ? /** @type {string} */ (all[0]) : !all.length && !home && /(?<![a-zà-öø-ɏ])ctc(?![a-zà-öø-ɏ])/i.test(text) ? "INR" : null; };

/**
 * @typedef {{ at: number, said: string, low: number, high: number, unit: string, currency: string | null, wrong: boolean, open: boolean, sign: boolean, bare: boolean, could: number[] }} Mention
 * `low` and `high` are as said, with the unit in them, and NaN when the shape makes no sense. `could`: every amount it might
 * mean, a month's pay as a year's and a bare 42 as thousands or lakhs too, for the checks that keep a figure private.
 */

/** Does a text name an amount of money, and not only days and counts? @param {string} text */
export const namesPay = (text) => moneyIn(text).some(({ bare }) => !bare);
/** Whether a message is the offer itself: a letter often lists its amounts in a table, with the currency once or not at all. @param {string} text */
export const holdsOffer = (text) => namesPay(text) || (text.match(/\b\d{1,3}(?:,\d{2,3})+\b/g)?.length ?? 0) > 2;
/** What says that the letter is there all the same: attached, or on a page where it is signed. In the languages I write. */
const WITH_LETTER = /\battach(?:ed|ment)|\benclosed\b|\bportal\b|docusign|adobe ?(?:acrobat )?sign|pandadoc|dropbox ?sign|\banbei\b|\banhang\b|beigef[üu]gt|\bci-joint|pi[èe]ces? jointe|\badjunt|\banexo|\ballegat[oaie]\b|\bbijlage|bijgevoegd/i;
/** Whether an email about an offer only says that it is coming, so there is nothing to paste yet. @param {string | undefined} text */
export const onlyPromises = (text) => Boolean(text) && !holdsOffer(text) && !WITH_LETTER.test(text);

const STILL = "The offer before this message. It still holds, except for what the message changes:";
/** The parts of an offer that a message changed: the message, and under it the offer it is about. @param {string} text */
export const partsOf = (text) => text.split(STILL).map((part) => part.trim());
/**
 * What to read when a company answers an offer. A message that is much shorter than the letter, or has far fewer amounts in it, names only what changes, and read alone it would seem to take all the rest away.
 * @param {string} message @param {string | undefined} offer
 */
export function asChanged(message, offer) {
  const letter = offer ? partsOf(offer).at(-1) ?? "" : "";
  const amounts = (/** @type {string} */ text) => moneyIn(text).filter(({ low, bare }) => !bare || low >= 10_000).length;
  return message.length < letter.length * 0.6 || amounts(message) < amounts(letter) / 2 ? `${message.trim()}\n\n${STILL}\n\n${offer?.trim()}` : message;
}

/** Whether a message that came after an offer is a new version of it: a whole letter, or a few words with a figure that the offer does not have. @param {string} message @param {string} [offer] */
export const isNewVersion = (message, offer = "") => holdsOffer(message) && (asChanged(message, offer) === message || moneyIn(message).some(({ low, bare }) => !bare && !moneyIn(offer).some((known) => known.low === low || known.high === low)));

/** Every amount in a text that is not a count, with where it stands. @param {string} text @param {string | null} [home] the currency of the place it is about */
export function moneyIn(text, home = null) {
  const all = String(text);
  return mentionsIn(all, withoutCounts(all).text, home);
}

/** @param {string} all @param {string} quiet the same text without its counts @param {string | null} home @returns {Mention[]} */
function mentionsIn(all, quiet, home) {
  const single = [...quiet.matchAll(AMOUNT)].map((match) => {
    const [whole, before, number, word = "", after] = match;
    const unit = word.toLowerCase();
    // "CAD $125,000" says the country first.
    const led = before === "$" && !after ? quiet.slice(0, match.index).match(LED)?.[1] : undefined;
    const [one, other] = [codeOf(before, home), codeOf(after ?? led, home)];
    const lakhs = /^(?:l|c)/.test(unit);
    // "$145,000 CAD" is Canadian. Two that differ in any other way make no sense, and neither do lakhs of euros.
    const currency = other && (before === "$" || !one) ? other : one ?? (lakhs ? lakhsIn(home) : unit === "teur" ? "EUR" : null);
    const n = plainNumber(number, Boolean(unit));
    // "30 mil euros" is thirty thousand, and "$1.2 mil" is a million: the word alone does not say.
    const odd = (one && other && one !== other && before !== "$") || (lakhs && (!LAKHS.includes(currency ?? "") || /^\d+,\d{1,2}$/.test(number))) || (/^mil(?:le)?$/.test(unit) && currency !== "EUR" && currency !== "BRL");
    return { at: match.index, end: match.index + whole.trimEnd().length, n, unit, times: /^mil/.test(unit) && !/^milli/.test(unit) ? 1e3 : TIMES[unit[0]] ?? 0, currency, wrong: Boolean(odd), open: /\+/.test(whole + (quiet[match.index + whole.trimEnd().length] ?? "")), sign: Boolean(before ?? after), plain: before === "$" && !other };
  });
  /** @type {Mention[]} */
  const mentions = [];
  for (let i = 0; i < single.length; i += 1) {
    let first = single[i];
    let last = first;
    let next = single[i + 1];
    const between = () => (next ? quiet.slice(last.end, next.at) : "");
    // "1 crore 20 lakh" is one amount.
    const whole = (/** @type {typeof first} */ one) => { if (one.times === 1e7 && next?.times === 1e5 && next.n < 100 && /^\s*$/.test(between())) { const both = { ...one, end: next.end, n: one.n + next.n / 100 }; i += 1; next = single[i + 1]; return both; } return one; };
    first = whole(first);
    last = first;
    let high = null;
    if (next && (RANGE.test(between()) || (/^\s*(?:and|et|y|e|und|en)\s*$/i.test(between()) && PAIR.test(quiet.slice(Math.max(0, first.at - 12), first.at))))) {
      const second = next;
      // The unit is said once: "55 to 70 lakh", "$120-150k".
      const [a, b] = [first.times || (first.n <= second.n && second.times) || 0, second.times || (second.n < 1000 && first.n <= second.n && first.times) || 0];
      const [low, top] = [first.n * (a || 1), second.n * (b || 1)];
      // "$125,320 - $142,783 CAD": the country is said once too, and a "$" with nothing beside it takes it.
      const [from, to] = [[first, second], [second, first]].map(([one, other]) => (one.plain && !other.plain && DOLLARS.includes(other.currency ?? "") ? other.currency : one.currency));
      if (!(low > top) && !(from && to && from !== to)) {
        i += 1;
        next = single[i + 1];
        const ended = whole(second);
        first = { ...first, currency: from, times: a, unit: first.unit || (a ? second.unit : "") };
        high = { ...ended, currency: to, times: b, unit: second.unit || (b ? first.unit : "") };
        last = high;
      }
    }
    const parts = high ? [first, high] : [first];
    const currency = parts.map((part) => part.currency).find(Boolean) ?? null;
    const unit = first.unit || last.unit;
    const near = all.slice(Math.max(0, first.at - 40), first.at) + all.slice(last.end, last.end + 40);
    const monthly = /^lpm$/.test(unit) || MONTHS.test(near);
    const could = parts.flatMap(({ n, times }) => (times ? [n * times] : n < 1000 ? [n, n * 1e5, n * 1e3, ...(n < 10 ? [n * 1e7] : [])] : [n])).filter((n) => n > 0).flatMap((n) => (monthly ? [n, n * 12, n * 13, n * 14] : [n])).map(Math.round);
    mentions.push({ at: first.at, said: all.slice(first.at, last.end), low: first.n * (first.times || 1), high: last.n * (last.times || 1), unit, currency, wrong: parts.some((part) => part.wrong || Number.isNaN(part.n)), open: !high && first.open, sign: parts.some((part) => part.sign), bare: !unit && !parts.some((part) => part.sign), could });
  }
  return mentions;
}

const FOLLOWS = /^\s*(?:$|[^a-zà-öø-ɏ\s]|(?:to|or|and|plus|per|a|an|in|for|with|before|as|all|total|gross|net|brut[a-zà-öø-ɏ]*|fixed|base|ctc|annual[a-zà-öø-ɏ]*|year[a-zà-öø-ɏ]*|month[a-zà-öø-ɏ]*|p\.?\s?a|depending|based|subject|negotiable|doe|min(?:imum)?|max(?:imum)?|(?:in|ex)cl(?:uding|usive)?|offered|only|onwards|budget|pay|salary|package)(?![a-zà-öø-ɏ]))/i;
const PAY_WORDS = /(?<![a-zà-öø-ɏ])(?:pay|paid|salary|salaries|ctc|compensation|remuneration|package|fixed|base|offer(?:ing)?|gehalt|salaire|salario|salário|wage|rate)(?![a-zà-öø-ɏ])/i;
const FROM = /(?<![a-zà-öø-ɏ])(?:from|starting(?: at| from)?|starts at|minimum|mind?\.?|at least|ab|mindestens|mindest(?:gehalt|entgelt|lohn)|à partir de|desde|a partir de)\W*$/i;
const OR_MORE = /^\W*(?:(?:fixed|base|(?:a|per) (?:year|annum|month)|p\.?a)\W*)*(?:or (?:more|above)|and (?:up|above|more)|upwards?|onwards|min(?:imum)?|以上)(?![a-zà-öø-ɏ])/i;

/** Words of a post for work that is paid by the day. "Permanent contract" is not one. */
const BY_DAY = /(?<![a-zà-öø-ɏ])(?:(?<!(?:permanent|employment|unlimited|smart)[ -])contract(?:or|ors|ing)?|freelanc[a-z]*|freiberuf[a-z]*|(?:a|per) (?:day|diem)|day[- ]rate|daily|tagess[aä]tz[a-z]*|tjm)(?![a-zà-öø-ɏ])/i;
/** Whether a post can give its pay for a day. @param {string} post */
export const paysByDay = (post) => BY_DAY.test(post);

/**
 * The pay a text states. `low` and `high` are for a year; `said` holds the same two as they were said, for the time in `per`.
 * Null when it names no pay at all. `low` is null when it names some and I cannot be sure what it comes to in a year.
 * `most`: the highest that it can mean, for a job that may still pay enough.
 * @typedef {{ low: number, high: number, currency: string, per: string, said: [number, number], most: number, covers: "fixed" | "total" | "unclear", open: boolean, words: string, rest: string }} Pay
 * @typedef {{ low: null, high: null, currency: string | null, most: number, covers: "unclear" }} Unsure
 * @param {string} text
 * @param {{ home?: string | null, own?: boolean, prefer?: "fixed" | "total", day?: boolean }} [how] `day`: the post around it `paysByDay`. `home`: the currency of the place it is about. `own`: they typed it as an answer about a year's pay, so a bare 95 is 95 thousand
 * @returns {Pay | Unsure | null}
 */
export function readPay(text, { home = null, own = false, prefer = "fixed", day = false } = {}) {
  // The dots of "kr." and "pr." end no sentence.
  const all = String(text ?? "").replace(new RegExp(`(?<!${LETTER})(kr|pr)\\.(?=\\s?[a-z\\d])`, "gi"), "$1");
  const { text: quiet, payments, monthly } = withoutCounts(all);
  let mentions = mentionsIn(all, quiet, home);
  if (!mentions.length) return inDigits(all) === all ? null : readPay(inDigits(all), { home, own, prefer, day });
  const byDay = !own && (day || paysByDay(all));
  const only = currencyIn(quiet, home);
  const several = namedIn(quiet, home).size > 1;
  // Beside an amount with a sign or a unit, a bare number is something else.
  if (mentions.some((one) => !one.bare)) mentions = mentions.filter((one) => !one.bare);
  const cuts = [...quiet.matchAll(CUT)].map((match) => ({ from: match.index, to: match.index + match[0].length }));

  const read = mentions.flatMap((one, i) => {
    const end = one.at + one.said.length;
    const [last, next] = [mentions[i - 1], mentions[i + 1]];
    const from = Math.max(0, ...cuts.filter((cut) => cut.to <= one.at).map((cut) => cut.to), last ? last.at + last.said.length : 0);
    const to = Math.min(quiet.length, ...cuts.filter((cut) => cut.from >= end).map((cut) => cut.from), next ? next.at : quiet.length);
    const [before, after] = [quiet.slice(from, one.at), quiet.slice(end, to)];
    // The label that stands closest says what it is: "Fixed 40 LPA - Variable 5 LPA".
    const closest = LABELS.flatMap(([name, words]) => {
      const [left, right] = [[...before.matchAll(new RegExp(words, "gi"))].at(-1), after.match(words)];
      return [...(right ? [{ name, far: /** @type {number} */ (right.index) }] : []), ...(left ? [{ name, far: before.length - left.index - left[0].length + 0.5 }] : [])];
    }).sort((a, b) => a.far - b.far)[0]?.name ?? "unclear";
    // "Budget: 30 LPA" is what they pay. A budget in any other unit is not.
    const label = closest === "other" && /^lp/.test(one.unit) && /budget/i.test(before + after) && !/variable|bonus|incentive/i.test(before + after) ? "unclear" : closest;
    if (label === "other") return [];
    // "45 lakh users" is a count, and so is "120k records".
    if (!own && one.unit && !one.sign && !/^lp/.test(one.unit) && !FOLLOWS.test(quiet.slice(end)) && !PAY_WORDS.test(before + after)) return [];
    const small = !one.unit && one.high < 1000;
    if (one.bare && !(own || (FOLLOWS.test(quiet.slice(end)) && (PAY_WORDS.test(before + after) || !/[a-zà-öø-ɏ]{3}/i.test(quiet.replace(one.said, "")) || (!small && home))))) return [];

    const currency = one.currency ?? (several ? null : only) ?? home;
    const bounds = currency && CURRENCY[currency]?.year;
    const near = (/** @type {RegExp} */ words, /** @type {string} */ part) => part.match(words)?.groups;
    const [left, right] = [quiet.slice(0, one.at), quiet.slice(end)];
    const ahead = right.match(NEXT_IS_PERIOD)?.[0].length;
    const groups = near(PERIOD, after) ?? (ahead === undefined ? undefined : near(PERIOD, right.slice(ahead))) ?? near(PERIOD, before) ?? (BEFORE_IS_PERIOD.test(left) ? near(PERIOD, /** @type {RegExpMatchArray} */ (left.match(BEFORE_IS_PERIOD))[0]) : undefined);
    let per = /^lpa$/.test(one.unit) ? "year" : /^lpm$/.test(one.unit) ? "month" : PER.map(([name]) => name).find((name) => groups?.[name]) ?? null;
    let [low, high] = [one.low, one.high];
    const unsure = { label, low: null, high: null, currency, one, far: false, most: Infinity };
    // What reaches the bank is not what is asked for: that is before tax.
    if (one.wrong || !currency || !bounds || (!LAKHS.includes(currency) && /^(?:l|c)/.test(one.unit)) || NETTO.test(before + after) || NET_AFTER.test(right)) return [unsure];
    const [least, most] = bounds;
    if (small && (per === null || per === "year")) {
      if (currency === "INR" ? low >= (own ? 1 : 3) && high <= (own ? 500 : 200) : own && low >= 15) [low, high] = [low, high].map((n) => n * (currency === "INR" ? 1e5 : 1e3));
    }
    const fits = (/** @type {number} */ times, /** @type {number} */ floor) => low * times >= floor && high * times <= most && high <= low * 5;
    if (per === null) per = fits(1, own ? least / 3 : least) ? "year" : (payments || monthly) && high < least && fits(payments ?? 12, least / 3) ? "month" : null;
    // "$1,200" is too little for a year of months and too much for an hour.
    const noMonth = high * 12 < least;
    if (per === null && byDay && noMonth && low * IN_A_YEAR.hour > most && fits(IN_A_YEAR.day, least)) per = "day";
    // Without a word for the time, one too small for a year can be a month's, and there are at most 14 of those.
    if (per === null) return [{ ...unsure, far: low > most, most: small || noMonth || (byDay && high < least) ? Infinity : high < least ? high * 14 : high }];
    // What a contractor takes for an hour or a day does not say what they want for a year.
    if (own && per !== "year" && per !== "month") return [unsure];
    const times = per === "month" ? payments ?? 12 : IN_A_YEAR[per];
    if (!fits(times, least / 3)) return [{ ...unsure, far: low * times > most }];
    return [{ label, low: Math.round(low * times), high: Math.round(high * times), most: Math.round(high * (per === "month" && !payments && currency !== "INR" ? 14 : times)), said: /** @type {[number, number]} */ ([low, high]), per, currency, one, open: one.open || (one.low === one.high && (FROM.test(left) || OR_MORE.test(right))), far: false }];
  });

  const sure = read.filter((one) => one.low !== null && one.per);
  // Far more than anybody is paid is what a company raised, and says nothing either way.
  if (!sure.length) { const left = read.filter((one) => !one.far); return left.length ? { low: null, high: null, most: Math.max(...left.map((one) => one.most)), currency: left[0].currency, covers: "unclear" } : null; }
  const order = prefer === "total" ? ["total", "unclear", "fixed"] : ["fixed", "unclear", "total"];
  const covers = /** @type {string} */ (order.find((name) => sure.some((one) => one.label === name)));
  const group = sure.filter((one) => one.label === covers);
  // Said twice, by the year and by the month, it is still one figure, give or take a 13th or 14th payment. The year's counts.
  const [best] = [...group].sort((a, b) => Number(b.currency === home) - Number(a.currency === home) || Number(b.per === "year") - Number(a.per === "year"));
  const close = (/** @type {any} */ a) => [[a.low, best.low], [a.high, best.high]].every(([one, other]) => Math.abs(one - other) <= other * (a.per === best.per ? 0.01 : 0.17));
  if (group.some((one) => (one.currency === best.currency ? !close(one) : best.currency !== home))) return { low: null, high: null, most: Math.max(...group.map((one) => one.most)), currency: best.currency, covers: "unclear" };
  const { low, high, most, currency, per, said, one, open } = /** @type {any} */ (best);
  const part = quiet.match(/(?<![a-zà-öø-ɏ])(?:fixed|base)(?![a-zà-öø-ɏ])/i)?.[0].toLowerCase();
  // India counts by the year. Elsewhere a month's pay stays one, because a year can hold 12, 13 or 14 of them.
  // Thousands they marked in their own way stay so: to somebody in Portugal, "38,000" is 38.
  const typed = own && currency !== "INR" && !one.unit && /\d[.’'\s]\d{3}(?!\d)/.test(one.said) ? (one.sign ? one.said : currency === "EUR" ? `${one.said} €` : `${CURRENCY[currency].sign ?? `${currency} `}${one.said}`) : null; // where they mark thousands that way, the euro stands behind
  const words = [typed ? `${typed}${per === "year" ? "" : ` ${PER_WORDS[per]}`}` : per === "year" || currency === "INR" ? sayMoney(low, currency, high) : sayPay(said, currency, per), covers === "fixed" ? part : ""].filter(Boolean).join(" ");
  return { low, high, most, currency, per, said, covers: /** @type {Pay["covers"]} */ (covers), open: Boolean(open), words, rest: `${all.slice(0, one.at)} ${all.slice(one.at + one.said.length)}` };
}

/** A pay figure they typed, written as I write one when that is all it says: "60L" is ₹60 lakh. Anything more stays in their words. @param {string} text @param {Parameters<typeof readPay>[1]} options */
export const tidyPay = (text, options) => { const pay = readPay(text, options); return pay?.low && /^\W*(?:fixed|base)?\W*$/i.test(pay.rest) ? pay.words : text; };

/** Whether a year's pay can be this at all. @param {number} low @param {number} high @param {string} currency */
export const likely = (low, high, currency) => { const [least, most] = CURRENCY[currency]?.year ?? [0, Infinity]; return low >= least / 3 && high <= most && high >= low && high <= low * 5; };

/** A formatter takes far longer to make than to use, and every figure needs one of the same few. */
const FORMATS = /** @type {Map<string, Intl.NumberFormat>} */ (new Map());
const written = (/** @type {number} */ n, /** @type {string} */ locale, /** @type {number} */ maximumFractionDigits) => {
  const name = `${locale} ${maximumFractionDigits}`;
  const format = FORMATS.get(name) ?? new Intl.NumberFormat(locale, { maximumFractionDigits });
  FORMATS.set(name, format);
  return format.format(n);
};

/** "₹45 to 60 lakh", "€85,000", "CHF 140’000", "S$9,000": the way the country itself writes it. @param {number} amount @param {string} currency @param {number} [high] */
export function sayMoney(amount, currency, high = amount) {
  const { sign = `${currency} `, marks = ",." } = CURRENCY[currency] ?? {};
  if (currency === "INR" && amount < 1e7 && high >= 1e7) return `${sayMoney(amount, currency)} to ${sayMoney(high, currency)}`;
  const [size, name] = currency !== "INR" ? [1, ""] : high >= 1e7 ? [1e7, " crore"] : high >= 1e5 ? [1e5, " lakh"] : [1, ""];
  const show = (/** @type {number} */ n) => written(n / size, currency === "INR" ? "en-IN" : "en-US", size === 1e7 ? 4 : size === 1e5 || amount < 1000 ? 2 : 0).replace(/[,.]/g, (mark) => marks[",.".indexOf(mark)]);
  return `${sign}${show(amount)}${high > amount ? ` to ${show(high)}` : ""}${name}`;
}

/** A text with its bare figures as the country writes them: "INR 66,21,800 to 96,56,800" is "₹66.22 to 96.57 lakh". @param {string} text */
export const readable = (text) => moneyIn(text).filter(({ currency, unit, wrong }) => currency && !unit && !wrong).toReversed().reduce((all, { at, said, low, high, currency }) => all.slice(0, at) + sayMoney(low, String(currency), high).replace(" to ", / and /i.test(said) ? " and " : " to ") + all.slice(at + said.length), text);

/** "US dollars", "Indian rupees": a currency as a sentence says it, and one without a code the way they wrote it. @param {string} currency */
export const moneyName = (currency) => (!/^[A-Z]{3}$/.test(currency) ? String(currency) : new Intl.NumberFormat("en", { style: "currency", currency, currencyDisplay: "name", maximumFractionDigits: 0 }).format(2).replace(/^[\d\s.,]+/, ""));

const PER_WORDS = /** @type {Record<string, string>} */ ({ year: "a year", month: "a month", half: "twice a month", fortnight: "every two weeks", week: "a week", day: "a day", hour: "an hour" });
/** "AED 25,000 to 30,000 a month". @param {[number, number]} said @param {string} currency @param {string} per */
export const sayPay = ([low, high], currency, per) => `${sayMoney(low, currency, high)} ${PER_WORDS[per]}`;

/** One figure on a screen. Without a currency there is no sign, because a guess would be wrong. @param {number | null} value @param {string | null} currency */
export const money = (value, currency) => (value === null ? "Not stated" : currency ? sayMoney(value, currency) : value.toLocaleString("en-US", { maximumFractionDigits: 0 }));

/** What they earn now, or a rise on it: "current CTC 35", "30% hike on", "twice my". */
const EARNS_NOW = /\b(?:current(?:ly)?|present(?:ly)?|existing|now|hike|raise|increment|twice|double|triple)\b|\bI (?:earn|make|get)\b|\d\s*%\s*(?:more|above|over|higher)\b|\+\s*\d+\s*%\W*$/i;
/** The same words about what they ask for: "currently looking for", "with a yearly raise". */
const ASKS_NOW = /\b(?:currently (?:looking|expecting|asking)|for now|(?:yearly|annual) (?:hike|raise|increment))\b/gi;
/** Does it tell another amount beside the one they ask for? `rest`: their words without that one. A part of the same pay is none: "40 fixed + 10 variable". @param {string} rest */
export const tellsOtherPay = (rest) => EARNS_NOW.test(/\d/.test(rest) ? rest : rest.replace(ASKS_NOW, "")) || (/\d(?![\d.,]*\s*%)/.test(rest) && !/\b(?:total|ctc|bonus|stock|variable)\b/i.test(rest));
