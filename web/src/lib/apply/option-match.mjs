/**
 * Which option of an open combobox menu the fill may click for an answer. An exact label wins. Otherwise only a whole word,
 * or a place with more to it ("Lisbon, Portugal" and "Lisbon, Lisbon District, Portugal"), and only when exactly one option has it: a part of a word would let "US" click "Australia" and "Male" click "Female". -1
 * leaves the field for the person.
 */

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
  const [first, ...rest] = want.split(/ ?, ?/);
  const place = (t) => { const parts = t.split(/ ?, ?/); return rest.length > 0 && parts[0] === first && rest.every((part) => parts.includes(part)); };
  const hits = texts.flatMap((t, i) => (word.test(t) || place(t) ? [i] : []));
  return hits.length === 1 ? hits[0] : -1;
}
