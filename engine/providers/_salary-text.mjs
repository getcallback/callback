// @ts-check
// Turns written pay ("80-90k", "$123,684—$254,644 USD", "45.000,00") into numbers, one reading for every caller.

/**
 * A number with `.` as its only separator. Spain, Germany and Brazil write "45.000,00", the US and UK "45,000.00",
 * so what a separator means is decided before one is removed.
 *
 * @param {string} numStr - The number, currency already stripped.
 * @returns {string}
 */
function canonicalizeSeparators(numStr) {
  const lastComma = numStr.lastIndexOf(',');
  const lastDot = numStr.lastIndexOf('.');

  // With both, the last one is the decimal separator in every country.
  if (lastComma !== -1 && lastDot !== -1) {
    const decimal = lastComma > lastDot ? ',' : '.';
    const grouping = decimal === ',' ? '.' : ',';
    return numStr.split(grouping).join('').replace(decimal, '.');
  }

  // With one, exactly three digits after it mean grouping ("35.000", "123,684") and anything else a decimal ("82.5").
  // "1.250" could be either. Grouping is the safer reading for a salary.
  const sep = lastComma !== -1 ? ',' : lastDot !== -1 ? '.' : null;
  if (sep === null) return numStr;
  // Indian grouping runs 3-2-2 from the right ("12,00,000" is 1.2 million).
  if (sep === ',' && /^\d{1,2}(?:,\d{2})+,\d{3}$/.test(numStr)) {
    return numStr.replace(/,/g, '');
  }
  const grouped = new RegExp(`(\\d)\\${sep}(?=\\d{3}(?!\\d))`, 'g');
  return numStr.replace(grouped, '$1').replace(sep, '.');
}

/**
 * The text with every hyphen look-alike as an ASCII hyphen, because word processors put a non-breaking hyphen between two
 * bounds. Each character maps to one, so every offset into the text stays valid.
 *
 * @param {unknown} raw
 * @returns {string}
 */
function unifyRangeDashes(raw) {
  return String(raw ?? '').replace(/[\u2010-\u2012\u2212\uFE63\uFF0D]/g, '-');
}

const ISO_4217_CODES = new Set(Intl.supportedValuesOf('currency'));

/**
 * The ISO 4217 code a token names (RMB is CNY), or null.
 *
 * @param {unknown} token
 * @returns {string | null}
 */
function canonicalCurrencyCode(token) {
  const upper = String(token ?? '').toUpperCase();
  if (upper === 'RMB') return 'CNY';
  return ISO_4217_CODES.has(upper) ? upper : null;
}

const DOLLAR_FAMILY_PREFIX_RE = /(?<![A-Za-z])(?:US|CA|AU|NZ|HK|NT|MX|R|S|A|C)\$/g;

// Chinese pay words: 万/萬 (x10,000), "N薪" (months of pay per year), 年薪 / 月薪 (per year / month), 税前 (gross),
// 人民币 / 元 (the currency).
const ZH_HINT_RE = /[万萬薪元]|人民币|人民幣|[税稅][前后後]|[\/／]\s*[年月]|每[年月]/;
// A match may only start where the separators or the figure start. Tried from every digit, a long figure takes quadratic time.
const ZH_MONTHS_RE = /(?<![\s·•*×xX,])[\s·•*×xX,]*(?<!\d)(\d+)\s*薪/g;
const ZH_ANNUAL_RE = /年薪|\/\s*年|每年/;
const ZH_MONTHLY_RE = /月薪|\/\s*月|每月/;
const ZH_UNIT = /** @type {Record<string, number>} */ ({ k: 1000, K: 1000, 万: 10000, 萬: 10000 });

/**
 * The month count ("N薪") of a text, undefined when it has none, NaN when it has two different ones.
 *
 * @param {string} text
 * @returns {number | undefined}
 */
function zhMonthCount(text) {
  const counts = new Set([...text.matchAll(ZH_MONTHS_RE)].map((m) => Number(m[1])));
  if (counts.size > 1) return NaN;
  return counts.size === 1 ? [...counts][0] : undefined;
}

