/**
 * Whether a figure on a line of a CV is the one their history gives, and gives for the same thing. A number is read as a careful
 * recruiter reads it: "50K" is 50,000, "by half" is 50%, "dozens" is at least 24, and "over 40%" is true of 43% and not of 38%.
 */
import { extractSkills } from '../engine/skill-extract.mjs';
import { inDigits, moneyIn } from '../web/src/lib/money.mjs';
import { isPast } from './full-words.mjs';
import { CARRIES, digitsOnly, historyLines, isForeign, knownNumbers, MONTH, NUMBER, numbers, plainNumber, standsIn, start, unlinked } from './grounding.mjs';

/** Whether a verb says that a figure went down, up, or only that it moved. */
export const MOVES = { cut: -1, reduced: -1, lowered: -1, shortened: -1, decreased: -1, raised: 1, increased: 1, grew: 1, lifted: 1, took: 0, brought: 0, moved: 0 };
const SECONDS = { ms: 0.001, millisecond: 0.001, s: 1, sec: 1, second: 1, min: 60, minute: 60, h: 3600, hr: 3600, hour: 3600, day: 86_400, week: 604_800, month: 2_629_800, quarter: 7_889_400, year: 31_557_600, yr: 31_557_600 };
export const secondsIn = (unit = '') => SECONDS[unit] ?? SECONDS[unit.replace(/s$/, '')];
const SCALE = { k: 1e3, thousand: 1e3, l: 1e5, lakh: 1e5, m: 1e6, mn: 1e6, million: 1e6, cr: 1e7, crore: 1e7, b: 1e9, bn: 1e9, billion: 1e9 };
export const scaleOf = (unit = '') => SCALE[unit] ?? SCALE[unit.replace(/s$/, '')];

const MANY = { dozens: 24, hundreds: 200, thousands: 2000, millions: 2e6, billions: 2e9 };
const TIMES = { doubl: 2, tripl: 3, quadrupl: 4 };
const CHANGE = 'less|fewer|lower|faster|slower|quicker|more|higher|cheaper|shorter|smaller|larger|bigger|better';
/** "By a third" and "a third of" are parts. "A third party" and "one release a quarter" are none. */
const part = (words) => new RegExp(`(?<=\\b(?:by|to|than|over|under|nearly|almost|about|around|roughly) )(?:${words})\\b(?!-| part)|(?<!\\b(?:first|second|latter|other) )\\b(?:${words})(?= (?:of|${CHANGE})\\b)`, 'gi');
/** The same text with every number in figures. "≈" stands before a part or a multiple said in words, and "≳" before a word that only says "many". */
const spelled = (text) => inDigits(unlinked(text).replaceAll('**', '').replace(/\bsub-(?=\d)/gi, 'under ')
  .replace(/\b(tens|hundreds) of thousands\b(?: of\b)?/gi, (_, many) => (/^t/i.test(many) ? '≳20000' : '≳200000'))
  .replace(/\b(dozens|hundreds|thousands|millions|billions)\b(?: of\b)?/gi, (_, many) => `≳${MANY[many.toLowerCase()]}`)
  .replace(/\bone\b(?![ -](?:hundred|thousand|million|billion|lakh|crore|dozen|third|quarter|second|minute|hour|day|week|month|year)s?\b)/gi, 'a')
  .replace(/\b(half )?an? (?=(?:thousand|million|billion|lakh|crore)\b)/gi, (_, half) => (half ? '0.5 ' : '1 ')).replace(/\ba hundred\b/gi, '100')
  .replace(/\bhalf a dozen\b/gi, '6').replace(/\b(?:a|one) dozen\b/gi, '12').replace(/\ba couple(?: of)?\b/gi, '2')
  .replace(/\b(doubl|tripl|quadrupl)(?:ed|ing)\b(?! (?:down|as)\b)|\b(doubl|tripl)e(?= (?:the|our|their|its)\b)|\btwice(?= (?:as|the)\b)/gi, (_, done, two) => `≈${TIMES[(done ?? two ?? 'doubl').toLowerCase()]}x`)
  .replace(/\bhalv(?:ed|ing)\b|\b(?:by|in) half\b/gi, 'by ≈50%').replace(/\bhalf an? (?=(?:second|minute|hour|day|year)\b)/gi, '0.5 ')
  .replace(/(?<!\b(?:first|second|latter|other) )\bhalf(?= (?:the|as)\b)/gi, '≈50%').replace(part('half'), '≈50%')
  .replace(part('(?:a|one) third'), '≈33.3%').replace(part('two[ -]thirds'), '≈66.7%').replace(part('(?:a|one) quarter'), '≈25%').replace(part('three[ -]quarters'), '≈75%'))
  .replace(/\b(\d+) dozen\b/gi, (_, n) => n * 12).replace(/\b(\d+) and a half\b/gi, '$1.5');

