// Days, weeks and months in the languages people answer in. The platform knows their names, so there are no lists of words here.

// Croatian is not here: its "listopad" is October, and in Polish and Czech it is November.
const LANGUAGES = "de fr es pt it nl pl sv da nb fi cs sk hu ro tr el bg uk ru sl et lv lt ca id vi ja zh ko hi ar he th".split(" ");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** @type {{ units: Map<string, string>, months: Map<string, string>, length: RegExp, day: RegExp, year: RegExp, last: RegExp } | undefined} */
let names;
function known() {
  if (names) return names;
  const units = new Map(), months = new Map();
  for (const lang of LANGUAGES) {
    for (const unit of ["day", "week", "month"]) {
      for (const n of [1, 2, 3, 5, 30]) {
        const word = new Intl.NumberFormat(lang, { style: "unit", unit, unitDisplay: "long", numberingSystem: "latn" }).format(n).replace(/[\d\s\u200e\u200f]+/g, " ").trim().toLowerCase();
        if (word) units.set(word, unit);
      }
    }
    MONTHS.forEach((month, n) => {
      for (const day of [{}, { day: "numeric" }]) { // some languages change the name beside a day
        const word = new Intl.DateTimeFormat(lang, { month: "long", ...day, timeZone: "UTC" }).formatToParts(Date.UTC(2028, n, 1)).find(({ type }) => type === "month")?.value.toLowerCase().replace(/^(?:de |d[’'])/, "") ?? "";
        if (/^\p{L}{2,}/u.test(word) && !/\d/.test(word)) months.set(word, month);
      }
    });
  }
  const oneOf = (/** @type {Map<string, string>} */ words) => `(${[...words.keys()].sort((a, b) => b.length - a.length).join("|")})`;
  const month = `(?<!\\p{L})${oneOf(months)}(?!\\p{L})`;
  names = {
    units, months,
    length: new RegExp(`(\\d)\\s*${oneOf(units)}(?!\\p{Script=Latin}|\\p{Script=Cyrillic}|\\p{Script=Greek})`, "giu"),
    day: new RegExp(`(\\d{1,2})(?:\\.|er|º|ª|°)?\\s*(?:de\\s+|d[’'])?${month}(?:,?\\s*(?:de|del)?\\s*(\\d{4}))?`, "giu"),
    year: new RegExp(`${month}\\.?\\s*(?:(?:de|del)\\s+)?(\\d{4})`, "giu"),
    last: new RegExp(`${month}\\s*[.!]?$`, "iu"),
  };
  return names;
}

/** What they said, with its months and lengths of time in English: "15. März 2027" is "15 March 2027", and "3 Monate" is "3 months". @param {string} said */
export function inEnglish(said) {
  const { units, months, length, day, year, last } = known();
  const month = (/** @type {string} */ word) => months.get(word.toLowerCase());
  return said
    .replace(length, (_, digit, word) => `${digit} ${units.get(word.toLowerCase())}s`)
    .replace(day, (_, n, word, y) => `${n} ${month(word)}${y ? ` ${y}` : ""}`)
    .replace(year, (_, word, y) => `${month(word)} ${y}`)
    .replace(last, (_, word) => month(word) ?? word);
}
