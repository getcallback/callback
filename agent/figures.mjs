/**
 * Whether a figure on a line of a CV is the one their history gives, and gives for the same thing. A number is read as a careful
 * recruiter reads it: "50K" is 50,000, "by half" is 50%, "dozens" is at least 24, and "over 40%" is true of 43% and not of 38%.
 */
import { extractSkills } from '../engine/skill-extract.mjs';
import { inDigits, moneyIn } from '../web/src/lib/money.mjs';
import { isPast } from './full-words.mjs';
import { CARRIES, digitsOnly, flat, foreignLines, historyLines, knownNumbers, MONTH, NUMBER, numbers, plainNumber, sharedWords, start, unlinked } from './grounding.mjs';

/** Whether a verb says that a figure went down, up, or only that it moved. */
export const MOVES = { cut: -1, reduced: -1, lowered: -1, shortened: -1, decreased: -1, raised: 1, increased: 1, grew: 1, lifted: 1, took: 0, brought: 0, moved: 0 };
const SECONDS = { ms: 0.001, millisecond: 0.001, s: 1, sec: 1, second: 1, min: 60, minute: 60, h: 3600, hr: 3600, hour: 3600, day: 86_400, week: 604_800, month: 2_629_800, quarter: 7_889_400, year: 31_557_600, yr: 31_557_600 };
export const secondsIn = (unit = '') => SECONDS[unit] ?? SECONDS[unit.replace(/s$/, '')];
const SCALE = { k: 1e3, thousand: 1e3, l: 1e5, lakh: 1e5, m: 1e6, mn: 1e6, million: 1e6, cr: 1e7, crore: 1e7, b: 1e9, bn: 1e9, billion: 1e9 };
export const scaleOf = (unit = '') => SCALE[unit] ?? SCALE[unit.replace(/s$/, '')];

const MANY = { dozens: 24, hundreds: 200, thousands: 2000, millions: 2e6, billions: 2e9 };
const TIMES = { doubl: 2, tripl: 3, quadrupl: 4 };
const FOLDS = 'two three four five six seven eight nine ten'.split(' ');
const CHANGE = 'less|fewer|lower|faster|slower|quicker|more|higher|cheaper|shorter|smaller|larger|bigger|better';
const MOVE = 'reduction|increase|improvement|drop|decrease|growth|rise|cut';
/** "By a third" and "a third of" are parts. "A third party" and "one release a quarter" are none. */
const part = (words) => new RegExp(`(?<=\\b(?:by|to|than|over|under|nearly|almost|about|around|roughly) )(?:${words})\\b(?!-| part)|(?<!\\b(?:first|second|latter|other) )\\b(?:${words})(?= (?:of|${CHANGE})\\b)`, 'gi');
/** Words that end the name of what is counted. */
const LINK = /^(?:an?|the|and|or|but|in|on|at|for|to|from|by|with|without|across|over|under|per|each|every|which|that|who|as|after|before|while|then|since|during|using|via|into|within|between|behind|among|through|around|about|of|was|were|is|are|now|against|it|its|our|their|his|her|all|has|had|have|not)$/;
/** "Reduced threefold" and "by a fifth" are sizes. "A twofold approach", "joined by a fifth engineer" and "read by a tenth of the team" are none: there a noun or "of" comes next. */
const ALONE = `(?!-| of\\b)(?= ?(?:$|[^\\s\\p{L}\\p{N}]|(?:${LINK.source.slice(1, -1)}|when|because|compared|thanks|last|this|year|month|overall|worldwide|\\p{L}+ly)\\b))`;
const FOLD = new RegExp(`\\b(${FOLDS.join('|')}|several|many)[ -]?fold(?:(?= (?:(?:${CHANGE}|${MOVE}|gain|jump|boost|decline)|[\\p{L}-]+ (?:increase|reduction|improvement|growth|decrease))\\b)|(?<!\\b(?:is|are|was|were|be|been) \\S+)${ALONE})`, 'giu');
const step = (words) => new RegExp(`(?<=\\bby (?:(?:nearly|almost|about|around|roughly|over|under|at least|up to|(?:more|less) than) )?)${words}${ALONE}|\\b${words}(?= (?:${CHANGE})\\b)`, 'giu');
/** "Team Size: 9", "9-member team" and "a team of 9 people" are one fact. */
const sameTeam = (text) => text.replace(/\b(?:team (?:size|strength)|size of (?:the |my |our )?team|(?:no\.?|number) of team members|team members(?=\s*[:–—-]))(?: (?:is|was|of)|\s*[:–—-])?\s*(\d+)\b(?: (?:members|people|persons)\b)?/gi, 'a team of $1')
  .replace(/\b(\d+)[- ](?:member|person|people) team\b/gi, 'team of $1').replace(/\b(teams? of \d+) (?:members|people|persons)\b/gi, '$1');
