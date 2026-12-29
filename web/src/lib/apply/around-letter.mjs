/** The name people use: "Acme Labs Private Limited" is Acme Labs. @param {string} name */
export const shortCompany = (name) => String(name).replace(/(?:[,\s]+(?:private|pvt|pte|pty|limited|ltd|inc|incorporated|llc|llp|plc|gmbh|corp|corporation)\b\.?)+$/i, "");

export const isGerman = (/** @type {string} */ text) => (text.match(/\b(?:und|ich|der|die|das|mit|nicht|eine?[mnrs]?|von|habe)\b/gi) ?? []).length * 10 > text.split(/\s+/).length;

/** What stands around a letter, in its language. The kit keeps only what is between. @param {{ letter: string, letter_to?: string | null, company: string }} kit */
export const aroundLetter = ({ letter, letter_to: to, company }) => (isGerman(letter)
  ? { lang: "de", subject: "Bewerbung:", greeting: `Guten Tag${to ? ` ${to}` : ""},`, close: "Mit freundlichen Grüßen" }
  : { lang: "en", subject: "Application for", greeting: `Hi ${to ?? `${shortCompany(company)} team`},`, close: "Kind regards," });