const TIME = '(?:ms|milliseconds?|s|secs?|seconds?|mins?|minutes?|h|hrs?|hours?|days?|weeks?|months?|quarters?|years?|yrs?)';
const END = '(?![\\p{L}\\p{N}])';
const TOKEN = new RegExp([
  `(?<sign>(?:[A-Z]{0,2}[$€£₹¥]|\\b(?:USD|EUR|GBP|INR|CHF|SGD|AUD|CAD|AED|[Rr]s\\.?)(?!\\p{L}))\\s?)?(?<n>${NUMBER})(?<scale>[kKmMbBL]${END}|\\s?(?:[KM]|[mb]n|Bn|[Cc]r|[Tt]housand|[Mm]illion|[Bb]illion|[Ll]akhs?|[Cc]rores?)${END})?`
    + `(?:(?<share>\\s?(?:%|per ?cent${END}|pct${END}|percentage points?))|(?<times>\\s?[x×]${END}|[ -]?fold\\b| times(?= (?:as|the|${CHANGE})\\b))|[\\s-]?(?<time>${TIME})${END}|\\s?(?<bytes>[KMGTP])i?B${END}|(?<cents>\\s?(?:cents?|paise|pence)${END})|(?<money>\\s?(?:dollars?|euros?|pounds?|rupees?|USD|EUR|GBP|INR|[$€£₹])${END}))?(?!\\p{L}|\\p{N}|[/:]\\d)(?<plus>\\+| or more\\b)?`,
  '(?<name>\\d[\\p{L}\\p{N}.,/:]*[\\p{L}\\p{N}]|\\d)', '(?<word>\\p{L}[\\p{L}\\p{N}]*(?:[.\'’-]?[\\p{L}\\p{N}]+)*)', '(?<stop>[.,;:()!?|–—]|->|→)',
].join('|'), 'gu');

/** What stands before a figure and says that it is not the exact one. */
const BOUNDS = [['nearly', /\b(?:nearly|almost|close to|approaching|just (?:under|below|short of|shy of))$/], ['least', /\b(?:at least|a minimum of|upwards of)$/], ['over', /\b(?:over|above|more than|exceeding)$/],
  ['most', /\b(?:up to|at most|a maximum of)$/], ['under', /\b(?:under|below|less than|fewer than|within)$/], ['about', /(?:\b(?:about|around|roughly|approximately|approx\.?|some|circa)|~)$/]];
/** Words that end the name of what is counted. */
const LINK = /^(?:an?|the|and|or|but|in|on|at|for|to|from|by|with|without|across|over|under|per|each|every|which|that|who|as|after|before|while|then|since|during|using|via|into|within|between|of|was|were|is|are|now|against|it|its|our|their|his|her|all|has|had|have|not)$/;
const PERIODS = { hourly: 'hour', daily: 'day', nightly: 'day', weekly: 'week', monthly: 'month', quarterly: 'quarter', yearly: 'year', annual: 'year', annually: 'year' };
const PERIOD = /^(?:second|sec|minute|min|hour|day|week|month|quarter|year)$/;
/** The numbers of a level, a release or a rule say which one it is. */
const WHICH = /^(?:level|tier|phase|grade|version|v|class|type|section|layer|series|stage|round|severity|article|no|q|fy)$/;
const SAID_OF = /^(?:nearly|almost|roughly|around|about|over|under|least|most|than|times|faster|slower|lower|higher|fewer|less|more|percent|said|asked)$/;
const says = (word) => word.length > 2 && !LINK.test(word) && !CARRIES.has(word) && !(word in MOVES) && !isPast(word) && !PERIOD.test(word) && !(word in PERIODS) && !SAID_OF.test(word) && !secondsIn(word);
const stemOf = (word) => start(word === 'people' ? 'person' : word);

/**
 * A text as its figures and its words, each with its place (`at`), so that what stands beside a figure can be found. A pause counts as three words.
 * `kind`: what the figure can be compared with. `role`: "by", "from" or "to". `which`: a number that only names something, such as a year, "S3" or "Java 17".
 */
