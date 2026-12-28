const ADDRESS = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
/** The words of applying, in the languages posts are read in. */
const APPLYING = /\b(?:send|apply|application|write|e-?mail|cv|r[eé]sum[eé]|cover letter|contact|reach|bewerb\w*|lebenslauf|unterlagen|envi\w+|candidat\w*|curr[ií]cul\w*|postul\w*|contato|contacto|sollicit\w*)\b/i;
/** Posts also give addresses for these, and nobody applies there. */
const ANOTHER_MATTER = /\b(?:accommodation|adjustment|accessib|disabilit|privacy|data protection|gdpr|datenschutz|fraud|scam|phishing|suspicious|press\b|agenc|unsubscribe)/i;

const WORD = "\\p{Lu}[\\p{L}'’-]*\\p{Ll}";
const NAME = `(?<!\\b(?:and|or) |& )(?<![\\p{L}\\p{N}'’-])(?<name>${WORD}(?: (?:(?:de|da|do|dos|del|la|van|der|den|von|bin|al) )*${WORD}){1,3})(?![\\p{L}'’-]| \\p{Lu}|,? (?:and|or|&) \\p{Lu})`;
const THEIR_PAGES = "\\b(?:CV|cv|r[eé]sum[eé]|[Aa]pplications?|[Ll]etter|it|them)(?!\\p{L})";
/** "Mina Vale, who leads the team, reads every application" and "Send your CV to Mina Vale". */
const READER = [
  new RegExp(`${NAME}(?:,[^,\\n]{1,60},| \\([^)\\n]{1,60}\\))? (?:will (?:personally )?(?:read|review|look at)|(?:personally )?(?:reads|reviews|looks at)) (?:your|every|each|all)\\b[^.\\n]{0,40}?${THEIR_PAGES}`, "u"),
  new RegExp(`\\b(?:[Ss]end|[Ee]-?mail|[Aa]ddress|[Ss]ubmit|[Ff]orward)\\b[^.\\n]{0,60}?${THEIR_PAGES}(?:(?!\\blinks?\\b)[^.\\n]){0,40}? to ${NAME}`, "u"),
  new RegExp(`\\b[Aa]pplications? (?:goes|go|(?:is|are|will be) read) (?:straight |directly )?(?:to|by) ${NAME}`, "u"),
];
/** A title says how to greet, and that is not mine to guess. The others name a part of a company, and nobody. */
const NO_NAME = /\b(?:mrs?|ms|mx|dr|prof|professor|herr|frau|teams?|departments?|office|human|resources|people|talent|recruit\w*|hiring|careers?|jobs?|staff|operations|acquisition|managers?|directors?|head|founders?|support|services?|group|agency|labs?|studios?|the|our|your|we|this|every\w*)\b/i;

/**
 * The person who reads the applications, when the post names them. Null when it names nobody.
 *
 * @param {string | null | undefined} post
 * @param {string} [company] its own name is nobody's
 * @returns {string | null}
 */
export function whoReads(post, company = "") {
  const same = (one, other) => Boolean(other) && ` ${one} `.toLowerCase().includes(` ${other} `.toLowerCase());
  for (const line of String(post ?? "").split(/\n+|(?<=[.!?])\s+/).filter((one) => !ANOTHER_MATTER.test(one))) {
    const name = READER.map((says) => line.match(says)?.groups?.name).find(Boolean);
    if (name && !NO_NAME.test(name) && !same(name, company) && !same(company, name)) return name;
  }
  return null;
}

/**
 * What a post says about whom to write to, word for word: the person and the address in it. A post that somebody pasted has
 * no form to open, and then this is the way to apply. Null when it says nothing of it.
 *
 * @param {string | null | undefined} post
 * @returns {string | null}
 */
export function whereToWrite(post) {
  const lines = String(post ?? "").split(/\n+|(?<=[.!?])\s+/).map((line) => line.trim()).filter(Boolean);
  // "Contact: Mina Vale" can stand on the line above the address.
  const said = lines.map((line, i) => (i && line.split(/\s+/).length < 4 ? `${lines[i - 1]} ${line}` : line));
  return said.find((line) => line.length <= 400 && ADDRESS.test(line) && APPLYING.test(line.replace(ADDRESS, " ")) && !ANOTHER_MATTER.test(line)) ?? null;
}
