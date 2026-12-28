/** The papers an offer points to by name, such as "Annexure B", and that did not come with it. */

const NAME = '([Aa]nnexure|ANNEXURE|[Aa]nnex|ANNEX|[Aa]ppendix|APPENDIX|Schedule|SCHEDULE|Exhibit|EXHIBIT|Attachment|ATTACHMENT|Enclosure|ENCLOSURE)';
const LABEL = '[A-Z]\\d{0,2}|[IVX]{1,4}|\\d{1,2}';
const GAP = '[\\s"\'“”‘’(–—-]{1,4}';
const ONE = new RegExp(`\\b${NAME}${GAP}(${LABEL})(?![\\p{L}\\p{N}])`, 'gu');
const SOME = new RegExp(`\\b${NAME}[Ss]${GAP}((?:${LABEL})(?:\\s*(?:,|and|&)\\s*(?:${LABEL})(?![\\p{L}\\p{N}]))+)`, 'gu');
/** "Schedule II of the Companies Act" is no paper of theirs. */
const OF_A_LAW = /^[\s,"”’)]*(?:of|to|under) [^.\n]{0,60}\b(?:Act|Code|Rules|Law|Regulations?|Directive)\b/;
/** At the head of its own pages: alone in its line, or with a title after a sign. */
const HEAD = new RegExp(`^[^\\p{L}\\p{N}\\n]*${NAME}${GAP}(${LABEL})[ \\t"'”’)]*(?:[:(–—-][^.\\n]{0,80})?$`, 'gmu');
/** With fewer words than this under it, a head is a line in a list of what they enclose. */
const PAGES = 8;

const nameOf = (word, label) => `${word[0].toUpperCase()}${word.slice(1).toLowerCase()} ${label}`;

/** @param {{ text?: string } | null | undefined} offer @returns {string[]} in the order the offer names them */
export function papersLeftOut(offer) {
  const text = String(offer?.text ?? '');
  const named = [
    ...[...text.matchAll(ONE)].filter((found) => !OF_A_LAW.test(text.slice(found.index + found[0].length))).map((found) => [found.index, nameOf(found[1], found[2])]),
    ...[...text.matchAll(SOME)].flatMap((found) => found[2].split(/\s*(?:,|and|&)\s*/).filter(Boolean).map((label) => [found.index, nameOf(found[1], label)])),
  ].sort(([a], [b]) => a - b).map(([, name]) => name);
  const heads = [...text.matchAll(HEAD)];
  const came = heads.flatMap((head, i) => (text.slice(head.index + head[0].length, heads[i + 1]?.index).split(/\s+/).filter(Boolean).length >= PAGES ? [nameOf(head[1], head[2])] : []));
  return [...new Set(named)].filter((name) => !came.includes(name));
}

/** What to ask for before they sign: the ones that my reading of the offer does not ask for already. */
export function askForPapers(offer) {
  const said = [...(offer.settle ?? []).map(({ what, why }) => `${what} ${why}`), ...(offer.promised ?? []).map(({ promise, note }) => `${promise} ${note}`)].join('\n').toLowerCase();
  const names = papersLeftOut(offer).filter((name) => !new RegExp(`${name.toLowerCase()}(?![a-z0-9])`).test(said));
  return names.length ? { what: new Intl.ListFormat('en').format(names), why: `The offer points to ${names.length === 1 ? 'it, and it is' : 'them, and they are'} not in what you gave me. If you do not have ${names.length === 1 ? 'it' : 'them'}, ask for a copy to read before you sign.` } : null;
}
