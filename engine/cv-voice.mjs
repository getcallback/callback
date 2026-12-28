import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { comparisonUsesZh, metricClaims, sourceMetricClaims, stripMarkup } from './verify-cv-facts.mjs';

const BANNED_PHRASES = [
  'passionate about',
  'results-oriented',
  'results-driven',
  'proven track record',
  'leveraged',
  'leveraging',
  'leverage',
  'spearheaded',
  'spearheading',
  'spearhead',
  'facilitated',
  'facilitating',
  'synergies',
  'synergy',
  'cutting-edge',
  'cutting edge',
  "in today's fast-paced world",
  'demonstrated ability to',
  'best practices',
  'significant impact',
  'measurable impact',
  'orchestrated',
  'championed',
  'utilized',
  'delve',
  'tapestry',
  'pivotal',
];

const EM_DASH = '\u2014';
const EN_DASH = '\u2013';

const CONNECTOR_REGEX = /\b(resulting in|thereby|by utilizing|by leveraging|enabling seamless)\b/i;
const BULLET_VERB_ED_REGEX = /^[-*+]\s+(?:[A-Z][a-z]+ed|Built)\b/;
const BULLET_PREFIX_REGEX = /^[-*+]\s+/;

function norm(text) {
  return String(text).toLowerCase().replace(/\s+/g, ' ').trim();
}

// A dash between two years is how a range is written, with or without a month ("Mar 2020 – Dec 2022").
// A figure such as "20–30%" is no date, so its dash still counts.
const MONTH = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const DATE_RANGE_DASH = new RegExp(
  `((?:19|20)\\d{2})\\s*[\\u2013\\u2014]\\s*(?=(?:(?:${MONTH})\\b\\.?\\s+)?(?:(?:19|20)\\d{2}\\b|present\\b|current\\b|now\\b|today\\b))`,
  'giu',
);

function linesOf(text) {
  const broken = String(text)
    // The <head> is not printed, and the dash in its <title> comes from the template.
    .replace(/<head[\s>][\s\S]*?<\/head>/gi, '\n')
    .replace(/<!--[\s\S]*?-->/g, '\n')
    .replace(/<li\b[^>]*>\s*/gi, '\n- ')
    .replace(/<\/(?:p|li|h\d|div|tr|section|article)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n');
  return stripMarkup(broken, { keepLineBreaks: true })
    .split(/\n+/)
    // stripMarkup turns a block tag into ". ", also after the marker of a bullet. Without it the line is
    // the same as in the source again.
    .map((line) => line
      .replace(/^(?:\.\s+)+/, '')
      .replace(/^([-*+]\s+)(?:\.\s+)+/, '$1')
      .replace(/\s+/g, ' ')
      .trim())
    .filter((line) => line && line !== '.' && line !== '-');
}

// The PDF prints a long dash as "-", a curly quote as a straight one and a no-break space as a space, so
// phrases are compared like that. The dash warning reads the line as it is.
function wordingOf(text) {
  return String(text)
    .replace(/[\u2010\u2011\u2012\u2013\u2014\u2015\u2212]/g, '-')
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/\u00A0/g, ' ');
}

function hasPhrase(text, phrase) {
  // stripMarkup leaves a space where bold ended: "**Results**-driven" reads "Results -driven".
  const body = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/-/g, ' ?- ?');
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, 'iu').test(text);
}

// A heading over words to avoid, as in the shipped template: those are not the person's own words.
function isAvoidHeading(title) {
  return /\bbanned\b/i.test(title) || /\bpatterns to avoid\b/i.test(title);
}

function wordingFromVoiceDna(text) {
  const lines = String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const kept = [];
  let skipping = false;
  let skipLevel = 0;
  for (const line of lines) {
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      if (skipping && level <= skipLevel) skipping = false;
      if (!skipping && isAvoidHeading(heading[2])) {
        skipping = true;
        skipLevel = level;
      }
    }
    if (!skipping) kept.push(line);
  }
  return kept.join('\n');
}

function wordingFromFacts(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return '';
  }
  if (!data || typeof data !== 'object') return '';
  const parts = [];
  for (const key of ['allow_facts', 'allow_metrics']) {
    const list = data[key];
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (typeof item === 'string' && item.trim()) parts.push(item);
    }
  }
  return parts.join('\n');
}

/**
 * The person's own words outside cv.md. A cv-facts.json that cannot be read adds nothing, so a broken
 * file never allows a stock phrase.
 *
 * @param {string} root
 * @returns {string}
 */
export function candidateOwnWords(root) {
  const chunks = [];
  const dnaPath = join(root, 'voice-dna.md');
  if (existsSync(dnaPath)) chunks.push(wordingFromVoiceDna(readFileSync(dnaPath, 'utf8')));
  const factsPath = join(root, 'config', 'cv-facts.json');
  if (existsSync(factsPath)) chunks.push(wordingFromFacts(readFileSync(factsPath, 'utf8').replace(/^\uFEFF/, '')));
  return chunks.filter(Boolean).join('\n');
}

