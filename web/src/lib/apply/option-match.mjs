/**
 * Which option of an open combobox menu the fill may click for an answer. An exact label wins. Otherwise only a whole word,
 * or a place with more to it ("Lisbon, Portugal" and "Lisbon, Lisbon District, Portugal"), and only when exactly one option has it: a part of a word would let "US" click "Australia" and "Male" click "Female". -1
 * leaves the field for the person.
 */

import { USPS_STATES } from "../us-states.mjs";
import { checkboxSelections } from "./checkbox-options.mjs";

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
  // "India (+91)" is the code of a country. A list can show it as "India +91", "+91 India", "India" or "+91".
  const [, country, code] = want.match(/^(.+) \((\+\d{1,3})\)$/) ?? [];
  if (code) {
    const [names, codes] = [texts.map((t) => norm(t.replace(/[^\p{L}.]+/gu, " "))), texts.map((t) => t.match(/\+ ?\d{1,3}(?!\d)/)?.[0].replace(" ", ""))];
    const right = [(name) => name === country, (name) => name.startsWith(`${country} `), (name) => !name].map((is) => texts.flatMap((_, i) => (is(names[i]) && (codes[i] ?? (names[i] && code)) === code ? [i] : []))).find((some) => some.length);
    return right?.length === 1 ? right[0] : -1;
  }
  const esc = want.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const word = new RegExp(`(^|[^\\p{L}\\p{N}])${esc}($|[^\\p{L}\\p{N}])`, "u");
  const says = (t) => { const at = t.search(word); return at >= 0 && !TURNS.test(t.slice(0, at + 1)); };
  const [first, ...rest] = want.split(/ ?, ?/);
  const place = (t) => { const parts = t.split(/ ?, ?/); return rest.length > 0 && parts[0] === first && rest.every((part) => parts.includes(part)); };
  const hits = texts.flatMap((t, i) => (says(t) || place(t) ? [i] : []));
  return hits.length === 1 ? hits[0] : -1;
}

/** Cities that lists still have under another name than people write. Accents are gone here. */
const CITY = new Map(Object.entries({ bangalore: "bengaluru", gurgaon: "gurugram", munchen: "munich", koln: "cologne", nurnberg: "nuremberg", wien: "vienna", lisboa: "lisbon", bombay: "mumbai", madras: "chennai", calcutta: "kolkata" }));
const folded = (s) => norm(s).normalize("NFD").replace(/\p{M}/gu, "");
let countries;
/** "Deutschland", "Allemagne" and "Germany" are one country. */
function countryName(text) {
  if (!countries) {
    countries = new Map([["usa", "united states"], ["us", "united states"], ["united states of america", "united states"], ["uk", "united kingdom"], ["uae", "united arab emirates"]]);
    const [en, ...others] = ["en", "de", "fr", "es", "pt", "nl", "it"].map((language) => new Intl.DisplayNames(language, { type: "region", fallback: "none" }));
    const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
    for (const code of letters.flatMap((a) => letters.map((b) => a + b))) for (const names of others) if (en.of(code) && names.of(code)) countries.set(folded(names.of(code)), folded(en.of(code)));
  }
  return countries.get(text) ?? text;
}
const STATE = new Map(USPS_STATES);
/** "Austin, TX" stands as "Austin, Texas, United States" in the list of a form, so a state behind a city is always its two letters. */
const placeParts = (text) => folded(text).split(/ ?[,;|/()] ?| [-–—] /).filter(Boolean).map((part, i) => CITY.get(part) ?? ((i && STATE.get(part)) || countryName(part)));

/** Whether a question is about a place, whose list can say more or less than I know. */
export const asksPlace = (label) => /(?<!\p{L})(?:locat\p{L}+|city|town|country|based|live|living|reside\p{L}*|place|standort|wohnort|ort|stadt|land|ville|pays|ciudad|país|cidade|woonplaats)(?!\p{L})/iu.test(label ?? "");