/** The same text with every number in figures. "≈" stands before a part or a multiple said in words, and "≳" before a word that only says "many". */
const spelled = (text) => inDigits(sameTeam(unlinked(text).replaceAll('**', '')).replace(/\b((?:19|20)\d\d)-\d\d-\d\d\b/g, '$1').replace(/\bsub-(?=\d)/gi, 'under ').replace(/\breqs?\/s(?:ec)?\b|\brps\b/gi, 'requests/s')
  .replace(/\b(tens|hundreds) of thousands\b(?: of\b)?/gi, (_, many) => (/^t/i.test(many) ? '≳20000' : '≳200000'))
  .replace(/\b(dozens|hundreds|thousands|millions|billions)\b(?: of\b)?/gi, (_, many) => `≳${MANY[many.toLowerCase()]}`)
  .replace(/\bone\b(?![ -](?:hundred|thousand|million|billion|lakh|crore|dozen|third|quarter|second|minute|hour|day|week|month|year)s?\b)/gi, 'a')
  .replace(/\b(half )?an? (?=(?:thousand|million|billion|lakh|crore)\b)/gi, (_, half) => (half ? '0.5 ' : '1 '))
  .replace(/\bhalf a dozen\b/gi, '6').replace(/\b(?:a|one) dozen\b/gi, '12').replace(/\ba couple(?: of)?\b/gi, '2')
  .replace(/\b(doubl|tripl|quadrupl)(?:ed|ing)\b(?! (?:down|as)\b)|\b(doubl|tripl)e(?= (?:the|our|their|its)\b)|\btwice(?= (?:as|the)\b)/gi, (_, done, two) => `≈${TIMES[(done ?? two ?? 'doubl').toLowerCase()]}x`)
  .replace(/\bhalv(?:ed|ing)\b|\b(?:by|in) half\b/gi, 'by ≈50%').replace(/\bhalf an? (?=(?:second|minute|hour|day|year)\b)/gi, '0.5 ')
  .replace(/(?<!\b(?:first|second|latter|other) )\bhalf(?= (?:the|as)\b)/gi, '≈50%').replace(part('half'), '≈50%')
  .replace(FOLD, (_, many) => (FOLDS.includes(many.toLowerCase()) ? `≈${FOLDS.indexOf(many.toLowerCase()) + 2}-fold` : '≳3-fold'))
  .replace(part('(?:two|three|four)[ -]fifths'), (said) => `≈${{ tw: 40, th: 60, fo: 80 }[said.slice(0, 2).toLowerCase()]}%`)
  .replace(step('an? order of magnitude'), '≈10-fold').replace(step('a[ -]fifth'), '≈20%').replace(step('a[ -]tenth'), '≈10%')
  .replace(part('(?:a|one) third'), '≈33.3%').replace(part('two[ -]thirds'), '≈66.7%').replace(part('(?:a|one) quarter'), '≈25%').replace(part('three[ -]quarters'), '≈75%'))
  .replace(/\b(\d+) dozen\b/gi, (_, n) => n * 12).replace(/\b(\d+) and a half\b/gi, '$1.5')
  .replace(/(\d)(?=(?:[-–]| to )\d[\d.,]*\s?%)/g, '$1%').replace(/\b(\d+) ?h(?:ours?|rs?)? (?:and )?(\d+) ?m(?:in(?:ute)?s?)?\b/gi, (_, hours, minutes) => `${hours * 60 + Number(minutes)} minutes`);

const TIME = '(?:ms|milliseconds?|s|secs?|seconds?|mins?|minutes?|h|hrs?|hours?|days?|weeks?|months?|quarters?|years?|yrs?)';
/** "Did the version upgrades (1.21 to 1.27)" and "Upgraded PostgreSQL 11 to 15" are a from and a to. "Upgraded 10 to 15 servers" is a number of servers. */
const UPGRADED = /\b(?:upgrad|migrat|version)\w*\b[^\n.;:\d]{0,60}?(?<!\bfrom )(?=\d[\d.]* to \d[\d.]*(?:\s*$|\s*[),;:]|\.(?:\s|$)| (?:of|for|on|in|with|across|and|without)\b))/gimu;
/** "9 seconds to load before and 2 after" and "so they wait 2 minutes and not 2 days" are a before and an after, and read as "from 9 seconds to load to 2" and "from 2 days to 2 minutes". "9 orders before noon and 2 after lunch" is none. */
export const asChange = (text) => text.replace(UPGRADED, '$&from ')
  .replace(/(?<![\d.,]|\b(?:from|to|of) )(\d[\d.,]*[^\n.,;:\d]{0,40}?),? before(?: (?:that|this|it))?(?:,? (?:and|but)|[,;])(?: (?:only|just|now))? (\d[\d.,]*(?: ?(?!after\b)[\p{L}%]+){0,3}),? (?:after(?=\s*(?:[.,;:)]|$)|(?: (?:that|this|it|I|we)\b))|afterwards\b)/giu, 'from $1 to $2')
  .replace(new RegExp(`(\\b(?:so|now|which means)\\b[^\\n.;:\\d]{0,60}?)(\\d[\\d.,]*\\s?${TIME}\\b),? (?:(?:and |but )?not|rather than|instead of) (\\d[\\d.,]*\\s?${TIME}\\b)`, 'giu'), '$1from $3 to $2');