/**
 * parseAmount() for the Chinese way of writing ("25-40K·15薪", "年薪 60-80 万人民币"), always as a yearly figure:
 * "25-40K·15薪" is 15 months of pay, 375,000 to 600,000. Unreadable are a monthly amount without a month count,
 * 税后 (net pay) and any text with words left over ("50 万用户" is 500,000 users).
 *
 * Brackets are a note: they can name the period, and the month count when the text outside has none ("25-40K（15薪）").
 *
 * @param {string} raw
 * @returns {{min: number, max: number, mid: number} | null}
 */
function parseChineseAmount(raw) {
  const text = raw.normalize('NFKC');
  if (/[税稅][后後]/.test(text)) return null;
  const notes = [...text.matchAll(/\(([^()]*)\)/g)].map((m) => m[1]).join(' ');
  let s = text.replace(/\([^()]*\)/g, ' ');

  const months = zhMonthCount(s) ?? zhMonthCount(notes);
  // Outside 12 to 24 ("3薪") it is not months of pay per year.
  if (months !== undefined && !(months >= 12 && months <= 24)) return null;
  // Read from the whole text: "25-40K（月薪）" is monthly.
  const annual = ZH_ANNUAL_RE.test(text);
  const monthly = ZH_MONTHLY_RE.test(text);
  if (annual && monthly) return null;
  if (monthly && months === undefined) return null;

  s = s
    .replace(ZH_MONTHS_RE, ' ')
    .replace(/年薪|月薪|[税稅]前|每[年月]|\/\s*[年月]/g, ' ')
    .replace(DOLLAR_FAMILY_PREFIX_RE, ' ')
    .replace(/人民[币幣]|[€$£¥元]/g, ' ')
    .replace(/(?<![A-Za-z])([A-Z]{3}|rmb|cny)(?![A-Za-z])/g, (token, code) => (canonicalCurrencyCode(code) ? ' ' : token))
    .replace(/\s+/g, ' ')
    .trim();

  const bounds = s.match(/^(\d[\d.,]*)\s*([kK万萬])?(?:\s*(?:[-–—~〜]|至|到)\s*(\d[\d.,]*)\s*([kK万萬])?)?$/);
  if (!bounds) return null;
  const toNum = (numStr, unit) => {
    // "2.5万" is a decimal, never period-grouped thousands.
    const n = /[万萬]/.test(unit ?? '')
      ? (/^\d+(?:\.\d+)?$/.test(numStr) ? Number(numStr) : NaN)
      : Number(canonicalizeSeparators(numStr));
    return Number.isFinite(n) ? n * (unit ? ZH_UNIT[unit] : 1) : null;
  };
  const [lo, hi] = bounds[3] === undefined
    ? [toNum(bounds[1], bounds[2]), toNum(bounds[1], bounds[2])]
    : rangeBounds(toNum, bounds[1], bounds[2], bounds[3], bounds[4]); // "60-80 万": 万 applies to both
  if (lo === null || hi === null) return null;
  const factor = annual ? 1 : months ?? 1;
  const min = Math.min(lo, hi) * factor, max = Math.max(lo, hi) * factor;
  return { min, max, mid: (min + max) / 2 };
}

// A unit on one bound also counts for the bound without one ("80-90k"), but not for one written out in full:
// "$90,000 - 120k" is not $90 million. The bounds of a range are close in size, so the unit is taken only when it
// brings the two closer, or when the bound cannot be read without it.
const boundSpread = (a, b) => Math.max(a, b) / Math.min(a, b);
function rangeBounds(toNum, loText, loUnit, hiText, hiUnit) {
  const shared = [toNum(loText, loUnit || hiUnit), toNum(hiText, hiUnit || loUnit)];
  if (Boolean(loUnit) === Boolean(hiUnit)) return shared;
  const own = [toNum(loText, loUnit), toNum(hiText, hiUnit)];
  if (own.includes(null)) return shared;
  if (shared.includes(null)) return own;
  return boundSpread(...shared) < boundSpread(...own) ? shared : own;
}

/**
 * Read an amount or a range. The currency is left to the caller. Pay that is not per year ("/hr", "per month") gives null,
 * and not a figure in the wrong unit.
 *
 * @param {unknown} raw
 * @returns {{min: number, max: number, mid: number} | null}
 */
