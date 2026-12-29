/**
 * Where they live, for the forms that ask for more than the city. Only forms ask for it, so it goes on no CV, in no letter and into nothing that Claude reads.
 * Takes a label as `questionKey()` gives it.
 */
import { USPS_STATES } from "../us-states.mjs";
import { pickComboboxOption } from "./option-match.mjs";

const OWN = "(?:(?:what (?:is|s) |please (?:enter|provide|state|give) )?(?:your|my|ihre?|deine?|votre|tu|su|sua|seu|uw|je|jouw) )?(?:(?:current|present|home|residential|mailing|postal|full|complete|primary) )*";
const [STREET, ZIP, STATE, CITY] = ["(?:street|straße|strasse|str|rue|calle|rua|straat|via)", "(?:zip(?: ?code)?(?: (?:or )?postal code)?|postal (?:zip )?code|post ?code|pin ?code|plz|postleitzahl|code postal|código postal|cep|cap)", "(?:state|province|bundesland|provincia|provincie|estado)", "(?:city|town|ort|stadt|wohnort|ville|ciudad|cidade|plaats|woonplaats)"];
const is = (/** @type {string} */ words) => new RegExp(`^${OWN}(?:${words})$`);
/** "Region" can be a part of the world, so it is not here. */
const PARTS = /** @type {[string, RegExp][]} */ ([
  ["number", is("(?:house|building|street) (?:number|no)|haus ?nummer|hausnr|huisnummer|numéro de rue|número de casa|numero civico")],
  ["street", is(`${STREET}(?: (?:address|name))?(?: line)?(?: 1)?|address(?: line)? 1|adresse ligne 1|straßenname|straatnaam|nom de rue|${STREET}(?: name)? (?:(?:and|und|en|et|y|e) )?(?:(?:house|building) )?(?:number|no|haus ?nummer|hausnr|nr|nummer|huisnummer|número|numéro|numero)|(?:house|building) number (?:and )?street(?: name)?|(?:numéro|n) (?:et )?(?:nom de )?rue`)],
  ["more", is("(?:street )?address(?: line)? 2|(?:apt|apartment|flat|suite|unit)(?: (?:or|apt|apartment|flat|suite|unit|number|no|etc))*|adresszusatz|complément d adresse|complemento|toevoeging")],
  ["postcode", is(ZIP)],
  ["state", is(`${STATE}(?: (?:or )?(?:state|province|region|(?:union )?territory|ut|county))*|state of residence|(?:in )?(?:which|what) (?:u ?s )?state (?:are you|do you) (?:currently |now )?(?:based|located|live|reside)(?: in)?`)],
  ["county", is("county")],
  ["postcode city", is(`${ZIP} (?:(?:and|und|et|en|y|e) )?${CITY}`)],
  ["city state", is(`(?:location )?city (?:and )?${STATE}`)],
  ["city state postcode", is(`city (?:and )?${STATE} (?:and )?${ZIP}`)],
  ["whole", is(`address(?: of residence)?(?: street)?(?: city)?(?: (?:state|county))?(?: (?:with )?${ZIP})?(?: country)?|residence address|street address city ${STATE} ${ZIP}|adresse(?: postale| complète| personnelle)?|(?:post|wohn)?anschrift|dirección(?: completa| postal| de residencia)?|endereço(?: completo| residencial)?|morada(?: completa)?|(?:woon)?adres|indirizzo(?: di residenza)?`)],
  ["other", is("(?:permanent|native|correspondence|communication|registered|previous|billing) (?:residential |postal |home )?address(?: line 1)?")],
]);
/** Which part of their address a label asks for, or null. @param {string} key */
export const addressPart = (key) => PARTS.find(([, asks]) => asks.test(key))?.[0] ?? null;

const STATES = [...USPS_STATES, ["district of columbia", "dc"]];
const capitals = (/** @type {string} */ name) => name.replace(/\b(?!of\b)\p{L}/gu, (letter) => letter.toUpperCase());
const THE_US = /^(?:the )?(?:US|USA|United States(?: of America)?)$/i;
/** "Texas" and "TX" for either of them, the one they wrote first. Another state than one of the United States has its one name. */
function stateNames(/** @type {string} */ said, /** @type {string} */ country) {
  const [name, code] = (THE_US.test(country) && STATES.find((one) => one.includes(said.toLowerCase()))) || [];
  return name ? [...new Set([said, capitals(name), code.toUpperCase()])] : [said].filter(Boolean);
}
/** Where the postcode stands behind the city. Elsewhere it stands in front of it. */
const CITY_FIRST = /^(?:the )?(?:US|USA|United States(?: of America)?|UK|United Kingdom|India|Canada|Australia|New Zealand|Ireland|Singapore|South Africa)$/i;
const text = (/** @type {unknown} */ value) => String(value ?? "").trim();

