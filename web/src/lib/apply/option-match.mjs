/**
 * Which option of an open combobox menu the fill may click for an answer. An exact label wins. Otherwise only a whole word,
 * or a place with more to it ("Lisbon, Portugal" and "Lisbon, Lisbon District, Portugal"), and only when exactly one option has it: a part of a word would let "US" click "Australia" and "Male" click "Female". -1
 * leaves the field for the person.
 */

/** Words that make the option say something else than the answer behind them: "Less than 30 days" is not 30 days. */
const TURNS = /(?:\b(?:less|fewer|more|greater|longer) than|\b(?:under|over|below|above)|\bnot(?: in| an?| the)*|[<>]) ?$/;

const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * @param {string[]} optionTexts
 * @param {string} value
 * @returns {number}
 */
export function pickComboboxOption(optionTexts, value) {
  const want = norm(value);
  if (!want) return -1;
  const texts = optionTexts.map(norm);
  const exact = texts.indexOf(want);
  if (exact >= 0) return exact;
  const esc = want.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const word = new RegExp(`(^|[^\\p{L}\\p{N}])${esc}($|[^\\p{L}\\p{N}])`, "u");
  const says = (t) => { const at = t.search(word); return at >= 0 && !TURNS.test(t.slice(0, at + 1)); };
  const [first, ...rest] = want.split(/ ?, ?/);
  const place = (t) => { const parts = t.split(/ ?, ?/); return rest.length > 0 && parts[0] === first && rest.every((part) => parts.includes(part)); };
  const hits = texts.flatMap((t, i) => (says(t) || place(t) ? [i] : []));
  return hits.length === 1 ? hits[0] : -1;
}

/** What a site leaves of an answer when it writes a phone, an amount or a link in its own way. */
const bare = (s) => norm(s)
  .replace(/^https?:\/\/|\/$|\p{Sc} ?/gu, "")
  .replace(/(?<=\d)[.,'’ ](?=(\d{2,3}[.,'’ ])*\d{3}(?!\d))/g, "");
const digits = (s) => s.replace(/\D/g, "");

/**
 * Whether a box holds the answer that was typed, also as "+91 98765-43210" or "20,00,000". A letter or a digit less is another answer.
 *
 * @param {string} actual
 * @param {string} intended
 */
export function sameAnswer(actual, intended) {
  if (/^\+?[\d\s()./-]{7,}$/.test(intended.trim()) && /^\+?[\d\s()./-]*$/.test(actual.trim())) return digits(actual) === digits(intended);
  return bare(actual) === bare(intended);
}

/** What a site can put in a box to start the answer with: a country code, or the start of a link. It is nobody's answer. */
export const ONLY_A_START = /^(\+\d{0,3}|https?:\/\/(www\.)?)$/i;
