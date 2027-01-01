/**
 * Text the agent wrote, with the curly quotes the app's own words use, and with one full stop after a sentence that ends with a name such as "Mock Ltd.". Names and links are left as
 * they are, because they are also used to look things up.
 */
const LEAVE = new Set(["id", "ids", "key", "url", "link", "source", "href", "company", "name", "email", "status", "report_link", "text"]);

/** One full stop after a sentence that ends with a name such as "Mock Ltd.". @param {string} text */
export const oneStop = (text) => text.replace(/(?<=\p{L})\.\.(?=\s|$)/gu, ".");

/** Most texts have nothing to change in them, and the list of jobs has thousands of texts. @param {string} text */
const curly = (text) => !/["']|\.\./.test(text) ? text : oneStop(text)
  .replace(/(^|[\s([{\u2014\u2013/-])"/g, "$1\u201c").replace(/"/g, "\u201d")
  .replace(/(^|[\s([{\u2014\u2013/-])'(?=\S)(?!\d\ds?\b)/g, "$1\u2018").replace(/'/g, "\u2019");

/** @template T @param {T} value @returns {T} */
export function typeset(value) {
  if (typeof value === "string") return /** @type {T} */ (curly(value));
  if (Array.isArray(value)) return /** @type {T} */ (value.map(typeset));
  if (value === null || typeof value !== "object") return value;
  return /** @type {T} */ (Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, LEAVE.has(key) ? inner : typeset(inner)])));
}

/** A sentence with its full stop. What it quotes may have ended in one already. @param {string} said */
export const ended = (said) => (/[.!?]["')\u201d\u2019]*$/.test(said) ? said : `${said}.`);

/** @param {string} words */
export const capital = (words) => words[0].toUpperCase() + words.slice(1);

/** @type {Record<string, string>} */
const PROPER = { sms: "SMS", whatsapp: "WhatsApp", linkedin: "LinkedIn", github: "GitHub", url: "URL", cv: "CV" };

/** Some forms show a question's code name, such as "smsConsent". This says it in words, for showing only. @param {string} label */
export function spoken(label) {
  if (!/^[a-z]+(?:[A-Z][a-z]+|_[a-z]+)+$/.test(label)) return label;
  const words = label.replace(/_|(?=[A-Z])/g, " ").toLowerCase().replace(/\b(?:sms|whats ?app|linked ?in|git ?hub|url|cv)\b/g, (name) => PROPER[name.replace(" ", "")]);
  return capital(words);
}