const END = '(?![\\p{L}\\p{N}])';
const TOKEN = new RegExp([
  `(?<sign>(?:[A-Z]{0,2}[$€£₹¥]|\\b(?:USD|EUR|GBP|INR|CHF|SGD|AUD|CAD|AED|[Rr]s\\.?)(?!\\p{L}))\\s?)?(?<n>${NUMBER})(?<scale>[kKmMbBlL]${END}|\\s?(?:[KM]|[mb]n|Bn|[Cc]r|[Tt]housand|[Mm]illion|[Bb]illion|[Ll]akhs?|[Cc]rores?)${END})?`
    + `(?:(?<share>\\s?(?:%|per ?cent${END}|pct${END}|percentage points?))|(?<times>\\s?[x×]${END}|[ -]?fold\\b| times(?= (?:as|the|${CHANGE})\\b))|[\\s-]?(?<time>${TIME})${END}|\\s?(?<bytes>[KMGTP])i?B${END}|(?<money>\\s?(?:dollars?|euros?|pounds?|rupees?|USD|EUR|GBP|INR|[$€£₹])${END}))?(?!\\p{L}|\\p{N}|[/:]\\d)(?<plus>\\+| or more\\b)?`,
  '(?<name>\\d[\\p{L}\\p{N}.,/:]*[\\p{L}\\p{N}]|\\d)', '(?<word>\\p{L}[\\p{L}\\p{N}]*(?:[.\'’-]?[\\p{L}\\p{N}]+)*)', '(?<stop>[.,;:()!?|–—]|->|→)',
].join('|'), 'gu');

/** What stands before a figure and says that it is not the exact one. */
const BOUNDS = [['nearly', /\b(?:nearly|almost|close to|approaching|just (?:under|below|short of|shy of))$/], ['least', /\b(?:at least|a minimum of|upwards of)$/], ['over', /\b(?:over|above|more than|exceeding)$/],
  ['most', /\b(?:up to|at most|a maximum of)$/], ['under', /\b(?:under|below|less than|fewer than|within)$/], ['about', /(?:\b(?:about|around|roughly|approximately|approx\.?|some|circa)|~)$/]];
const PERIODS = { hourly: 'hour', daily: 'day', nightly: 'day', weekly: 'week', monthly: 'month', quarterly: 'quarter', yearly: 'year', annual: 'year', annually: 'year' };
const PERIOD = /^(?:second|sec|minute|min|hour|day|week|month|quarter|year)$/;
/** The numbers of a level, a release or a rule say which one it is. */
const WHICH = /^(?:level|tier|phase|grade|version|v|class|type|section|layer|series|stage|round|severity|article|no|q|fy)$/;
/** "And then it was under 1 second" is where it went, and "it was 9 seconds" where it came from. */
const THEN = /\b(?:then|after (?:this|that|it)|afterwards),? (?:\p{L}+ ){0,3}(?:was|were|took)(?: (?:only|just))?$/iu;
const says = (word) => word.length > 2 && !/^(?:down|ours|mine)$/.test(word) && !LINK.test(word) && !CARRIES.has(word) && !CARRIES.has(word.replace(/s$/, '')) && !isPast(word) && !secondsIn(word);

/**
 * A text as its figures and its words, each with its place (`at`), so that what stands beside a figure can be found. A pause counts as three words.
 * `kind`: what the figure can be compared with. `role`: "by", "from" or "to". `which`: a number that only names something, such as a year, "S3" or "Java 17".
 */