/** The parts of their address as they told them. Somebody who lives in "Austin, TX" has told the state too. @param {Record<string, any> | null | undefined} profile */
export function addressOf(profile) {
  const { street, postcode, state, country } = profile?.location ?? {};
  const [, second = ""] = text(profile?.candidate?.location).split(/\s*,\s*/);
  return { street: text(street), postcode: text(postcode), state: text(state) || (stateNames(second, text(country)).length > 1 ? second : ""), country: text(country) };
}
/** All of it on one line, or "" while a part of it is missing. */
export function wholeAddress({ street, postcode, state, country }, city) {
  if (!street || !postcode || !city) return "";
  return [street, CITY_FIRST.test(country) ? `${city}, ${[state, postcode].filter(Boolean).join(" ")}` : `${postcode} ${city}`, country].filter(Boolean).join(", ");
}

/** Said at an address that is not plainly the one they live at. */
export const SECOND = "This looks like a second address, or the one of somebody else, and I know only where you live.";

/** "Hauptstraße 5a" and "221B Baker Street" as the name and the number. Null when it is not plain which is which. */
function numbered(street) {
  const [, first, after] = street.match(/^(\d+\p{L}?(?:[-/]\d+\p{L}?)?),?\s+(\D+)$/u) ?? [];
  const [, before, last] = street.match(/^(\D.*\D)\s+(\d+\s?\p{L}?(?:\s?[-/]\s?\d+\p{L}?)?)$/u) ?? [];
  return first ? { name: after, number: first } : last ? { name: before.replace(/,\s*$/, ""), number: last } : null;
}

/**
 * @param {{ options?: string[], type?: string, combobox?: boolean, maxLength?: number }} field @param {string} part as addressPart() names it @param {(string | null)[]} parts what the whole form asks for, with "city" for the city
 * @param {{ profile: object, city: string }} known
 * @returns {{ value?: string, note?: string }} Without a `value` it is theirs, and `note` says why
 */
export function addressAnswer({ options = [], type, combobox, maxLength = 0 }, part, parts, { profile, city }) {
  const has = addressOf(profile);
  const { street, postcode, state, country } = has;
  const told = (/** @type {string} */ value, /** @type {string} */ name) => (value ? { value } : { note: `I do not know your ${name}. Tell me once under You, and I fill it in.` });
  if (part === "other") return { note: SECOND };
  if (part === "more") return { note: "This is for a second line, such as a flat. Leave it empty when you have none." };
  if (part === "state") {
    const names = stateNames(state, country);
    // "OR", "IN" and "ME" are words too, so a code has to be the whole choice, and the full name is tried first.
    const choice = (/** @type {string} */ name) => (name.length > 2 ? pickComboboxOption(options, name) : options.findIndex((option) => option.trim().toLowerCase() === name.toLowerCase()));
    const listed = names.toSorted((a, b) => b.length - a.length).map((name) => options[choice(name)]).find(Boolean);
    if (options.length && state) return listed ? { value: listed } : { note: `None of these is plainly ${state}.` };
    const fits = names.find((name) => name.length === maxLength) ?? (combobox || type === "select" ? names.find((name) => name.length > 2) : undefined) ?? state;
    return told(fits, "state");
  }
  if (part === "county") return THE_US.test(country) ? { note: "A county is a part of a state here, and I do not know yours." } : told(state, "county");
  if (part === "postcode") return told(postcode, "postcode");
  if (part === "postcode city") return told(postcode && city && `${postcode} ${city}`, "postcode");
  if (part === "city state") return told(city && state && `${city}, ${state}`, "state");
  if (part === "city state postcode") return told(city && state && postcode && `${city}, ${state} ${postcode}`, state ? "postcode" : "state");
  // With a box of its own for the postcode or the city, "Address" is the street.
  if (part === "whole" && !parts.some((one) => /postcode|city/.test(one ?? ""))) return told(wholeAddress(has, city), street ? "postcode" : "street");
  if (!parts.includes("number")) return told(street, "street");
  const split = numbered(street);
  if (split) return { value: part === "number" ? split.number : split.name };
  return part === "number" && street ? { note: "The number stands with your street." } : told(street, "street");
}
