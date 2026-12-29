/**
 * One thing of their history as fields in plain words, and its lines again with what they changed. The file stays the truth: what nobody changed goes back to the letter,
 * bold words and links stay on the words they were on, and what I cannot tell apart is a field of its own with its lines as they stand.
 */

/** @typedef {{ open: string, close: string, link?: boolean }} Span @typedef {{ show: string, raw: string, spans: Span[], of?: Span }} Token `of`: the link whose address this is part of. */
/** @typedef {"company" | "place" | "role" | "dates" | "name" | "kind" | "about" | "line" | "part" | "text" | "raw"} Kind */
/** @typedef {{ at: number | null, kind: Kind, value: string, name?: string, deep?: number }} Field `at`: which one of the thing it is, null for a line they added. `name`: what the file calls it. `deep`: how far a line stands under another. */
/** @typedef {{ kind: Kind, raw: string, lead?: string, tail?: string, name?: string, deep?: number, missing?: boolean, at?: number }} Piece `lead` and `tail` hold the words, and go when the words go. `missing`: a place for what the file does not say yet. */
/** @typedef {{ gap: string, pieces: (string | Piece)[] }} Row */

/** "Feb 2023 - Present", with what they add after it, or only how long it was, as someone new says it: "2 months". The agent reads dates by this too. */
const DATES = /^(?:(?=.*(\d{4}|['’]\d\d\b|present|now)).{4,40}|(?:\p{L}{3,10}\.? |\d{1,2}[/.])?\d{4} ?(?:[-–—]|to\b).{1,80}|(?:(?:about|around|roughly|over|almost) )?(?:\d+|an?|one|two|three|four|five|six|nine)[\s-]+(?:weeks?|months?|years?)\b.{0,15})$/iu;
export const isDates = (/** @type {string} */ line) => DATES.test(line);

const WORD = /\s+|[\p{L}\p{N}\p{M}]+|[^\s\p{L}\p{N}\p{M}]/gu;
const MARKS = new RegExp([
  String.raw`\[(?<label>[^\[\]\n]+)\]\((?<url>[^\s()]+(?:\([^\s()]*\)[^\s()]*)*)\)`,
  String.raw`\*\*(?!\s)(?<bold>(?:[^*]|\*(?!\*))+?)(?<!\s)\*\*`,
  String.raw`(?<![\p{L}\p{N}_/\\])_(?=[^_\s])(?<slant>[^_\n]*?[^_\s])_(?![\p{L}\p{N}_/\\])`,
  String.raw`(?<![\p{L}\p{N}*\\])\*(?=[^*\s])(?<star>[^*\n]*?[^*\s])\*(?![\p{L}\p{N}*])`,
  String.raw`${"`"}(?<code>[^${"`"}\n]+)${"`"}`,
  String.raw`\\(?<sign>[*_${"`"}#[\]()~|+.!-])`,
  String.raw`(?<fold>[^\S\n]*\n[^\S\n]*)`,
].join("|"), "gu");

/** The words of a line with the signs around them. @param {string} raw @param {Span[]} [spans] @returns {Token[]} */
function read(raw, spans = []) {
  /** @type {Token[]} */
  const out = [];
  const words = (/** @type {string} */ text, inside = spans, /** @type {Span | undefined} */ of = undefined) => { for (const [show] of text.matchAll(WORD)) out.push({ show, raw: show, spans: inside, ...(of && { of }) }); };
  let at = 0;
  for (const { 0: all, index, groups = {} } of raw.matchAll(MARKS)) {
    words(raw.slice(at, index));
    at = index + all.length;
    const { label, url, bold, slant, star, code, sign } = groups;
    if (label) {
      const span = { open: "[", close: "]", link: true };
      out.push(...read(label, [...spans, span]), { show: " ", raw: "", spans, of: span });
      words(`(${url})`, spans, span);
    } else if (bold ?? slant ?? star) out.push(.../** @type {Token[]} */ (read(bold ?? slant ?? star, [...spans, { open: bold ? "**" : slant ? "_" : "*", close: bold ? "**" : slant ? "_" : "*" }])));
    else if (code) words(code, [...spans, { open: "`", close: "`" }]);
    else out.push({ show: sign ?? " ", raw: all, spans });
  }
  words(raw.slice(at));
  return out;
}
const shown = (/** @type {Token[]} */ tokens) => tokens.map(({ show }) => show).join("");
/** A line of the file as somebody reads it: no signs, and the address of a link after its words. @param {string} raw */
export const wordsOf = (raw) => shown(read(raw));

/** The spans that both begin with. @param {Span[]} a @param {Span[]} b */
const inBoth = (a, b) => { let n = 0; while (n < a.length && a[n] === b[n]) n += 1; return a.slice(0, n); };
const isWord = (/** @type {Token} */ { show }) => /[\p{L}\p{N}]/u.test(show);
const without = (/** @type {Token} */ token, /** @type {Span} */ span) => ({ ...token, spans: token.spans.filter((one) => one !== span) });

/** What stayed and what is new, in order: `[the old one or null, the new words]`, with what is gone as `[the old one, null]`. @param {Token[]} old @param {string[]} now @returns {[Token | null, string | null][]} */
function compare(old, now) {
  let from = 0;
  while (from < old.length && old[from].show === now[from]) from += 1;
  let end = 0;
  while (end < Math.min(old.length, now.length) - from && old[old.length - 1 - end].show === now[now.length - 1 - end]) end += 1;
  const [a, b] = [old.slice(from, old.length - end), now.slice(from, now.length - end)];
  // shortcut: two whole pages of new words count as all new, and only their bold is lost. Compare them in parts if a field ever holds that much.
  const most = a.length * b.length > 4e6 ? [] : Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  if (most.length) for (let i = a.length - 1; i >= 0; i -= 1) for (let j = b.length - 1; j >= 0; j -= 1) most[i][j] = a[i].show === b[j] ? most[i + 1][j + 1] + 1 : Math.max(most[i + 1][j], most[i][j + 1]);
  /** @type {[Token | null, string | null][]} */
  const middle = [];
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (most.length && i < a.length && j < b.length && a[i].show === b[j]) middle.push([a[i++], b[j++]]);
    else if (i < a.length && (j === b.length || !most.length || most[i + 1][j] >= most[i][j + 1])) middle.push([a[i++], null]);
    else middle.push([null, b[j++]]);
  }
  return [...old.slice(0, from).map((token) => /** @type {[Token, string]} */ ([token, token.show])), ...middle, ...old.slice(old.length - end).map((token) => /** @type {[Token, string]} */ ([token, token.show]))];
}

/** The same line in the words they gave it. Each word that stayed keeps its signs, and so does what they typed in the middle of them. @param {string} raw @param {string} said */
export function inFile(raw, said) {
  said = said.replace(/\s*\n\s*/g, " ");
  const old = read(raw);
  if (shown(old) === said) return raw;
  const whole = old.length ? old.reduce((spans, token) => inBoth(spans, token.spans), old[0].spans) : [];
  const steps = compare(old, said.match(WORD) ?? []);
  /** @type {Token[]} */
  let out = [];
  const stayed = (/** @type {number} */ i) => Boolean(steps[i][0]) && steps[i][1] !== null;
  for (let i = 0; i < steps.length;) {
    if (stayed(i)) { out.push(/** @type {Token} */ (steps[i][0])); i += 1; continue; }
    const from = i;
    while (i < steps.length && !stayed(i)) i += 1;
    const run = steps.slice(from, i);
    const gone = run.flatMap(([token]) => token ?? []);
    const beside = gone.length ? gone : [out.at(-1), steps[i]?.[0]].flatMap((token) => token ?? []);
    const spans = !gone.length && beside.length < 2 ? whole : beside.reduce((all, token) => inBoth(all, token.spans), beside[0].spans);
    const of = gone.length && gone.every((token) => token.of && token.of === gone[0].of) ? gone[0].of : undefined;
    out.push(...run.flatMap(([, words]) => (words === null ? [] : [{ show: words, raw: words, spans, ...(of && { of }) }])));
  }
  const kept = new Set(steps.flatMap(([token, words]) => (token && words !== null ? [token] : [])));
  // Bold is on words. When none of those is left, it goes, except where the whole line was bold. A link needs its words and its address.
  const stays = (/** @type {Span} */ span) => {
    const [mine, address] = [out.filter(({ spans }) => spans.includes(span)), out.filter(({ of }) => of === span)];
    if (!span.link) return whole.includes(span) || mine.some((token) => kept.has(token) && isWord(token));
    return mine.some(isWord) && address.length > 3 && address[0].raw === "" && address[1].show === "(" && address.at(-1)?.show === ")" && !address.slice(1).some(({ show }) => /\s/.test(show));
  };
  for (const [span, still] of [...new Set(old.flatMap(({ spans }) => spans))].map((one) => /** @type {[Span, boolean]} */ ([one, stays(one)]))) {
    if (!still) { out = out.map((token) => (token.of === span ? { ...token, raw: token.show } : without(token, span))); continue; }
    // A sign with a space right inside it is none.
    const inside = out.flatMap(({ spans }, at) => (spans.includes(span) ? [at] : []));
    for (const ends of [inside, inside.toReversed()]) for (const at of ends) { if (out[at].show.trim()) break; out[at] = without(out[at], span); }
  }
  let [text, open] = ["", /** @type {Span[]} */ ([])];
  for (const { raw: words, spans } of [...out, { raw: "", spans: [] }]) {
    const same = inBoth(open, spans).length;
    text += open.slice(same).reverse().map(({ close }) => close).join("") + spans.slice(same).map((span) => span.open).join("") + words;
    open = spans;
  }
  return wordsOf(text) === said ? text : said;
}

const BULLET = /^(\s*(?:[-*+•]|\d+[.)])(?:\s+|$)(?:\[[ xX]\]\s+)?)(.*)$/;
/** A line that holds no words: a rule, or the one under a title. */
const RULE = /^\s*(?:([-*_])(?:\s*\1){2,}|=+)\s*$/;
const NAMED = /^(\s*(?:\*\*([^*]+?):\*\*|\*\*([^*]+?)\*\*:|(\p{Lu}[\p{L}\p{N} &/]{1,30}):)\s+)(\S.*?)(\s*)$/u;
/** "- **Kite** (Open Source) -- A small thing": the name, what kind it is, and what it is. */
const HEAD = /^(\*\*)([^*]+?)(:?\*\*:?)(?:(\s*\()((?:[^()]|\([^()]*\))*)(\)))?(\s*(?:--|[\u2013\u2014:-])\s+|\s+|$)([\s\S]*?)$/;
const WRAPPED = 60;
/** The parts whose things are jobs, the way cv-text.mjs finds them, and the ones whose things are made. */
export const isJobs = (/** @type {string} */ part) => /experience|employment/i.test(part);
const isMade = (/** @type {string} */ part) => /project|experiment|case.?stud|open.?source/i.test(part);

/** The lines of one thing, each with its fields and everything around them. Put together again they are the same lines. @param {string} text @param {string} part @returns {Row[]} */
function rowsOf(text, part) {
  const lines = text.split("\n");
  const [headed, job] = [/^#{1,6}\s/.test(lines[0]), /^###\s/.test(lines[0]) && isJobs(part)];
  /** @type {Row[]} */
  const rows = [];
  let [gap, at] = ["", 0];
  const push = (/** @type {(string | Piece)[]} */ ...pieces) => { rows.push({ gap, pieces }); gap = ""; };
  /** The lines from here on for as long as `goesOn`, as one. */
  const take = (/** @type {(line: string, before: string) => boolean} */ goesOn) => { const from = at; at += 1; while (at < lines.length && goesOn(lines[at], lines[at - 1])) at += 1; return lines.slice(from, at).join("\n"); };
  /** Its words, and the spaces after them. */
  const ends = (/** @type {string} */ words) => /** @type {[string, string]} */ ([words.trimEnd(), words.slice(words.trimEnd().length)]);
  const special = (/** @type {string} */ line) => /^\s*(?:<!--|```|\||#{1,6}\s)/.test(line) || RULE.test(line);
  const first = { role: false, dates: false };
  let block = 0;

  while (at < lines.length) {
    const line = lines[at];
    if (!line.trim()) { gap += `${line}\n`; at += 1; continue; }
    if (at === 0 && headed) {
      const [, sign, words] = /** @type {RegExpMatchArray} */ (line.match(/^(#{1,6}\s+)(.*)$/s));
      const [title, tail] = ends(words);
      const [, company, dash, place] = (job && title.match(/^(.*?)( (?:--|\u2014) )(.*)$/s)) || [null, title, " -- ", null];
      push(sign, { kind: job ? "company" : "name", raw: company }, ...(job ? [{ kind: /** @type {Kind} */ ("place"), raw: place ?? "", lead: dash, missing: place === null }] : []), tail);
      at += 1;
    } else if (/^\s*<!--/.test(line)) push({ kind: "raw", raw: take((_, before) => !before.includes("-->")) });
    else if (/^\s*```/.test(line)) { let open = true; push({ kind: "raw", raw: take((next) => { const more = open; if (/^\s*```/.test(next)) open = false; return more; }) }); }
    else if (/^\s*\|/.test(line)) push({ kind: "raw", raw: take((next) => /^\s*\|/.test(next)) });
    else if (RULE.test(line)) { push(line); at += 1; }
    else if (BULLET.test(line)) {
      const [, sign] = /** @type {RegExpMatchArray} */ (line.match(BULLET));
      const [words, tail] = ends(take((next) => /^\s+\S/.test(next) && !BULLET.test(next) && !special(next)).slice(sign.length));
      const [, open, name, close, before, kind, after, dash, about] = (!rows.length && words.match(HEAD)) || [];
      if (name && (close.includes(":") || kind !== undefined || /[^\s]/.test(dash) || !about)) {
        const made = isMade(part);
        push(sign, { kind: "name", raw: name, lead: open, tail: close },
          ...(kind !== undefined || made ? [{ kind: /** @type {Kind} */ ("kind"), raw: kind ?? "", lead: before ?? " (", tail: after ?? ")", missing: kind === undefined }] : []),
          { kind: "about", raw: about, lead: about ? dash : close.includes(":") ? " " : " -- ", missing: !about }, tail);
      } else push({ kind: "line", raw: words, lead: sign, tail, deep: Math.min(2, Math.floor((sign.match(/^\s*/)?.[0] ?? "").replaceAll("\t", "  ").length / 2)) });
    } else {
      const [indent, words, tail] = [line.match(/^\s*/)?.[0] ?? "", ...ends(line.trimStart())];
      const isRole = job && !first.role && words.startsWith("**");
      const [, label, bold, bolder, named, value, rest] = (!isRole && line.match(NAMED)) || [];
      const dated = headed && isDates(words) && (block ? !label && rows.at(-1)?.pieces.some((piece) => typeof piece !== "string" && piece.kind === "part") : !first.dates);
      if (isRole) { first.role = true; push(indent, { kind: "role", raw: words }, tail); at += 1; }
      else if (dated) { first.dates ||= !block; push(indent, { kind: "dates", raw: words }, tail); at += 1; }
      else if (label) { push(label, { kind: "text", raw: value, name: bold ?? bolder ?? named }, rest); at += 1; }
      else if (/^#{4,6}\s/.test(words) || (headed && /^\*\*[^*]+\*\*/.test(words))) {
        const sign = words.match(/^#+\s+/)?.[0] ?? "";
        block += 1;
        push(indent + sign, { kind: "part", raw: words.slice(sign.length) }, tail);
        at += 1;
      } else {
        const sign = line.match(/^\s*(?:>\s*)*/)?.[0] ?? "";
        const [all, end] = ends(take((next, before) => before.length >= WRAPPED && Boolean(next.trim()) && !special(next) && !BULLET.test(next) && !NAMED.test(next) && !/^\s*(?:\*\*|>)/.test(next) && !(headed && isDates(next.trim()))).slice(sign.length));
        push(sign, { kind: "text", raw: all }, end);
      }
    }
  }
  if (gap) rows.push({ gap: gap.slice(0, -1), pieces: [] });
  if (job) {
    // What the file does not say yet has its place too: the title under the company, and the dates under the title. A remark right under the company can say that nobody may see this job, and only there.
    if (!first.role) rows.splice(rows[1]?.pieces.some((piece) => typeof piece !== "string" && piece.raw.startsWith("<!--")) ? 2 : 1, 0, { gap: "\n", pieces: [{ kind: "role", raw: "", lead: "**", tail: "**", missing: true }] });
    if (!first.dates) rows.splice(rows.findIndex(({ pieces }) => pieces.some((piece) => typeof piece !== "string" && piece.kind === "role")) + 1, 0, { gap: "", pieces: [{ kind: "dates", raw: "", missing: true }] });
  }
  const back = rows.filter((row) => !unwritten(row)).map(({ gap: before, pieces }) => before + pieces.map((piece) => (typeof piece === "string" ? piece : piece.missing ? "" : (piece.lead ?? "") + piece.raw + (piece.tail ?? ""))).join("")).join("\n");
  const safe = back === text ? rows : [{ gap: "", pieces: [{ kind: /** @type {Kind} */ ("raw"), raw: text }] }];
  let n = 0;
  for (const { pieces } of safe) for (const piece of pieces) if (typeof piece !== "string") piece.at = n++;
  return safe;
}
const piecesOf = (/** @type {Row} */ { pieces }) => pieces.flatMap((piece) => (typeof piece === "string" ? [] : [piece]));
const unwritten = (/** @type {Row} */ row) => row.pieces.length > 0 && piecesOf(row).length === row.pieces.length && piecesOf(row).every(({ missing }) => missing);

/** @param {string} text the lines of one thing @param {string} part the name of the part it stands in @returns {Field[]} */
export const fieldsOf = (text, part) => rowsOf(text, part).flatMap(piecesOf).map(({ at = null, kind, raw, name, deep }) => ({ at, kind, value: kind === "raw" ? raw : wordsOf(raw), ...(name && { name: wordsOf(name) }), ...(deep && { deep }) }));

/** Why the lines cannot be written the way they are now. */
export class NotLikeThat extends Error {}
const NAMES = { company: "Write where you worked, or press Delete to take this job out.", name: "Write its name, or press Delete to take it out.", line: "The first line is empty, and the rest would go to the one above it. Write something in it, or press Delete to take all of it out." };
/** How a line can begin: a list, words, or under another one. */
const begins = (/** @type {string} */ line) => (/^(?:[-*+•]|\d+[.)])[^\S\n]/.test(line) ? 2 : /^\S/.test(line) ? 1 : 0);

/**
 * The lines with what they changed in the fields. A line that they emptied goes, and one that they added stands after the field it stands after here. A field that is not in `sent` stays.
 * @param {string} text the lines when they began @param {Pick<Field, "at" | "value">[]} sent @param {string} part @returns {string}
 */
export function withFields(text, sent, part) {
  const rows = rowsOf(text, part);
  const said = new Map(sent.flatMap(({ at, value }) => (at === null ? [] : [[at, value]])));
  /** @type {Map<number, string[]>} */
  const added = new Map();
  let after = 0;
  for (const { at, value } of sent) if (at !== null) after = at; else added.set(after, [...(added.get(after) ?? []), value]);
  const isLine = (/** @type {Row | undefined} */ row) => Boolean(row && piecesOf(row).some(({ kind }) => kind === "line"));
  const between = rows.find((row, i) => isLine(row) && isLine(rows[i - 1]))?.gap ?? "";
  const clean = (/** @type {string} */ words) => (RULE.test(words) ? "" : words.replace(/\s+/g, " ").trim());
  const isList = /skill|language/i.test(part);
  /** What one thing is, over as many lines as they like. A line of its own would be another thing. */
  const inOne = (/** @type {string} */ words) => words.split("\n").map((line) => clean(line).replace(/^[-*+•]\s+/, "").replace(isList ? /,$/ : "", "")).filter(Boolean).join(isList ? ", " : " ");

  /** @type {string[]} */
  const out = [];
  let [carried, lastSign, count] = ["", rows.map((row) => piecesOf(row).find(({ kind }) => kind === "line")?.lead).find(Boolean)?.replace(/\S$/, "$& ") ?? "- ", 0];
  rows.forEach((row, i) => {
    /** @type {string[]} */
    const more = [];
    let empty = piecesOf(row).length > 0;
    const written = row.pieces.map((piece) => {
      if (typeof piece === "string") return piece;
      const { at = 0, kind, raw, lead = "", tail = "", missing } = piece;
      const now = said.get(at);
      const same = now === undefined || now === (kind === "raw" ? raw : wordsOf(raw));
      if (same) { if (!missing) empty = false; more.push(...(added.get(at) ?? [])); return missing ? "" : lead + raw + tail; }
      const [words, ...others] = kind === "raw" ? [now.trim() && now] : kind === "line" ? now.split("\n").map(clean).filter(Boolean) : [kind === "about" ? inOne(now) : clean(now)];
      more.push(...others, ...(added.get(at) ?? []));
      if (!words) {
        if (kind === "company" || (kind === "name" && row === rows[0])) throw new NotLikeThat(NAMES[kind]);
        return "";
      }
      empty = false;
      if (kind === "raw") return words;
      const typed = words.replace(/^(?:#{1,6}|[-*+•>])\s+/, "");
      // The dash between a company and its place, and the brackets around a kind, are signs of the file.
      const bare = kind === "company" || kind === "place" ? typed.replace(/ (?:--|\u2014)(?= )/g, " -") : kind === "kind" ? typed.replace(/^\(([^()]*)\)$/, "$1") : typed;
      if (kind === "dates" && !isDates(bare)) throw new NotLikeThat("I cannot read these dates. Write them like “Jan 2022 - Mar 2024”, or “2022 - now”.");
      // A paragraph over more lines would fall apart where one of them gets short, and a title that is not bold is no title.
      const line = inFile(kind === "text" ? raw.replace(/\s*\n\s*/g, " ") : raw, bare);
      const asKind = /^(?:role|part)$/.test(kind) && raw.startsWith("**") && !line.startsWith("**") ? `**${bare}**` : line;
      return (kind === "line" ? lead.replace(/\S$/, "$& ") : lead) + asKind + tail;
    }).join("");
    const sign = piecesOf(row).find(({ kind }) => kind === "line")?.lead ?? (/^\s*(?:[-*+•]|\d+[.)])\s/.test(written) ? written.match(BULLET)?.[1] : undefined);
    if (sign) [lastSign, count] = [sign.replace(/\S$/, "$& "), 0];
    if (!empty) {
      // The first line of a list that is gone leaves its place, and the empty line above it, to the next one.
      out.push((carried.length > row.gap.length ? carried : row.gap) + written);
      carried = "";
    } else if (!unwritten(row) && row.gap.length > carried.length) carried = row.gap;
    for (const words of more.map(clean).filter(Boolean)) {
      count += 1;
      const listedAbove = Boolean(sign) && !empty;
      out.push((listedAbove || count > 1 ? between : carried || (isLine(rows[i + 1]) ? rows[i + 1].gap : "\n")) + lastSign.replace(/\d+/, (n) => String(Number(n) + (listedAbove || !sign ? count : count - 1))) + words.replace(/^[-*+•]\s+/, ""));
      carried = "";
    }
  });
  const next = out.join("\n");
  if (next && begins(next.replace(/^(?:[^\S\n]*\n)+/, "")) < begins(text)) throw new NotLikeThat(NAMES.line);
  return next;
}