export function read(text) {
  const all = spelled(text);
  const tokens = [...all.matchAll(TOKEN)];
  const [figures, words, periods] = [[], new Map(), new Set()];
  let at = 0;
  tokens.forEach((token, i) => {
    const { n, sign, scale, share, times, time, bytes, cents, money, plus, name, word, stop } = token.groups;
    const [before, after] = [tokens[i - 1]?.groups.word ?? '', tokens[i + 1]?.groups.word ?? ''];
    if (stop) { at += 3; return; }
    if (word) {
      if (/\d/.test(word)) figures.push({ said: word, which: true });
      const low = word.toLowerCase();
      if (/^(?:and|but|while|then|plus)$/.test(low)) at += 3;
      else if (LINK.test(low)) at += 1;
      if (PERIODS[low]) periods.add(PERIODS[low]);
      if (PERIOD.test(low) && /^(?:per|an?|each|every)$/i.test(before)) periods.add(low.slice(0, 3) === 'sec' ? 'second' : low);
      for (const one of low.split(/[-'’.]/).filter(says)) words.set(stemOf(one), [...(words.get(stemOf(one)) ?? []), (at += 1)]);
      return;
    }
    if (name) { figures.push({ said: name, which: true }); return; }
    at += 1;
    const loose = !(sign || share || times || time || bytes || cents || money);
    const [value, plain] = [Number(plainNumber(n)), loose && !scale];
    const lead = all.slice(Math.max(0, token.index - 40), token.index);
    const [, front, mark] = lead.match(/^(.*?)\s*([≈≳]?)\s*$/s);
    const [bound, clue] = BOUNDS.find(([, words]) => words.test(front.toLowerCase())) ?? [];
    const rest = (clue ? front.slice(0, front.toLowerCase().search(clue)) : front).trimEnd();
    const dated = plain && !mark && ((/^(?:19|20)\d\d$/.test(n)) || (value < 32 && [before, after].some((one) => MONTH.test(one.toLowerCase()))));
    const named = plain && !mark && !clue && !(value > 0 && value < 1) && /[\p{L}@#]$/u.test(front) && (/[@#]$/.test(front) || WHICH.test(before.toLowerCase()) || extractSkills(before).size > 0 || (/^\p{Lu}/u.test(before) && /[\p{L}\p{N},]\s+\S+$/u.test(front)));
    if (!Number.isFinite(value) || /^0\d/.test(n) || dated || named) { figures.push({ said: n, which: true, next: after.toLowerCase(), value }); return; }
    const kind = share || (plain && value > 0 && value < 1) ? '%' : times ? 'x' : time ? 'time' : bytes ? 'bytes' : sign || cents || money ? 'money' : 'count';
    const nouns = [];
    for (let next = i + 1; kind === 'count' && next < tokens.length && nouns.length < 4; next += 1) {
      const { word: noun } = tokens[next].groups;
      if (!noun || LINK.test(noun.toLowerCase())) break;
      if (!PERIODS[noun.toLowerCase()]) nouns.push(...noun.toLowerCase().split('-').map(stemOf));
    }
    const [, group] = rest.match(/(\p{L}+) of$/u) ?? [];
    // "A team of 3" and "payouts 31, now 0".
    const last = rest.replace(/\s(?:from|to|was|were|now|down|up|by)$/i, '').match(/(\p{L}+)$/u)?.[1].toLowerCase() ?? '';
    const own = nouns.length || kind !== 'count' ? null : group ?? (says(last) ? last : null);
    if (own) nouns.push(stemOf(own.toLowerCase()));
    const tail = all.slice(token.index + token[0].length);
    figures.push({
      said: token[0].trim(), n: plainNumber(n), kind, at, nouns, words: Boolean(mark), many: mark === '≳', bound: mark === '≳' ? 'least' : plus ? 'least' : bound ?? (mark ? 'part' : null),
      size: (scale ? scaleOf(scale.trim().toLowerCase()) ?? 1 : 1) * (time ? secondsIn(time.toLowerCase()) : bytes ? 1000 ** ' KMGTP'.indexOf(bytes) : cents ? 0.01 : 1), value: kind === '%' && !share ? value * 100 : value,
      currency: kind === 'money' ? moneyIn(token[0])[0]?.currency : null, years: /^y/i.test(time ?? ''), across: kind === 'count' && /\bover$/i.test(front), open: loose && (!nouns.length || (own && !group)), alone: loose && !nouns.length, scaled: Boolean(scale), joined: /^-\p{L}/u.test(tail) && !time,
      per: tail.match(/^(?:\s+[\p{L}-]+){0,4}?\s*(?:\b(?:per|an?|each|every)\s+|\/\s?)(second|sec|s|minute|min|hour|day|week|month|quarter|year)\b/iu)?.[1].toLowerCase().replace(/^(?:s|sec|min)$/, (short) => (short === 'min' ? 'minute' : 'second')) ?? null,
      role: /^(?:\s+[\p{L}-]+){0,3}\s*(?:->|→)/u.test(tail) || /\b(?:from|(?:was|were)(?: taking| at)?|against|versus|vs\.?|instead of)$|\b(?:before (?:this|that|it)|earlier)\b[^.,;]{0,30}$/i.test(rest) || /^[^.;\d]{0,30}\bnow\b/i.test(tail) ? 'from' : /(?:\b(?:to|now(?: (?:it )?(?:is|takes?|at))?)|->|→)$|\bafter (?:this|that|it)\b[^.,;]{0,20}$/i.test(rest) || /^[^.;\d]{0,20}\b(?:down|up) from\b/i.test(tail) ? 'to'
        : /\b(?:by|down|up)$/i.test(rest) || new RegExp(`^\\s*(?:${CHANGE}|down|up|reduction|increase|improvement|drop|decrease|growth|rise|cut)\\b`, 'i').test(tail) ? 'by' : null,
    });
  });
  // "From 50 to 12 minutes" and "5 minutes against 95": a number alone takes the unit and the noun of the one it is held against.
  const counted = figures.filter(({ which }) => !which);
  counted.forEach((one, i) => {
    const [last, next] = [counted[i - 1], counted[i + 1]];
    const taken = last?.role === 'from' || (last?.role === 'to' && counted[i - 2]?.role === 'from');
    const other = one.role === 'from' ? (next?.role === 'to' ? one.open && !next.open && next : one.alone && !taken && last) : one.role === 'to' && one.alone && last;
    if (other && !(one.kind === '%' && other.kind === 'count')) Object.assign(one, { kind: other.kind, nouns: other.nouns, years: other.years, per: one.per ?? other.per, value: Number(one.n), size: one.scaled ? one.size : other.kind === 'time' || other.kind === 'bytes' || (other === next && Number(one.n) < 1000) ? other.size : 1 });
  });
  for (const one of counted) one.value *= one.size;
  counted.forEach((one, i) => {
    const next = counted[i + 1];
    if (!one.role || !next || [one.role, next.role].sort().join() !== 'from,to') return;
    const [from, to] = one.role === 'from' ? [one, next] : [next, one];
    from.pair = to.pair = true;
    to.was = from.value;
  });
  // "Used by 12 teams" and "feedback from 12 teams" say nothing about a change.
  for (const one of counted) if (one.kind === 'count' && !one.pair) one.role = null;
  return { figures, words, periods };
}

/** The history, each line with its figures and the words of the heading it stands under. `answer`: they said it to me, and the question it belongs to is not there. @param {string[]} lines */
function readHistory(lines) {
  let head = [];
  return lines.map((line) => {
    const foreign = isForeign(line);
    const one = { ...read(foreign ? digitsOnly(line) : line), line: line.replace(/^[-*]\s+/, ''), foreign };
    const heading = /^#{1,6} |^\*\*[^*]+\*\*$/.test(line);
    if (heading) head = [...one.words.keys()];
    return { ...one, has: new Set([...one.words.keys(), ...head]), answer: /(?:^\W*|: )".*"$/.test(line) };
  });
}

const near = (a, b, by = 1e-6) => Math.abs(a - b) <= by * Math.max(1, Math.abs(b));
/** A change that a line gives by its two ends, for "halved" and "doubled": from 10 days to 5 is 50% less. A figure worked out from them stays a sum nobody gave. */
function changes({ figures }, line) {
  const fast = /\b(?:fast|quick|speed)/i.test(line);
  return figures.flatMap((one) => [
    ...(one.was && one.value ? [one.value < one.was ? { ...one, kind: '%', role: 'by', value: (1 - one.value / one.was) * 100 } : { ...one, kind: 'x', role: 'by', value: one.value / one.was }] : []),
    ...(one.was > one.value && fast && one.kind === 'time' ? [{ ...one, kind: 'x', role: 'by', value: one.was / one.value }] : []),
    ...(one.kind === '%' && one.role !== 'from' && one.role !== 'to' && one.value >= 100 ? [{ ...one, kind: 'x', value: 1 + one.value / 100 }] : []),
  ]);
}

/** Whether what a line says is true when the history gives `own`: the same number, or a rounder one that claims less. `less`: a lower number is the better one. */
function holds(said, own, less) {
  const same = near(said.value, own.value) || ((said.words || own.words) && said.kind === '%' && Math.abs(said.value - own.value) <= 0.7);
  if ((own.many && !said.many) || (own.currency && said.currency && own.currency !== said.currency)) return false;
  if (own.bound === 'nearly' || own.bound === 'most') return same && ['nearly', 'most', 'about', 'part', 'under'].includes(said.bound);
  if (own.bound === 'under') return same || (said.bound === 'under' && said.value > own.value);
  // "1.2 million" for 1,234,567.
  if (said.scaled && !said.bound && own.value > said.value && own.value < said.value * 1.05 && own.n.length > said.n.length) return true;
  // "Over 2 weeks" can say how long it took, and "search over 60,000 pages" what it searches.
  const over = said.bound === 'over' && !(said.across && same) && !(said.kind === 'time' && !said.years);
  if (same) return !over || own.bound === 'over' || own.bound === 'least';
  if (over || said.bound === 'least' || said.bound === 'part') return own.value > said.value;
  if (said.bound === 'under') return own.value < said.value;
  if (said.bound === 'nearly') return own.value < said.value && own.value >= said.value * (said.words ? 0.92 : 0.95);
  return said.bound === 'about' && (less ? own.value < said.value && own.value * 1.25 >= said.value : own.value > said.value && own.value <= said.value * 1.25);
}
const unlike = (one, other) => one.role && other.role && one.role !== other.role;
const fits = (said, own) => !(unlike(said, own) && !near(said.value, 50)) && !(said.per && own.per && said.per !== own.per);
const shares = (one, other) => one.nouns.filter((noun) => other.nouns.includes(noun)).length;

/**
 * Each figure of a line beside the one of their history that proves it (`by`), or why none does. The history can hold the number and still say it
 * of something else, so the words around it decide: they have to stand in the line that has the number, and no other figure may fit them better.
 * @param {ReturnType<typeof readHistory>} own
 */
function proofs(line, own) {
  const { figures, words, periods } = read(line);
  // How near each word of the line stands to a figure.
  const far = (all, one) => (places) => Math.min(...(all.get(places) ?? [Infinity]).map((at) => Math.abs(at - one.at)));
  // "Two-factor login" names a kind of login. "A three-person team" is a figure, because their history counts such a team.
  // "In one year" is "in a year".
  const names = (one) => one.which || (one.joined && !own.some((part) => part.figures.some((other) => !other.which && shares(one, other)))) || (one.kind === 'count' && one.value < 2)
    || (one.kind === 'time' && one.n === '1' && one.size > 3600 && !one.role && !line.includes(one.said));
  return { named: figures.filter(names), counted: figures.filter((one) => !names(one)).map(prove) };

  function prove(said) {
    const less = (said.kind === 'time' && !said.years) || (said.role === 'to' && (said.was > said.value || /\b(?:cut|reduc|lower|shorten|decreas|down)/i.test(line)));
    // In "raised sales by 20% with a new catalog" the thing that moved stands before the figure.
    const about = [...words].map(([word, places]) => [word, (said.role && places.some((at) => at < said.at) ? 2 : 1) / far(words, said)(word)]);
    const weight = (part) => about.reduce((sum, [word, one]) => sum + (part.has.has(word) ? one : 0), 0);
    // The words that stand near this figure, against those near a figure of theirs: 1 when they are the same at the same distance.
    const inPlace = (part, one) => {
      const theirs = new Map([...part.words.keys()].map((word) => [word, 1 / far(part.words, one)(word)]));
      return about.reduce((sum, [word, mine]) => sum + mine * (theirs.get(word) ?? 0), 0) / Math.hypot(...theirs.values());
    };
    const all = own.flatMap((part) => [...part.figures.filter(({ which }) => !which), ...(said.words ? changes(part, part.line) : [])].filter((one) => one.kind === said.kind).map((one) => ({ part, one, true: holds(said, one, less) })));
    const [right, others] = [all.filter(({ one, true: holds }) => holds && fits(said, one) && (near(said.value, one.value) || said.kind !== 'count' || shares(said, one) > 0)), all.filter((one) => !one.true)];
    const abroad = own.find((part) => part.foreign && part.figures.some(({ n, value }) => Number(n) === Number(said.n) || value === said.value));
    if (abroad) return { said, by: { said: said.said, n: said.n, kind: said.kind, nouns: said.nouns } };
    if (!right.length) return { said, why: 'unknown' };
    const told = right.find(({ part }) => part.answer);
    const elsewhere = (from) => (told ? { said, why: 'unsure', by: told.one } : { said, why: 'elsewhere', from: from.line });
    const best = Math.max(...right.map(({ part }) => weight(part)));
    const nouns = Math.max(...right.map(({ one }) => shares(said, one)));
    const rivals = others.filter(({ one }) => said.kind !== 'count' || shares(said, one) > 0 || (!said.nouns.length && !one.nouns.length));
    const closer = (said.kind === 'count' && rivals.find(({ one }) => shares(said, one) > nouns))
      || rivals.find(({ part }) => !right.some((one) => one.part === part) && weight(part) > best * 1.2);
    if (closer) return elsewhere(closer.part);
    // "5 years of experience" is said of all their work, so it needs no word beside it.
    const career = !best && said.years && right.find(({ part }) => part.has.has(stemOf('experience')));
    if (career || !words.size) return { said, by: (career || right[0]).one };
    if (!best) return elsewhere(right[0].part);
    const [first] = right.filter(({ part }) => weight(part) === best).filter(({ part, one }) => !rivals.some((other) => other.part === part && !unlike(said, other.one) && shares(said, other.one) >= shares(said, one) && inPlace(part, other.one) > inPlace(part, one) * 1.1));
    if (!first) return elsewhere(right.find(({ part }) => weight(part) === best).part);
    if (said.per && !first.one.per && !first.part.periods.has(said.per)) return elsewhere(first.part);
    // "40 nurses" where they have "40 screens for nurses": the same thing in another word, or another thing.
    return { said, by: first.one, ...(said.kind === 'count' && !nouns && !said.open && said.nouns.length && first.one.nouns.length && !first.one.open && { why: 'unsure' }) };
  }
}

/** What the engine calls invented, without the figures that a line of their history gives for the same thing in another way. @param {string[]} invented such as "50000 users" @param {string[]} lines the page @param {string[]} history */
export function stillInvented(invented, lines, history) {
  const own = readHistory(history);
  const found = lines.flatMap((line) => proofs(line, own).counted);
  return invented.filter((claim) => {
    const [one] = read(claim).figures.filter(({ which }) => !which);
    const same = one ? found.filter(({ said }) => said.kind === one.kind && near(said.value, one.value)) : [];
    return !same.length || same.some(({ said, by, why }) => (why && why !== 'unsure') || (said.kind === 'count' && said.nouns.length > 0 && !shares(said, by)));
  });
}

const neverGiven = (line, { said, many }) => `"${line}" gives ${said}${many ? ' or more' : ''}, a figure their history never gives. Use its figures as they stand there, or say it without one.`;

/** The same for a new line that they read before it is on their CV: only a figure in words, such as "by half", that nothing in `source` gives. `inventedNumber` has the others. @param {string[]} lines */
export function wordsNeverGiven(lines, source) {
  const own = readHistory(historyLines(source));
  return lines.flatMap((line) => proofs(line, own).counted.filter(({ said, why }) => said.words && why === 'unknown').map(({ said }) => neverGiven(line, said)))[0] ?? null;
}

/**
 * Why lines of a CV cannot stay for a figure on them, or null, and the lines I cannot be sure of: their figure is in an answer that does not say of what, or beside another word.
 * @param {string[]} lines @param {string} source all we know of them @param {string[]} [history] its lines
 */
export function wrongFigures(lines, source, history = historyLines(source)) {
  const known = knownNumbers(source);
  const own = readHistory(history);
  const found = lines.filter((line) => !history.some((said) => standsIn(line, said))).map((line) => ({ line, ...proofs(line, own) }));
  const wrong = found.flatMap(({ line, named, counted }) => [
    ...named.filter(({ said }) => line.includes(said) && !numbers(said).every((n) => known.has(plainNumber(n)))).map(({ said }) => ({ said })), ...counted.filter(({ why }) => why && why !== 'unsure').map(({ said, from }) => ({ ...said, from })),
  ].slice(0, 1).map((one) => (one.from ? `"${line}" puts ${one.said} on something else than their history does: “${one.from.replaceAll('"', '')}”. Keep a figure with what it was measured on.`
    : neverGiven(line, one))));
  return { wrong: wrong.join(' ') || null, unsure: found.filter(({ counted }) => counted.some(({ why }) => why === 'unsure')).map(({ line }) => line) };
}
