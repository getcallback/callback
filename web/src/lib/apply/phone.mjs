/**
 * Their phone number as a form wants it: whole, or in two boxes, the code of the country and the rest. A number without its code
 * is only right where everybody has that code, so there I look at where the job is.
 */
import { questionKey } from "./past-fields.mjs";

const CODES = /** @type {[string, string][]} */ ("India 91, United States 1, Canada 1, United Kingdom 44, Germany 49, France 33, Spain 34, Portugal 351, Italy 39, Netherlands 31, Belgium 32, Luxembourg 352, Austria 43, Switzerland 41, Ireland 353, Sweden 46, Norway 47, Denmark 45, Finland 358, Poland 48, Czech 420, Romania 40, Hungary 36, Greece 30, Bulgaria 359, Croatia 385, Serbia 381, Slovakia 421, Slovenia 386, Estonia 372, Latvia 371, Lithuania 370, Ukraine 380, Turkey 90, Türkiye 90, Israel 972, United Arab Emirates 971, Saudi Arabia 966, Qatar 974, Egypt 20, Morocco 212, South Africa 27, Nigeria 234, Kenya 254, Ghana 233, Pakistan 92, Bangladesh 880, Sri Lanka 94, Nepal 977, Singapore 65, Malaysia 60, Indonesia 62, Philippines 63, Vietnam 84, Thailand 66, China 86, Hong Kong 852, Taiwan 886, Japan 81, South Korea 82, Australia 61, New Zealand 64, Brazil 55, Mexico 52, Argentina 54, Chile 56, Colombia 57, Peru 51"
  .split(", ").map((one) => one.match(/^(.+) (\d+)$/)?.slice(1)));
const SHORT = { us: "United States", usa: "United States", uk: "United Kingdom", uae: "United Arab Emirates" };
const plainName = (country) => { const name = String(country ?? "").trim().replace(/^the /i, ""); return SHORT[name.toLowerCase().replaceAll(".", "")] ?? name; };
/** "+49" for Germany. Null for a country that I do not know the code of. */
const codeOf = (country) => { const name = plainName(country).toLowerCase(); const found = name && CODES.find(([one]) => name.startsWith(one.toLowerCase())); return found ? `+${found[1]}` : null; };

/** "+919876543210" and "0091 98765 43210" as the code and the rest. No code begins with the digits of another one. Null when the number has none. */
export function phoneParts(phone) {
  const [, code, rest] = String(phone ?? "").trim().replace(/^\(?(?:\+|00)\s*/, "+").replace(/^(\+\d{1,3})\s*\(0\)/, "$1 ").match(/^\+(1|7|2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58]|[2-9]\d\d)[\s().-]*(\d.*)$/) ?? [];
  return code ? { code: `+${code}`, rest } : null;
}

const hasCode = (text) => /(?:^|[^\d])\+ ?\d{1,3}(?!\d)/.test(text);
/** A box or a list for the code alone. "Area code" is a part of the number in the United States. */
const ASKS_CODE = /^(?:(?:phone|mobile|telephone|contact|number|country|region|international|dial(?:l?ing)?|calling|isd) )+(?:code|prefix)$|^(?:country )?code (?:of|for) (?:the |your )?(?:phone|country)$|^l(?:ä|ae)nder(?:vorwahl|code)$|^landesvorwahl$|^indicatif(?: (?:pays|du pays|téléphonique|international))?$|^prefijo(?: (?:internacional|telefónico|del país))?$|^código (?:de|do|del) país$|^ddi$|^indicativo(?: (?:do )?país)?$|^land(?:code|nummer)$|^prefisso(?: internazionale)?$/;

/** The fields that ask for the code of the country alone, each beside the box for the number. @param {any[]} fields @param {(field: any) => boolean} isPhone */
export function dialFields(fields, isPhone) {
  return new Set(fields.filter((field, i) => {
    const options = field.options ?? [];
    return field.dial_list || (options.length > 1 && options.filter(hasCode).length > options.length / 2) || (ASKS_CODE.test(questionKey(field.label)) && [fields[i - 1], fields[i + 1]].some((other) => other && isPhone(other)));
  }).map(({ id }) => id));
}

/** The country of a code: the one where they live, or the only one that has it. */
function countryOf(code, home) {
  if (codeOf(home) === code) return plainName(home);
  const all = CODES.filter(([name]) => codeOf(name) === code);
  return all.length === 1 ? all[0][0] : null;
}

/** The code as this field takes it, or null: "India (+91)" in a list, "+91" in a box. */
export function dialAnswer({ type, options = [], combobox, maxLength }, phone, home) {
  const { code } = phoneParts(phone) ?? {};
  if (!code) return null;
  const [digits, country] = [code.slice(1), countryOf(code, home)];
  if (options.length) {
    const right = options.filter((option) => new RegExp(`\\+ ?${digits}(?![\\d-])|^(?:00)?${digits}$`).test(option.trim()));
    const named = (right.length || options.some(hasCode) ? right : options).filter((option) => country && plainName(option.replace(/[^\p{L}\s.]+/gu, " ").replace(/\s+/g, " ")).toLowerCase() === country.toLowerCase());
    return right.length === 1 ? right[0] : named.length === 1 ? named[0] : null;
  }
  // A list that I have not seen yet can show the country, the code or both.
  if (combobox || type === "select") return country ? `${country} (${code})` : code;
  return type === "number" || maxLength < code.length ? digits : code;
}

/**
 * Their number for a box that asks for it. Without a `value`, `note` says why it is theirs to write.
 * @param {any} field `dial`: the code that the page shows beside the box, and `dial_fixed` when nobody can change it there
 * @param {{ phone: string, split: boolean, countries: string[], home?: string }} known `split`: the code goes into a box of its own. `countries`: where the job is
 * @returns {{ value?: string, note?: string }}
 */
export function phoneAnswer({ type, label, maxLength, dial, dial_fixed: fixed }, { phone, split, countries, home }) {
  const room = /\b10[- ]?digits?\b|\bwithout (?:the )?country code\b/i.test(label) ? 10 : maxLength || Infinity;
  /** Without its spaces when it has to be shorter, or when only digits go in. */
  const fits = (text) => [text, text.replace(/[^\d+]/g, "")].find((one) => one.length <= room && (type !== "number" || /^\d+$/.test(one)));
  const { code, rest = "" } = phoneParts(phone) ?? {};
  if (!code) return { value: fits(phone) };
  if (split || dial === code) return { value: fits(rest) };
  if (dial && fixed) return { note: `This box is for a number that starts with ${dial}, and yours starts with ${code}.` };
  if (fits(phone)) return { value: fits(phone) };
  if ((countries.length ? countries : [home]).some((country) => codeOf(country) === code)) return { value: fits(rest) };
  return { note: `There is no room for ${code} here, and without it your number is not complete.` };
}