export function parseAmount(raw) {
  let s = unifyRangeDashes(raw).trim();
  if (!s || s === '?' || s === '-' || /^(n\/?a|null)$/i.test(s)) return null;
  if (ZH_HINT_RE.test(s)) return parseChineseAmount(s);
  // On the whole text, before anything is cut away: "Monthly salary: 5,000 USD" names its period in the label.
  const period = compensationPeriod(s);
  if (period && period !== 'annual') return null;
  // A label in front ("Annual Salary Range: $165,000") and a bullet behind ("$352K • Offers Equity") go.
  // Only a colon before the first digit ends a label: "$150,000 (note: negotiable)".
  const firstDigit = s.search(/\d/);
  const labelColon = firstDigit === -1 ? -1 : s.lastIndexOf(':', firstDigit);
  if (labelColon !== -1) s = s.slice(labelColon + 1).trim();
  s = s.split('•')[0].trim();
  // "80-100 USD (in thousands)": read the scale before the notes are stripped.
  let scale = 1;
  const magnitude = s.match(/\s*\(\s*(?:in\s+)?(thousands?|k|millions?|mm|mn)(?:\s+[A-Za-z]{3})?\s*\)\s*$/i);
  if (magnitude) {
    scale = /^(?:thousands?|k)$/i.test(magnitude[1]) ? 1000 : 1_000_000;
    s = s.slice(0, magnitude.index).trim();
  }
  // Brackets at the end without a digit are a note, like "(Spain)".
  s = s.replace(/\s*\([^()\d]*\)\s*$/, '').trim();
  // The words for "per year" can stand before or after the currency ("60k CAD per year", "60k per year CAD"), so this
  // runs twice. "gross" goes only together with them: "4.000 € brutto" alone is often a monthly figure.
  const stripAnnual = (value) => value.replace(
    /\s*(?:(?<![A-Za-z])(?:gross|brutto|brut|bruto|lordo)(?:\s+|\s*(?=\/)))?(?:\/\s*(?:year|yr|y|jahr|an|a[ñn]o|ano|jaar|anno|rok|[åa]r)|per\s+(?:year|yr|annum|jaar)|pro\s+jahr|im\s+jahr|par\s+an|al\s+a[ñn]o|por\s+a[ñn]o|por\s+ano|ao\s+ano|all['’]anno|a\s+(?:year|yr)|p\.\s*a\.?(?![a-z])|annual(?:ly)?|yearly|j[äa]hrlich|annuel(?:le|lement)?|anual(?:mente)?|jaarlijks|annuo|annuale|rocznie|[åa]rligen)\s*$/i,
    '',
  ).trim();
  s = stripAnnual(s);
  // "kr 1.100.000", "NOK 2 000 000-2 600 000", "650 000,-", "Rs. 50,000". A space groups thousands only when exactly
  // three digits follow, so "80 - 90k" stays a range.
  s = s
    .replace(/(^|[\s–—~〜-])(?:([Kk][Rr]\.?)|([Rr][Ss]\.?)|(zł\.?)|([Kk]č\.?)|([Ff][Tt]\.?)|([A-Z]{3}))\s*(?=\d)/g, (token, lead, kr, rs, zl, kc, ft, code) => (kr || rs || zl || kc || ft || canonicalCurrencyCode(code) ? lead : token))
    .replace(/(\d)[ \u00a0\u2009\u202f](?=\d{3}(?!\d))/g, '$1')
    // Swiss grouping: 120'000 or 120’000
    .replace(/(\d)['’ʼ](?=\d{3}(?!\d))/g, '$1')
    .replace(/\s*(?:[Kk][Rr]|zł|Kč|Ft|lei)\.?(?=\s*(?:$|[–—~〜-]|(?:to|through|thru|and)\b))/gi, '')
    .replace(/,-(?=\s|$|[–—~〜-])/g, '')
    .replace(DOLLAR_FAMILY_PREFIX_RE, '')
    .trim();
  // The symbol can stand on both bounds ("$123,684—$254,644 USD"). Three letters go only when they are a real currency
  // code: "100k tax" is not 100k.
  s = s.replace(/[€$£¥₹₩₺฿₪₫₱₽₴₦]/g, '')
    .replace(/\s*(?:(?<![A-Za-z])|(?<=\d[kKmM]))([A-Za-z]{3})(?=\s*(?:$|[–—~〜-]))/g, (token, code) => (canonicalCurrencyCode(code) ? '' : token))
    .replace(/\s*(?<![A-Za-z])([A-Z]{3})(?=\s+(?:to|through|thru|and)\b)/g, (token, code) => (canonicalCurrencyCode(code) ? '' : token))
    .trim();
  s = stripAnnual(s);
  s = s.replace(/^between\s+(?=\d)([\d.,]+\s*(?:k|m|mio\.?|millions?|lpa|lacs?|lakhs?|l|cr|crores?)?)\s+and\s+(?=\d)/i, '$1 - ')
    .replace(/^from\s+(?=\d)/i, '')
    .replace(/^([\d.,]+\s*(?:k|m|mio\.?|millions?|lpa|lacs?|lakhs?|l|cr|crores?)?)\s+(?:to|through|thru)\s+(?=\d)/i, '$1 - ');
  // k, M / Mio / million, and the Indian lakh (L, LPA) and crore (Cr)
  const UNIT_RE = '(k|m|mio\\.?|millions?|lpa|lacs?|lakhs?|l|cr|crores?)';
  const unitFactor = (unit) => {
    const u = unit.toLowerCase();
    if (u === 'k') return 1000;
    if (u === 'm' || u.startsWith('mio') || u.startsWith('million')) return 1_000_000;
    if (u === 'cr' || u.startsWith('crore')) return 10_000_000;
    return 100_000; // l, lpa, lac(s), lakh(s)
  };
  const toNum = (numStr, unit) => {
    const n = Number(canonicalizeSeparators(numStr));
    // "80k (in thousands)" names two magnitudes; neither reading is safe.
    if (!Number.isFinite(n) || (unit && scale !== 1)) return null;
    return n * (unit ? unitFactor(unit) : scale);
  };
  const range = s.match(new RegExp(`^([\\d.,]+)\\s*${UNIT_RE}?\\s*[-–—~〜]\\s*([\\d.,]+)\\s*${UNIT_RE}?$`, 'i'));
  if (range) {
    const [lo, hi] = rangeBounds(toNum, range[1], range[2], range[3], range[4]); // "80-90k": k applies to both
    if (lo === null || hi === null) return null;
    const min = Math.min(lo, hi), max = Math.max(lo, hi);
    return { min, max, mid: (min + max) / 2 };
  }
  const single = s.match(new RegExp(`^([\\d.,]+)\\s*${UNIT_RE}?$`, 'i'));
  if (single) {
    const v = toNum(single[1], single[2]);
    return v === null ? null : { min: v, max: v, mid: v };
  }
  return null;
}

// "annual review" or "révision annuelle" is about when pay is looked at, not the period of the figure.
const ANNUAL_WORD = String.raw`(?:annual(?:ly)?|yearly|annuel(?:le|lement)?|anual(?:mente)?|j[äa]hrlich(?:e|en)?|annuo|annuale|jaarlijks(?:e)?|rocznie)`;
const REVIEW_WORD = String.raw`(?:r[ée]vision|revisi[óo]n|revisione|review(?:ed|s)?|raise|increase|adjustment|erh[öo]hung|anpassung|aumento|herziening)`;
const REVIEW_THEN_ANNUAL_RE = new RegExp(String.raw`\b${REVIEW_WORD}\s+(?:\w+\s+)?${ANNUAL_WORD}\b`, 'giu');
const ANNUAL_THEN_REVIEW_RE = new RegExp(String.raw`\b${ANNUAL_WORD}\s+(?:salary\s+)?${REVIEW_WORD}\b`, 'giu');

/**
 * The text without its review phrases.
 *
 * @param {unknown} raw
 * @returns {string}
 */
function withoutReviewTiming(raw) {
  return String(raw ?? '').replace(REVIEW_THEN_ANNUAL_RE, ' ').replace(ANNUAL_THEN_REVIEW_RE, ' ');
}

// "pcm" and "per calendar month" count only right after a figure that is clearly money: with a currency sign, a
// magnitude or a currency code. "Band 3 PCM Engineer" is a title, and "£45,000 p.a. (paid per calendar month)" is yearly pay.
// The code may be in any case after a figure with a sign ("£2,500 gbp pcm") and must be upper case without one.
// LPA is no magnitude here, because it already means per year.
const PCM_MAGNITUDE = String.raw`(?:\s?[kK]|[^\S\r\n]*(?:lakhs?|lacs?|crores?|cr)\b)`;
// "£10 000" and "£10'000" group thousands with a space or an apostrophe.
const PCM_NUMBER = String.raw`(?:\d{1,3}(?:[ \u00a0\u202f'\u2019\u02bc]\d{3})+(?!\d)|\d[\d,.]*)`;
const PCM_FIGURE = String.raw`${PCM_NUMBER}(?:${PCM_MAGNITUDE})?`;
// "lac" is a magnitude and "pcm" the marker of the lower bound ("£2,000 pcm - £2,500 pcm"), not a currency.
const PCM_CODE = String.raw`(?!(?:lac|pcm)\b)[A-Za-z]{3}`;
const PCM_JOIN = String.raw`\s*(?:-|–|—|to)\s*`;
const PCM_MONEY = String.raw`(?:[$€£₹¥]\s?${PCM_FIGURE}(?:${PCM_JOIN}(?:[$€£₹¥]\s?)?${PCM_FIGURE})?(?:\s*(?<signedCode>${PCM_CODE}))?|${PCM_NUMBER}${PCM_MAGNITUDE}|${PCM_FIGURE}\s?[$€£₹¥]|(?<![A-Za-z])(?<leadingCode>${PCM_CODE})\s?${PCM_FIGURE}|${PCM_FIGURE}\s*(?<trailingCode>${PCM_CODE}))`;
const PCM_RANGE_TOP = String.raw`(?:${PCM_JOIN}(?:[$€£₹¥]\s?)?${PCM_FIGURE})?`;
const PCM_RE = new RegExp(String.raw`(?=[pP])(?<=(?<beforeMarker>${PCM_MONEY}${PCM_RANGE_TOP}(?:\s?\+)?\s*(?:\/\s*)?))(?:pcm|p\.\s*c\.\s*m\.?|per\s+calendar\s+month)(?![\p{L}\p{N}])`, 'giu');

// Nothing but closing punctuation up to the end of the line.
const PCM_LINE_END_RE = /[^\S\r\n]*[.,;:!?)\]]*[^\S\r\n]*(?:[\r\n]|$)/y;

/** @param {RegExpExecArray | RegExpMatchArray} match */
function pcmCodeOk(match) {
  const { signedCode, leadingCode, trailingCode } = match.groups;
  if (signedCode) return Boolean(canonicalCurrencyCode(signedCode));
  const code = leadingCode ?? trailingCode;
  return !code || (code === code.toUpperCase() && Boolean(canonicalCurrencyCode(code)));
}

/**
 * A figure and its marker can be on two lines, but not with a blank line between them, and the marker must end its line:
 * "Salary: £45,000\nPCM Engineer" is a title.
 *
 * @param {string} text
 * @param {RegExpExecArray | RegExpMatchArray} match
 */
function pcmLineOk(text, match) {
  const index = match.index ?? 0;
  const lines = (match.groups.beforeMarker + match[0]).split(/\r\n|\r|\n/);
  if (lines.length === 1) return true;
  if (lines.slice(1, -1).some((line) => !line.trim())) return false;
  PCM_LINE_END_RE.lastIndex = index + match[0].length;
  return PCM_LINE_END_RE.test(text);
}

/**
 * Where the first "pcm" or "per calendar month" after a money figure starts, or -1.
 *
 * @param {string} text
 * @returns {number}
 */
function pcmAfterMoneyIndex(text) {
  const value = String(text ?? '');
  for (const match of value.matchAll(PCM_RE)) if (pcmCodeOk(match) && pcmLineOk(value, match)) return match.index;
  return -1;
}

/**
 * The pay period a compensation string names, or null when it names none.
 *
 * @param {unknown} raw
 * @param {{includePcm?: boolean}} [options]
 * @returns {'annual' | 'monthly' | 'weekly' | 'daily' | 'hourly' | null}
 */
export function compensationPeriod(raw, { includePcm = true } = {}) {
  const value = String(raw ?? '');
  // An amount with a month count ("N薪") is annual, because parseAmount() turns it into a yearly figure.
  const zh = value.normalize('NFKC');
  if (ZH_ANNUAL_RE.test(zh) || /\d\s*薪/.test(zh)) return 'annual';
  if (ZH_MONTHLY_RE.test(zh)) return 'monthly';
  if (/(?:\/\s*(?:year|yr|y|jahr|an|a[ñn]o|ano|jaar|anno|rok|[åa]r)(?![\p{L}\p{N}])|\bper\s+(?:year|yr|annum|jaar|[åa]r)\b|\b(?:annual(?:ly)?|yearly|jahresgehalt|jahreslohn|pro\s+jahr|im\s+jahr|j[äa]hrlich|par\s+an|annuel(?:le|lement)?|salario\s+anual|al\s+a[ñn]o|por\s+a[ñn]o|anual(?:mente)?|por\s+ano|ao\s+ano|all['’]anno|annuo|annuale|annualmente|jaarsalaris|jaarlijks|rocznie|[åa]rsl[øö]nn?)\b)/iu.test(withoutReviewTiming(value))) return 'annual';
  const withoutBonusInstallment = value
    .replace(/\b1[234][.,]?\s*(?:monatsgeh[äa]lter|monatsgehalt|monatslohn|mois|m[êe]s|mensualidades|pagas)\b/gi, ' ');
  if (includePcm && pcmAfterMoneyIndex(withoutBonusInstallment) >= 0) return 'monthly';
  if (/(?:\/\s*(?:month|mo|monat|mon\.?|mois|m[êe]s|mes|mese|mnd|maand|mies(?:i[ąa]c|\.)?|m[ěe]s(?:[íi]c|\.)?|m[åa]n(?:ad|ed)|h[óo])(?![\p{L}\p{N}])|\bper\s+(?:month|mo|maand|mese|[åa]r\s*m[åa]nad|m[åa]nad|m[åa]ned(?:en)?)(?![\p{L}\p{N}])|\b(?:monthly|monatsgehalt|monatslohn|pro\s+monat|im\s+monat|monatlich|salaire\s+mensuel|par\s+mois|mensuel(?:le|lement)?|salario\s+mensual|sueldo\s+mensual|al\s+mes|por\s+mes|mensual(?:es|mente)?|sal[áa]rio\s+mensal|por\s+m[êe]s|ao\s+m[êe]s|mensal(?:mente)?|maandelijks|maandsalaris|al\s+mese|mensile|mensilmente|miesi[ęe]cznie|na\s+miesi[ąa]c|m[åa]nedsl[øo]nn?|m[åa]nadsl[öo]n|m[åa]natligen|m[åa]nedlig|m[ěe]s[íi][čc]n[ěe]|havonta|havi)\b)/iu.test(withoutBonusInstallment)) return 'monthly';
  if (/(?:\/\s*(?:week|wk|woche|semaine|semana|settimana|uke|uge|vecka|tydzie[ńn])(?![\p{L}\p{N}])|\bper\s+(?:week|wk|vecka)(?![\p{L}\p{N}])|\b(?:weekly|pro\s+woche|w[öo]chentlich|par\s+semaine|hebdomadaire|semanal(?:mente)?|por\s+semana|a\s+la\s+semana|alla\s+settimana|settimanale|wekelijks)\b)/iu.test(value)) return 'weekly';
  if (/(?:\/\s*(?:day|tag|jour|d[íi]a|dia|giorno|dag|dzie[ńn])(?![\p{L}\p{N}])|\bper\s+(?:day|dag)(?![\p{L}\p{N}])|\b(?:daily|tagess?atz|pro\s+tag|t[äa]glich|tjm|par\s+jour|journalier|journali[èe]re|diari[oa]|por\s+d[íi]a|al\s+d[íi]a|por\s+dia|al\s+giorno|giornalier[oa]|dagelijks|dziennie)\b)/iu.test(value)) return 'daily';
  if (/(?:\/\s*(?:hour|hr|h|stunde|std\.?|heure|hora|ora|uur|godz(?:in[ęe]|\.)?|timme|tim)(?![\p{L}\p{N}])|\bper\s+(?:hour|hr|uur|timme)(?![\p{L}\p{N}])|\b(?:hourly|stundenlohn|stundensatz|pro\s+stunde|st[üu]ndlich|par\s+heure|taux\s+horaire|horaire|por\s+hora|a\s+la\s+hora|all['’]ora|(?:paga|tariffa|compenso|retribuzione|stipendio|salario|costo|lordo)\s+orari[oa]|uurtarief|(?:na|za)\s+godzin[ęe]|i\s+timmen|pr\.\s*time)\b)/iu.test(value)) return 'hourly';
  // Weak hints come last: "reviewed twice a year" must not turn a monthly figure into a yearly one. The first one written wins.
  const weak = [
    [/\ba\s+(?:year|yr)\b|\bp\.\s*a\.?(?![a-z])/i, 'annual'],
    [/\ban?\s+(?:hour|hr)\b/i, 'hourly'],
    [/\ba\s+day\b/i, 'daily'],
    [/\ba\s+week\b/i, 'weekly'],
    [/\ba\s+month\b/i, 'monthly'],
  ];
  let first = null;
  for (const [re, period] of weak) {
    const at = value.search(re);
    if (at !== -1 && (first === null || at < first.at)) first = { at, period };
  }
  if (first) return first.period;
  return null;
}

// Symbols that name exactly one currency. `$` does not.
const CURRENCY_SYMBOLS = /** @type {Record<string, string>} */ ({
  '€': 'EUR', '£': 'GBP', '₹': 'INR', '₩': 'KRW', '₺': 'TRY', '฿': 'THB', '₪': 'ILS', '₫': 'VND', '₱': 'PHP', '₽': 'RUB', '₴': 'UAH', '₦': 'NGN',
});
// Dollar prefixes and local words that name one currency.
const CURRENCY_MARKERS = /** @type {[RegExp, string][]} */ ([
  [/(?<![A-Za-z])R\$/, 'BRL'], [/(?<![A-Za-z])S\$/, 'SGD'], [/(?<![A-Za-z])(?:A|AU)\$/, 'AUD'], [/(?<![A-Za-z])(?:C|CA)\$/, 'CAD'],
  [/(?<![A-Za-z])NZ\$/, 'NZD'], [/(?<![A-Za-z])HK\$/, 'HKD'], [/(?<![A-Za-z])NT\$/, 'TWD'], [/(?<![A-Za-z])US\$/, 'USD'], [/(?<![A-Za-z])MX\$/, 'MXN'],
  [/\bzł(?![A-Za-z])/i, 'PLN'], [/(?<![A-Za-z])Kč(?![A-Za-z])/i, 'CZK'], [/(?<![A-Za-z])Ft(?![A-Za-z])/, 'HUF'],
]);
const CURRENCY_CODE_RE = /(?<![A-Za-z])[A-Z]{3}(?![A-Za-z])/g;

/**
 * The currency a pay text names: its one upper-case code, else its one clear symbol. `undefined` when it names none
 * (a bare `$` too), so that the caller can look elsewhere. `''` when it names several, so that nothing overrides the text.
 *
 * @param {unknown} raw
 * @returns {string | undefined}
 */
export function compensationCurrency(raw) {
  const text = String(raw ?? '');
  const codes = new Set((text.match(CURRENCY_CODE_RE) || []).map(canonicalCurrencyCode).filter(Boolean));
  if (/人民[币幣]/.test(text)) codes.add('CNY');
  const symbols = new Set([...text].map((c) => CURRENCY_SYMBOLS[c]).filter(Boolean));
  for (const [re, code] of CURRENCY_MARKERS) if (re.test(text)) symbols.add(code);
  if (codes.size === 1) return [...codes][0];
  if (codes.size === 0 && symbols.size === 1) return [...symbols][0];
  if (codes.size === 0 && symbols.size === 0) return undefined;
  return '';
}

/**
 * parseAmount() for yearly pay that may repeat its currency code after each bound ("65.000 EUR-75.000 EUR").
 * null when the text names another period or no amount.
 *
 * @param {unknown} raw
 * @returns {{min: number, max: number, mid: number} | null}
 */
export function parseAnnualCompensation(raw) {
  const text = String(raw ?? '');
  const period = compensationPeriod(text);
  if (period && period !== 'annual') return null;
  return parseAmount(
    text.replace(CURRENCY_CODE_RE, (code) => (canonicalCurrencyCode(code) ? ' ' : code)).replace(/\s+/g, ' '),
  );
}