/**
 * @param {string} generated
 * @param {string} source
 * @returns {{kind: 'banned-phrase'|'em-dash'|'invented-number'|'connector'|'bullet-verb-ed', value: string}[]}
 */
export function voiceIssues(generated, source) {
  const sourceText = String(source ?? '');
  const cleanBullet = (s) => s.replace(BULLET_PREFIX_REGEX, '');
  const sourceLineNorms = linesOf(sourceText).map(norm);
  const sourceLines = new Set(sourceLineNorms);
  const sourceCleanLines = new Set(sourceLineNorms.map(cleanBullet));
  // "best **practices**" is the person's phrase too. Line breaks stay, or two lines would join into one.
  const sourcePhrases = wordingOf(stripMarkup(sourceText, { keepLineBreaks: true }));
  const issues = [];
  const seen = new Set();
  const push = (kind, value) => {
    const key = `${kind}:${value.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    issues.push({
      kind,
      value,
      toString() { return this.value; },
    });
  };

  const genLines = linesOf(generated);

  for (const line of genLines) {
    // A whole line of the source counts at any length. A part of one must be long enough and inside one
    // line, or "best" and "practices" from two lines would do.
    const lineNorm = norm(line);
    const cleanLine = cleanBullet(lineNorm);
    const alreadyInSource = sourceLines.has(lineNorm)
      || sourceCleanLines.has(cleanLine)
      || (cleanLine.length >= 12 && sourceLineNorms.some((sourceLine) => cleanBullet(sourceLine).includes(cleanLine)));
    if (alreadyInSource) continue;
    const prose = line.replace(DATE_RANGE_DASH, '$1 ');
    if (prose.includes(EM_DASH)) push('em-dash', 'em dash');
    if (prose.includes(EN_DASH)) push('em-dash', 'en dash');
    const wording = wordingOf(line);
    for (const phrase of BANNED_PHRASES) {
      if (!hasPhrase(wording, phrase)) continue;
      if (hasPhrase(sourcePhrases, phrase)) continue;
      push('banned-phrase', phrase);
    }
  }

  const connectorHits = genLines.filter((l) => CONNECTOR_REGEX.test(l));
  if (connectorHits.length > 0) {
    push('connector', `Found ${connectorHits.length} template connector(s) ("resulting in", "thereby", etc.)`);
  }

  let edStreak = 0;
  for (const line of genLines) {
    if (BULLET_VERB_ED_REGEX.test(line)) {
      edStreak += 1;
      if (edStreak >= 4) {
        push('bullet-verb-ed', '4+ consecutive bullets start with "<Verb>ed ..."; vary bullet structure');
        break;
      }
    } else {
      edStreak = 0;
    }
  }

  const zhOwned = comparisonUsesZh(generated, sourceText);
  const allowed = sourceMetricClaims(sourceText, { zhOwned });
  for (const claim of metricClaims(String(generated ?? ''), { zhOwned })) {
    if (!allowed.has(claim)) push('invented-number', claim);
  }
  return issues;
}

/**
 * What a renderer shows when the wording fails, or null. A long dash is only a warning, because the PDF
 * replaces it.
 *
 * @param {{kind: string, value: string}[]} issues
 * @param {string} [label]
 * @returns {string|null}
 */
export function voiceTellMessage(issues, label) {
  const tells = issues.filter((issue) => issue.kind === 'banned-phrase');
  if (!tells.length) return null;
  const where = label ? ` for ${label}` : '';
  const bits = tells.map((issue) => `"${issue.value}"`);
  return `Voice check failed${where}: ${bits.join(', ')}. That wording is not in the source CV. Keep the candidate's own words.`;
}

/**
 * @param {{kind: string, value: string}[]} issues
 * @param {string} [label]
 * @returns {string|null}
 */
export function voiceDashWarning(issues, label) {
  const warnings = [];
  const dashes = issues.filter((issue) => issue.kind === 'em-dash');
  if (dashes.length) {
    const where = label ? ` for ${label}` : '';
    const bits = [...new Set(dashes.map((issue) => issue.value))];
    warnings.push(`Voice check warning${where}: ${bits.map((value) => `an ${value}`).join(', ')}. The build continues. PDF generation normalizes long dashes for ATS.`);
  }
  const toneIssues = issues.filter((issue) => issue.kind === 'connector' || issue.kind === 'bullet-verb-ed');
  for (const issue of toneIssues) {
    const where = label ? ` for ${label}` : '';
    warnings.push(`Voice check warning${where}: ${issue.value}.`);
  }
  return warnings.length ? warnings.join('\n') : null;
}
