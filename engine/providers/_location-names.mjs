// @ts-check
// Remote work in the title of a post, in the languages of European boards, and the names of places, which the searches in the app read too.

export { areasWith, aroundCity, locationNameVariants, placeName } from '../../web/src/lib/place-names.mjs';

// Remote work in a title, in the languages of place-names.mjs. It counts only at the end of the title or before punctuation, and a
// word for hybrid or partly anywhere in the title cancels it ("Teilweise Homeoffice", "Híbrido / Remoto").
const MARKER_WORDS = String.raw`(?:home[ -]?office|telearbeit|telecommuting|t[eé]l[eé]travail|teletrabajo|teletrabalho|remoto|[àa] distance|lavoro da remoto|da remoto|thuiswerk|op afstand|distansarbete|hemarbete|p[aå] distans|praca zdalna|zdalnie)`;
const POSSIBLE_WORDS = String.raw`(?:m[oö]glich|possible|posible|poss[ií]vel|possibile|mogelijk|m[oö]jligt|mo[zż]liwa)`;
// What a "not" behind the marker can deny: that it is possible, allowed or available, in each gender and number.
const ALLOWED_WORDS = String.raw`(?:${POSSIBLE_WORDS}|erlaubt|gestattet|vorgesehen|verf[uü]gbar|allowed|permitted|available|permitid[oa]s?|autorizad[oa]s?|disponibles?|autoris[eé]e?s?|permis(?:es?)?|consentit[oaie]|autorizzat[oaie]|disponibil[ei]|dispon[ií]ve(?:l|is)|toegestaan|beschikbaar|till[aå](?:te[nt]|tna)|tillg[aä]nglig[at]?|dozwolon[aey]|dost[eę]pn[aey])`;
const NEW_REMOTE_MARKER = new RegExp(
  String.raw`(?<![\p{L}\p{N}])${MARKER_WORDS}(?=$|\s*[^\p{L}\s]|\s+${POSSIBLE_WORDS}(?![\p{L}\p{N}]))`,
  'iu',
);
// Where a "not" cancels the marker:
//   - before it in the same clause, at most three words away ("kein Homeoffice", "sin posibilidad de teletrabajo")
//   - right behind it, a colon or an opening bracket, with "possible" or "allowed" ("Homeoffice: nicht möglich für diese Stelle")
//   - behind any other mark, only when it ends its clause ("Remoto: no", "Entwickler (Homeoffice) - nicht möglich")
// Where it is about something else: "Homeoffice - ohne Vorkenntnisse", "Engineer (telecommuting) - not available for C2C".
// A part of a longer word is no "not" ("No-Code") and no marker ("Homeofficepflicht").
const NEGATION_WORDS = String.raw`(?:nicht|kein|keine|ohne|not|without|no|sin|non|senza|sans|pas|niet|geen|zonder|inte|utan|nie|bez|n[aã]o|sem)`;
// What joins two words into one: the hyphen, the two of Unicode (U+2010, U+2011) and the apostrophes.
const WORD_JOIN = String.raw`[-\u2010\u2011'’]`;
const WORD_GAP = String.raw`(?:\s+|${WORD_JOIN})`;
const NEGATED_REMOTE_MARKER = new RegExp(
  String.raw`(?<![\p{L}\p{N}]|[\p{L}\p{N}]${WORD_JOIN})${NEGATION_WORDS}(?:${WORD_JOIN}|\s+(?:[\p{L}\p{N}%]+${WORD_GAP}){0,3})${MARKER_WORDS}(?![\p{L}\p{N}])`
  + String.raw`|(?<![\p{L}\p{N}])${MARKER_WORDS}[\s:(\[]+${NEGATION_WORDS}\s+${ALLOWED_WORDS}(?![\p{L}\p{N}])`
  + String.raw`|(?<![\p{L}\p{N}])${MARKER_WORDS}[^\p{L}\p{N}]+${NEGATION_WORDS}(?:\s+${ALLOWED_WORDS})?(?=\s*(?:$|(?!${WORD_JOIN}[\p{L}\p{N}])[^\p{L}\p{N}\s]))`,
  'iu',
);
const REMOTE_PARTIAL = /(?<![\p{L}\p{N}])(?:hybrid|hybride|hybrido|h[ií]brido|ibrido|hybrydowa|hybrydowo|teilweise|teils|partiel|partiellement|parcial|parcialmente|parziale|parzialmente|gedeeltelijk|deels|delvis|cz[eę][sś]ciowo|onsite|on-site|vor ort|presencial|sur site|in sede|op locatie)(?![\p{L}\p{N}])/iu;

/**
 * Does a title in one of these languages mark the job as remote? titleSignalsRemote in scan.mjs adds the English marker.
 * @param {unknown} title
 * @returns {boolean}
 */
export function localizedTitleSignalsRemote(title) {
  if (typeof title !== 'string' || title.trim() === '') return false;
  const text = title.normalize('NFC');
  if (!NEW_REMOTE_MARKER.test(text)) return false;
  if (NEGATED_REMOTE_MARKER.test(text) || REMOTE_PARTIAL.test(text)) return false;
  return true;
}