export function read(text) {
  const all = asChange(spelled(text));
  const tokens = [...all.matchAll(TOKEN)];
  const [figures, words, periods] = [[], new Map(), new Set()];
  let at = 0;
  tokens.forEach((token, i) => {
    const { n, sign, scale, share, times, time, bytes, money, plus, name, word, stop } = token.groups;
    const [before, after] = [tokens[i - 1]?.groups.word ?? '', tokens[i + 1]?.groups.word ?? ''];
    if (stop) { at += 3; return; }
    if (word) {
      if (/\d/.test(word)) figures.push({ said: word, which: true });
      const low = word.toLowerCase();
      if (/^(?:and|but|while|then|plus)$/.test(low)) at += 3;
      else if (LINK.test(low)) at += 1;
      if (PERIODS[low]) periods.add(PERIODS[low]);
      if (PERIOD.test(low) && /^(?:per|an?|each|every)$/i.test(before)) periods.add(low.slice(0, 3) === 'sec' ? 'second' : low);
      for (const one of low.split(/[-'’.]/).filter(says)) words.set(start(one), [...(words.get(start(one)) ?? []), (at += 1)]);
      return;
    }
    if (name) { figures.push({ said: name, which: true }); return; }
    at += 1;
    const loose = !(sign || share || times || time || bytes || money);
    const [value, plain] = [Number(plainNumber(n)), loose && !scale];
    const lead = all.slice(Math.max(0, token.index - 40), token.index);
    const [, front, mark] = lead.match(/^(.*?)\s*([≈≳]?)\s*$/s);
    const [bound, clue] = BOUNDS.find(([, words]) => words.test(front.toLowerCase())) ?? [];
    const rest = (clue ? front.slice(0, front.toLowerCase().search(clue)) : front).trimEnd();
    const dated = plain && !mark && ((/^(?:19|20)\d\d$/.test(n)) || (value < 32 && [before, after].some((one) => MONTH.test(one.toLowerCase()))));
    const named = plain && !mark && !clue && !(value > 0 && value < 1) && /[\p{L}@#]$/u.test(front) && (/[@#]$/.test(front) || WHICH.test(before.toLowerCase()) || extractSkills(before).size > 0 || (/^\p{Lu}/u.test(before) && /[\p{L}\p{N},]\s+\S+$/u.test(front)));
    if (plain && ((value < 10 && /\b(?:these|those)$/i.test(front)) || (value === 2 && /\bthe$/i.test(front) && (!after || LINK.test(after.toLowerCase()))))) return; // "these two systems" and "compared the two" are the ones named before
    if (!Number.isFinite(value) || /^0\d/.test(n) || dated || named) { figures.push({ said: n, which: true, value }); return; }
    const kind = share || (plain && value > 0 && value < 1) ? '%' : times ? 'x' : time ? 'time' : bytes ? 'bytes' : sign || money ? 'money' : 'count';
    const nouns = [];
    for (let next = i + 1; kind === 'count' && next < tokens.length && nouns.length < 4; next += 1) {
      const { word: noun } = tokens[next].groups;
      if (!noun || LINK.test(noun.toLowerCase()) || (isPast(noun.toLowerCase()) && /^(?:it|them)?$/i.test(tokens[next + 1]?.groups.word ?? ''))) break; // "5 of the 17 won", "600 installed it"
      if (!PERIODS[noun.toLowerCase()]) nouns.push(...noun.toLowerCase().split('-').map(start));
    }
    const tail = all.slice(token.index + token[0].length);
    figures.push({
      said: token[0].trim(), n: plainNumber(n), kind, at, nouns, did: all.slice(token.index + token[0].length).match(/^\s+(\p{L}+) (?:it|them)\b/iu)?.[1], words: Boolean(mark), many: mark === '≳', bound: mark === '≳' ? 'least' : plus ? 'least' : bound ?? (mark ? 'part' : null),
      size: (scale ? scaleOf(scale.trim().toLowerCase()) ?? 1 : 1) * (time ? secondsIn(time.toLowerCase()) : bytes ? 1000 ** ' KMGTP'.indexOf(bytes) : 1), value: kind === '%' && !share ? value * 100 : value,
      currency: kind === 'money' ? moneyIn(token[0])[0]?.currency : null, years: /^y/i.test(time ?? ''), lasted: lead.match(/\b(for|in|over)(?: (?:about|around|over|nearly|almost|more than|the (?:last|past)))?\s+$/i)?.[1].toLowerCase(), who: /^y/i.test(time ?? '') ? rest.match(/.*\b(?:who|which|that|where)\b([^.;:]*)$/is)?.[1] : null, across: kind === 'count' && /\bover$/i.test(front), back: /\bof (?:the|those|these)$/i.test(rest), crew: /\b(?:team|group|squad|crew) of$/i.test(rest), alone: loose && !nouns.length, scaled: Boolean(scale), joined: /^-\p{L}/u.test(tail) && !time,
      per: tail.match(/^(?:\s+[\p{L}-]+){0,4}?\s*(?:\b(?:per|(?<!\b(?:in|within|for|after) )an?|each|every)\s+|\/\s?)(second|sec|s|minute|min|hour|day|week|month|quarter|year)\b/iu)?.[1].toLowerCase().replace(/^(?:s|sec|min)$/, (short) => (short === 'min' ? 'minute' : 'second')) ?? null,
      span: /\b(?:for|in|over)$/i.test(rest), others: /^(?:\s+[\p{L}-]+)?\s+(?:for|by|with|from) (?:an?|the|our|other)\b/iu.test(tail), against: /\b(?:against|versus|vs\.?|instead of)$/i.test(rest), since: /(?:[,(]|\b(?:down|up))\s*from$/i.test(rest),
      // "It was 40%" is a figure of before. "It was 40% lower" is a change.
      role: /\b(?:was|were)$/i.test(rest) && new RegExp(`^\\s*(?:${CHANGE})\\b`, 'i').test(tail) ? 'by' : THEN.test(rest) || /^ now\b(?![^.;]*\d)/i.test(tail) ? 'to' : /^(?:\s+[\p{L}-]+){0,3}\s*(?:->|→)/u.test(tail) || /\b(?:from|(?:was|were)(?: taking| at)?|against|versus|vs\.?|instead of)$|\b(?:before (?:this|that|it)|earlier)\b[^.,;]{0,30}$/i.test(rest) || /^[^.;\d]{0,30}\bnow\b[^.;]*\d/i.test(tail) ? 'from' : /(?:\b(?:to|now(?: (?:it )?(?:is|takes?|at))?)|->|→)$|\bafter (?:this|that|it)\b[^.,;]{0,20}$/i.test(rest) ? 'to'
        : /\b(?:by|down|up)$/i.test(rest) || new RegExp(`^\\s*(?:${CHANGE}|down|up|${MOVE})\\b`, 'i').test(tail) ? 'by' : null,
    });
  });
  // "From 50 to 12 minutes" and "5 minutes against 95": a number alone takes the unit and the noun of the one it is held against.
  const counted = figures.filter(({ which }) => !which);
  counted.forEach((one, i) => {
    const [last, next] = [counted[i - 1], counted[i + 1]];
    const other = one.role === 'from' ? (next?.role === 'to' ? one.alone && !next.alone && next : one.alone && last) : one.role === 'to' && one.alone && last;
    // "600 students installed it, and about 200 used it": those are students too.
    if (one.alone && one.kind === 'count' && last?.kind === 'count' && one.did && Number(one.n) <= last.value) one.nouns = last.nouns;
    // "6 minutes against 110" says from 110 to 6, so the one it is held against is where it went.
    if (one.against && !one.others && last && !last.role && (one.alone || (one.kind === last.kind && one.kind !== 'count'))) last.role = 'to';
    // "25 kg a day, from 40 kg before".
    if (one.since && last && !last.role && next?.role !== 'to' && (one.alone || (one.kind === last.kind && (one.kind !== 'count' || shares(one, last) > 0)))) last.role = 'to';
    if (other && !(one.kind === '%' && other.kind === 'count')) Object.assign(one, { kind: other.kind, nouns: other.nouns, years: other.years, per: one.per ?? other.per, value: Number(one.n), size: one.scaled ? one.size : other.kind === 'time' || other.kind === 'bytes' || (other === next && Number(one.n) < 1000) ? other.size : 1 });
  });
  for (const one of counted) one.value *= one.size;
  counted.forEach((one, i) => {
    const next = counted[i + 1];
    if (!one.role || !next || [one.role, next.role].sort().join() !== 'from,to') return;
    const [from, to] = one.role === 'from' ? [one, next] : [next, one];
    from.pair = to.pair = true;
    [to.was, from.now] = [from.value, to.value];
  });
  // "Used by 12 teams" and "feedback from 12 teams" say nothing about a change.
  for (const one of counted) if (one.kind === 'count' && !one.pair) one.role = null;
  return { figures, words, periods };
}

/** The changes a line gives by their two ends, such as "from 9 seconds to 1". Two lines that give the same one say one thing twice. */
export const changesIn = (line) => read(line.replaceAll('**', '')).figures.filter((one) => one.was && one.value).map((one) => ({ change: `${one.kind} ${one.was} ${one.value}`, of: one.kind === 'count' ? line : null }));
/** Whether two of them are one. "Steps from 10 to 2" and "bugs from 10 to 2" are not. */
export const sameChange = (a, b) => a.change === b.change && (!a.of || sharedWords(a.of, b.of, Object.keys(MOVES)) > 0);

const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
/** "Measured over October and November" gives two months, and "from March to August 2024" six. */
const withLength = (line) => line.replace(new RegExp(`\\b(${MONTHS.join('|')})[a-z]*\\.?( \\d{4})? (and|to|until|[-–]) (${MONTHS.join('|')})[a-z]*\\.?( \\d{4})?(?!\\w)`, 'g'), (all, first, year, link, last, end) => {
  const months = MONTHS.indexOf(last) - MONTHS.indexOf(first) + 1;
  return months < 2 || (link === 'and' && months > 2) || (year && year !== end) ? all : `${all} ${months} months`;
});

/** The history, each line with its figures and the words of the heading it stands under. `answer`: what they said to me, where the question it belongs to is not there. @param {string[]} lines */
function readHistory(lines) {
  let head = [];
  const abroad = new Set(foreignLines(lines));
  return lines.filter((line) => !CONTACT.test(line)).map((line) => {
    const foreign = abroad.has(line);
    const one = { ...read(foreign ? digitsOnly(line) : withLength(line)), line: line.replace(/^[-*]\s+/, ''), foreign };
    const heading = /^#{1,6} |^\*\*[^*]+\*\*$/.test(line);
    if (heading) head = [...one.words.keys()];
    return { ...one, has: new Set([...one.words.keys(), ...head]), answer: line.match(/(?:^\W*|: )(".*")$/)?.[1] ?? '' };
  });
}

const near = (a, b, by = 1e-6) => Math.abs(a - b) <= by * Math.max(1, Math.abs(b));
/** A change that a line gives by its two ends, for "halved" and "doubled": from 10 days to 5 is 50% less, and "twofold" less. A figure worked out from them stays a sum nobody gave. */
const changes = ({ figures }, fold) => figures.filter((one) => one.was && one.value)
  .map((one) => ({ ...one, role: 'by', ...(one.value < one.was && !fold ? { kind: '%', value: (1 - one.value / one.was) * 100 } : { kind: 'x', value: Math.max(one.value / one.was, one.was / one.value) }) }));

/** "Two months" of notice is 60 days. */
const thirty = (one, other) => one.kind === 'time' && one.size === SECONDS.month && other.kind === 'time' && other.size === SECONDS.day && Number(other.n) === 30 * Number(one.n);
/** Whether what a line says is true when the history gives `own`: the same number, or a rounder one that claims less. */
function holds(said, own) {
  const same = near(said.value, own.value) || thirty(said, own) || thirty(own, said) || ((said.words || own.words) && said.kind === '%' && Math.abs(said.value - own.value) <= 0.7);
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
  if (said.bound === 'nearly') return own.value < said.value && own.value >= said.value * (said.words ? 0.9 : 0.95);
  return said.bound === 'about' && near(said.value, own.value, 0.07);
}
const CREW = /^(?:peopl|perso|engin|devel|desig|analy|scien|resea|stude|frien|colle|membe|teach|nurse|inter)/;
/** Who they are and how to reach them, where no figure counts anything. "Address matching" and "Mobile app" are work, so a label is one only with what stands after it. */
const CONTACT = /^\W*(?:phone|mobile|tel\w*|e-?mail|linkedin|github|portfolio|address)(?: (?:number|address|no))?[*.\s]*[:|+]/i;
/** "Raised the marks in 4 years" says how long a change took, and "taught for 9 years" how long the work was. */
const CHANGED = new Set(['in', 'over']);
const COMPARED = /\b(?:before|earlier|used to|was)\b.*\bnow\b|\bnow\b.*\b(?:before|earlier|used to|was)\b/i;
/** What stands around a figure, each time it is there: the two words before it and the one after, unless that one only links. */
const around = (text, { said }) => { const [all, own] = [text, said].map((part) => ` ${(flat(inDigits(part)).match(/[\p{L}\p{N}$€£₹%]+(?:[.,']\p{N}+)*/gu) ?? []).join(' ')} `); return all.split(own).slice(1).map((after, i) => [/^(?:before|after) /.test(after) || !LINK.test(after.split(' ')[0]) ? after.split(' ')[0] : '', all.split(own)[i].trim().split(' ').slice(-2).join(' ')]); };
const inTheirWords = (line, said, theirs, one) => around(line, said).some((mine) => around(theirs, one).some((own) => mine.some((words, i) => words && words === own[i])));
const unlike = (one, other) => one.role && other.role && one.role !== other.role;
const fits = (said, own) => !unlike(said, own) && !(said.per && own.per && said.per !== own.per);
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
  // "In one year" is "in a year", and the 17 of "from Angular 9 to 17" is a version when it is one there.
  const names = (one) => one.which || (one.alone && one.kind === 'count' && !one.pair && own.some((part) => part.figures.some((other) => other.which && other.said === one.said))) || (one.joined && !own.some((part) => part.figures.some((other) => !other.which && shares(one, other)))) || (one.kind === 'count' && one.value < 2 && !one.pair)
    || (one.back && figures.some((other) => other.at < one.at && other.value === one.value)) // the 17 of "ran 17 tests: 5 of the 17 won"
    || (one.kind === 'time' && one.n === '1' && one.size > 3600 && !one.role && !line.includes(one.said));
  return { named: figures.filter(names), counted: figures.filter((one) => !names(one)).map(prove) };

  function prove(said) {
    // In "raised sales by 20% with a new catalog" the thing that moved stands before the figure.
    const about = [...words].map(([word, places]) => [word, (said.role && places.some((at) => at < said.at) ? 2 : 1) / far(words, said)(word)]);
    const weight = (part) => about.reduce((sum, [word, one]) => sum + (part.has.has(word) ? one : 0), 0);
    // The words that stand near this figure, against those near a figure of theirs: 1 when they are the same at the same distance.
    const inPlace = (part, one) => {
      const theirs = new Map([...part.words.keys()].map((word) => [word, 1 / far(part.words, one)(word)]));
      return about.reduce((sum, [word, mine]) => sum + mine * (theirs.get(word) ?? 0), 0) / Math.hypot(...theirs.values());
    };
    const all = own.flatMap((part) => [...part.figures.filter(({ which }) => !which), ...(said.words ? changes(part, said.said.endsWith('fold')) : [])].filter((one) => one.kind === said.kind || (!said.value && !one.value)).map((one) => ({ part, one, true: holds(said, one) }))); // nothing is nothing in every unit
    const [right, others] = [all.filter(({ one, true: holds }) => holds && fits(said, one) && (near(said.value, one.value) || said.kind !== 'count' || shares(said, one) > 0)), all.filter((one) => !one.true)];
    const abroad = own.find((part) => part.foreign && part.figures.some(({ n, value }) => Number(n) === Number(said.n) || value === said.value));
    if (abroad) return { said, by: { said: said.said, n: said.n, kind: said.kind, nouns: said.nouns } };
    if (!right.length) return { said, why: 'unknown' };
    const told = right.find(({ part, one }) => part.answer.includes(one.said));
    const best = Math.max(...right.map(({ part }) => weight(part)));
    const top = right.filter(({ part }) => weight(part) === best);
    const elsewhere = told ? { said, why: 'unsure', by: told.one } : { said, why: 'elsewhere', from: top[0].part.line };
    const nouns = Math.max(...right.map(({ one }) => shares(said, one)));
    // Another figure that the line gives too, with its own noun, is no rival of this one.
    const placed = (one) => said.alone && figures.some((other) => other !== said && !other.which && !other.pair === !one.pair && near(other.value, one.value) && (shares(other, one) > 0 || !one.nouns.length));
    const rivals = others.filter(({ one }) => !placed(one) && !(said.years && said.lasted === 'for' && (!one.years || CHANGED.has(one.lasted))) && (said.kind !== 'count' || shares(said, one) > 0 || (!said.nouns.length && !one.nouns.length)));
    const meant = (part, by) => !right.some((one) => one.part === part) && weight(part) > best * by;
    const apart = rivals.some(({ part }) => meant(part, 1.2));
    // "Owned the checkout app for 4 chains, and released it every 2 weeks": what stands with the figure is all in their line on releases. Whether "it" is the same app is theirs to say.
    const beside = apart && (line.split(/[,;:]\s+|\s+and\s+/).find((piece) => piece.includes(said.said)) ?? '').replace(said.said, ' ');
    if (apart && !(sharedWords(beside, beside) && right.some(({ part }) => sharedWords(beside, part.line) === sharedWords(beside, beside)))) return elsewhere;
    // "5 years of experience" is said of all their work. Whether it was all in what the line names is theirs to say.
    const career = !best && said.years && right.find(({ part }) => part.has.has(start('experience')));
    if (career) return { said, why: 'unsure', by: career.one };
    if (!best) return elsewhere;
    // "Over 8 weeks, against 1 week before" has two lengths of time. The words right before or after one say which is meant.
    // And where theirs gives a figure of before and one of now, "now" in front of this one says which.
    const isNow = /\bnow\b/i.test((line.split(/[,;:]\s+/).find((piece) => piece.includes(said.said)) ?? '').split(said.said)[0]);
    const same = (part, one) => (said.kind === 'time' && inTheirWords(line, said, part.line, one)) || (isNow && one.pair && one.role === 'to' && sharedWords(line, part.line) >= 2);
    // One end of "from 110 minutes to 6" is no "in 2 months", "$4K a month" no sum without a month, and a sum that the line gives too, for its own month, is not this one.
    const oneClause = ({ line: text }, ...two) => { const [a, b] = two.map(({ said: own }) => [text.indexOf(own), own.length]).sort((x, y) => x[0] - y[0]); return a[0] >= 0 && !/[,;:]|\band\b/i.test(text.slice(a[0] + a[1], b[0])); };
    const unalike = (part, one, other) => !other.pair && ((said.pair && one.role === 'to' && !one.pair && near(said.was, other.value)) || (said.pair && one.pair && other.span && near(said.was ?? said.now, one.was ?? one.now)) || (said.per && one.per === said.per && !other.per && oneClause(part, one, other)) || figures.some((own) => own !== said && own.per && own.per === other.per && own.kind === other.kind && near(own.value, other.value)));
    // "$40 a month" is no $40 that stands beside a "$1.1K a month".
    const onceOnly = (part, one) => said.per && !one.per && !one.pair && one.kind !== 'count' && part.figures.some((other) => other.kind === one.kind && other.per === said.per && oneClause(part, one, other));
    const first = top.filter(({ part, one }) => !onceOnly(part, one)).find(({ part, one }) => same(part, one) || (one.did && shares(said, one) > 0 && ` ${flat(line)} `.includes(` ${flat(one.did)} `)) || !rivals.some((other) => other.part === part && !unlike(said, other.one) && !unalike(part, one, other.one) && (same(part, other.one) || (shares(said, other.one) >= shares(said, one) && inPlace(part, other.one) > inPlace(part, one) * 1.1))));
    if (!first) return elsewhere;
    // "The yearly bill" is not the monthly one.
    // In "before it was 40 kg a day, and now it is 25 kg" both are a day.
    const alike = first.one.per || (COMPARED.test(first.part.line) && first.part.figures.some((one) => one.per === said.per && one !== first.one && shares(one, first.one) > 0));
    const when = said.per ? (alike ? [] : [said.per]) : first.part.periods.size ? [...periods] : [];
    if (when.length && !when.some((period) => first.part.periods.has(period))) return elsewhere;
    // "40 nurses" where they have "40 screens for nurses" is the same thing in another word, or another thing. And a line that says more of a second
    // thing they did than of the one with the figure joins two true lines, or mixes them up. Only they know.
    // In "web developer who taught physics for 9 years" the years are those of the teacher.
    const [did, mine] = [first.one.who ?? '', line].map((text) => new Set(flat(text).match(/\p{L}[\p{L}\p{N}+#]*/gu)?.filter((word) => !LINK.test(word) && !CARRIES.has(word)).map(start)));
    // "Models in dbt, about 90" where the 90 are people: what theirs counts has to stand on the line, and not with a figure of its own. A team counts people.
    const counts = said.alone && said.kind === 'count' && !said.pair && (said.crew || first.one.nouns.length);
    const other = counts && ((said.crew ? !first.one.crew && !first.one.nouns.some((noun) => CREW.test(noun)) : !first.one.nouns.some((noun) => words.has(noun))) || figures.some((one) => one !== said && near(one.value, said.value) && shares(one, first.one) > 0));
    const open = apart || other || (said.lasted === 'for' && CHANGED.has(first.one.lasted)) || (did.size && ![...did].some((word) => mine.has(word))) || (said.kind === 'count' && !nouns && said.nouns.length && first.one.nouns.length) || own.some((part) => meant(part, 2));
    return { said, by: first.one, counts: nouns > 0, ...(open && { why: 'unsure' }) };
  }
}

/** What the engine calls invented, without the figures that a line of their history gives for the same thing in another way. @param {string[]} invented such as "50000 users" @param {string[]} lines the page @param {string[]} history */
export function stillInvented(invented, lines, history) {
  const own = readHistory(history);
  const found = lines.flatMap((line) => proofs(line, own).counted);
  return invented.filter((claim) => {
    const [one] = read(claim).figures;
    const same = one ? found.filter(({ said }) => (said.kind === one.kind && near(said.value, one.value)) || (!said.value && !one.value) || ((one.alone || one.which) && said.n === one.said)) : [];
    return !same.length || same.some(({ said, by, counts, why }) => (why && why !== 'unsure') || (said.kind === 'count' && said.value > 0 && said.nouns.length > 0 && !shares(said, by) && !(counts && !by.nouns.length))); // "was 0" names nothing, and is no bigger with a name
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
  const found = lines.filter((line) => !history.some((said) => flat(said).includes(flat(line)))).map((line) => ({ line, ...proofs(line, own) }));
  const wrong = found.flatMap(({ line, named, counted }) => [
    ...named.filter(({ said }) => line.includes(said) && !numbers(said).every((n) => known.has(plainNumber(n)))).map(({ said }) => ({ said })), ...counted.filter(({ why }) => why && why !== 'unsure').map(({ said, from }) => ({ ...said, from })),
  ].slice(0, 1).map((one) => (one.from ? `"${line}" puts ${one.said} on something else than their history does: “${one.from.replaceAll('"', '')}”. Keep a figure with what it was measured on.`
    : neverGiven(line, one))));
  return { wrong: wrong.join(' ') || null, unsure: found.filter(({ counted }) => counted.some(({ why }) => why === 'unsure')).map(({ line }) => line) };
}

/** The figures that `changeCheck` looks at. */
const isChange = ({ role, kind, words }) => role || kind === 'money' || (words && (kind === '%' || kind === 'x'));
/** Whether these lines give each change and amount of a sentence, for the same thing. @param {string[]} lines */
export function givesChanges(lines) {
  let own;
  return (sentence) => proofs(sentence, own ??= readHistory(lines)).counted.every(({ said, why }) => !why || !isChange(said));
}
/**
 * For sentences of a letter or a message, which also speak of other things than their work: only a change, a part or an amount, such as "by half", "two thirds of", "from 3 days to 4 hours" or "₹18 lakh".
 * A number that stands nowhere in their history is for `borrowedNumber` and the fact check. Each sentence gives null when their history gives it too, "turned" when it gives the same change the other way round, and "other" when it gives none, or gives it for something else.
 * @param {string[]} history its lines
 */
export function changeCheck(history) {
  const topic = (text) => (inDigits(text).match(/\p{L}+/gu) ?? []).filter((word) => says(word.toLowerCase())).join(' ');
  let own;
  let known;
  return (said, before = '') => {
    const { figures, words } = read(said);
    if (!figures.some(isChange)) return null;
    // "They now take 4 hours" says of what only in the words before it.
    const sentence = words.size && !/^\W*(?:(?:and|but|now|so|today),? )?(?:it|they|that|this)\b/i.test(said) ? said : `${topic(before)} ${said}`;
    own ??= readHistory(history);
    known ??= knownNumbers(history.join('\n'));
    const odd = proofs(sentence, own).counted.filter(({ said, why }) => why && isChange(said) && (said.words || known.has(said.n)));
    const turned = odd.some(({ said }) => said.was && own.some(({ figures }) => figures.some((one) => one.kind === said.kind && one.was && near(one.was, said.value) && near(one.value, said.was))));
    return turned ? 'turned' : odd.length && read(sentence).words.size ? 'other' : null;
  };
}
