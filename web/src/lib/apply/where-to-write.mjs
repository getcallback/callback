const ADDRESS = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
/** The words of applying, in the languages posts are read in. */
const APPLYING = /\b(?:send|apply|application|write|e-?mail|cv|r[eé]sum[eé]|cover letter|contact|reach|bewerb\w*|lebenslauf|unterlagen|envi\w+|candidat\w*|curr[ií]cul\w*|postul\w*|contato|contacto|sollicit\w*)\b/i;
/** Posts also give addresses for these, and nobody applies there. */
const ANOTHER_MATTER = /\b(?:accommodation|adjustment|accessib|disabilit|privacy|data protection|gdpr|datenschutz|fraud|scam|phishing|suspicious|press\b|agenc|unsubscribe)/i;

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