/**
 * The option for a place such as "Bengaluru, India": "Bangalore, Karnataka, India", or only "Bengaluru", or only "India".
 * One with the city and something else, such as "Lisbon, Ohio", can be another place, and two that fit are the person's to choose from.
 * @param {string[]} optionTexts
 * @param {string} value
 */
export function pickPlace(optionTexts, value) {
  const sure = pickComboboxOption(optionTexts, value);
  // "Yes, but at most two days a week" is no place, and its first word is not the answer.
  if (sure >= 0 || /^(?:yes|no|ja|nein|oui|non|s[i\u00ed]|sim|n[a\u00e3]o|nee)\b\s*,/i.test(value.trim())) return sure;
  const [city, ...rest] = placeParts(value);
  if (!city) return -1;
  const all = optionTexts.map(placeParts);
  const same = (parts, wanted) => parts.length === wanted.length && wanted.every((part) => parts.includes(part));
  for (const fits of [(parts) => same(parts, [city, ...rest]), (parts) => [city, ...rest].every((part) => parts.includes(part)), (parts) => same(parts, [city])]) {
    const hits = all.flatMap((parts, i) => (fits(parts) ? [i] : []));
    if (hits.length) return hits.length === 1 ? hits[0] : -1;
  }
  const only = rest.length && !all.some((parts) => parts.includes(city)) ? all.flatMap((parts, i) => (same(parts, rest.slice(-1)) ? [i] : [])) : [];
  return only.length === 1 ? only[0] : -1;
}

/** The option that says the answer to this question. @param {string | undefined} label @param {string[]} optionTexts @param {string} value */
export const pickOption = (label, optionTexts, value) => (asksPlace(label) ? pickPlace : pickComboboxOption)(optionTexts, value);

/** What to look for in a list that shows only what fits the letters typed: all of it, then the city, also under its other name, then the country. */
export function placeSearches(value) {
  const parts = value.split(",").map((part) => part.trim());
  const [name] = placeParts(parts[0]);
  return [...new Set([value, parts[0], ...[...CITY].flatMap(([old, now]) => (now === name ? [folded(parts[0]) === now ? old : now] : [])), parts.at(-1)])];
}

/** What a site leaves of an answer when it writes a phone, an amount or a link in its own way. */
const bare = (s) => norm(s)
  .replace(/^https?:\/\/|\/$|\p{Sc} ?/gu, "")
  .replace(/(?<=\d)[.,'’ ](?=(\d{2,3}[.,'’ ])*\d{3}(?!\d))/g, "");
const digits = (s) => s.replace(/\D/g, "");

/** Whether a list that takes several choices has these and no other. @param {string[]} shown @param {string} value @param {string[]} [options] */
export function sameChoices(shown, value, options = [], label = "") {
  if (shown.length === 1 && pickOption(label, shown, value) === 0) return true;
  const wanted = checkboxSelections(value, options.length ? options : shown);
  return wanted.length === shown.length && wanted.every((one) => shown.some((text) => pickOption(label, [text], one) === 0));
}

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

/** Whether a page shows the name of this file, also when it cuts a long one short: "Tara-Qui…CV.pdf". @param {string} text @param {string} name */
export function showsFile(text, name) {
  const [page, file] = [text.toLowerCase(), name.toLowerCase()];
  const sizes = [...file].map((_, i) => i + 1);
  return page.includes(file) || [...page.matchAll(/(\S+?) ?(?:…|\.{3})(\S*)/g)].some(([, head, tail]) => sizes.some((size) => size > 4 && head.endsWith(file.slice(0, size)))
    && (!/^[\p{L}\p{N}]/u.test(tail) || sizes.some((size) => size > 2 && tail.startsWith(file.slice(-size)))));
}

/** What a site can put in a box to start the answer with: a country code, or the start of a link. It is nobody's answer. */
export const ONLY_A_START = /^(\+\d{0,3}|https?:\/\/(www\.)?)$/i;
