#!/usr/bin/env node

/**
 * Checks a finished CV or letter against the person's own files: every number and claim must stand there.
 *
 * Usage: node engine/verify-cv-facts.mjs <generated-cv.html|md|tex> [--source cv.md --source article-digest.md]
 */

import { createHash } from 'crypto';
import { existsSync, readFileSync } from 'fs';
import { isAbsolute, join, basename } from 'path';
import { isMainModule } from './lib/is-main-module.mjs';
import { getCallbackRoot } from './path-resolver.mjs';
import { findExperienceSections, headingText, headingTextWithoutLinks, boldLineText, toPlainText, normalizePandocLine, isExperienceHeading } from './lib/cv-markdown.mjs';
import { aliasSectionKey } from './lib/cv-section-aliases.mjs';
import { metricNounIndex, isUnspacedScript, CJK_COUNTER_EXCLUSIONS } from './cv-lexicons.mjs';

// From the person's folder, not from the folder the command runs in: with no source read, every true number in the CV
// would be called invented, and with no config the forbidden phrases would not be checked.
const DATA_ROOT = getCallbackRoot();
const DEFAULT_SOURCES = [join(DATA_ROOT, 'cv.md'), join(DATA_ROOT, 'article-digest.md')];
const DEFAULT_CONFIG = join(DATA_ROOT, 'config', 'cv-facts.json');
const TOOL_PROSE_WORDS = new Set([
  'a', 'an', 'and', 'at', 'built', 'by', 'containerized', 'deployment',
  'deployments', 'delivery', 'diagnosing', 'efficiency', 'feedback', 'for', 'from', 'improve',
  'improving', 'in', 'of', 'on', 'on-time', 'operations', 'production', 'project',
  'recurring', 'resolving', 'submission', 'team', 'the', 'to', 'using', 'with',
]);
// Prose only when they are the whole piece: "not just using AI, building for it". In TOOL_PROSE_WORDS "building" would
// also drop "Looker" in "using SQL, building Looker models". "I" is written like a name ("using Java so I could ship").
const PROSE_FRAGMENTS = new Set(['building', 'i']);
// "using that campaign", "using our playbook": prose, not a list of tools.
const DETERMINER_LEAD_RE = /^(?:the|that|this|these|those|our|your|their|its|his|her|my)(?:\s+|$)/i;
// After "a" or "an" a word is a name only inside the phrase: "a Kubernetes cluster" claims Kubernetes. It does not make
// the clause prose, because "using React and an ASP.NET backend" is a list.
const ARTICLE_LEAD_RE = /^an?\s+/i;
// Endings that are not part of a name: "Elasticsearch's index", "Kubernetes-based". In "GPT-4" and "T-Mobile" the end
// belongs to the name, and "C-suite" or "X-ray" is no name at all.
const POSSESSIVE_SUFFIX_RE = /['\u2019]s$/i;
const LOWERCASE_SEGMENT_RE = /^\p{Ll}+$/u;
const DECLARED_TOOL_TRIGGER_RE = /^(?:technologies?|tech stack)\s*:/i;
// Between the names of a list: comma, "and", "with", "in", a quote, pipe, bullet, dash or arrow. Any other sign only when
// it stands alone ("Java & Kubernetes"), because "AT&T", "C++" and "CI/CD" hold one. "in-house" is one word.
const TOOL_LIST_SEPARATOR_RE = /[,\u060c\u3001]|(?<!-)\b(?:and|with|in)\b(?!-)|["\u201c\u201d\u201e\u201a\u00ab\u00bb\u2039\u203a\u0060|\u2022\u00b7\u2013\u2014\u2190\u2192]|(?<=^|\s)[^\p{L}\p{N}\s]+(?=\s|$)/iu;
// The item ends here and the list does not. An ideographic full stop and an Arabic semicolon take no space after them.
const TOOL_SENTENCE_END_RE = /[!?\u3002\u061b]/;
const TOOL_BOUNDARY_RE = /([([{)\]}]|[:!?](?=\s|$)|[\u3002\u061b])/;
// Small words that join names as well as prose ("Kubernetes on AWS"), see toolNameBeforeConnector. "for" is not here,
// because an item that starts with it ("Kafka,for analytics") is prose.
const TOOL_PROSE_CONNECTORS = new Set(['a', 'an', 'at', 'by', 'from', 'of', 'on', 'the', 'to']);
// "worked with Finance on pricing": a team or a person as often as a tool.
const WORKED_WITH_RE = /^worked with\b/i;
// "using React, using Kubernetes"
const INNER_TOOL_TRIGGER_RE = /^\s*using\s+/i;
// "Node.js", "ASP.NET", ".NET". Two characters or more between the dots, so "U.S." and "e.g." are out. isDottedName also
// wants letters at both ends, so "22.04" and "12.5M" are out.
const DOTTED_NAME_RE = /^(?:\.[\p{L}\p{N}]{2,}|[\p{L}\p{N}][\p{L}\p{N}+#-]+(?:\.[\p{L}\p{N}][\p{L}\p{N}+#-]+)+)$/u;
const LETTER_RE = /\p{L}/u;
const TOOL_PHRASE_PATTERN = /^(?=.{1,80}$)[\p{L}\p{N}.][\p{L}\p{N}+#./-]*(?:\s+[\p{L}\p{N}.][\p{L}\p{N}+#./-]*){0,2}$/u;
const DELEGATED_PARTY_RE = /\b(?:vendors?|agenc(?:y|ies)|contractors?|consultanc(?:y|ies)|consultants?|external teams?|outsourc(?:ed|ing)|implementation partners?)\b/i;
const DELEGATION_RE = /\b(?:commissioned|coordinated|directed|engaged|hired|managed|oversaw|partnered with|supervised)\b/i;
const EXECUTION_VERBS = 'authored|built|coded|developed|engineered|fine[- ]tuned|implemented|programmed|wrote';
// "Co-authored" is joint work, another claim than "authored". "re-implemented" is the same claim.
const EXECUTION_CLAIM_VERB = String.raw`(?:co-)?(?:${EXECUTION_VERBS})`;
const DIRECT_AUTHORSHIP_SIGNAL_RE = new RegExp(String.raw`\b(?:${EXECUTION_VERBS})\b`, 'i');
// "the data platform team", but not "the engineer on our team": that is one person.
const TEAM_MODIFIER = String.raw`(?!(?:a|an|the|my|our|his|her|their|and|but|or|while|who|which|that|of|on|in|at|from|for|with|alongside|to|by)\s)[a-z][a-z0-9]*(?:-[a-z0-9]+)*\s+`;
const TEAM_SUBJECT = String.raw`(?:(?:(?:a|my|our|the)\s+)?teammates?|(?:the|our|my)\s+(?:${TEAM_MODIFIER}){0,3}team)`;
const TEAM_RELATIVE = String.raw`(?:\s*,\s*|\s+)(?:who|which|that)\s+`;
const TEAM_PREDICATE = String.raw`(?:(?:also|then|even|[a-z]{2,24}ly)\s+){0,2}(?:${EXECUTION_VERBS})\b`;
const PREDICATE_BOUNDARY = new RegExp(
  String.raw`(?:\s*[,;]\s*(?:(?:and|but|or)\s+)?|\s+(?:and|but|or)\s+)(?=${EXECUTION_CLAIM_VERB}\b)`, 'i',
);
const TEAM_SUBJECT_RE = new RegExp(
  String.raw`^${TEAM_SUBJECT}(?:${TEAM_RELATIVE}|\s+)${TEAM_PREDICATE}`, 'i',
);
const THIRD_PARTY_EXECUTION_RE = new RegExp(
  String.raw`${DELEGATED_PARTY_RE.source}[^.;!?]{0,120}\b(?:which|who|that)\b[^.;!?]{0,120}${DIRECT_AUTHORSHIP_SIGNAL_RE.source}`, 'i',
);
// "the layer, which I built." has its object before the verb (RELATIVE_OBJECT_RE), so it is optional here.
const DIRECT_AUTHORSHIP_CLAIM_RE = new RegExp(
  String.raw`(?<![\p{L}\p{N}_])(?<!\bco-)(${EXECUTION_CLAIM_VERB})\b(?:\s+(?:the\s+|an?\s+|my\s+|our\s+)?((?:[^.;!?]|\.(?=\d)){1,160}))?`, 'giu',
);
const RELATIVE_OBJECT_RE = /(?:^|[,;:])\s*([^,;:]+?)\s*,?\s+(?:which|that)\s+(?:I|we)\s+(?:(?:also|then|even|[a-z]{2,24}ly)\s+){0,2}$/diu;
const ATTRIBUTION_STOP_WORDS = new Set([
  'a', 'an', 'and', 'as', 'at', 'authored', 'build', 'built', 'by', 'coded',
  'commissioned', 'coordinated', 'created', 'developed', 'directed', 'engineered',
  'engaged', 'for', 'from', 'hired', 'implemented', 'in', 'managed', 'my', 'of',
  'on', 'our', 'oversaw', 'partnered', 'programmed', 'supervised', 'the', 'through',
  'to', 'vendor', 'vendors', 'with', 'wrote',
]);
const METRIC_NOUNS = [
  'users', 'customers', 'clients', 'employees', 'engineers', 'teams', 'companies',
  'partners', 'organizations', 'organisations', 'brands', 'countries',
  'hours', 'days', 'weeks', 'months', 'years', 'minutes', 'seconds',
  'requests', 'tokens', 'documents', 'workflows', 'pipelines', 'agents',
  'interviews', 'applications', 'offers', 'reports', 'cvs', 'resumes',
  'enrollments', 'enrolments', 'completions', 'courses', 'certifications',
  'certificates', 'sessions', 'responses', 'surveys', 'cohorts',
  'commits', 'contributions', 'repositories', 'repos', 'modules', 'tools',
  'servers', 'nodes', 'guides', 'articles', 'datasets', 'examples', 'deployments',
  'services', 'downloads', 'stars', 'lines', 'projects', 'integrations', 'tests',
  // People managed, the number that CVs outside software exaggerate.
  'staff', 'personnel', 'people', 'technicians', 'operators', 'contractors',
  'consultants',
  'vendors', 'scientists', 'researchers', 'volunteers', 'students', 'patients',
  'crew',
  // People mentored or hired.
  'interns', 'mentees', 'apprentices', 'hires',
  // People counted by their job title: "a team of 6 Commercial Project Managers".
  'managers', 'directors', 'leads', 'specialists', 'analysts', 'coordinators',
  'supervisors', 'administrators', 'consultants', 'developers', 'designers',
  'architects', 'associates', 'representatives',
  // Buildings, machines and what is done with them.
  'facilities', 'sites', 'buildings', 'rooms', 'labs', 'laboratories', 'plants',
  'machines', 'devices', 'instruments', 'vehicles', 'units', 'locations',
  'acres', 'hectares', 'shifts', 'rounds', 'inspections', 'audits', 'incidents',
  'alarms', 'tickets',
  // Education and training.
  'candidates', 'trainees', 'learners', 'participants', 'attendees',
  'graduates', 'alumni', 'teachers', 'instructors', 'educators', 'faculty',
  'schools', 'districts', 'campuses', 'classrooms', 'programs', 'programmes',
  'workshops', 'assessments', 'exams',
  // Sales.
  'deals', 'accounts', 'contracts', 'opportunities', 'subscribers',
  // One of something: a German "1 Standort" must equal an English "1 location". Each folds to its plural in
  // NOUN_SYNONYMS. The first four can also describe another noun ("30 candidate interviews"), see below.
  'consultant', 'candidate', 'engineer', 'location', 'offices',
  // German. Every form is listed, and NOUN_SYNONYMS folds it to the English noun, so a German CV can be checked against
  // an English source. No Tage or Jahre: sources write a duration in a table ("Day Streak | 316"), so true ones would fail.
  'mitarbeiter', 'mitarbeitende', 'mitarbeitenden', 'kunden', 'projekte',
  'projekten', 'standorte', 'standorten', 'zertifikate', 'zertifikaten',
  'blogbeiträge', 'blogbeiträgen', 'beiträge', 'beiträgen', 'posts',
  'werkzeuge', 'werkzeugen',
  'mitarbeitern', 'mitarbeiterinnen', 'teammitglieder', 'teammitgliedern',
  'nutzer', 'nutzern', 'entwickler', 'entwicklern', 'entwicklerinnen',
  'ingenieure', 'ingenieuren', 'ingenieurinnen',
  'berater', 'beratern', 'beraterinnen',
  'bewerber', 'bewerbern', 'bewerbungen', 'kandidaten',
  'studenten', 'schüler', 'schülern', 'azubis', 'schulen',
  'standort', 'niederlassungen',
  'benutzer', 'benutzern', 'leute', 'leuten', 'personen',
  'ingenieur', 'büros', 'bürogebäude',
  // French, by the same rules. Words spelled as in English (clients, sites, services) are above.
  'collaborateurs', 'collaboratrices', 'salariés', 'salariées', 'employés',
  'employées',
  'personnes', 'utilisateurs', 'utilisatrices', 'ingénieurs', 'ingénieures',
  'développeurs', 'développeuses', 'techniciens', 'techniciennes',
  'opérateurs', 'opératrices', 'équipes', 'stagiaires', 'apprentis',
  'alternants', 'étudiants', 'étudiantes', 'apprenants', 'formateurs',
  'enseignants', 'chercheurs', 'bénévoles', 'entreprises', 'sociétés',
  'partenaires', 'fournisseurs', 'prestataires', 'sous-traitants', 'pays',
  'projets', 'chantiers', 'usines', 'bâtiments', 'agences', 'magasins',
  'outils', 'serveurs', 'rapports', 'déploiements', 'formations',
  'clientes', 'recrutements', 'interventions',
  // Without "membres": "membres du jury" counts no staff.
  'candidats', 'écoles', 'bureaux',
];
// How many words may stand between a number and its noun: "~5 live Cloud Run deployments" has three. Too few, and a CV
// worded a little differently from its source gives a false alarm, or a changed number is not seen. More can only find
// more claims, and never crosses another number, because these words are letters only.
const MODIFIER_WINDOW = 4;
// "50k" and "50 thousand" are one number. Without this, "50 million users" would read as "50 users" and match a source
// that says 50. The word must end there: not "50kg", not "50 millionaire users".
const SPELLED_MAGNITUDES = new Map([
  ['thousand', 'k'],
  ['million', 'm'],
  ['billion', 'b'],
  ['bn', 'b'],
  ['mn', 'm'],
  // Indian numbers keep their own endings. sameAmounts() makes "5 crore" match "50 million".
  ['lakh', 'l'],
  ['lakhs', 'l'],
  ['crore', 'cr'],
  ['crores', 'cr'],
]);
const SPELLED_MAGNITUDE_ALT = [...SPELLED_MAGNITUDES.keys()].join('|');
const MAGNITUDES = { '': 1, k: 1e3, l: 1e5, m: 1e6, cr: 1e7, b: 1e9 };

/** The same number in every other way to write it: "50k users" and "0.05m users" for "50000 users". */
function sameAmounts(claim) {
  const [, before, number, suffix = '', after] = /^(\D*)(\d+(?:\.\d+)?)(k|l|m|cr|b)?(?![\p{L}\d.])(.*)$/u.exec(claim) ?? [];
  const amount = Math.round(number * MAGNITUDES[suffix]);
  if (!(amount >= 1000)) return [];
  return Object.entries(MAGNITUDES).map(([other, size]) => `${before}${amount / size}${other}${after}`);
}

// "30 candidate interviews" counts interviews, "1 engineer to support teams" counts one engineer: these four count only
// when no other count noun ends the phrase. The words below end it.
const ATTRIBUTIVE_SINGULAR_NOUNS = new Set(['consultant', 'candidate', 'engineer', 'location']);
const BASE_COUNT_NOUNS = METRIC_NOUNS.filter((noun) => !ATTRIBUTIVE_SINGULAR_NOUNS.has(noun));
const ATTRIBUTIVE_BREAK_WORDS = [
  'to', 'for', 'with', 'at', 'in', 'on', 'by', 'from', 'of', 'as', 'into',
  'onto', 'over', 'under', 'across', 'within', 'without', 'about', 'after',
  'before', 'during', 'per', 'via', 'through', 'between', 'among', 'against',
  'around', 'behind', 'beyond', 'despite', 'except', 'inside', 'outside',
  'toward', 'towards', 'upon', 'versus', 'than', 'near', 'and', 'or', 'but',
  'nor', 'so', 'yet', 'while', 'when', 'where', 'which', 'who', 'whom',
  'whose', 'that', 'if', 'because', 'since', 'although', 'though', 'whether',
  // Verbs of a CV.
  'lead', 'leads', 'leading', 'led', 'manage', 'manages', 'managed', 'managing',
  'support', 'supports', 'supported', 'supporting', 'build', 'builds', 'built',
  'building', 'run', 'runs', 'ran', 'running', 'own', 'owns', 'owned', 'owning',
  'drive', 'drives', 'drove', 'driven', 'driving', 'deliver', 'delivers',
  'delivered', 'delivering', 'develop', 'develops', 'developed', 'developing',
  'design', 'designs', 'designed', 'designing', 'create', 'creates', 'created',
  'creating', 'improve', 'improves', 'improved', 'improving', 'reduce',
  'reduces', 'reduced', 'reducing', 'increase', 'increases', 'increased',
  'increasing', 'grow', 'grows', 'grew', 'grown', 'growing', 'mentor',
  'mentors', 'mentored', 'mentoring', 'train', 'trains', 'trained', 'training',
  'coach', 'coaches', 'coached', 'coaching', 'partner', 'partners', 'partnered',
  'partnering', 'collaborate', 'collaborates', 'collaborated', 'collaborating',
  'serve', 'serves', 'served', 'serving', 'hire', 'hired', 'hiring', 'work',
  'works', 'worked', 'working', 'contribute', 'contributes', 'contributed',
  'contributing', 'base', 'based', 'basing', 'embed', 'embeds', 'embedded',
  'embedding', 'join', 'joins', 'joined', 'joining', 'use', 'uses', 'used',
  'using', 'have', 'has', 'had', 'having', 'make', 'makes', 'made', 'making',
  'help', 'helps', 'helped', 'helping', 'enable', 'enables', 'enabled',
  'enabling', 'allow', 'allows', 'allowed', 'allowing', 'require', 'requires',
  'required', 'requiring', 'keep', 'keeps', 'kept', 'keeping',
];
const ATTRIBUTIVE_BREAK_ALT = ATTRIBUTIVE_BREAK_WORDS.join('|');
const ATTRIBUTIVE_MODIFIER = String.raw`(?!\b(?:${ATTRIBUTIVE_BREAK_ALT})\b)\p{L}[\p{L}\p{M}-]*`;
const COUNT_NOUN_ALT = [
  ...[...ATTRIBUTIVE_SINGULAR_NOUNS].map((noun) =>
    String.raw`${noun}(?!\s+(?:${ATTRIBUTIVE_MODIFIER}\s+){0,${MODIFIER_WINDOW - 1}}(?:${METRIC_NOUNS.join('|')})(?![\p{L}\p{N}]))`
  ),
  ...BASE_COUNT_NOUNS,
].join('|');

// "Led the 2024 migration" counts nothing, and in Japanese, Chinese and Korean a date is a number with a noun ("2024年").
const YEAR_LIKE = /^(?:19|20)\d{2}$/;

// Nouns of other languages with the English noun they mean, so "15 Jahren" and "15 years" are one claim.
const FOREIGN_NOUNS = metricNounIndex();
const FOREIGN_FORMS = [...FOREIGN_NOUNS.keys()];
const UNSPACED_NOUNS = FOREIGN_FORMS.filter(isUnspacedScript);
const escapeAlt = (list) => list.map(form => form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
const escapeUnspaced = (list) => list.map((form) => {
  const escaped = form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const excl = CJK_COUNTER_EXCLUSIONS[form];
  return excl ? `${escaped}(?![${excl}])` : escaped;
});
const ENGLISH_AND_SINGULARS = new Set(METRIC_NOUNS);
for (const noun of METRIC_NOUNS) {
  if (noun.endsWith('ies')) ENGLISH_AND_SINGULARS.add(`${noun.slice(0, -3)}y`);
  else if (noun.endsWith('s')) ENGLISH_AND_SINGULARS.add(noun.slice(0, -1));
}
const SPACED_NOUN_ALT = [
  COUNT_NOUN_ALT,
  ...escapeAlt(FOREIGN_FORMS.filter(form => !isUnspacedScript(form) && !ENGLISH_AND_SINGULARS.has(form))),
].join('|');
const MODIFIER_TOKEN = String.raw`[\p{L}][\p{L}\p{M}'’-]*\s+`;
const CJK_CLASSIFIER = String.raw`\s*[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]{0,2}\s*`;
const COUNT_CLAIM_RE = new RegExp(
  // Lazy ({0,N}?), so a number takes the nearest noun: "15+ years scaling teams and platforms" is 15 years.
  // "3D" and "2nd" count nothing.
  String.raw`(?<![A-Za-z]-)(?<![\p{L}\p{N}])(?!1C\b)(?!\d+(?:D|st|nd|rd|th)\b)(\d[\d,.]*(?:[kKmMbB]\b|\s+(?:${SPELLED_MAGNITUDE_ALT})\b)?)\s*\+?\s*` +
  String.raw`(?:${MODIFIER_TOKEN}){0,${MODIFIER_WINDOW}}?(?:[\p{L}\p{N}]+-)*(${SPACED_NOUN_ALT})(?![\p{L}\p{N}])` +
  String.raw`|(?<!\p{N})(\d[\d,.]*)${CJK_CLASSIFIER}(${escapeUnspaced(UNSPACED_NOUNS).join('|')})`,
  'giu'
);
const NOUN_SYNONYMS = new Map([
  ['repos', 'repositories'],
  ['enrolments', 'enrollments'],
  ['organisations', 'organizations'],
  ['cvs', 'resumes'],
  ['certificates', 'certifications'],
  ['articles', 'guides'],
  // The CV and its source rarely use the same word for one count.
  ['personnel', 'staff'],
  ['labs', 'laboratories'],
  // One of something, see METRIC_NOUNS. "3 Büros" are "3 offices".
  ['consultant', 'consultants'],
  ['candidate', 'candidates'],
  ['engineer', 'engineers'],
  ['location', 'locations'],
  ['offices', 'facilities'],
  // French, Spanish and Italian have one word for both.
  ['clients', 'customers'],
  ['developers', 'engineers'],
]);
// One claim in every spelling: `45 percent` is `45%`, `USD 3M` is `$3m`, `10-fold` is `10x` (canonicalMetric).
// Currency codes in capitals only, and no bare "pounds", which is also a weight. A letter must end the number:
// the "b" in "$0.09 by caching" is no billion.
const MAGNITUDE_ALT = String.raw`(?:\s?(?:thousand|million|billion|lakhs?|crores?)\b|\s?(?:[bBmM]n|[kKmMbBL]|Cr)(?![\p{L}]))`;
// USD, EUR, GBP and INR fold to their sign, the others to their code in small letters.
const CURRENCY_CODES = ['USD', 'EUR', 'GBP', 'CHF', 'INR', 'CAD', 'AUD', 'NZD', 'SGD', 'HKD', 'JPY', 'CNY', 'SEK', 'NOK', 'DKK', 'PLN', 'BRL', 'MXN', 'ZAR', 'AED'];
const CURRENCY_CODE_ALT = CURRENCY_CODES.join('|');
// Response time, storage and traffic. The letter case counts: "MS" is a degree.
const UNIT_ALT = String.raw`ms|µs|μs|ns|[KMGTPE]B|[KMGT]iB|[kMGT]bps|QPS|qps|RPS|rps|TPS|tps|req/s`;
const PERCENT_CLAIM_PATTERNS = [
  /\b\d+(?:[.,]\d+)?[^\S\n]?(?:%|(?:percent|per\s?cent|pct)\b)/gi,
  /(?<![\p{L}\p{N}])%\d+(?:[.,]\d+)?(?![\p{L}\p{N}])/gu,
];

const SIMPLE_CLAIM_PATTERNS = [
  ...PERCENT_CLAIM_PATTERNS,
  new RegExp(String.raw`(?<![\w$€£₹¥])[$€£₹¥]\s?\d[\d,.]*${MAGNITUDE_ALT}?`, 'gu'),
  new RegExp(String.raw`(?:\b(?:${CURRENCY_CODE_ALT})|\bUS\$)\s?\d[\d,.]*${MAGNITUDE_ALT}?`, 'gu'),
  new RegExp(String.raw`\b\d[\d,.]*${MAGNITUDE_ALT}?\s?-?\s?(?:(?:${CURRENCY_CODE_ALT})\b|(?:[Dd]ollars?|[Ee]uros?)\b)`, 'gu'),
  new RegExp(String.raw`(?<![\p{L}\p{N}.,])\d[\d,.]*(?:\s?[kKmMbB])?\s?(?:${UNIT_ALT})(?![\p{L}\p{N}])`, 'gu'),
  // "3×" is "3x", but "1920×1080" is a size. "3,000x" is read whole, or the claim would start after the comma.
  /(?:(?<![\p{L}\p{N}_,.])\d{1,3}(?:,\d{3})+|\b\d+)(?:\.\d+)?\s?(?:x\b|×(?!\p{L})(?![^\S\r\n]*\p{N}))/giu,
  /\b\d+(?:\.\d+)?\s?-?\s?fold\b/gi,
];

const CURRENCY_SYMBOLS = new Map([
  ...CURRENCY_CODES.map((code) => [code.toLowerCase(), code.toLowerCase()]),
  ['$', '$'], ['us$', '$'], ['usd', '$'], ['dollar', '$'], ['dollars', '$'],
  ['€', '€'], ['eur', '€'], ['euro', '€'], ['euros', '€'],
  ['£', '£'], ['gbp', '£'],
  ['₹', '₹'], ['inr', '₹'],
  ['¥', '¥'],
]);
const CURRENCY_KEY_ALT = escapeAlt([...CURRENCY_SYMBOLS.keys()].sort((a, b) => b.length - a.length)).join('|');

/**
 * One key for every spelling of a number. What it does not know goes through normalizeClaim.
 *
 * @param {string} raw - the matched text
 * @returns {string}
 */
function canonicalMetric(raw) {
  const percent = /^(?:%(\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?)\s*(?:%|percent|per\s?cent|pct))$/i.exec(raw.trim());
  if (percent) return (percent[1] ?? percent[2]).replace(',', '.') + '%';
  const claim = normalizeClaim(raw.replace(/[.,]+$/, '')); // the end of its sentence
  const multiplier = /^(\d+(?:\.\d+)?) ?(?:x|×|-? ?fold)$/.exec(claim);
  if (multiplier) return `${multiplier[1]}x`;
  const unit = new RegExp(String.raw`^(\d[\d.]*)(?: ?([kmb]))? ?(${UNIT_ALT.toLowerCase()})$`).exec(claim);
  if (unit) return `${unit[1]}${unit[2] ?? ''} ${unit[3].replace('μ', 'µ')}`;
  const amount = String.raw`(\d[\d.]*)(?: ?(thousand|million|billion|lakhs?|crores?|cr|[bm]n|[kmbl]))?`;
  const lead = new RegExp(String.raw`^(${CURRENCY_KEY_ALT}) ?${amount}$`).exec(claim);
  const trail = lead ? null : new RegExp(String.raw`^${amount} ?-? ?(${CURRENCY_KEY_ALT})$`).exec(claim);
  if (!lead && !trail) return claim;
  const [symbol, number, magnitude] = lead ? [lead[1], lead[2], lead[3]] : [trail[3], trail[1], trail[2]];
  const suffix = magnitude ? (SPELLED_MAGNITUDES.get(magnitude) ?? magnitude) : '';
  return `${CURRENCY_SYMBOLS.get(symbol)}${number}${suffix}`;
}

// "Led forty engineers" is the same claim as "Led 40 engineers". "one" is read only in "one hundred" ("one of the
// engineers" counts nothing), and "-fold" from four up ("a twofold approach" is prose).
const NUMBER_WORD_VALUES = new Map([
  ['one', 1], ['two', 2], ['three', 3], ['four', 4], ['five', 5], ['six', 6], ['seven', 7], ['eight', 8], ['nine', 9],
  ['ten', 10], ['eleven', 11], ['twelve', 12], ['thirteen', 13], ['fourteen', 14], ['fifteen', 15],
  ['sixteen', 16], ['seventeen', 17], ['eighteen', 18], ['nineteen', 19],
  ['twenty', 20], ['thirty', 30], ['forty', 40], ['fifty', 50], ['sixty', 60], ['seventy', 70],
  ['eighty', 80], ['ninety', 90],
]);
const UNIT_WORDS = 'one|two|three|four|five|six|seven|eight|nine';
const TENS_WORDS = 'twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety';
const TEEN_WORDS = 'ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen';
const SPELLED_NUMBER_RE = new RegExp(
  String.raw`\b(?![a-z]+[-\s](?:thirds|quarters\s+of)\b)(?:(?<tens>${TENS_WORDS})(?:[-\s](?<tensUnit>${UNIT_WORDS}))?|(?<teen>${TEEN_WORDS})|(?<unit>two|three|four|five|six|seven|eight|nine)|(?<one>one)(?=\s+hundred\b))(?<hundred>\s+hundred)?\b`,
  'gi',
);
const SPELLED_FOLD_RE = /\b(four|five|six|seven|eight|nine|ten|twenty|fifty|hundred|thousand)-?fold\b/gi;

/** Only for finding numbers. */
function spellNumbers(text) {
  return text
    .replace(SPELLED_FOLD_RE, (_, word) => {
      const lower = word.toLowerCase();
      const value = lower === 'hundred' ? 100 : lower === 'thousand' ? 1000 : NUMBER_WORD_VALUES.get(lower);
      return `${value}-fold`;
    })
    .replace(SPELLED_NUMBER_RE, (...args) => {
      const groups = args.at(-1);
      const word = (name) => NUMBER_WORD_VALUES.get(groups[name]?.toLowerCase()) ?? 0;
      const value = word('tens') + word('tensUnit') + word('teen') + word('unit') + word('one');
      return String(groups.hundred ? value * 100 : value);
    });
}

function readIfExists(path) {
  return existsSync(path) ? readFileSync(path, 'utf-8') : '';
}

// The zero of every other set of digits. The patterns here know only 0-9, so an Arabic or Hindi CV would pass unread.
// NFKC alone turns only the wide digits of Japanese and Chinese.
const DIGIT_ZEROS = [
  0x0660, // Arabic-Indic (ar)
  0x06f0, // Extended Arabic-Indic (fa, ur)
  0x0966, // Devanagari (hi)
  0x09e6, // Bengali
  0x0a66, // Gurmukhi
  0x0ae6, // Gujarati
  0x0b66, // Oriya
  0x0be6, // Tamil
  0x0c66, // Telugu
  0x0ce6, // Kannada
  0x0d66, // Malayalam
  0x0e50, // Thai
  0x0ed0, // Lao
  0x0f20, // Tibetan
  0x1040, // Myanmar
  0x17e0, // Khmer
  0x1810, // Mongolian
];

/**
 * On the CV and on its sources, so it can only make more numbers visible.
 *
 * @param {string} text
 * @returns {string}
 */
function foldDigits(text) {
  let out = text.normalize('NFKC');
  out = out.replace(/\p{Nd}/gu, (char) => {
    const cp = char.codePointAt(0) ?? 0;
    if (cp >= 0x30 && cp <= 0x39) return char;
    for (const zero of DIGIT_ZEROS) {
      const value = cp - zero;
      if (value >= 0 && value <= 9) return String(value);
    }
    return char; // a decimal digit from a block we do not list: left as-is
  });
  // Arabic separators and percent sign, which NFKC does not fold either.
  out = out
    .replace(/\u066a/g, '%')   // ٪ Arabic percent sign
    .replace(/\u066b/g, '.')   // ٫ Arabic decimal separator
    .replace(/\u066c/g, ',');  // ٬ Arabic thousands separator
  // "16 181" (French, Russian, Swedish) is joined, or "181 users" would be read. Not "in 2026 100 users": four digits.
  return out.replace(/(?<!\d)(\d{1,3})[\s\u00a0\u202f](?=\d{3}(?!\d))/g, '$1');
}

const HTML_ENTITY_RE = /&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,31}));/gi;
const HTML_NAMED_ENTITIES = new Map([
  ['amp', '&'], ['lt', '<'], ['gt', '>'], ['nbsp', ' '], ['quot', '"'], ['apos', "'"],
  ['lsquo', '\u2018'], ['rsquo', '\u2019'], ['sbquo', '\u201a'], ['ldquo', '\u201c'],
  ['rdquo', '\u201d'], ['bdquo', '\u201e'], ['laquo', '\u00ab'], ['raquo', '\u00bb'],
  ['ndash', '\u2013'], ['mdash', '\u2014'], ['hellip', '\u2026'], ['bull', '\u2022'],
  ['middot', '\u00b7'], ['reg', '\u00ae'], ['trade', '\u2122'], ['copy', '\u00a9'],
  ['shy', '\u00ad'], ['zwnj', '\u200c'], ['zwj', '\u200d'], ['zerowidthspace', '\u200b'],
]);
// Decoded after the tags are gone, so escaped markup stays text and an escaped "&" makes no new entity.
const MARKUP_ENTITY_CHARACTERS = new Set(['&', '<', '>', ' ']);

/** An unknown entity, and one that is for the other pass (`markup`), stays as it is. A control character becomes a space. */
function decodeHtmlEntity(entity, decimal, hex, name, markup) {
  const codePoint = decimal ? Number(decimal) : hex ? Number.parseInt(hex, 16) : null;
  const char = codePoint === null
    ? HTML_NAMED_ENTITIES.get(name.toLowerCase())
    : codePoint < 0x20 ? ' ' : (codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : undefined);
  if (char === undefined || MARKUP_ENTITY_CHARACTERS.has(char) !== markup) return entity;
  return char;
}

const SHORT_UNITS = { min: 'minutes', hr: 'hours', sec: 'seconds' };

/** The words a reader sees, without HTML, markdown and LaTeX commands: a CV can come in as a .tex file. */
export function stripMarkup(text, { keepLineBreaks = false, keepBlankLines = false } = {}) {
  // Entities, and characters that show as nothing (zero-width space, soft hyphen), come first: "Kuber&shy;netes" would
  // match no source, and the ";" of an entity would end a list of tools.
  // Nobody sees a comment on a page. It goes before entities are read, so an escaped "&lt;!--" that is on the page stays.
  const visible = (/<html\b/i.test(text) ? String(text).replace(/<!--[\s\S]*?-->/g, ' ') : String(text))
    .replace(HTML_ENTITY_RE, (entity, decimal, hex, name) => decodeHtmlEntity(entity, decimal, hex, name, false))
    .replace(/\p{Default_Ignorable_Code_Point}/gu, '')
    // The sign is not part of the name, and normalize() would turn "\u2122" into "TM".
    .replace(/[\u00ae\u2120\u2122]/g, '');
  return foldDigits(visible)
    // Someone types "25 min" and the CV says "25 minutes". "30 SEC reports" and "12 HR queries" are no times.
    .replace(/(\d)[ \u00a0]?(min|hr|sec)s?\b/g, (_, digit, unit) => `${digit} ${SHORT_UNITS[unit]}`)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\b[^>]*>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\b[^>]*>/gi, ' ')
    // Only what looks like a tag: `p<0.001` and `<30 min` are text, and one stray `<` must not take away the rest.
    // The end of a block becomes a full stop, or "Principal Engineer" and the "Built" of the next bullet make one title.
    .replace(/<\/?(?:li|p|div|tr|h[1-6]|section|article|ul|ol|table|br)\b[^>\n]*>/gi, '. ')
    .replace(/<\/?[a-zA-Z][^>\n]*>/g, ' ')
    .replace(/\\[a-zA-Z]+\*?(?:\[[^\]]*\])?(?:\{([^}]*)\})?/g, ' $1 ')
    // `\%` hides a percentage, and `\&` and `\#` break names ("R\&D", "C\#").
    .replace(/\\([%$&#_])/g, '$1')
    // Markdown emphasis would part a number from its noun. A marker counts only against a letter or sign, so the footnote
    // star in "40%*" stays. Single underscores stay too: they are in file names. After LaTeX, because `\section*{…}`
    // would leave a star that pairs with a later one. Bold before italic, so `**…**` is not cut in two. No check for a
    // letter outside the markers: after a LaTeX star command they can touch one (`\section*{Foo}and*emphasis*done`).
    .replace(/\*\*(\S(?:[\s\S]*?\S)?)\*\*/g, ' $1 ')
    .replace(/__(\S(?:[\s\S]*?\S)?)__/g, ' $1 ')
    .replace(/\*(\S(?:[^\n*]*\S)?)\*/g, ' $1 ')
    .replace(HTML_ENTITY_RE, (entity, decimal, hex, name) => decodeHtmlEntity(entity, decimal, hex, name, true))
    // A kept line break ends a clause in the plan-horizon scan. The claim patterns read across it.
    .replace(keepLineBreaks ? /[^\S\n]+/g : /\s+/g, ' ')
    // With keepBlankLines an empty line stays an empty line.
    .replace(keepLineBreaks && keepBlankLines ? / *\n */g : / *\n+ */g, keepLineBreaks ? '\n' : ' ')
    .trim();
}

/**
 * For comparing. "16,181", "16.181", "16 181" and "16181" are one number: a separator goes only before exactly three
 * digits, so "1,2 million" and "99.95" stay. Known limit: "1.250 million" reads as thousands, because the language
 * decides. allow_metrics is for that.
 */
export function normalizeClaim(claim) {
  return String(claim)
    .toLowerCase()
    .replace(/(?<![\d.,])\d{1,2}(?:,\d{2})+,\d{3}(?!\d)/g, (indian) => indian.replaceAll(',', ''))
    .replace(/(\d)[,.\s\u00a0\u202f](?=\d{3}(?!\d))/g, '$1')
    .replace(/[,\s]+/g, ' ')
    .trim();
}

/** Without the punctuation at the end. */
function normalizeFact(value) {
  // `Doe\*, Roe\*.` leaves a backslash and a space where the star was.
  return normalizeClaim(String(value).replace(/\\/g, '').replace(/\s+(?=[.,;:](?:\s|$))/g, '')).replace(/[.;:,]+$/g, '').trim();
}

/** Written like the name of a product: every word starts with a capital, or a digit stands in it ("n8n", "GPT-4"). */
function looksToolShaped(rawValue) {
  const trimmed = String(rawValue).trim();
  if (!trimmed) return false;
  if (/\d/.test(trimmed)) return true;
  // "Kubernetes on AWS" is not one name. isLikelyTool then looks at its small words.
  return trimmed.split(/\s+/).every(word => /^[\p{Lu}]/u.test(word));
}

/** "Distributed Systems": words of a job post, so the skills check only warns. A product is one word, or holds a digit or a sign. */
function plainTitlePhrase(rawValue) {
  const trimmed = String(rawValue).trim();
  if (/\d/.test(trimmed)) return false;
  const words = trimmed.split(/\s+/);
  if (words.length < 2) return false;
  return words.every(word => /^[\p{L}]+(?:[-'’][\p{L}]+)*$/u.test(word));
}

/**
 * Is this piece of a list the name of a tool? A name that no source mentions must stay a claim, so anything in doubt is
 * kept. It is dropped when its words stand in the sources already (a CV says things in its own words) or when a word is
 * in TOOL_PROSE_WORDS. Not by its ending: Spring, Unity and Processing are products. Not by length or signs either:
 * "Google Cloud Vertex AI" and "AT&T Cloud" must be checked.
 */
function isLikelyTool(value, sourceNormalized) {
  const normalized = normalizeFact(value);
  const words = normalized.split(' ');
  if (!normalized) return false;
  // First, because a capital letter does not make "Building" a name.
  if (PROSE_FRAGMENTS.has(normalized)) return false;
  if (looksToolShaped(value)) return true;
  if (sourceNormalized != null && sourceContainsFact(sourceNormalized, normalized)) return true;
  // Every word stands in the sources: their own words in another order.
  if (sourceNormalized != null && words.every(word => sourceContainsFact(sourceNormalized, word))) return false;
  return !words.some(word => TOOL_PROSE_WORDS.has(word));
}

// A number, not a name: "30", "70:20:10", "3x", "12M", "99.9ms", "40%".
const QUANTITY_WORD_RE = /^(?:\P{L}*|\d[\d.,]*\p{L}{0,2}%?)$/u;
// The same where a word that starts with a digit may be a name: only k, m, b or x may follow. "3CX", "4d" and "12MB" are
// names then. "4K" and "3M" stay numbers, because the letter cannot tell a product from a unit.
const MEASURE_WORD_RE = /^(?:\P{L}*|\d[\d.,]*[kKmMbBxX]?)$/u;
// "U.S.", "A/B", "I/O"
const ABBREVIATION_WORD_RE = /^\p{L}(?:[./]\p{L})+\.?$/u;

/**
 * The names in a piece of text: "Salesforce" in "Salesforce across three regions". "iOS" and ".NET" count. A number or
 * an abbreviation ends a name: "CAC 30%" gives CAC, "A/B" nothing. "Node.js/Express" is two names.
 * `skipLoneLetter` drops one letter alone, which is what is left of "U.S." when a capture stops at the dot.
 * `digitNames` takes a word that starts with a digit as a name, unless MEASURE_WORD_RE says it is a number.
 */
function toolNameRuns(fragment, { skipLoneLetter = false, digitNames = false } = {}) {
  const quantity = digitNames ? MEASURE_WORD_RE : QUANTITY_WORD_RE;
  const runs = [];
  let run = [];
  const flush = () => {
    if (run.length) runs.push(run.join(' '));
    run = [];
  };
  for (const word of fragment.split(/\s+/)) {
    const parts = word.includes('/') && word.split('/').some(isDottedName) ? word.split('/') : [word];
    parts.forEach((part, index) => {
      if (index > 0) flush();
      const named = looksToolShaped(part) || /\p{Ll}\p{Lu}/u.test(part) || isDottedName(part);
      if (named && !quantity.test(part) && !ABBREVIATION_WORD_RE.test(part)) run.push(part);
      else flush();
    });
  }
  flush();
  return skipLoneLetter ? runs.filter(name => !/^\p{L}$/u.test(name)) : runs;
}

/**
 * Without the signs around it. A dot at the start stays (".NET"), and "+", "#" or "-" at the end ("C++", "C#", "C--").
 * One character at a time, because a pattern tied to the end reads a long row of signs again from each one.
 */
function trimToolFragment(raw) {
  const chars = Array.from(raw.replace(/^[^\p{L}\p{N}.]+/u, ''));
  let end = chars.length;
  while (end > 0 && !/[\p{L}\p{N}+#-]/u.test(chars[end - 1])) end--;
  return chars.slice(0, end).join('');
}

/**
 * The pieces of a list of tools. Up to three words are one piece. A longer one is a clause, so only the names in it count:
 * no source holds the whole clause. In a bracket or after a colon also only names, because a description is as likely
 * there ("Java (self-hosted)"). After "!" or "?" the next sentence starts, which is not read.
 */
function toolFragments(listText) {
  const fragments = [];
  // Even index: text. Odd index: the sign between two texts.
  const parts = listText.split(TOOL_BOUNDARY_RE);
  for (let index = 0; index < parts.length; index += 2) {
    const before = parts[index - 1] ?? '';
    const after = parts[index + 1] ?? '';
    const pieces = parts[index].split(TOOL_LIST_SEPARATOR_RE).map(trimToolFragment);
    pieces.forEach((piece, position) => {
      const first = position === 0;
      const last = position === pieces.length - 1;
      if (!piece || (first && TOOL_SENTENCE_END_RE.test(before))) return;
      // One at a time: push(...names) with very many names is more than the call stack holds.
      if ((first && /[([{)\]}:]/.test(before)) || (last && /[)\]}]/.test(after))) {
        for (const name of toolNameRuns(piece)) fragments.push(name);
      } else if (!DETERMINER_LEAD_RE.test(piece)) {
        if (piece.split(/\s+/).length <= 3) fragments.push(piece);
        else for (const name of toolNameRuns(piece, { skipLoneLetter: true })) fragments.push(name);
      }
    });
  }
  return fragments;
}

function isDottedName(word) {
  if (!DOTTED_NAME_RE.test(word)) return false;
  const parts = word.split('.').filter(Boolean);
  return LETTER_RE.test(parts[0]) && LETTER_RE.test(parts[parts.length - 1]);
}

/**
 * "Node.js" in "Node.js on AWS Lambda", when isLikelyTool said no to the whole. Else only the pattern that stops at the
 * dot reads it, as "node", and a source that says "Node" would prove it. The words after the small word are not read.
 */
function dottedNamesBeforeConnector(value) {
  if (!value.includes('.')) return [];
  const words = value.trim().split(/\s+/);
  const connector = words.findIndex(word => TOOL_PROSE_CONNECTORS.has(normalizeFact(word)));
  return words.slice(0, connector < 0 ? words.length : connector).flatMap(word => word.split('/')).filter(isDottedName);
}

/**
 * "Kubernetes" in "Kubernetes on AWS", when isLikelyTool said no because of the "on". Only when every prose word is such a
 * small word: "Ops on deployment" is about work. What follows is mostly a place or a time ("Looker on Mondays",
 * "GCP at Initech"), so it is not read. '' when there is none.
 */
function toolNameBeforeConnector(value) {
  const trimmed = value.trim();
  if (!TOOL_PHRASE_PATTERN.test(trimmed)) return '';
  const words = trimmed.split(/\s+/).map(word => ({ word, normalized: normalizeFact(word) }));
  const proseWords = words.filter(({ normalized }) => TOOL_PROSE_WORDS.has(normalized));
  if (!proseWords.every(({ normalized }) => TOOL_PROSE_CONNECTORS.has(normalized))) return '';
  const connector = words.findIndex(({ normalized }) => TOOL_PROSE_CONNECTORS.has(normalized));
  if (connector <= 0) return '';
  const name = words.slice(0, connector).map(({ word }) => word).join(' ');
  return looksToolShaped(name) ? name : '';
}

/** The claims in one piece. `whole` says that isLikelyTool took the piece as it is. */
function toolFragmentClaims(fragment, sourceNormalized, useConnector) {
  const value = normalizeFact(fragment);
  if (!value) return { whole: false, values: [] };
  if (isLikelyTool(fragment, sourceNormalized)) return { whole: true, values: [value] };
  const names = dottedNamesBeforeConnector(fragment);
  if (useConnector) names.push(toolNameBeforeConnector(fragment));
  return { whole: false, values: names.filter(Boolean).map(normalizeFact) };
}

/**
 * "Elasticsearch" from "Elasticsearch's", "Kubernetes" from "Kubernetes-based", and '' from "C-suite".
 * Split at the hyphens, because a pattern tied to the end reads a long row of hyphens again from each one.
 */
function tidyToolName(name) {
  const parts = name.replace(POSSESSIVE_SUFFIX_RE, '').split('-');
  let end = parts.length;
  while (end > 1 && LOWERCASE_SEGMENT_RE.test(parts[end - 1])) end--;
  if (end === parts.length) return trimToolFragment(parts.join('-'));
  const stem = trimToolFragment(parts.slice(0, end).join('-'));
  return Array.from(stem).length < 2 ? '' : stem;
}

// A letter names an employer without "worked at": "At Globex, I cut claim-form rendering 92%". It also names the company
// it goes to, which cv.md does not know: "At Stripe, I would …". So the words before the name must state a job, or the
// name opens the clause, and the verb after it must report work.
// A dot only inside a word ("Booking.com"): "at Amazon. I have …" ends a sentence.
const AT_NAME_CHAR = "[\\p{L}\\p{N}_&'\\u2019-]";
const AT_NAME_WORD = `\\p{Lu}${AT_NAME_CHAR}*(?:\\.${AT_NAME_CHAR}+)*`;
const AT_NAME = `${AT_NAME_WORD}(?: (?:of |& )?${AT_NAME_WORD}){0,4}`;
// Without "never" and "did": "At Stripe, I have never worked there" denies the job.
const WORK_ADVERBS = '(?:[a-z]+ly |also |then |further |first |later |once |often |since |still |even |not only )*';
// What a letter does with a company it only read about, and words in -eed, which look like a past tense here.
const NOT_WORK_VERBS = 'need|feed|proceed|succeed|exceed|speed|embed|shed|noticed|admired|appreciated|watched|visited|interviewed|attended|followed|wanted|hoped|wished';
const PAST_VERB = `(?!(?:${NOT_WORK_VERBS})\\b)[a-z-]+ed`;
// "was", "been" and "had" report no work alone: "I was impressed by …".
const WORK_STATES = `(?:been|was|were) ${WORK_ADVERBS}(?:responsible|part|involved|instrumental|fortunate|privileged|entrusted|trained|tasked|promoted|hired|able|for|working|leading|managing|building|developing)|had the (?:distinct )?(?:privilege|pleasure|honou?r|opportunity)`;
const WORK_VERBS = `(?:${PAST_VERB}|${WORK_STATES}|led|built|ran|run|grew|grown|wrote|written|made|won|drove|driven|took|taken|set|cut|taught|spent|oversaw|overseen|began|begun|became|become|kept|held|got|gotten|brought|sold|done|gave|given|manage|lead|oversee|own|handle|serve|work|design|build|develop|maintain|supervise|head|direct|spearhead)`;
// "I learned how your team ships" talks to the company. After a comma it does not: "I honed my skills, which I would
// bring to your team".
const NOT_ADDRESSED = '(?![^,;:.!?\\n]{0,200}\\byour?\\b)';
// "where I currently" states a job with any verb. Without "where" it does not: "At Stripe, I currently see an opening".
const AT_EMPLOYER_RE = new RegExp(`\\b[Aa]t (?:The )?(${AT_NAME}(?: and ${AT_NAME})?)(?:\\.?, | (?=(?:I|we)\\b))(?:where I currently|(?:where )?(?:I|we)(?:(?:['\u2019]ve| have)? ${WORK_ADVERBS}${WORK_VERBS}|['\u2019]d ${WORK_ADVERBS}${PAST_VERB}))\\b${NOT_ADDRESSED}`, 'gu');
const AT_OPENS_CLAUSE_RE = /(?:^|[;:]\s*|\b(?:and|but|then|later|while|whilst|previously|recently|currently),?\s*)[\s•‣◦⁃∙*+-]*$/iu;
// "as a candidate", "I am a fan": no job.
const NOT_A_JOB = "(?:(?!\\b(?:candidate|applicant|user|customer|admirer|fan|follower|reader|visitor|believer|result|fit|interest|who|for|your)\\b)[^.;!?])*";
const AT_JOB_LEAD_RE = new RegExp([
  // "my most recent role", but not "my interest in the role".
  `\\b[Mm]y (?:(?!(?:in|for|of|the|to|at|with|on|an?) )[\\w-]+ ){0,3}?(?:roles?|positions?|job|tenures?|time|stint|years|experience|career)(?: as [^.;!?]*)?$`,
  `(?<!such |well )\\b[Aa]s (?:(?:an?|the) |(?!I\\b)\\p{Lu})${NOT_A_JOB}$`,
  `\\bI(?:['\u2019]m| am)(?: currently| presently| now)? (?:(?:an?|the) |employed\\b)${NOT_A_JOB}$`,
  `\\bI (?:currently |presently |have )?(?:serve|served|hold|held|work|worked)\\b${NOT_A_JOB}$`,
  '\\b(?:roles|tenures?|years|months)$',
].join('|'), 'u');

function atEmployerClaims(text) {
  const clean = stripMarkup(text, { keepLineBreaks: true });
  const claims = [];
  for (const match of clean.matchAll(AT_EMPLOYER_RE)) {
    // The limit keeps a page without sentences from being read again for every match.
    const before = clean.slice(Math.max(0, match.index - 200), match.index);
    const lead = before.slice(Math.max(before.lastIndexOf('. '), before.lastIndexOf('! '), before.lastIndexOf('? '), before.lastIndexOf('\n')) + 1).trim();
    if (!AT_OPENS_CLAUSE_RE.test(lead) && !AT_JOB_LEAD_RE.test(lead)) continue;
    // Without its "'s", so “Macy’s” matches a cv.md that says "Macy's".
    for (const name of match[1].split(' and ')) claims.push({ kind: 'employer', value: normalizeFact(name.replace(POSSESSIVE_SUFFIX_RE, '')) });
  }
  return claims;
}

// "使用 Go、Kafka 和 Elasticsearch 搭建消息管道": after the Chinese word for "using", "based on" or "tech stack" comes a list
// of names in Latin letters. It ends at the first Chinese word that joins nothing. A tool with a Chinese name (飞书) is not
// read: Chinese has no spaces, so a name cannot be told from the words around it.
const HAN_RE = /\p{Script=Han}/u;
const ZH_TOOL_TRIGGER_RE = /(?:使用|基于|基於|采用|採用|技术栈\s*[:：]|技術棧\s*[:：])\s*/gu;
const ZH_TOOL_NAME = String.raw`[A-Za-z.][A-Za-z0-9+#./-]*(?: [A-Za-z0-9][A-Za-z0-9+#./-]*){0,3}`;
const ZH_TOOL_ITEM_RE = new RegExp(String.raw`^\s*(${ZH_TOOL_NAME})\s*(?:等)?\s*(?:(?:、|,|，|/|以及|和|与|與|及)\s*(?=[A-Za-z.]))?`, 'u');

// "使用Go和Kafka搭建": a Chinese character counts as a letter, so the usual search finds no "Go" here.
function sourceNamesZhTool(sourceNormalized, name) {
  if (sourceContainsFact(sourceNormalized, name)) return true;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  return new RegExp(`(?:^|[^\\p{L}\\p{N}+#/-]|(?<=\\p{Script=Han}))${escaped}(?=$|[^\\p{L}\\p{N}+#/-]|\\p{Script=Han})`, 'iu').test(sourceNormalized);
}

/**
 * @param {string} clean - text with markup already stripped
 * @param {string|null} sourceNormalized - the source lookup text; null reads every name
 * @returns {string[]}
 */
function zhToolClaims(clean, sourceNormalized = null) {
  if (!HAN_RE.test(clean)) return [];
  const names = [];
  for (const trigger of clean.matchAll(ZH_TOOL_TRIGGER_RE)) {
    let rest = clean.slice(trigger.index + trigger[0].length, trigger.index + trigger[0].length + MAX_SOURCE_LOOKUP_LENGTH);
    for (let item = ZH_TOOL_ITEM_RE.exec(rest); item; item = ZH_TOOL_ITEM_RE.exec(rest)) {
      const name = normalizeFact(item[1].replace(/[./-]+$/, ''));
      if (name && LETTER_RE.test(name) && !(sourceNormalized != null && sourceNamesZhTool(sourceNormalized, name))) names.push(name);
      rest = rest.slice(item[0].length);
    }
  }
  return names;
}

// A capital in the name, so "award" in a sentence is no claim.
const PROSE_AWARD_RE = /\b((?:[Nn]obel|[Pp]ulitzer)\s+[Pp]rize|(?:[\p{Lu}][\p{L}\p{N}&.'’-]*\s+){1,6}(?:Prize|Award|Medal|Fellowship))\b/gu;
const AWARD_SENTENCE_VERB_RE = /^(?:won|received|awarded|earned|named|granted|given)\s+/i;

function awardClaimValue(raw) {
  const stripped = String(raw).replace(AWARD_SENTENCE_VERB_RE, '');
  if (stripped !== raw && /(?:prize|award|medal|fellowship)\s*$/i.test(stripped)) return normalizeFact(stripped);
  return normalizeFact(raw);
}

/** Employers, titles and tools that the text claims. With the sources given, a tool in small letters is known too. */
export function factClaims(text, sourceNormalized = null) {
  const clean = stripMarkup(text);
  const claims = [];
  const patterns = [
    // Only the first word may be in either case ("- Worked at"). The name needs its capital, or "worked at the office"
    // would claim an employer.
    ['employer', /\b(?:[Ww]orked [Aa]t|[Jj]oined|[Ee]mployer\s*:\s*|[Cc]ompany\s*:\s*)\s*([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,4})/g],
    // With small words between ("Head of Data"), or it would equal "Head of Engineering". The first word has two letters
    // or more, because in "this role: I do not have" the "I" is no title.
    ['title', /\b(?:[Ss]erved [Aa]s|[Ww]orked [Aa]s|[Tt]itle\s*:\s*|[Rr]ole\s*:\s*)\s*(?:an?\s+|the\s+)?([A-Z][\w/-]+(?:\s+(?:of|for|and|the)\s+[A-Z][\w/-]*|\s+[A-Z][\w/-]*){0,4})|\b(?:[Ww]orked [Aa]t|[Jj]oined)\s+[A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,4}\s+[Aa]s\s+(?:an?\s+|the\s+)?([A-Z][\w/-]+(?:\s+(?:of|for|and|the)\s+[A-Z][\w/-]*|\s+[A-Z][\w/-]*){0,4})/g],
    ['tool', /\b(?:using|built with|worked with|technologies?\s*:\s*|tech stack\s*:\s*)([^.;\n]+?)(?=\s+\bfor\b|[.;\n]|$)/gi],
    // The same, but it reads on past a dot inside a name, so "using Node.js and Kafka" also checks Kafka. Both are needed:
    // this one can grow a piece past the three words isLikelyTool takes, and then only the shorter one checks the name.
    // Known limit: "Tableau.Grew pipeline", with no space after the dot, reads as one name and blocks.
    ['tool', /\b(?:using|built with|worked with|technologies?\s*:\s*|tech stack\s*:\s*)((?:[^.;\n]|\.(?=[\p{L}\p{N}]))+?)(?=\s+\bfor\b|\.(?![\p{L}\p{N}])|[;\n]|$)/giu],
  ];
  for (const [kind, pattern] of patterns) {
    for (const match of clean.matchAll(pattern)) {
      const rawText = kind === 'tool' ? match[1].trim() : '';
      // "Technologies:" is always a list. After "using" or "worked with" a word like "the" makes the whole clause prose:
      // "worked with the team in London" does not claim London.
      const declaredList = kind === 'tool' && DECLARED_TOOL_TRIGGER_RE.test(match[0]);
      const rawValues = kind === 'tool'
        // Later in a list such a word spoils only its own piece, so the names beside it are still checked.
        ? ((!declaredList && DETERMINER_LEAD_RE.test(rawText)) ? [] : toolFragments(rawText))
        : [match[1] || match[2]];
      const connectorRule = kind === 'tool' && !WORKED_WITH_RE.test(match[0]);
      for (const raw of rawValues) {
        // "using React, using Kubernetes": the second item is read after its own "using".
        const afterTrigger = kind === 'tool' ? raw.replace(INNER_TOOL_TRIGGER_RE, '') : raw;
        const innerTrigger = afterTrigger !== raw && !DETERMINER_LEAD_RE.test(afterTrigger.trim());
        const fragment = innerTrigger ? afterTrigger : raw;
        if (kind !== 'tool') {
          const value = normalizeFact(fragment);
          if (value) claims.push({ kind, value });
          continue;
        }
        // With "a" or "an" before it only the names in the piece are claimed: "a Kubernetes cluster" checks "kubernetes",
        // and "a small team" or "a 2024 roadmap" claims nothing.
        const trimmed = fragment.trim();
        const article = ARTICLE_LEAD_RE.exec(trimmed);
        const subject = article ? trimToolFragment(trimmed.slice(article[0].length)) : fragment;
        const decision = toolFragmentClaims(subject, sourceNormalized, connectorRule || innerTrigger);
        // "a U.S. agency" arrives here as "a U", which names nothing.
        const values = article && decision.whole
          ? (/^\p{L}$/u.test(subject) ? [] : toolNameRuns(subject, { digitNames: true })
            .map(tidyToolName).filter(Boolean).map(normalizeFact).filter(name => !PROSE_FRAGMENTS.has(name)))
          : decision.values;
        for (const value of values) claims.push({ kind, value });
      }
    }
  }
  for (const value of zhToolClaims(clean, sourceNormalized)) claims.push({ kind: 'tool', value });
  // One at a time: push(...claims) on a very long page is more than the call stack holds.
  for (const claim of atEmployerClaims(text)) claims.push(claim);
  for (const match of clean.matchAll(PROSE_AWARD_RE)) {
    const value = awardClaimValue(match[1]);
    if (value) claims.push({ kind: 'award', value });
  }
  // Both tool patterns read most names, so each claim is kept once.
  const seen = new Set();
  return claims.filter(({ kind, value }) => !seen.has(`${kind}\n${value}`) && seen.add(`${kind}\n${value}`));
}

// The fields of a built CV. It never says "worked at": the employer is a `job-company` element, which factClaims() does
// not read. The third value says whether an unknown one blocks. A job title only warns, because the person may word it
// differently. Not covered: a template with other class names, and a CV in markdown.
const STRUCTURED_HTML_FIELDS = [
  ['job-company', 'employer', true],
  ['edu-title', 'education', true],
  ['edu-org', 'education', true],
  ['cert-title', 'certification', true],
  // Standards and authorship stand here too.
  ['award-title', 'award', true],
  ['job-role', 'title', false],
];
/** The elements that openRe opens, each with its matching end tag. Group 1 of openRe is the name of the tag. */
function findBalancedElements(raw, openRe) {
  const elements = [];
  let openMatch;
  while ((openMatch = openRe.exec(raw)) !== null) {
    const tag = openMatch[1];
    const openStart = openMatch.index;
    const contentStart = openRe.lastIndex;
    if (openMatch[0].endsWith('/>')) {
      elements.push({ tag, openStart, contentStart, contentEnd: contentStart, elementEnd: contentStart });
      continue;
    }
    const tagRe = new RegExp(String.raw`</?${tag}\b[^>]*>`, 'gi');
    tagRe.lastIndex = contentStart;
    let depth = 1;
    let tagMatch;
    let contentEnd = -1;
    let elementEnd = -1;
    while ((tagMatch = tagRe.exec(raw)) !== null) {
      if (tagMatch[0].startsWith('</')) {
        depth--;
        if (depth === 0) {
          contentEnd = tagMatch.index;
          elementEnd = tagRe.lastIndex;
          openRe.lastIndex = elementEnd;
          break;
        }
      } else if (!tagMatch[0].endsWith('/>')) {
        depth++;
      }
    }
    if (elementEnd !== -1) {
      elements.push({ tag, openStart, contentStart, contentEnd, elementEnd });
    }
  }
  return elements;
}

function removeBalancedElements(raw, openRe) {
  const elements = findBalancedElements(raw, openRe);
  if (elements.length === 0) return raw;
  let result = '';
  let lastIndex = 0;
  for (const el of elements) {
    result += raw.slice(lastIndex, el.openStart) + ' ';
    lastIndex = el.elementEnd;
  }
  result += raw.slice(lastIndex);
  return result;
}

// A template may use any of these for a field. One list for every reader here, or a field is read in one layout and missed
// in another.
const FIELD_ELEMENT_TAGS = 'span|div|td|th|li|p|dd|dt|section|strong|em';

/**
 * An opening tag with this class. Group 1 is the name of the tag, which findBalancedElements needs.
 *
 * @param {string} cls - Whole class names only (`not-job-companyish` is another class).
 * @returns {RegExp}
 */
function classedElementRe(cls) {
  return new RegExp(
    // A space or a quote before `class=`, or `data-class=` would match too.
    String.raw`<(${FIELD_ELEMENT_TAGS})\b[^>]*[\s"']class=(?:"[^"]*(?<![\w-])${cls}(?![\w-])[^"]*"|'[^']*(?<![\w-])${cls}(?![\w-])[^']*')[^>]*>`,
    'gi',
  );
}

function extractStructuredFieldInners(raw, cls) {
  const openRe = classedElementRe(cls);
  return findBalancedElements(raw, openRe).map(el => raw.slice(el.contentStart, el.contentEnd));
}

/**
 * @param {string} text - generated HTML
 * @returns {{kind: string, value: string, line: string, blocking: boolean}[]}
 */
export function structuredFieldClaims(text) {
  const raw = String(text ?? '');
  const claims = [];
  const add = (kind, inner, blocking) => {
    const line = stripMarkup(inner);
    const value = normalizeFact(line);
    if (value) claims.push({ kind, value, line, blocking });
  };
  for (const [cls, kind, blocking] of STRUCTURED_HTML_FIELDS) {
    for (const inner of extractStructuredFieldInners(raw, cls)) {
      // edu-org stands inside edu-title and is read on its own. A span without a class (against a line break) stays.
      const withoutEduOrg = removeBalancedElements(inner, classedElementRe('edu-org'));
      const cleaned = removeBalancedElements(
        withoutEduOrg,
        /<span\b[^>]*\bclass="[^"]*"[^>]*>/gi,
      );
      add(kind, cleaned, blocking);
    }
  }
  const seen = new Set();
  return claims.filter(({ kind, value }) => !seen.has(`${kind}\n${value}`) && seen.add(`${kind}\n${value}`));
}

/**
 * The items of a skills line. Each is a claim of its own: one invented tool can stand among true ones.
 *
 * @param {string} text generated HTML
 * @returns {string[]}
 */
function skillTokens(text) {
  const tokens = [];
  for (const piece of String(text).split(/[,;|•·]/)) {
    for (const part of piece.split(/\s+\b(?:and|or)\b\s+/i)) {
      const trimmed = withoutUnopenedClosers(part.replace(/^(?:and|or)\b\s+/i, '').trim());
      if (trimmed) tokens.push(trimmed);
    }
  }
  return tokens;
}

const BRACKET_OPENERS = { ')': '(', ']': '[', '}': '{' };

// "Cloud (AWS, Azure)" is cut at the comma and leaves "Azure)", which no source holds. "Kubernetes (EKS)" keeps its bracket.
function withoutUnopenedClosers(token) {
  let text = token;
  for (let close = text.at(-1); close in BRACKET_OPENERS; close = text.at(-1)) {
    if (text.split(close).length <= text.split(BRACKET_OPENERS[close]).length) break;
    text = text.slice(0, -1).trimEnd();
  }
  return text;
}

function pushSkillTokens(claims, seen, text) {
  for (const trimmed of skillTokens(text)) {
    if (!looksToolShaped(trimmed)) continue;
    const value = normalizeFact(trimmed);
    if (!value || seen.has(value)) continue;
    seen.add(value);
    // The normalized name, because "Distributed Systems." with its full stop would block.
    claims.push({ kind: 'tool', value, blocking: !plainTitlePhrase(value) });
  }
}

function skillToolClaims(text) {
  const raw = String(text ?? '');
  const claims = [];
  const seen = new Set();
  for (const cls of ['skill-item', 'competency-tag']) {
    for (const inner of extractStructuredFieldInners(raw, cls)) {
      const withoutCategory = removeBalancedElements(inner, classedElementRe('skill-category'));
      pushSkillTokens(claims, seen, stripMarkup(withoutCategory));
    }
  }
  return claims;
}

// These checks compare one job or degree with its own entry in the source, never with all the text together. A clear
// contradiction blocks. What cannot be read only warns.
function sourceExperience(text) {
  return findExperienceSections(text).flatMap(lines => {
    const starts = lines.flatMap((line, i) => headingText(line, 3) === null ? [] : [i]);
    return starts.flatMap((start, i) => {
      const block = lines.slice(start, starts[i + 1] ?? lines.length);
      // Without the link, as parseCompanyHeading() reads it (`### [Acme](https://acme.example) — Remote`).
      const company = headingTextWithoutLinks(block[0], 3).split(/\s+[-–—]+\s+/)[0];
      const body = block.slice(1).filter(line => line.trim());
      // The first record always counts. A later bold line starts a new role only when dates follow it.
      const roleStarts = [0];
      for (let line = 1; line + 1 < body.length; line++) {
        const title = boldLineText(body[line]);
        if (title && !dateEndpoints(title) && dateEndpoints(toPlainText(body[line + 1]))) {
          roleStarts.push(line);
        }
      }
      return roleStarts.map((from, index) => {
        const lines = body.slice(from, roleStarts[index + 1]);
        const title = boldLineText(lines[0]) || '';
        return { company, title, dates: title ? toPlainText(lines[1]) : '', body: lines.join('\n') };
      });
    });
  });
}

function sourceEducation(text) {
  const entries = [];
  let complete = true;
  let inEducation = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = normalizePandocLine(raw);
    const heading = headingText(line, 2);
    // "## Education:" with its colon is the same heading.
    if (heading !== null) { inEducation = aliasSectionKey(heading.trim().replace(/[:\uFF1A]$/, '').trimEnd()) === 'education'; continue; }
    if (!inEducation || !line.trim() || /^\s*[-*_]{3,}\s*$/.test(line)) continue;
    // One line for each degree, as in templates/cv-example.md. A table or several lines are not read.
    const match = toPlainText(line).replace(/^\s*[-*+]\s+/, '').match(/^([^,]+),\s*(.+?)(?:\s*\(((?:19|20)\d{2})\))?\s*$/);
    // More commas can be a place or a grade, which proves nothing about the school.
    if (match && !match[2].includes(',')) entries.push({ title: match[1].trim(), org: match[2].trim(), year: match[3] || '' });
    else complete = false;
  }
  return { entries, complete };
}

const DATE_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// "2021年3月 - 至今" is "Mar 2021 - Present". It becomes "3/2021 - 至今", which the reader below takes.
const ZH_DATE_RE = /(?:19|20)\d{2}\s*年|至今|迄今|现在|現在|目前/;
const ZH_PRESENT_RE = /^(?:至今|迄今|现在|現在|目前)$/;
function spellZhDates(value) {
  if (!ZH_DATE_RE.test(value)) return value;
  return value
    .replace(/((?:19|20)\d{2})\s*年\s*(\d{1,2})\s*月份?/g, '$2/$1')
    .replace(/((?:19|20)\d{2})\s*年/g, '$1')
    .replace(/(?<=\d)\s*(?:至|到|~|～)\s*(?=\d)/g, ' - ')
    .replace(/(?<=\d)\s*(?:至|到|~|～)?\s*(?=(?:至今|迄今|现在|現在|目前)$)/, ' - ');
}

// The same for French ("mars 2021 - aujourd'hui"), or a CV with French dates always warns that they cannot be compared.
const FR_MONTHS = new Map(Object.entries({
  janvier: 'jan', fevrier: 'feb', mars: 'mar', avril: 'apr', mai: 'may', juin: 'jun',
  juillet: 'jul', aout: 'aug', septembre: 'sep', octobre: 'oct', novembre: 'nov', decembre: 'dec',
}));
const FR_PRESENT_WORDS = new Set(['present', 'presente', 'actuel', 'actuelle', 'maintenant']);
function spellFrDates(value) {
  return String(value)
    .replace(/\baujourd\s*['\u2019]?\s*hui\b|\ben\s+cours\b/giu, 'present')
    .replace(/\p{L}+/gu, word => FR_MONTHS.get(frFold(word))
      ?? (FR_PRESENT_WORDS.has(frFold(word)) ? 'present' : word));
}

function dateEndpoints(value) {
  const clean = spellFrDates(spellZhDates(normalizeFact(stripMarkup(value)))).replace(/\s*--\s*/g, ' - ').replace(/\b((?:19|20)\d{2})-(\d{2})\b/g, '$2/$1');
  const parts = clean.split(/\s*[-–—]+\s*|\s+to\s+/);
  if (parts.length > 2) return null;
  const dates = parts.map(part => {
    if (/^(?:present|current|now)$/.test(part) || ZH_PRESENT_RE.test(part)) return { year: 'present', month: '' };
    const m = part.trim().match(/^(?:(\d{1,2})[/.]|([a-z]+)\s+)?((?:19|20)\d{2})$/);
    if (!m) return null;
    const month = m[1] ? Number(m[1]) : m[2] ? DATE_MONTHS.indexOf(m[2].slice(0, 3)) + 1 : '';
    return month === 0 || month > 12 ? null : { year: m[3], month };
  });
  return dates.every(Boolean) ? dates : null;
}

// null: the source is not exact enough to compare.
function datesSupported(target, source) {
  const a = dateEndpoints(target), b = dateEndpoints(source);
  if (!a || !b || a.length !== b.length) return null;
  if (a.some((date, i) => date.year !== b[i].year)) return false;
  if (a.some((date, i) => date.month && !b[i].month)) return null;
  return a.every((date, i) => !date.month || date.month === b[i].month);
}

/** Jobs, degrees and dates that stand in the sources, but not together. */
export function structuredAssociationClaims(targetText, sourceTexts, config = {}) {
  const blocked = [], advisory = [], gaps = new Set();
  const norm = value => normalizeFact(stripMarkup(value));
  const field = (html, cls) => extractStructuredFieldInners(html, cls).map(inner => stripMarkup(inner)).join(' ').trim();
  const blocks = cls => extractStructuredFieldInners(String(targetText), cls);
  const experience = sourceTexts.flatMap(sourceExperience);
  const educationSources = sourceTexts.map(sourceEducation);
  const education = educationSources.flatMap(source => source.entries);
  const educationComplete = educationSources.every(source => source.complete);
  const add = (list, kind, value) => list.push({ kind, value: norm(value) });
  const jobs = blocks('job');
  const jobContexts = [];
  const allowedFacts = new Set((config.allow_facts || []).map(norm));
  for (const job of jobs) {
    const company = field(job, 'job-company'), role = field(job, 'job-role'), dates = field(job, 'job-period');
    if (!company) continue;
    const matches = experience.filter(entry => norm(entry.company) === norm(company));
    if (!matches.length) {
      // The sources name it as a customer, so calling it an employer is false. Any other unknown name is for the
      // check of the fields.
      const escaped = norm(company).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const customer = new RegExp(`\\b(?:customer|client)(?:s)?[,: ]+(?:named |called )?${escaped}(?=$|[^\\p{L}\\p{N}])`, 'iu');
      if (sourceTexts.some(text => customer.test(norm(text)))) add(blocked, 'employer-association', company);
      else if (!allowedFacts.has(norm(company))) gaps.add('Employment date/title associations could not be checked for an unmatched employer.');
      continue;
    }
    const byRole = matches.filter(entry => norm(entry.title) === norm(role));
    // All records of the employer count for the dates: a title in other words must not turn into a block.
    const candidates = matches;
    const byDate = dates ? candidates.filter(entry => datesSupported(dates, entry.dates) === true) : candidates;
    jobContexts.push({ html: job, sources: (byDate.length ? byDate : byRole.length ? byRole : candidates).map(entry => entry.body) });
    if (dates && !byDate.length) {
      const results = candidates.map(entry => datesSupported(dates, entry.dates));
      if (results.every(result => result === false)) add(blocked, 'employment-dates', `${company}: ${dates}`);
      else gaps.add('Employment dates could not be compared at the source date precision or format.');
    }
    if (role && experience.some(entry => norm(entry.title) === norm(role))
      && (!byRole.length || (dates && byDate.length && !byDate.some(entry => norm(entry.title) === norm(role))))) {
      add(advisory, 'title-association', `${company}: ${role}`);
    }
  }
  for (const item of blocks('edu-item')) {
    const rawTitle = extractStructuredFieldInners(item, 'edu-title')[0] || '';
    const title = norm(removeBalancedElements(rawTitle, classedElementRe('edu-org')));
    const org = field(item, 'edu-org'), year = field(item, 'edu-year');
    if (!title || !org) { gaps.add('Education associations require both a degree and a school.'); continue; }
    const pairs = education.filter(entry => norm(entry.org) === norm(org) && norm(entry.title) === title);
    if (!pairs.length) {
      if (educationComplete && education.some(entry => norm(entry.org) === norm(org)) && education.some(entry => norm(entry.title) === title)) {
        add(blocked, 'education-association', `${title}, ${org}`);
      } else gaps.add('Education associations could not be checked against a recognized degree, school entry.');
    } else if (year && !pairs.some(entry => entry.year && datesSupported(year, entry.year) === true)) {
      if (educationComplete && pairs.every(entry => entry.year && datesSupported(year, entry.year) === false)) add(blocked, 'graduation-date', `${title}, ${org}: ${year}`);
      else gaps.add('Graduation year could not be compared with a source year.');
    }
  }
  // The same number for another result. Words alone cannot prove that false, so it warns, and a number from another
  // bullet does not prove it.
  const stop = new Set(['with', 'from', 'into', 'over', 'have', 'that', 'were', 'while', 'about', 'their', 'there', 'which', 'through', 'across', 'within', 'after', 'before', 'during', 'being', 'been', 'each', 'every', 'other', 'than', 'then', 'them', 'they', 'when', 'where', 'what', 'more', 'most', 'some', 'such', 'only', 'also', 'just', 'like', 'very', 'used', 'using']);
  const words = text => new Set(norm(text).match(/\p{L}{4,}/gu)?.filter(word => !stop.has(word)) || []);
  const metricOptions = { zhOwned: comparisonUsesZh(targetText, ...sourceTexts, ...(config.allow_metrics || [])) };
  const linesWithMetrics = texts => texts.flatMap(text => text.split(/\r?\n/).map(line => ({ line, metrics: metricClaims(line, metricOptions) })));
  const allSourceLines = linesWithMetrics(sourceTexts);
  const explicitlyAllowed = allowedMetricSet('', config.allow_metrics || [], metricOptions);
  const metricContexts = jobContexts.map(context => ({
    lines: findBalancedElements(context.html, /<(li)\b[^>]*>/gi)
      .map(el => stripMarkup(context.html.slice(el.contentStart, el.contentEnd))),
    sources: context.sources,
  }));
  // A letter has no job elements. Only a sentence that names one employer counts, not a plan or the company it goes to.
  const prose = removeBalancedElements(String(targetText), classedElementRe('job'));
  for (const statement of sourceStatementsOf(prose)) {
    if (!metricClaims(statement, metricOptions).size || FORWARD_MARKER_RE.test(statement)) continue;
    const employers = factClaims(statement).filter(claim => claim.kind === 'employer');
    if (employers.length !== 1) continue;
    const employer = employers[0].value;
    const exact = experience.filter(entry => norm(entry.company) === employer);
    const matches = exact.length ? exact
      : experience.filter(entry => sourceContainsFact(norm(entry.company), employer));
    if (!matches.length) {
      // The source names the employer outside a job entry, so nothing can be compared. Say so, but only when the
      // number stands in the source too and is not allowed already.
      const comparable = [...metricClaims(statement, metricOptions)].some(metric => !explicitlyAllowed.has(metric)
        && allSourceLines.some(entry => entry.metrics.has(metric)));
      if (comparable && !allowedFacts.has(employer)
        && sourceTexts.some(text => sourceContainsFact(norm(text), employer))) {
        gaps.add('Metric context could not be checked for an employer with no job entry in the source (job entries are read from ### headings under an Experience section).');
      }
      continue;
    }
    // A short name must mean one employer.
    if (new Set(matches.map(entry => norm(entry.company))).size !== 1) continue;
    metricContexts.push({ lines: [statement], sources: matches.flatMap(entry => sourceStatementsOf(entry.body)) });
  }
  for (const context of metricContexts) {
    const sourceLines = linesWithMetrics(context.sources);
    for (const line of context.lines) {
      for (const metric of metricClaims(line, metricOptions)) {
        if (explicitlyAllowed.has(metric)) continue;
        const sources = sourceLines.filter(entry => entry.metrics.has(metric));
        if (sources.some(entry => norm(entry.line).replace(/^[-*+]\s*/, '') === norm(line))) continue;
        if (!allSourceLines.some(entry => entry.metrics.has(metric))) continue;
        const targetWords = words(line);
        if (!sources.some(entry => [...words(entry.line)].filter(word => targetWords.has(word)).length >= 2)) {
          add(advisory, 'metric-context', `${metric}: ${line}`);
        }
      }
    }
  }
  return { blocked, advisory, warnings: [...gaps] };
}

function factStatements(text) {
  const withLineBoundaries = String(text ?? '').replace(/\r?\n+/g, '. ');
  return stripMarkup(withLineBoundaries)
    .split(/(?:[.!?]\s+|[.!?]$)/u)
    .map(statement => statement.trim())
    .filter(Boolean);
}

/** A list item, heading, table row, quote, tag or line. The bullets are those of LIST_MARKER_RE in cv-markdown.mjs. */
const BLOCK_START_RE = /^\s*(?:[-*+•‣◦⁃∙]\s|\d+[.)]\s|#|\||>|<)|^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/u;
/** A heading, a table row, a label in bold or a hard break. */
const BLOCK_END_RE = /^\s*(?:#|\|)|^\s*\*\*[^*]+\*\*\s*$|(?:\\|\s{2}|>)$/u;

/**
 * One bullet over several lines of markdown is one statement. Only for sources and letters: in a built CV a new line
 * is a new element.
 */
function joinSoftWraps(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  return lines
    .map((line, i) => {
      if (i === 0) return line;
      const prev = lines[i - 1];
      const soft = line.trim() && prev.trim()
        && !BLOCK_START_RE.test(line) && !BLOCK_END_RE.test(prev);
      return soft ? ` ${line.trim()}` : `\n${line}`;
    })
    .join('');
}

/** `**Expérience**`, `__Expérience__`, `*Expérience*` */
const EMPHASIS_LABEL_LINE_RE = /^[ \t]*(?:\*\*(?=\S)[^*\n]*[^*\s]\*\*|__(?=\S)[^_\n]*[^_\s]__|\*(?=[^\s*])[^*\n]*[^*\s]\*)[ \t]*$/u;
/** Two spaces or a backslash at the end of a line. */
const HARD_BREAK_LINE_RE = /\S(?:[ \t]{2,}|\\)$/u;
/** Known limit: markdown that holds one of these tags is read as HTML and loses its hard breaks. */
const HTML_DOCUMENT_RE = /<\/?(?:html|body|ul|ol|li|p|div|section|article|table|tr|h[1-6])\b[^>\n]*>/i;

/**
 * An empty line after a label and after a hard break: stripMarkup takes the signs away, and joinSoftWraps would then join
 * the lines. In HTML spaces at the end mean nothing. Only for finding the language, before stripMarkup.
 */
function markEmphasisBoundaries(text) {
  const source = String(text ?? '');
  const hardBreaks = !HTML_DOCUMENT_RE.test(source);
  const lines = source.split(/\r?\n/);
  return lines
    .flatMap((line, i) => {
      const boundary = lines[i + 1]?.trim()
        && (EMPHASIS_LABEL_LINE_RE.test(line) || (hardBreaks && HARD_BREAK_LINE_RE.test(line)));
      return boundary ? [line, ''] : [line];
    })
    .join('\n');
}

function sourceStatementsOf(text) {
  return factStatements(joinSoftWraps(text));
}

/** The words that link a rewritten sentence to its sentence in the source. */
function attributionTokens(text) {
  return normalizeFact(text)
    .split(/[^\p{L}\p{N}+#./-]+/u)
    .filter(token => token.length >= 3 && !ATTRIBUTION_STOP_WORDS.has(token));
}

/** Phrase by phrase: "billing API and payments" must not give "API payments". */
function attributionPhrases(text) {
  return text.split(/\s*[,;:&]\s*|\s+(?:and|or|plus)\s+/iu)
    .map(attributionTokens)
    .filter(tokens => tokens.length);
}

/** Who did what in a sentence: joint ("co-built") or not, and the work. "X, which I built Y" is the work X, then Y. */
function executionPredicates(statement) {
  return statement.split(PREDICATE_BOUNDARY).flatMap(part => (
    [...part.matchAll(DIRECT_AUTHORSHIP_CLAIM_RE)].map(match => {
      const object = match[2] ?? '';
      const relative = RELATIVE_OBJECT_RE.exec(part.slice(0, match.index));
      return {
        joint: /^co-/i.test(match[1]),
        value: normalizeFact(relative
          ? part.slice(relative.indices[1][0], match.index + match[0].length)
          : `${match[1]} ${object}`),
        tokens: [...attributionTokens(relative?.[1] ?? ''), ...attributionTokens(object)],
        phrases: attributionPhrases(`${relative?.[1] ?? ''} ${object}`),
      };
    })
  ));
}

function containsRun(tokens, run) {
  return tokens.some((_, start) => run.every((token, offset) => token === tokens[start + offset]));
}

/** One word must be the whole phrase: "SSO" is not the "SSO dashboard". */
function statesPhrase(words, phrase) {
  return phrase.length === 1 ? words.length === 1 && words[0] === phrase[0] : containsRun(words, phrase);
}

/** Two or more words in a row that both share, the longest first: single words come back in other work. */
function sharedRuns(claim, other) {
  const runs = [];
  for (const phrase of claim) {
    for (let start = 0; start < phrase.length - 1; start++) {
      let end = start + 2;
      if (!other.some(words => containsRun(words, phrase.slice(start, end)))) continue;
      while (end < phrase.length && other.some(words => containsRun(words, phrase.slice(start, end + 1)))) end++;
      runs.push(phrase.slice(start, end));
    }
  }
  return runs;
}

/**
 * The CV says "I built it" where the source says that somebody else did. It needs clear words: a verb of delegation with a
 * vendor or an agency (or a team as the subject), two shared words or more, and no sentence of the source that says the
 * person built it. "vendor X, which built Y" is work of the vendor.
 */
export function delegatedAuthorshipClaims(targetText, sourceText) {
  // One bullet can tell of the work of both, so each clause keeps its own subject.
  const subjectBoundary = new RegExp(
    String.raw`(?:\s*[,;]\s*(?:(?:and|but|while)\s+)?|\s+(?:and|but|while)\s+)(?=(?:I|${TEAM_SUBJECT})\s)`
    + String.raw`|(?:\s*,\s*|\s+)(?:with|alongside)\s+(?=${TEAM_SUBJECT}${TEAM_RELATIVE}${TEAM_PREDICATE})`, 'i',
  );
  const splitSubjects = statements => statements.flatMap(statement => statement.split(subjectBoundary).map(stripListMarker));
  const sourceStatements = splitSubjects(sourceStatementsOf(sourceText));
  const directSources = sourceStatements
    .filter(statement => !THIRD_PARTY_EXECUTION_RE.test(statement) && !TEAM_SUBJECT_RE.test(statement))
    .flatMap(executionPredicates);
  const delegatedSources = sourceStatements
    .filter(statement => TEAM_SUBJECT_RE.test(statement) || (
      DELEGATED_PARTY_RE.test(statement) && DELEGATION_RE.test(statement)
      && (!DIRECT_AUTHORSHIP_SIGNAL_RE.test(statement) || THIRD_PARTY_EXECUTION_RE.test(statement))
    ))
    .map(statement => ({
      statement,
      tokens: new Set(attributionTokens(statement)),
      phrases: attributionPhrases(statement),
    }));
  if (!delegatedSources.length) return [];

  const claims = [];
  for (const statement of splitSubjects(factStatements(targetText))) {
    // It still says who did it.
    if (DELEGATED_PARTY_RE.test(statement) || TEAM_SUBJECT_RE.test(statement)) continue;
    for (const { joint, value, tokens: workItem, phrases } of executionPredicates(statement)) {
      const tokens = [...new Set(workItem)];
      if (tokens.length < 2) continue;
      // Joint work in the source proves a joint claim, never one of the person alone.
      const ownWork = directSources.filter(source => joint || !source.joint);
      // One sentence of the source must name the whole work, phrase by phrase: "data warehouse and inventory management
      // system" is not a "data warehouse inventory system".
      if (ownWork.some(source => phrases.every(phrase => (
        source.phrases.some(words => statesPhrase(words, phrase))
      )))) continue;
      // Shared words prove no link when the person's own work states each of them, in the same phrase of the claim. A word
      // from somewhere else ("billing API" beside "payments API") names other work and explains nothing.
      const stated = new Set(ownWork.flatMap(source => [
        ...sharedRuns(phrases, source.phrases).flat(),
        ...phrases.filter(phrase => phrase.length === 1
          && source.phrases.some(words => statesPhrase(words, phrase))).flat(),
      ]));
      const delegatedSource = delegatedSources.find(source => {
        const shared = tokens.filter(token => source.tokens.has(token));
        return shared.length >= 2 && !(
          shared.every(token => stated.has(token))
          && sharedRuns(phrases, source.phrases).every(run => ownWork.some(own => (
            own.phrases.some(words => containsRun(words, run))
          )))
        );
      });
      if (delegatedSource) {
        claims.push({ kind: 'authorship', value });
      }
    }
  }
  return claims.filter((claim, index, all) => (
    all.findIndex(other => other.value === claim.value) === index
  ));
}

// "how I would approach the first 90 days" is a plan. No source can prove it, so it is no claim. Two signs are needed:
// "the first" or "my next" before the number, and a word of planning in the same clause. One alone is not enough:
// "revenue grew in the first 12 months", "I would bring 20 years of experience". Without can, could, may and might, which
// say what is possible. Only the clause counts, or one polite sentence would hide an invented number beside it.
const TIME_NOUNS = new Set(['days', 'weeks', 'months', 'years', 'hours', 'minutes', 'seconds']);
const HORIZON_LEAD_RE = /\b(?:the|my|our|your)?\s*(?:first|next)\s+$/i;
// 'd is "had" as often as "would", so no verb in -ed may follow. Known limit: "I'd built" still counts as a plan.
const FORWARD_MARKER_RE = /\b(?:would|will|shall|should)\b|['\u2019]d\b(?!\s+[A-Za-z]+ed\b)|['\u2019]ll\b|\b(?:plan|plans|planning|intend|intends)\s+to\b|\bgoing to\b|\blooking forward\b/i;

// "without the 7+ years of leadership this role calls for": the number of the job post, not of the person. One of these
// two is enough, in the same clause: what the role asks for, or "without", "lacking" or "do not have" before the number.
const REQUIREMENT_CITATION_RE = /\b(?:role|posting|position|job)\b[^.,;:!?\n]{0,30}\b(?:calls?\s+for|requires?|asks?\s+for|wants?)\b/gi;
const NEGATION_LEAD_RE = /\b(?:without(?:\s+the)?|lack(?:ing)?(?:\s+the)?|don['\u2019]?t\s+have(?:\s+the)?|doesn['\u2019]?t\s+have(?:\s+the)?|do\s+not\s+have(?:\s+the)?)\s*$/i;

/**
 * Where the clause around `index` starts and ends. A sign between two digits ends nothing ("1.5 years").
 *
 * @param {string} text
 * @param {number} index
 * @returns {{start: number, end: number}}
 */
function clauseBounds(text, index, { extendCoordinated = true } = {}) {
  const isBoundary = (i) => {
    const c = text[i];
    if (c === '\n') return true;
    if (c !== '.' && c !== '!' && c !== '?' && c !== ',' && c !== ';' && c !== ':') return false;
    return !(/\d/.test(text[i - 1] ?? '') && /\d/.test(text[i + 1] ?? ''));
  };
  const isSentenceEnd = (i) => {
    const c = text[i];
    if (c === '\n') return true;
    if (c !== '.' && c !== '!' && c !== '?') return false;
    return !(/\d/.test(text[i - 1] ?? '') && /\d/.test(text[i + 1] ?? ''));
  };
  let start = 0;
  for (let i = index - 1; i >= 0; i--) if (isBoundary(i)) { start = i + 1; break; }
  let end = text.length;
  for (let i = index; i < text.length; i++) if (isBoundary(i)) { end = i; break; }
  // A clause that starts with "and" goes on with the plan before it: "I would approach the first 90 days by listening, and
  // the first 30 days by shipping". It never reaches back over the end of a sentence.
  if (extendCoordinated && /^\s*(?:and|or|then|plus)\b/i.test(text.slice(start, end))) {
    let sentenceStart = 0;
    for (let i = start - 1; i >= 0; i--) if (isSentenceEnd(i)) { sentenceStart = i + 1; break; }
    return { start: sentenceStart, end };
  }
  return { start, end };
}

/**
 * @param {string} text
 * @param {number} index
 * @returns {string}
 */
function clauseAround(text, index) {
  const { start, end } = clauseBounds(text, index);
  return text.slice(start, end);
}

/**
 * A requirement names one number: the one straight before it ("7 years this role requires"), else the first after it.
 * So in "I have 12 years of experience but this role requires 7 years" the 12 is still checked.
 *
 * @param {string} clean
 * @param {RegExpMatchArray} match
 * @param {RegExpMatchArray[]} allMatches
 * @returns {boolean}
 */
function isDisclosedRequirement(clean, match, allMatches) {
  const lead = clean.slice(Math.max(0, match.index - 40), match.index);
  if (NEGATION_LEAD_RE.test(lead)) return true;

  const { start, end } = clauseBounds(clean, match.index);
  const clause = clean.slice(start, end);
  REQUIREMENT_CITATION_RE.lastIndex = 0;
  const citations = [...clause.matchAll(REQUIREMENT_CITATION_RE)];
  if (!citations.length) return false;

  const numbersInClause = allMatches.filter((m) => m.index >= start && m.index < end);
  if (!numbersInClause.length) return false;

  return citations.some((citation) => {
    const citationStart = start + citation.index;
    const citationEnd = start + citation.index + citation[0].length;
    const preceding = numbersInClause.filter((m) => m.index < citationStart).at(-1);
    const precedingEnd = preceding ? preceding.index + preceding[0].length : citationStart;
    const precedingGap = clean.slice(precedingEnd, citationStart);
    const precedesCitation = preceding && (
      /^\s*(?:this|that|the)?\s*$/i.test(precedingGap)
      || (
        /\b(?:this|that)\s*$/i.test(precedingGap)
        && !/[,;:]|\b(?:and|but)\b/i.test(precedingGap)
      )
    );
    const following = numbersInClause.find((m) => m.index >= citationEnd);
    const cited = precedesCitation ? preceding : (following ?? preceding);
    return cited?.index === match.index;
  });
}

// "your team ran four regional sessions": a number about the company the letter goes to, which cv.md cannot hold. The
// nearest person before the number decides: "your team ran four sessions and I have three years" still checks the three.
// "I managed your 12 engineers" is about the person, but in "I read that your team ran four sessions" a new clause
// starts. Where it is not clear ("I saw your team ran four sessions"), the number is checked.
const SECOND_PERSON_RE = /\b(?:your|yours|you|you['\u2019](?:re|ve|ll|d))\b/gi;
const FIRST_PERSON_RE = /\b(?:I|I['\u2019](?:m|ve|ll|d)|me|my|mine|myself|we|we['\u2019](?:re|ve|ll|d)|our|ours)\b/gi;
const BARE_SECOND_PERSON_RE = /^(?:you|yours?)$/i;
// Straight before the pronoun ("that your team"), not somewhere earlier ("because of you").
const COMPLEMENTIZER_RE = /\b(?:that|how|what|when|where|why|because|since|while|as|if|whether)\s*$/i;

/**
 * @param {string} clean
 * @param {RegExpMatchArray} match
 * @returns {boolean}
 */
function isEmployerFigure(clean, match) {
  // The clause alone, because "I admire your team, and ran four sessions" is about the person.
  const { start } = clauseBounds(clean, match.index, { extendCoordinated: false });
  const before = clean.slice(start, match.index);
  const second = [...before.matchAll(SECOND_PERSON_RE)].at(-1);
  if (!second) return false;
  const firsts = [...before.matchAll(FIRST_PERSON_RE)];
  if (firsts.some((m) => m.index > second.index)) return false;
  const first = firsts.at(-1);
  if (!first || !BARE_SECOND_PERSON_RE.test(second[0])) return true;
  return COMPLEMENTIZER_RE.test(before.slice(first.index + first[0].length, second.index));
}

/**
 * "Your team cut latency to 80 ms", but not "Reduced your costs by 40%", where the person did it. For units and bare numbers.
 *
 * @param {string} clean
 * @param {{index: number}} match
 * @returns {boolean}
 */
function isEmployerSubjectFigure(clean, match) {
  if (!isEmployerFigure(clean, match)) return false;
  const { start } = clauseBounds(clean, match.index, { extendCoordinated: false });
  const before = clean.slice(start, match.index);
  const second = [...before.matchAll(SECOND_PERSON_RE)].at(-1);
  const lead = before.slice(0, second.index);
  return /^[\s•‣◦⁃∙*+-]*(?:(?:and|but|so|then)\s+)?$/iu.test(lead) || COMPLEMENTIZER_RE.test(lead);
}

/**
 * The counts that claim something. Used by metricClaims and by diagnoseCoverage, so the two agree.
 *
 * @param {string} clean
 * @returns {RegExpMatchArray[]}
 */
function countMatches(clean, { keepPlanHorizons = false, zhOwned = hanOwnedByZh(clean) } = {}) {
  COUNT_CLAIM_RE.lastIndex = 0;
  const allMatches = [...clean.matchAll(COUNT_CLAIM_RE)];
  return allMatches.filter((match) => {
    if (zhOwned && match[3] !== undefined) return false;
    if (match[3] !== undefined && YEAR_LIKE.test(match[3].replace(/[,.]/g, ''))) {
      const classifier = match[0].slice(match[3].length, match[0].length - match[4].length);
      if (/[年月日期度]|FY/i.test(classifier)) return false;
    }
    if (isDisclosedRequirement(clean, match, allMatches)) return false;
    if (isEmployerFigure(clean, match)) return false;
    if (keepPlanHorizons) return true;
    // Groups 1 and 2 are for languages with spaces, 3 and 4 for those without.
    if (!TIME_NOUNS.has(canonicalNoun((match[2] ?? match[4]).toLowerCase()))) return true;
    const lead = clean.slice(Math.max(0, match.index - 40), match.index);
    if (!HORIZON_LEAD_RE.test(lead)) return true;
    return !FORWARD_MARKER_RE.test(clauseAround(clean, match.index));
  });
}

// How much of the work a verb claims. "Led the migration" over a source that says "contributed to the migration" is false,
// and no number changes. Every form is listed. Without `driven`, which is an adjective at the start of a line.
const SCOPE_VERB_TIERS = new Map([
  // Tier 1: took part.
  ['contribute', 1], ['contributed', 1], ['contributes', 1], ['contributing', 1],
  ['help', 1], ['helped', 1], ['helps', 1], ['helping', 1],
  ['support', 1], ['supported', 1], ['supports', 1], ['supporting', 1],
  // Tier 2: did the work.
  ['build', 2], ['built', 2], ['builds', 2], ['building', 2],
  ['implement', 2], ['implemented', 2], ['implements', 2], ['implementing', 2],
  ['design', 2], ['designed', 2], ['designs', 2], ['designing', 2],
  // Tier 3: was responsible for it.
  ['lead', 3], ['led', 3], ['leads', 3], ['leading', 3],
  ['own', 3], ['owned', 3], ['owns', 3], ['owning', 3],
  ['architect', 3], ['architected', 3], ['architects', 3], ['architecting', 3],
  ['drive', 3], ['drove', 3], ['drives', 3], ['driving', 3],
]);

// The sign of a list item goes first, or the verb is not at the start and an entry in allow_facts never matches.
const LIST_MARKER_RE = /^(?:[\s•‣◦⁃∙*+-]|\d+[.)]\s)+/u;

function stripListMarker(statement) {
  return String(statement ?? '').replace(LIST_MARKER_RE, '').trim();
}

function openingScopeVerb(statement) {
  const text = stripListMarker(statement);
  const opening = text.match(/^([\p{L}]+)/u);
  if (!opening) return null;
  const verb = opening[1].toLowerCase();
  const tier = SCOPE_VERB_TIERS.get(verb);
  if (!tier) return null;
  // "led to a 40% speedup" is a cause, not a responsibility.
  if (/^(?:lead|leads|leading|led)\s+to\b/i.test(text)) return null;
  if (opensWithJobTitle(text)) return null;
  return { verb, tier };
}

// "Lead backend engineer for the billing migration" is a job title, not a verb. So is the bare form before a preposition
// or before a role noun with no "the" or "a" between them. "Lead the platform team" and "Lead engineers through the
// migration" are verbs.
const TITLE_BARE_FORM_RE = /^(?:lead|architect)$/iu;
const TITLE_PREPOSITIONS = new Set(['for', 'on', 'of', 'at', 'in', 'with']);
const TITLE_DETERMINERS = new Set([
  'the', 'a', 'an', 'our', 'my', 'their', 'its', 'his', 'her', 'this', 'that',
  'these', 'those', 'all', 'every', 'each', 'both', 'two', 'three', 'four', 'five',
]);
const TITLE_ROLE_NOUNS = new Set([
  'engineer', 'developer', 'designer', 'architect', 'manager', 'scientist',
  'analyst', 'consultant', 'programmer', 'researcher', 'administrator',
  'specialist', 'strategist', 'technologist', 'tester', 'writer',
]);
const TITLE_LOOKAHEAD_WORDS = 3;

function opensWithJobTitle(text) {
  const words = String(text ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  if (words.length < 2 || !TITLE_BARE_FORM_RE.test(words[0])) return false;
  if (TITLE_PREPOSITIONS.has(words[1])) return true;
  for (const word of words.slice(1, 1 + TITLE_LOOKAHEAD_WORDS)) {
    if (TITLE_DETERMINERS.has(word) || /^\p{N}/u.test(word)) return false;
    if (TITLE_ROLE_NOUNS.has(word)) return true;
  }
  return false;
}

// "Worked on" means took part. "Worked" alone does not: "Worked at Acme Labs" is a job.
const SCOPE_PHRASE_TIERS = [
  [/^worked\s+on\b/iu, 1],
  [/^part\s+of\s+the\s+team\b/iu, 1],
];

const HEADING_RE = /^#{1,6}\s+/u;
// article-digest.md is written as "I led …".
const SUBJECT_PRONOUN_RE = /^(?:i|we)\s+/iu;

// One verb and its work. "Contributed to the billing migration and led the payments rewrite" claims to lead only the
// rewrite. clauseAround joins such halves instead, because a plan counts for both.
const SCOPE_CLAUSE_SPLIT_RE = /\s*[,;:]\s*|\s+(?:and|then|plus|while|before|after)\s+/iu;

function scopeClauses(statement) {
  return String(statement ?? '')
    .split(SCOPE_CLAUSE_SPLIT_RE)
    .map(clause => clause.trim())
    .filter(Boolean);
}

/**
 * From the first verb only: "Developed the customer support dashboard" is not `support`. A verb outside the table gives
 * Infinity, because it does not prove that the source says less. A heading has no verb, so its strongest word counts:
 * "### Customer Support Lead" proves a tier 3 claim, "### Billing migration" proves none.
 */
function sourceClauseTier(clause, heading) {
  const text = stripListMarker(clause).replace(HEADING_RE, '');
  if (heading) {
    let tier = 0;
    for (const match of text.matchAll(/[\p{L}]+/gu)) {
      tier = Math.max(tier, SCOPE_VERB_TIERS.get(match[0].toLowerCase()) ?? 0);
    }
    return tier;
  }
  const opening = text.replace(SUBJECT_PRONOUN_RE, '');
  for (const [pattern, tier] of SCOPE_PHRASE_TIERS) {
    if (pattern.test(opening)) return tier;
  }
  return openingScopeVerb(opening)?.tier ?? Infinity;
}

/** Without the verbs above, so a verb cannot link two entries. */
function scopeObjectTokens(text) {
  return attributionTokens(text).filter(token => !SCOPE_VERB_TIERS.has(token));
}

/**
 * A bullet with a stronger verb than its source. The two are linked by shared words, because the headings are gone after
 * stripMarkup. It reports only when every linked source is weaker, and says nothing when none is linked.
 */
export function scopeInflationClaims(targetText, sourceText, language = 'en') {
  const profile = SCOPE_PROFILES[language];
  // Clause by clause: the strongest verb of a sentence must not speak for all the work in it.
  const sourceClauses = profile.statements(sourceText)
    .map(stripListMarker)
    .flatMap((statement) => {
      const heading = HEADING_RE.test(statement);
      return profile.clauses(statement).map(clause => ({
        // Quoted whole: the person has to find it in cv.md.
        statement,
        heading,
        tier: profile.sourceTier(clause, heading),
        tokens: new Set(profile.tokens(clause)),
      }));
    })
    .filter(source => source.tokens.size);
  if (!sourceClauses.length) return [];

  const claims = [];
  for (const raw of profile.statements(targetText)) {
    const statement = stripListMarker(raw);
    // Here too, or the second half of a bullet is never compared, and "As tech lead, drove the migration" is not seen.
    for (const clause of profile.clauses(statement)) {
      const opening = profile.openingVerb(clause);
      // Tier 1 claims nothing more than taking part.
      if (!opening || opening.tier < 2) continue;
      // Each word once: "the payments platform migration to payments v2" shares one word with "payments", not two.
      const tokens = [...new Set(profile.tokens(clause))];
      if (!tokens.length) continue;

      // One shared word is not enough: "Designed the onboarding automation" is not "Supported the onboarding revamp". It is
      // enough when the bullet has only one ("Led the migration"). The language decides the number (`accuses`).
      const overlaps = sourceClauses.map((source) => {
        const shared = tokens.filter(token => source.tokens.has(token));
        return { source, shared, overlap: shared.length };
      });

      // A link that accuses must be strict and one that clears must be loose, because a mistake in either accuses wrongly:
      // "I led that payments effort end to end" clears "Led the payments rewrite" with one shared word.
      // A heading can only clear: it does not say what the person did.
      const linked = overlaps.filter(({ shared, source }) => profile.accuses(shared, tokens) && !source.heading);
      if (!linked.length) continue;
            const vouched = overlaps.some(({ shared, source }) => {
        if (!shared.length || source.tier < opening.tier) return false;

        if (language === 'zh' && source.tier === Infinity && !source.heading) {
          return profile.accuses(shared, tokens);
        }

        return true;
      });
      if (vouched) continue;

      const closest = linked.reduce((best, next) => (next.overlap > best.overlap ? next : best));
      claims.push({
        kind: 'scope',
        // The clause is the claim, the whole bullet is what the person can find.
        value: normalizeFact(clause),
        line: statement,
        sourceLine: closest.source.statement,
      });
    }
  }
  return claims.filter((claim, index, all) => (
    all.findIndex(other => other.value === claim.value) === index
  ));
}

// Claims that other people depend on the work, with no number to check. `target` is the wording to catch, `source` is
// what proves it. `source` is loose on purpose: "Three teams adopted the tool" proves "Adopted by 3 teams", and the
// worst it can do is miss a claim.
const ADOPTION_CHECKS = [
  {
    target: /\bused\s+daily\b/giu,
    source: /\bdaily\b/iu,
  },
  {
    target: /\bacross\s+the\s+(?:[\p{L}-]+\s+){0,2}org(?:ani[sz]ations?)?\b/giu,
    source: /\bacross\s+the\b[^.;!?]{0,40}\b(?:org|organi[sz]ations?|company|business)\b|\b(?:company|org(?:ani[sz]ation)?)[-\s]?wide\b/iu,
  },
  {
    target: /\b(?:company|org(?:ani[sz]ation)?)[-\s]?wide\b/giu,
    source: /\b(?:company|org(?:ani[sz]ation)?)[-\s]?wide\b|\bacross\s+the\s+(?:whole\s+|entire\s+)?(?:company|org(?:ani[sz]ation)?)\b/iu,
  },
  {
    target: /\badopted\s+by\b/giu,
    source: /\badopt(?:ed|s|ing|ion)?\b/iu,
  },
  {
    target: /\bstandard\s+across\b/giu,
    // Every form: "Standardised the linter" proves "Became standard across the teams".
    source: /\bstandards?\b|\bstandardi[sz](?:e|es|ed|ing|ation)\b/iu,
  },
];

/** Compared with the whole source, not with one entry: that reports fewer claims, the safe side for a check that blocks. */
export function adoptionClaims(targetText, sourceText, language = 'en') {
  const profile = SCOPE_PROFILES[language];
  const source = stripMarkup(sourceText);
  // Statement by statement, or "…we used" and "Daily standups ran on it" on the next line would make "used daily".
  const statements = profile.statements(targetText).map(stripListMarker);
  const claims = [];
  for (const { target, source: evidence } of profile.adoptionChecks) {
    if (evidence.test(source)) continue;
    for (const statement of statements) {
      target.lastIndex = 0;
      for (const match of statement.matchAll(target)) {
        claims.push({
          kind: 'adoption',
          value: normalizeFact(match[0]),
          line: statement,
          sourceLine: null,
        });
      }
    }
  }
  return claims.filter((claim, index, all) => (
    all.findIndex(other => other.value === claim.value) === index
  ));
}

// Every word of a bullet against the one source sentence it comes from. The lists above miss each verb they do not hold:
// "Spearheaded the Kafka rollout" over "Used Kafka for event ingestion". Here a word may be left out, moved or put in another
// form, small words may change, and `allow_swaps` may allow a swap. Any other word that opens a clause blocks: that is
// where a bullet says what the person did. New words elsewhere are fine, because fitting a CV to a job adds its words.

// Small words, which never change who did what.
const DRIFT_FUNCTION_WORDS = new Set([
  'a', 'an', 'the', 'this', 'that', 'these', 'those', 'each', 'every', 'all', 'both', 'any', 'some',
  'i', 'we', 'me', 'us', 'my', 'our', 'its', 'their', 'his', 'her', 'it', 'they', 'them',
  'and', 'or', 'but', 'nor', 'so', 'yet', 'plus', 'then', 'while', 'whilst', 'as', 'than',
  'about', 'above', 'across', 'after', 'against', 'along', 'among', 'around', 'at', 'before',
  'behind', 'below', 'beneath', 'beside', 'between', 'beyond', 'by', 'despite', 'down', 'during',
  'for', 'from', 'in', 'inside', 'into', 'near', 'of', 'off', 'on', 'onto', 'out', 'outside',
  'over', 'per', 'since', 'through', 'throughout', 'to', 'toward', 'towards', 'under', 'until',
  'up', 'upon', 'via', 'with', 'within', 'without', 'which', 'who', 'whom', 'whose', 'including',
  'where', 'when', 'is', 'was', 'were', 'are', 'be', 'been', 'being', 'has', 'have', 'had',
]);

// "Led" and "Leads" are one verb. This never says that two different verbs mean the same.
const IRREGULAR_FORMS = new Map(Object.entries({
  led: 'lead', built: 'build', ran: 'run', wrote: 'write', written: 'write', drove: 'drive',
  driven: 'drive', grew: 'grow', grown: 'grow', made: 'make', took: 'take', taken: 'take',
  began: 'begin', begun: 'begin', brought: 'bring', sold: 'sell', taught: 'teach', won: 'win',
  held: 'hold', kept: 'keep', spent: 'spend', sent: 'send', found: 'find', gave: 'give',
  given: 'give', met: 'meet', oversaw: 'oversee', overseen: 'oversee', understood: 'understand',
  chose: 'choose', chosen: 'choose', rose: 'rise', risen: 'rise', knew: 'know', known: 'know',
  saw: 'see', seen: 'see', thought: 'think', bought: 'buy', did: 'do', done: 'do', became: 'become',
  stood: 'stand', told: 'tell', said: 'say', paid: 'pay', dealt: 'deal', struck: 'strike',
  spoke: 'speak', spoken: 'speak', broke: 'break', broken: 'break', drew: 'draw', drawn: 'draw',
  rebuilt: 'rebuild', rewrote: 'rewrite', rewritten: 'rewrite', undertook: 'undertake',
  undertaken: 'undertake', shut: 'shut', cut: 'cut', set: 'set', put: 'put', let: 'let',
}));

/** Every base form that a word could have. Two words are the same when they share one: "used" and "using", "migration" and "migrated". */
const DRIFT_KEY_CACHE = new Map();
function driftKeys(word) {
  // Kept, because each word of a bullet is compared with every sentence of the source.
  const cached = DRIFT_KEY_CACHE.get(word);
  if (cached) return cached;
  const keys = foldDriftKeys(word);
  DRIFT_KEY_CACHE.set(word, keys);
  return keys;
}

function foldDriftKeys(word) {
  const w = IRREGULAR_FORMS.get(String(word).toLowerCase().replace(/['\u2019]s$/u, ''))
    ?? String(word).toLowerCase().replace(/['\u2019]s$/u, '');
  const bases = new Set([w]);
  if (/ies$/u.test(w) && w.length > 4) bases.add(`${w.slice(0, -3)}y`);
  if (/(?:ss|x|z|ch|sh)es$/u.test(w)) bases.add(w.slice(0, -2));
  if (/[^siu]s$/u.test(w) && w.length > 3) bases.add(w.slice(0, -1));
  if (/ied$/u.test(w) && w.length > 4) bases.add(`${w.slice(0, -3)}y`);
  if (/[^e]ed$/u.test(w) && w.length > 3) { bases.add(w.slice(0, -2)); bases.add(w.slice(0, -1)); }
  if (/ing$/u.test(w) && w.length > 4) { bases.add(w.slice(0, -3)); bases.add(`${w.slice(0, -3)}e`); }
  const keys = new Set();
  for (const base of bases) {
    const forms = [base, IRREGULAR_FORMS.get(base) ?? base];
    if (/([^aeiou])\1$/u.test(base)) forms.push(base.slice(0, -1));
    for (const suffix of ['ation', 'ion']) {
      if (base.endsWith(suffix) && base.length - suffix.length >= 4) forms.push(base.slice(0, -suffix.length));
    }
    for (const form of forms) {
      keys.add(form);
      if (/[^aeiou]e$/u.test(form) && form.length > 3) keys.add(form.slice(0, -1));
    }
  }
  return keys;
}

function driftWords(text) {
  return (String(text ?? '').toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}+#'\u2019.-]*/gu) ?? [])
    .map(word => word.replace(/[.'\u2019-]+$/u, ''))
    .filter(Boolean);
}

// "using Salesforce", "following the launch": the same tool and "using" do not make two sentences the same work.
const DRIFT_LINK_NEUTRAL = new Set(['using', 'following', 'regarding', 'concerning', 'excluding']);

// What the check needs to know about a language.
const DRIFT_EN = {
  words: driftWords,
  isFunctionWord: word => DRIFT_FUNCTION_WORDS.has(word),
  keys: word => driftKeys(word),
  predicates: statement => predicateWords(statement),
  linkNeutral: DRIFT_LINK_NEUTRAL,
};

/** Without small words and without bare numbers, which have their own check. */
function driftContentWords(text, lang = DRIFT_EN) {
  return lang.words(text).filter(word => !lang.isFunctionWord(word) && /\p{L}/u.test(word));
}

function driftKeySet(words, lang = DRIFT_EN) {
  const keys = new Set();
  for (const word of words) for (const key of lang.keys(word)) keys.add(key);
  return keys;
}

const hasKey = (keys, word, lang = DRIFT_EN) => [...lang.keys(word)].some(key => keys.has(key));

/** List items, in HTML or markdown. A paragraph of a letter is not one bullet of the source in other words. */
function renderedBullets(text) {
  const raw = String(text ?? '');
  const bullets = [];
  const liOpen = /<(li)\b[^>]*>/gi;
  for (const { contentStart, contentEnd } of findBalancedElements(raw, liOpen)) {
    bullets.push(stripMarkup(raw.slice(contentStart, contentEnd)));
  }
  if (!bullets.length) {
    for (const line of raw.split(/\r?\n/u)) {
      // The number too, or "1) Led …" would open with "1".
      if (/^\s*(?:[-*+\u2022]|\d+[.)])\s+\S/u.test(line)) bullets.push(stripMarkup(line).replace(LIST_MARKER_RE, '').replace(/^\d+[.)]\s+/u, ''));
    }
  }
  return bullets.map(bullet => bullet.replace(/^[\s.]+|[\s.]+$/gu, '').trim()).filter(Boolean);
}

/** The sentences of a summary, each from its verb on: "Physics teacher who has led the lab" says "led the lab". */
function summarySentences(text) {
  const raw = String(text ?? '');
  return findBalancedElements(raw, /<(div|p)\b[^>]*\bclass="[^"]*\bsummary-text\b[^>]*>/gi)
    .flatMap(({ contentStart, contentEnd }) => factStatements(raw.slice(contentStart, contentEnd)))
    .map(sentence => sentence.replace(/^(?:an?\s+)?(?:(?!(?:an?|the|with|for|by|to)\s)[\p{L}/&+-]+\s+){1,6}who\s+(?:(?:has|have|had)\s+)?/iu, ''));
}

/** "Experienced teacher with", "Engineering manager at": the start of a summary that is no verb. */
const DESCRIBES = /ing$|^(?:experienced|skilled|seasoned|dedicated|motivated|qualified|certified|licensed|accomplished|established|focused|talented|committed|driven)$/u;

// What starts an object, and so proves that the word before it is a verb. No prepositions: "and related to billing".
const DRIFT_OBJECT_OPENERS = new Set([
  'a', 'an', 'the', 'this', 'that', 'these', 'those', 'each', 'every', 'all', 'both', 'any', 'some',
  'my', 'our', 'its', 'their', 'his', 'her', 'it', 'them', 'us', 'me',
]);

// Only ever a verb in the past. The other irregular forms can be adjectives or nouns ("and written communication", "and
// cut costs"), so they need an object after them.
const DRIFT_SIMPLE_PASTS = new Set([
  'led', 'built', 'ran', 'wrote', 'drove', 'grew', 'made', 'took', 'began', 'brought', 'sold',
  'taught', 'won', 'held', 'kept', 'spent', 'sent', 'gave', 'met', 'oversaw', 'understood',
  'chose', 'rose', 'knew', 'saw', 'bought', 'did', 'became', 'stood', 'told', 'said', 'paid',
  'dealt', 'struck', 'spoke', 'broke', 'drew', 'rebuilt', 'rewrote', 'undertook',
]);

// Verbs whose past also describes a thing ("built on AWS"). "and wrote in Go" is always what the person did.
const DRIFT_SAME_FORM_PASTS = new Set([
  'led', 'built', 'made', 'brought', 'sold', 'taught', 'won', 'held', 'kept', 'spent', 'sent', 'met',
  'understood', 'bought', 'stood', 'told', 'said', 'paid', 'dealt', 'struck', 'rebuilt',
]);

const DRIFT_PASSIVE_PREPOSITIONS = new Set([
  'by', 'on', 'in', 'with', 'from', 'into', 'upon', 'around', 'across', 'via', 'through', 'under', 'over', 'within', 'atop',
]);

// "Learning Management System (LMS) migration": "Learning" is part of a name, not a verb. The letters in the brackets must
// be the first letters of the name, so "Building Kafka pipelines" stays a verb.
const DEFINED_TERM_RE = /^((?:\p{Lu}[\p{L}\p{N}'’-]*\s+(?:(?:of|and|for|the|&)\s+)?)+)\((\p{Lu}[\p{Lu}\p{N}&]+)\)/u;

function opensWithDefinedTerm(clause) {
  const match = String(clause).match(DEFINED_TERM_RE);
  if (!match) return false;
  const initials = match[1].trim().split(/\s+/u)
    .filter(word => /^\p{Lu}/u.test(word))
    .map(word => word[0])
    .join('');
  return initials.length >= 2 && initials === match[2].replace(/[^\p{Lu}]/gu, '');
}

/**
 * The first word of each clause, where a bullet says what the person did. The first word of the bullet always counts, a
 * later one only in the past tense ("…, and wrote the renderer"), so a list of nouns is not read as verbs. A label
 * ("Pricing: Built the model") is skipped, unless it opens with such a verb itself ("Led the migration: cut latency").
 * `certain` is false when the word could be an adjective ("and automated reporting"): that only warns.
 *
 * @returns {{word: string, certain: boolean}[]}
 */
function predicateWords(statement) {
  const words = [];
  const isVerbal = word => /ed$/u.test(word) || IRREGULAR_FORMS.has(word);
  // "a platform, built on AWS" and "a team led by the CTO" describe a thing, so they only warn.
  const takesObject = (word, next) => DRIFT_OBJECT_OPENERS.has(next)
    || (DRIFT_SIMPLE_PASTS.has(word) && !(DRIFT_SAME_FORM_PASTS.has(word) && DRIFT_PASSIVE_PREPOSITIONS.has(next)));
  const text = stripListMarker(statement);
  const label = text.match(/^([^,;:.!?]{1,60}):\s+(?=\S)/u);
  if (label) {
    const [first] = driftWords(label[1]);
    if (first && isVerbal(first)) words.push({ word: first, certain: true });
  }
  scopeClauses(label ? text.slice(label[0].length) : text).forEach((clause, index) => {
    let tokens = driftWords(clause);
    while (tokens.length && (/^(?:i|we)$/u.test(tokens[0]) || /^\p{L}+ly$/u.test(tokens[0]))) tokens = tokens.slice(1);
    if (tokens[0] === 'to' && tokens.length > 1) tokens = tokens.slice(1);
    const [first, next] = tokens;
    if (!first || DRIFT_FUNCTION_WORDS.has(first) || !/\p{L}/u.test(first)) return;
    if (opensWithDefinedTerm(clause)) return;
    // The first word may also describe the work ("Scalable ETL pipeline built in Python"). Then it only warns.
    if (index === 0) words.push({ word: first, certain: isVerbal(first) || /ing$/u.test(first) || takesObject(first, next) });
    else if (isVerbal(first)) words.push({ word: first, certain: takesObject(first, next) });
  });
  return words;
}

/** "used -> led" in its two sides, or null. */
function splitSwap(entry) {
  const parts = String(entry).split(/\s*(?:->|\u2192)\s*/u);
  if (parts.length !== 2 || parts.some(part => !driftWords(part).length)) return null;
  return parts;
}

const SWAP_FORMAT = 'allow_swaps entries must read "source word -> CV word"';

function parseSwaps(entries = [], lang = DRIFT_EN) {
  return entries.map((entry) => {
    const parts = splitSwap(entry);
    if (!parts) throw new Error(`${SWAP_FORMAT}, got: ${entry}`);
    const [from, to] = parts;
    // Every word of the left side must stand in the source: "used Kafka -> led" needs "used" too.
    return { from: lang.words(from), to: driftKeySet(lang.words(to), lang) };
  });
}

/**
 * Bullets with the words of their source and another action.
 *
 * @param {string} targetText rendered document
 * @param {string} sourceText the user's source files, joined
 * @param {{allowSwaps?: string[], allowFacts?: string[], language?: 'en'|'fr'}} [options]
 *   allowFacts: `allow_facts` entries of one word, which the person calls true everywhere.
 *   language: of the document and its sources (default 'en').
 * @returns {{kind: 'drift', value: string, line: string, sourceLine: string, added: string[], blocking: boolean}[]}
 */
export function bulletDriftClaims(targetText, sourceText, { allowSwaps = [], allowFacts = [], language = 'en' } = {}) {
  const lang = DRIFT_LANGUAGES[language];
  const swaps = parseSwaps(allowSwaps, lang);
  const declared = driftKeySet(allowFacts.map(fact => String(fact).trim()).filter(fact => !/\s/u.test(fact)), lang);
  const sources = sourceStatementsOf(sourceText)
    .map(stripListMarker)
    .filter(statement => !HEADING_RE.test(statement))
    .map((statement) => {
      const content = driftContentWords(statement, lang);
      const keys = driftKeySet(content, lang);
      // A swap in French can hold a small word ("utilisé l'outil"), so there it is compared with every word. The link
      // between two sentences still counts only `keys`.
      return { statement, keys, swapKeys: lang.swapFunctionWords ? driftKeySet(lang.words(statement), lang) : keys };
    })
    .filter(source => source.keys.size);
  if (!sources.length) return [];

  const claims = [];
  const lines = [
    ...renderedBullets(targetText).map(text => ({ text, sure: () => true })),
    ...(language === 'en' ? summarySentences(targetText) : []).map(text => ({ text, sure: ({ word, certain }) => certain && !DESCRIBES.test(word) })),
  ];
  for (const { text, sure } of lines) {
    for (const statement of factStatements(text).map(stripListMarker)) {
      const content = [...new Set(driftContentWords(statement, lang))];
      if (!content.length) continue;
      const predicates = lang.predicates(statement).filter(sure);
      // The source sentence that shares the most words: two at least, or all of a shorter bullet.
      const required = Math.min(2, content.filter(word => !lang.linkNeutral.has(word)).length);
      // Without the verbs that are being checked: a source with the same verb must not be chosen for it and then prove it.
      const predicateSet = new Set(predicates.map(({ word }) => word));
      const linking = content.filter(word => !lang.linkNeutral.has(word) && !predicateSet.has(word));
      // All that are equally close count, or the order of cv.md would decide.
      let anchors = [];
      let best = 0;
      for (const source of sources) {
        const shared = linking.filter(word => hasKey(source.keys, word, lang)).length;
        if (shared > best) { best = shared; anchors = [source]; } else if (shared === best && shared) anchors.push(source);
      }
      if (!anchors.length || !required || best < required) continue;
      const allowedBy = (anchor, word) => hasKey(anchor.keys, word, lang) || hasKey(declared, word, lang)
        || swaps.some(swap => hasKey(swap.to, word, lang) && swap.from.every(fromWord => hasKey(anchor.swapKeys, fromWord, lang)));
      const unsupported = predicates
        .filter(({ word }) => !anchors.some(anchor => allowedBy(anchor, word)));
      if (!unsupported.length) continue;
      claims.push({
        kind: 'drift',
        value: normalizeFact(statement),
        line: statement,
        sourceLine: anchors[0].statement,
        added: [...new Set(unsupported.map(({ word }) => word))],
        blocking: unsupported.some(({ certain }) => certain),
        ...(language === 'en' ? {} : { language }),
      });
    }
  }
  return claims.filter((claim, index, all) => (
    all.findIndex(other => other.value === claim.value) === index
  ));
}

export function driftClaimAdvice({ added = [], sourceLine = '', language = 'en' }) {
  // The verb of the source, not its first word: in "Billing: Used Kafka …" that is a noun.
  const anchorWord = DRIFT_LANGUAGES[language].predicates(sourceLine)[0]?.word ?? 'source word';
  const swap = `"${anchorWord} -> ${added[0] ?? 'cv word'}"`;
  return `the CV opens a clause with ${added.map(word => `"${word}"`).join(', ')}, which its source bullet does not use. ` +
    'Keep the source\'s verb, or, if the new word is true for this work, add it to cv.md ' +
    `or declare the swap in allow_swaps in config/cv-facts.json (e.g. ${swap})`;
}


// Chinese has no spaces, so nothing above can read it: every step has its own version here, and SCOPE_PROFILES chooses.
// The tiers mean the same. Without 推动 and 推进, which are as often a cause, and 管理, which is as often a noun.
const ZH_SCOPE_VERB_TIERS = new Map([
  // Tier 1: took part.
  ['参与', 1], ['协助', 1], ['配合', 1], ['支持', 1], ['贡献', 1], ['辅助', 1],
  // Tier 2: did the work.
  ['开发', 2], ['实现', 2], ['设计', 2], ['搭建', 2], ['构建', 2], ['完成', 2], ['编写', 2],
  // Tier 3: was responsible for it.
  ['主导', 3], ['负责', 3], ['牵头', 3], ['带领', 3], ['领导', 3], ['统筹', 3], ['主持', 3],
  ['独立完成', 3], ['独立开发', 3], ['独立负责', 3], ['从零搭建', 3], ['从0到1', 3], ['从零到一', 3],
]);
// The longest first: 独立完成 before 完成.
const ZH_SCOPE_VERBS = [...ZH_SCOPE_VERB_TIERS.keys()].sort((a, b) => b.length - a.length);
const ZH_SCOPE_VERB_RE = new RegExp(`(?:${ZH_SCOPE_VERBS.join('|')})[了过]?`, 'gu');
const ZH_SUBJECT_RE = /^(?:我们|我|本人)/u;
// Words before the verb: 主要负责, 深度参与. Left in, the clause would open with no known verb. 独立 belongs to the verbs
// of tier 3.
const ZH_ADVERB_RE = /^(?:主要|深度|全程|全面|积极|具体|核心|曾经|曾|成功|共同)+/u;
// "，并主导了重构"
const ZH_CONNECTOR_RE = /^(?:并且|并|同时|以及)/u;
// A person or a thing, not a verb: 负责人, 设计师, 设计稿. 人 only when it does not start the object: 主导人工智能平台.
const ZH_VERB_AS_NOUN_RE = /^(?:人(?![工员事力才脸机])|[师者稿力])/u;
// 计费系统的迁移 and 计费系统迁移 are the same work.
const ZH_PARTICLE_RE = /[的了和与及等]/gu;

// NFKC turns ！？；，： into their ASCII signs, but not 。 and 、, so the patterns below list both.

function zhFactStatements(text) {
  const withLineBoundaries = String(text ?? '').replace(/\r?\n+/g, '。');
  return stripMarkup(withLineBoundaries)
    // A dot ends a sentence only before a space or at the end, so 3.5 stays whole.
    .split(/[。！？；!?;]+|[.．](?:\s+|$)/u)
    .map(statement => statement.trim())
    .filter(Boolean);
}

// 参与A并主导B has two verbs and no comma. Only before one of the verbs, and never inside 合并, 并发 or 并行.
const ZH_CLAUSE_SPLIT_RE = new RegExp(
  `\\s*[，、：,:]\\s*|(?:并且|(?<![合兼吞])并|同时|以及)(?=${ZH_SCOPE_VERBS.join('|')})`,
  'u',
);

function zhScopeClauses(statement) {
  return String(statement ?? '')
    .split(ZH_CLAUSE_SPLIT_RE)
    .map(clause => clause.trim().replace(ZH_CONNECTOR_RE, '').trim())
    .filter(Boolean);
}

/** Starts with the verb. */
function zhClauseHead(clause) {
  return stripListMarker(clause).replace(ZH_SUBJECT_RE, '').replace(ZH_ADVERB_RE, '').trim();
}

function zhOpeningScopeVerb(clause) {
  const text = zhClauseHead(clause);
  const verb = ZH_SCOPE_VERBS.find(candidate => text.startsWith(candidate));
  if (!verb || ZH_VERB_AS_NOUN_RE.test(text.slice(verb.length))) return null;
  return { verb, tier: ZH_SCOPE_VERB_TIERS.get(verb) };
}

/** Like sourceClauseTier. */
function zhSourceClauseTier(clause, heading) {
  const text = stripListMarker(clause).replace(HEADING_RE, '');
  if (heading) {
    return Math.max(0, ...ZH_SCOPE_VERBS.filter(verb => text.includes(verb)).map(verb => ZH_SCOPE_VERB_TIERS.get(verb)));
  }
  return zhOpeningScopeVerb(text)?.tier ?? Infinity;
}

/**
 * Pairs of characters, and the names in Latin letters (Kafka, K8s). The verbs and small words are cut out first, so no
 * pair reaches over them and no verb links two entries.
 */
function zhScopeObjectTokens(text) {
  const rest = normalizeFact(zhClauseHead(text))
    .replace(ZH_SCOPE_VERB_RE, ' ')
    .replace(ZH_PARTICLE_RE, ' ');
  const latin = (rest.match(/[a-z0-9][a-z0-9+#./-]*/gu) ?? [])
    .map(token => token.replace(/[./-]+$/u, ''))
    .filter(token => token.length >= 2 && /[a-z]/u.test(token) && !ATTRIBUTION_STOP_WORDS.has(token));
  const bigrams = [];
  for (const [run] of rest.matchAll(/\p{Script=Han}{2,}/gu)) {
    for (let index = 0; index + 2 <= run.length; index++) bigrams.push(run.slice(index, index + 2));
  }
  return [...latin, ...bigrams];
}

/**
 * Three shared pairs, or a name and one pair. One pair is about one word, and other work shares it all the time (计费系统
 * and 日志系统 share 系统). No exception for a short bullet as in English: its object is mostly a common noun.
 */
function zhScopeAccuses(shared) {
  const latin = shared.filter(token => !/\p{Script=Han}/u.test(token)).length;
  const bigrams = shared.length - latin;
  return bigrams >= 3 || (latin >= 1 && bigrams >= 1);
}

// As ADOPTION_CHECKS.
const ZH_ADOPTION_CHECKS = [
  { target: /被[^，。；,;]{0,12}采用|全面推广|推广至/gu, source: /采用|推广|落地/u },
  { target: /全公司|全集团|公司级|全员/gu, source: /全公司|全集团|公司级|全员|公司范围/u },
  { target: /日活|月活|\bDAU\b|\bMAU\b/giu, source: /日活|月活|\bDAU\b|\bMAU\b/iu },
  // 服务 or 用户 alone proves nothing: 微服务, 服务端 and 用户增长 stand in almost every engineer's cv.md.
  {
    target: /服务[^，。；,;]{0,10}用户/gu,
    source: /(?:(?<!微)服务|覆盖)[^，。；,;和与及]{0,10}用户|用户(?:量|规模|数)|[\d万千百亿]+(?:名|位)?用户/u,
  },
  { target: /成为[^，。；,;]{0,8}标准/gu, source: /标准|规范/u },
];

// French has spaces, so it keeps the English steps with other words. A bullet starts with a participle ("Dirigé la
// migration"), an infinitive ("Piloter …") or "J'ai piloté …". The present is as often a noun (le pilote, la porte), so it is
// a verb only before an object. Verbs keep their accents, because dirigé and dirige are two forms. Other words lose
// them, so a cv.md without accents still links. "développé", "géré" and "assuré" have no tier, like "Developed" in English.
const frParticiples = stem => [`${stem}é`, `${stem}ée`, `${stem}és`, `${stem}ées`];
const frVerbForms = stem => [...frParticiples(stem), `${stem}er`];
const FR_VERB_FORMS = [
  // Tier 1: took part.
  [1, [...frVerbForms('particip'), ...frVerbForms('contribu'), ...frVerbForms('aid'), ...frVerbForms('collabor'),
    'soutenir', 'soutenu', 'soutenue', 'soutenus', 'soutenues']],
  // Tier 2: did the work.
  [2, [...frVerbForms('implément'), 'construire', 'construit', 'construite', 'construits', 'construites',
    'concevoir', 'conçu', 'conçue', 'conçus', 'conçues']],
  // Tier 3: was responsible for it.
  [3, [...frVerbForms('dirig'), ...frVerbForms('pilot'), ...frVerbForms('men'), ...frVerbForms('port'),
    ...frVerbForms('supervis'), ...frVerbForms('fond'), ...frVerbForms('architectur'), 'conduire']],
];
// Also nouns, so a verb only before an object.
const FR_PRESENT_FORMS = [
  [1, ['participe', 'contribue', 'aide', 'collabore', 'soutient']],
  [2, ['implémente', 'conçois', 'conçoit']],
  [3, ['dirige', 'pilote', 'mène', 'porte', 'supervise', 'fonde', 'conduit']],
];
const FR_VERB_TIERS = new Map(FR_VERB_FORMS.flatMap(([tier, forms]) => forms.map(form => [form, tier])));
const FR_PRESENT_TIERS = new Map(FR_PRESENT_FORMS.flatMap(([tier, forms]) => forms.map(form => [form, tier])));

// "mené à bien" is the person's work, "mené à 40 % de hausse" a result, and "porté par l'équipe" the work of others.
const FR_CAUSAL_VERB_RE = /^(?:mené|menée|menés|menées|mener|mène|porté|portée|portés|portées|porter|porte|conduit|conduire)$/u;
const FR_PASSIVE_RE = /^(?:par|vers)(?![\p{L}])/u;
const FR_CAUSAL_RE = /^(?:à|au|aux|sur)(?![\p{L}])/u;
const FR_CARRIED_OUT_RE = /^à\s+bien(?![\p{L}])/u;
const FR_OBJECT_OPENER_RE = /^(?:(?:le|la|les|un|une|des|du|mon|ma|mes|notre|nos|ce|cet|cette|ces)(?![\p{L}])|l'|d'|\d)/u;
// Without "du", "des" and "d'", which follow a noun as well ("Pilote du projet de migration").
const FR_PRESENT_OBJECT_RE = /^(?:(?:le|la|les|un|une|mon|ma|mes|notre|nos|ce|cet|cette|ces)(?![\p{L}])|l'|\d)/u;
const FR_PARTICIPATION_OBJECT_RE = /^(?:à|au|aux)(?![\p{L}])/u;

// "livré seul", "développé en autonomie": alone, so it claims the responsibility.
const FR_SOLO_VERB = '(?:livr[ée]|d[ée]velopp[ée]|r[ée]alis[ée]|con[çc]u|construit|cr[ée][ée]|d[ée]ploy[ée]|cod[ée]|[ée]crit|impl[ée]ment[ée]|automatis[ée]|int[ée]gr[ée]|refondu|mis\\s+en\\s+(?:place|œuvre|oeuvre))(?:e|s|es)?';
const FR_SCOPE_PHRASES = [
  [new RegExp(`^${FR_SOLO_VERB}\\s+(?:enti[eè]rement\\s+)?(?:seule?s?|en\\s+(?:totale\\s+)?autonomie|de\\s+bout\\s+en\\s+bout)(?![\\p{L}])`, 'u'), 3],
  [/^(?:pris(?:e|es)?|prendre)\s+en\s+charge(?![\p{L}])(?!\s+par(?![\p{L}]))/u, 3],
  [/^(?:mis(?:e|es)?|mettre)\s+en\s+(?:place|œuvre|oeuvre)(?![\p{L}])(?!\s+par(?![\p{L}]))/u, 2],
];
// "J'ai été responsable de la facturation". Read before the subject goes: "Responsable de la facturation" alone is a title.
const FR_RESPONSIBLE_RE = /^(?:j'(?:ai\s+été|étais)|nous\s+(?:avons\s+été|étions)|je\s+(?:suis|étais))\s+(?:le\s+|la\s+)?(?:seule?\s+)?responsable\s+(?:(?:de|du|des)(?![\p{L}])|d')/u;
// How a source says that somebody took part.
const FR_SCOPE_PHRASE_TIERS = [
  [/^(?:travaillé|travailler)\s+sur(?![\p{L}])/u, 1],
  [/^(?:fait|faisais)\s+partie\s+(?:de|du|des)(?![\p{L}])/u, 1],
  [/^membre\s+(?:de|du|des)(?![\p{L}])/u, 1],
];
// In a heading each of these proves a claim of responsibility.
const FR_TITLE_NOUNS = new Set([
  'responsable', 'directeur', 'directrice', 'chef', 'lead', 'architecte', 'fondateur', 'fondatrice', 'pilote', 'manager',
]);

// "J'ai piloté", "Nous avons mené"
const FR_SUBJECT_RE = /^(?:j'(?:ai|avais)\s+|je\s+|nous\s+avons\s+|nous\s+|on\s+a\s+)/u;
const FR_ADVERB_RE = /^(?:(?:également|aussi|ensuite|notamment|principalement|activement|entièrement|totalement|pleinement|personnellement|directement|successivement|concrètement|réellement|efficacement|ainsi|puis|et)\s+)+/u;
// These start a new clause only when a verb follows: in "Aidé à la migration et au déploiement du système" the second
// half belongs to "Aidé", and alone it would prove a claim that the source does not make.
const FR_COORDINATOR_RE = /(\s+(?:et|puis|tandis\s+que|pendant\s+que|avant\s+de|après\s+avoir|apres\s+avoir|ainsi\s+que)\s+)/iu;

/** A new verb, not another object. */
function frOpensPredicate(text) {
  // “j’ai” and "j'ai" are the same.
  const rest = String(text ?? '').replace(/[‘’]/gu, "'").replace(FR_ADVERB_RE, '').trim();
  if (FR_SUBJECT_RE.test(rest)) return true;
  // "mis en place" and "pris en charge" are verbs too.
  if (FR_SCOPE_PHRASES.some(([phrase]) => phrase.test(rest))
    || FR_SCOPE_PHRASE_TIERS.some(([phrase]) => phrase.test(rest))) return true;
  const first = rest.split(/\s+/u)[0] ?? '';
  // Also the infinitives without -er ("écrire") and the participles without -é ("écrit", "mis").
  return FR_VERB_TIERS.has(first) || FR_PRESENT_TIERS.has(first) || /(?:er|é|ée|és|ées)$/u.test(first)
    || FR_DRIFT_INFINITIVES.has(frFold(first)) || FR_DRIFT_PARTICIPLES.has(frFold(first));
}

function frScopeClauses(statement) {
  const clauses = [];
  for (const piece of String(statement ?? '').split(/\s*[,;:]\s*/u)) {
    const parts = piece.split(FR_COORDINATOR_RE);
    let current = parts[0] ?? '';
    for (let i = 1; i < parts.length; i += 2) {
      const next = parts[i + 1] ?? '';
      if (frOpensPredicate(next)) {
        clauses.push(current);
        current = next;
      } else {
        current += parts[i] + next;
      }
    }
    clauses.push(current);
  }
  return clauses.map(clause => clause.trim()).filter(Boolean);
}

/** Without the list sign and the quotes, with its capitals. */
function frCasedClause(clause) {
  return stripListMarker(clause).replace(HEADING_RE, '')
    .replace(/[‘’]/gu, "'").replace(/^["«»“”\s]+/u, '').trim();
}

function frLowerClause(clause) {
  return frCasedClause(clause).toLowerCase();
}

/** Starts with the verb. */
function frClauseHead(clause) {
  return frLowerClause(clause).replace(FR_SUBJECT_RE, '').replace(FR_ADVERB_RE, '').trim();
}

/** null when it opens with no verb, or with one that is a noun there. */
function frOpeningScopeVerb(clause) {
  const lowered = frLowerClause(clause);
  const head = lowered.replace(FR_SUBJECT_RE, '').replace(FR_ADVERB_RE, '').trim();
  const responsible = lowered.match(FR_RESPONSIBLE_RE);
  if (responsible) return { verb: responsible[0], tier: 3 };
  for (const [pattern, tier] of FR_SCOPE_PHRASES) {
    const match = head.match(pattern);
    if (match) return { verb: match[0], tier };
  }
  const word = head.match(/^[\p{L}-]+/u)?.[0];
  if (!word) return null;
  const rest = head.slice(word.length).trimStart();
  let tier = FR_VERB_TIERS.get(word);
  if (!tier) {
    tier = FR_PRESENT_TIERS.get(word);
    if (!tier) return null;
    // After "je" the word is a verb, so "des" starts its object ("Je dirige des migrations"). Alone it may be a noun.
    const objectRe = FR_SUBJECT_RE.test(lowered) ? FR_OBJECT_OPENER_RE : FR_PRESENT_OBJECT_RE;
    if (!objectRe.test(rest) && !(tier === 1 && FR_PARTICIPATION_OBJECT_RE.test(rest))) return null;
  }
  if (FR_PASSIVE_RE.test(rest)) return null;
  if (FR_CAUSAL_VERB_RE.test(word) && FR_CAUSAL_RE.test(rest) && !FR_CARRIED_OUT_RE.test(rest)) return null;
  return { verb: word, tier };
}

/** Like sourceClauseTier. In a heading a word like "responsable" counts too. */
function frSourceClauseTier(clause, heading) {
  if (heading) {
    const words = frLowerClause(clause).match(/[\p{L}]+/gu) ?? [];
    return Math.max(0, ...words.map(word => (FR_TITLE_NOUNS.has(word) ? 3
      : FR_VERB_TIERS.get(word) ?? FR_PRESENT_TIERS.get(word) ?? 0)));
  }
  const head = frClauseHead(clause);
  for (const [pattern, tier] of FR_SCOPE_PHRASE_TIERS) {
    if (pattern.test(head)) return tier;
  }
  return frOpeningScopeVerb(clause)?.tier ?? Infinity;
}

/** Without accents: "système" and "systeme" are one word. */
function frFold(text) {
  return String(text ?? '').toLowerCase().replace(/[‘’]/gu, "'")
    .replace(/œ/gu, 'oe').replace(/æ/gu, 'ae').normalize('NFD').replace(/\p{M}+/gu, '');
}

// A shared "pour" or "dans" must not link two entries.
const FR_STOP_WORDS = new Set([
  'les', 'des', 'une', 'aux', 'est', 'sont', 'ont', 'qui', 'que', 'dont', 'par', 'pour', 'dans', 'avec', 'sans',
  'sous', 'sur', 'vers', 'chez', 'entre', 'depuis', 'pendant', 'avant', 'apres', 'lors', 'afin', 'selon', 'via',
  'mais', 'donc', 'car', 'ainsi', 'aussi', 'comme', 'tout', 'tous', 'toute', 'toutes', 'plus', 'moins', 'tres',
  'cette', 'ces', 'ses', 'son', 'leur', 'leurs', 'mon', 'mes', 'notre', 'nos', 'votre', 'vos', 'nous', 'vous',
  'elle', 'ils', 'elles', 'cet', 'ete', 'etre', 'avoir', 'ai', 'avons', 'avait', 'avais', 'etais',
  'egalement', 'ensuite', 'notamment', 'puis', 'responsable', 'seul', 'seule', 'seuls', 'seules', 'autonomie',
]);
const FR_VERB_TOKENS = new Set([...FR_VERB_TIERS.keys(), ...FR_PRESENT_TIERS.keys()].map(frFold));

/** Without accents, the "s" or "x" of a plural, verbs and small words, so none of these links two entries. */
function frScopeObjectTokens(text) {
  // "mise en place" goes as a whole.
  const head = frClauseHead(text);
  const verb = frOpeningScopeVerb(text)?.verb;
  // Before and after the "s" goes: "depuis" would become "depui" and link two entries.
  const isNoise = token => FR_STOP_WORDS.has(token) || FR_VERB_TOKENS.has(token);
  return frFold(verb && head.startsWith(verb) ? head.slice(verb.length) : head)
    .split(/[^\p{L}\p{N}+#./-]+/u)
    .map(token => token.replace(/[./-]+$/u, ''))
    .filter(token => !isNoise(token))
    .map(token => (token.length >= 5 && /[sx]$/u.test(token) ? token.slice(0, -1) : token))
    .filter(token => token.length >= 3 && /\p{L}/u.test(token) && !isNoise(token));
}

// As ADOPTION_CHECKS. \b knows only English letters, so the edge of a word is written out.
const FR_B = '(?<![\\p{L}\\p{N}])';
const FR_ORG = "(?:entreprise|organisation|soci[eé]t[eé]|groupe|bo[iî]te)";
const FR_ART = "(?:l['’]\\s*|la\\s+)";
// Loose on purpose: it can only clear a claim.
const FR_REACH_EVIDENCE = new RegExp(
  `${FR_B}(?:toute\\s+${FR_ART}${FR_ORG}|l['’]\\s*ensemble\\s+de\\s+${FR_ART}${FR_ORG}|[àa]\\s+l['’]\\s*[ée]chelle|${FR_ORG}\\s+enti[eè]re|` +
  `(?:company|org(?:ani[sz]ation)?)[-\\s]?wide|transvers\\p{L}*|tous\\s+les\\s+(?:services|d[ée]partements|[ée]quipes|pays|sites))`, 'iu',
);
// "déployé dans le cloud" is a place, so only a client, several places or all of them count.
const FR_DEPLOY_REACH = "(?:chez|aupr[eè]s\\s+de|dans\\s+(?:toutes|toute|tous|tout|l['’]\\s*ensemble|plusieurs|\\d+|les\\s+(?:[\\p{L}-]+\\s+){0,2}(?:[ée]quipes|services|filiales|pays|sites|[ée]tablissements|agences)))";
const FR_USAGE_EVIDENCE = new RegExp(
  `${FR_B}adopt|${FR_B}(?:(?:utilis|d[ée]ploy)[ée](?:e|s|es)?|repris(?:e|es)?)\\s+(?:par(?!\\p{L})|chez(?!\\p{L})|aupr[eè]s(?!\\p{L}))`, 'iu',
);
const FR_ADOPTION_CHECKS = [
  {
    target: new RegExp(`${FR_B}utilis[ée](?:e|s|es)?\\s+(?:quotidiennement|tous\\s+les\\s+jours|chaque\\s+jour|au\\s+quotidien)`, 'giu'),
    source: new RegExp(`${FR_B}(?:quotidien|journalier|tous\\s+les\\s+jours|chaque\\s+jour)`, 'iu'),
  },
  {
    target: new RegExp(
      `${FR_B}(?:(?:dans|par|[àa]\\s+travers|au\\s+sein\\s+de)\\s+(?:toute\\s+${FR_ART}|l['’]\\s*ensemble\\s+de\\s+${FR_ART})|` +
      `[àa]\\s+l['’]\\s*[ée]chelle\\s+de\\s+(?:toute\\s+)?${FR_ART})${FR_ORG}`, 'giu',
    ),
    source: FR_REACH_EVIDENCE,
  },
  { target: new RegExp(`${FR_B}adopt[ée](?:e|s|es)?\\s+par(?!\\p{L})`, 'giu'), source: new RegExp(`${FR_B}adopt`, 'iu') },
  { target: new RegExp(`${FR_B}utilis[ée](?:e|s|es)?\\s+par(?!\\p{L})`, 'giu'), source: FR_USAGE_EVIDENCE },
  { target: new RegExp(`${FR_B}repris(?:e|es)?\\s+par(?!\\p{L})`, 'giu'), source: FR_USAGE_EVIDENCE },
  {
    target: new RegExp(`${FR_B}d[ée]ploy[ée](?:e|s|es)?\\s+${FR_DEPLOY_REACH}`, 'giu'),
    source: new RegExp(`${FR_B}adopt|${FR_B}d[ée]ploy[ée](?:e|s|es)?\\s+${FR_DEPLOY_REACH}|${FR_B}d[ée]ploiement\\s+${FR_DEPLOY_REACH}`, 'iu'),
  },
  {
    target: new RegExp(`${FR_B}(?:devenu(?:e|s|es)?\\s+(?:le\\s+|la\\s+|un\\s+|une\\s+)?(?:standard|norme)|standard\\s+(?:dans|au\\s+sein\\s+de|chez|pour\\s+toute))`, 'giu'),
    source: new RegExp(`${FR_B}(?:standard|norme|normalis|uniformis)`, 'iu'),
  },
];

// The same check as bulletDriftClaims, for French: "l'outil" is two words, and the keys of a word are what each common
// ending leaves, so "piloté", "piloter" and "pilotage" share "pilot". Too short a stem only clears a verb, the safe side.
// An irregular participle becomes its infinitive first ("mis" is "mettre").
const FR_DRIFT_FUNCTION_WORDS = new Set([
  'le', 'la', 'les', 'l', 'un', 'une', 'des', 'du', 'de', 'd', 'au', 'aux', 'a', 'en', 'dans', 'sur', 'sous', 'par',
  'pour', 'avec', 'sans', 'chez', 'vers', 'entre', 'contre', 'depuis', 'pendant', 'avant', 'apres', 'lors', 'selon',
  'via', 'afin', 'et', 'ou', 'ni', 'mais', 'donc', 'car', 'que', 'qu', 'qui', 'quoi', 'dont', 'ce', 'cet', 'cette',
  'ces', 'se', 's', 'sa', 'son', 'ses', 'leur', 'leurs', 'mon', 'ma', 'mes', 'notre', 'nos', 'votre', 'vos', 'ne',
  'n', 'pas', 'plus', 'moins', 'tres', 'tout', 'tous', 'toute', 'toutes', 'y', 'il', 'elle', 'ils', 'elles', 'on',
  'je', 'j', 'tu', 'nous', 'vous', 'me', 'm', 'te', 't', 'lui', 'eux', 'est', 'sont', 'etait', 'etaient', 'ete',
  'etre', 'ai', 'as', 'avons', 'avez', 'ont', 'avait', 'avaient', 'eu', 'avoir', 'comme', 'ainsi', 'aussi',
  'egalement', 'ensuite', 'puis', 'encore', 'deja', 'meme', 'autre', 'autres', 'chaque', 'plusieurs', 'quelques',
  'ceux', 'celui', 'celle', 'celles', 'lorsque', 'quand', 'si',
]);
const FR_DRIFT_IRREGULAR = new Map(Object.entries({
  mis: 'mettre', mise: 'mettre', mises: 'mettre', pris: 'prendre', prise: 'prendre', prises: 'prendre',
  fait: 'faire', faite: 'faire', faits: 'faire', faites: 'faire', conduit: 'conduire', conduite: 'conduire',
  construit: 'construire', construite: 'construire', construits: 'construire', construites: 'construire',
  concu: 'concevoir', concue: 'concevoir', concus: 'concevoir', concues: 'concevoir', conception: 'concevoir',
  ecrit: 'ecrire', ecrite: 'ecrire', ecrits: 'ecrire', ecrites: 'ecrire',
  soutenu: 'soutenir', soutenue: 'soutenir', soutenus: 'soutenir', soutenues: 'soutenir',
  obtenu: 'obtenir', obtenue: 'obtenir', obtenus: 'obtenir', devenu: 'devenir', devenue: 'devenir',
  permis: 'permettre', reduit: 'reduire', reduite: 'reduire', produit: 'produire', produite: 'produire',
  introduit: 'introduire', introduite: 'introduire', resolu: 'resoudre', resolue: 'resoudre',
  compris: 'comprendre', comprise: 'comprendre', appris: 'apprendre', repris: 'reprendre', reprise: 'reprendre',
  entrepris: 'entreprendre', entreprise: 'entreprendre', mene: 'mener', menee: 'mener',
}));
const FR_DRIFT_SUFFIXES = [
  'issements', 'issement', 'ations', 'ation', 'ements', 'ement', 'ages', 'age', 'eurs', 'eur', 'euses', 'euse',
  'ions', 'ion', 'ees', 'ee', 'es', 'er', 're', 'ez', 'ons', 'ent', 'ant', 'ais', 'ait', 'e', 's', 'x', 'u', 'i', 't',
];

const FR_DRIFT_KEY_CACHE = new Map();
function frDriftKeys(raw) {
  // An entry in allow_facts comes as the person typed it.
  const word = frFold(raw);
  const cached = FR_DRIFT_KEY_CACHE.get(word);
  if (cached) return cached;
  const keys = new Set();
  for (const form of [word, FR_DRIFT_IRREGULAR.get(word)].filter(Boolean)) {
    keys.add(form);
    for (const suffix of FR_DRIFT_SUFFIXES) {
      if (form.endsWith(suffix) && form.length - suffix.length >= 3) keys.add(form.slice(0, -suffix.length));
    }
  }
  FR_DRIFT_KEY_CACHE.set(word, keys);
  return keys;
}

function frDriftWords(text) {
  return (frFold(text).replace(/'/gu, ' ').match(/[\p{L}\p{N}][\p{L}\p{N}+#.-]*/gu) ?? [])
    .map(word => word.replace(/[.-]+$/u, ''))
    .filter(Boolean);
}

// Participles without -é. The table above also holds nouns ("conception", "entreprise").
const FR_DRIFT_PARTICIPLES = new Set([
  'mis', 'pris', 'fait', 'conduit', 'construit', 'concu', 'concus', 'ecrit', 'soutenu', 'soutenus', 'obtenu', 'obtenus',
  'devenu', 'devenus', 'permis', 'reduit', 'produit', 'introduit', 'resolu', 'resolus', 'compris', 'appris', 'repris',
  'entrepris',
]);
// qualité, sécurité and société are nouns.
const FR_DRIFT_NOUN_ENDING_RE = /(?:ité|été|eté)s?$/u;
// The infinitives without -er.
const FR_DRIFT_INFINITIVES = new Set(FR_DRIFT_IRREGULAR.values());
// "Marché du paiement" is a noun: a verb goes on with "en", "avec", "pour" or "sur".
const FR_DRIFT_COMPLEMENT_OPENERS = new Set(['de', 'du', 'des', 'd']);

// Without "du", "des" and "d'", which follow a noun as well ("Gestion du projet").
const FR_DRIFT_OBJECT_OPENERS = new Set([
  'le', 'la', 'les', 'l', 'un', 'une', 'mon', 'ma', 'mes', 'notre', 'nos', 'ce', 'cet', 'cette', 'ces',
]);
const FR_DRIFT_SUBJECTS = new Set(['j', 'je', 'nous']);
const FR_DRIFT_AUXILIARIES = new Set(['ai', 'avons', 'avais', 'avions']);
// "Activement piloté …". Nouns end in -ment too ("Développement"), so it must be a known adverb or stand before a verb or
// a subject.
const FR_DRIFT_ADVERB_RE = /^\p{L}+ment$/u;
const FR_DRIFT_KNOWN_ADVERBS = new Set([
  'egalement', 'notamment', 'principalement', 'activement', 'entierement', 'totalement', 'pleinement',
  'personnellement', 'directement', 'successivement', 'concretement', 'reellement', 'efficacement',
]);
// "par étapes", "par exemple": how it was done, not who did it.
const FR_DRIFT_MANNER_PHRASES = new Set([
  'etapes', 'etape', 'iterations', 'iteration', 'phases', 'phase', 'lots', 'lot', 'increments', 'increment',
  'paliers', 'palier', 'vagues', 'vague', 'sprints', 'sprint', 'cycles', 'cycle', 'ailleurs', 'exemple', 'defaut',
  'la suite',
]);
const FR_DRIFT_LINK_NEUTRAL =new Set(['utilisant', 'suivant', 'concernant', 'excluant']);

/**
 * As predicateWords. The first word blocks when it reads as a verb, and only warns when it can be a noun ("Gestion de la
 * facturation", "Marché du paiement"). A later clause counts only with a participle or an infinitive, and blocks only
 * before an object. "Dirigée par le prestataire" is the work of others.
 * Nouns end in -é too: "-é" is a verb unless "de" or "du" follows, "-ée" and "-és" ("données") only before an object or
 * after a subject. The word is read with its accents, because "pilote" and "piloté" are two forms.
 *
 * @returns {{word: string, certain: boolean}[]}
 */
function frPredicateWords(statement) {
  const words = [];
  const isRegular = raw => /(?:é|ée|és|ées)$/u.test(raw);
  const isIrregular = raw => FR_DRIFT_PARTICIPLES.has(frFold(raw));
  // Nouns with the same ending included, which is enough before "par".
  const isAnyParticiple = raw => isRegular(raw) || isIrregular(raw);
  // "premier" and "dossier" end in -er too.
  const isInfinitive = raw => (/er$/u.test(raw) && raw.length > 4) || FR_DRIFT_INFINITIVES.has(frFold(raw));
  const opensObject = word => FR_DRIFT_OBJECT_OPENERS.has(frFold(word ?? '')) || /^\d/u.test(word ?? '');
  // "par le prestataire" names who did it. So does a capital ("par Cycle Conseil"), which is read before the text is
  // made small.
  const isMannerPhrase = (following, cased) => !/^\p{Lu}/u.test(cased?.[0] ?? '')
    && (FR_DRIFT_MANNER_PHRASES.has(following.slice(0, 2).map(frFold).join(' '))
      || FR_DRIFT_MANNER_PHRASES.has(frFold(following[0] ?? '')));
  const text = stripListMarker(statement);
  const label = text.match(/^([^,;:.!?]{1,60}):\s+(?=\S)/u);
  if (label) {
    const [first, afterFirst] = frLowerClause(label[1]).replace(/'/gu, ' ').match(/[\p{L}]+/gu) ?? [];
    // "Marché du paiement mobile" or "Développé des outils": not certain, so it warns.
    if (first && (isIrregular(first) || (isRegular(first) && !FR_DRIFT_NOUN_ENDING_RE.test(first)))) {
      const complement = FR_DRIFT_COMPLEMENT_OPENERS.has(frFold(afterFirst ?? ''));
      words.push({ word: frFold(first), certain: !complement });
    }
  }
  frScopeClauses(label ? text.slice(label[0].length) : text).forEach((clause, index) => {
    const tokens = text => text.replace(/'/gu, ' ').match(/[\p{L}\p{N}][\p{L}\p{N}+#.-]*/gu) ?? [];
    let raw = tokens(frLowerClause(clause));
    // The same words with their capitals. When the two do not line up, no capital counts.
    const cased = tokens(frCasedClause(clause));
    const aligned = cased.length === raw.length;
    const total = raw.length;
    let hadSubject = false;
    while (raw.length) {
      const subject = FR_DRIFT_SUBJECTS.has(frFold(raw[0]));
      const adverb = FR_DRIFT_ADVERB_RE.test(raw[0]) && (FR_DRIFT_KNOWN_ADVERBS.has(frFold(raw[0]))
        || (raw[1] !== undefined && (isAnyParticiple(raw[1]) || isInfinitive(raw[1]) || FR_DRIFT_SUBJECTS.has(frFold(raw[1])))));
      if (!subject && !adverb) break;
      raw = raw.slice(1);
      if (subject) {
        hadSubject = true;
        if (raw.length && FR_DRIFT_AUXILIARIES.has(frFold(raw[0]))) raw = raw.slice(1);
      }
    }
    const [first, next] = raw;
    if (!first) return;
    const folded = frFold(first);
    if (FR_DRIFT_FUNCTION_WORDS.has(folded) || !/\p{L}/u.test(first)) return;
    // "Dirigée par le prestataire" is not the person's work. "Développé par étapes un service" is.
    if (isAnyParticiple(first) && frFold(next ?? '') === 'par'
      && !isMannerPhrase(raw.slice(2), aligned ? cased.slice(total - raw.length + 2) : undefined)) return;
    const takesObject = opensObject(next);
    if (index === 0) {
      let certain = takesObject || (hadSubject && isAnyParticiple(first)) || isIrregular(first);
      if (!certain && isRegular(first) && !FR_DRIFT_NOUN_ENDING_RE.test(first)) {
        certain = /é$/u.test(first) && !FR_DRIFT_COMPLEMENT_OPENERS.has(frFold(next ?? ''));
      }
      words.push({ word: folded, certain });
    } else if (isAnyParticiple(first) || (isInfinitive(first) && takesObject)) {
      // "et sécurité des données" is a noun, "et audité le service" a clause.
      if (FR_DRIFT_NOUN_ENDING_RE.test(first) && !takesObject) return;
      words.push({ word: folded, certain: takesObject });
    }
  });
  return words;
}

const DRIFT_FR = {
  // "utilisé l'outil" needs its "l", which the keys of a source never hold.
  swapFunctionWords: true,
  words: frDriftWords,
  isFunctionWord: word => FR_DRIFT_FUNCTION_WORDS.has(word),
  keys: frDriftKeys,
  predicates: frPredicateWords,
  linkNeutral: FR_DRIFT_LINK_NEUTRAL,
};
const DRIFT_LANGUAGES = { en: DRIFT_EN, fr: DRIFT_FR };

// A language that is not here is not checked, and verifyFacts says so.
const SCOPE_PROFILES = {
  en: {
    statements: factStatements,
    clauses: scopeClauses,
    openingVerb: openingScopeVerb,
    sourceTier: sourceClauseTier,
    tokens: scopeObjectTokens,
    accuses: (shared, tokens) => shared.length >= Math.min(2, tokens.length),
    adoptionChecks: ADOPTION_CHECKS,
  },
  zh: {
    statements: zhFactStatements,
    clauses: zhScopeClauses,
    openingVerb: zhOpeningScopeVerb,
    sourceTier: zhSourceClauseTier,
    tokens: zhScopeObjectTokens,
    accuses: zhScopeAccuses,
    adoptionChecks: ZH_ADOPTION_CHECKS,
  },
  fr: {
    statements: factStatements,
    clauses: frScopeClauses,
    openingVerb: frOpeningScopeVerb,
    sourceTier: frSourceClauseTier,
    tokens: frScopeObjectTokens,
    accuses: (shared, tokens) => shared.length >= Math.min(2, tokens.length),
    adoptionChecks: FR_ADOPTION_CHECKS,
  },
};

/**
 * "50 million" becomes "50m", the form that claims are compared in. A word that is no magnitude stays.
 *
 * @param {string} raw
 * @returns {string}
 */
function compactMagnitude(raw) {
  return raw.replace(/\s+([A-Za-z]+)$/, (whole, word) => {
    const suffix = SPELLED_MAGNITUDES.get(word.toLowerCase());
    return suffix === undefined ? whole : suffix;
  });
}

// "拥有8年经验", "30人团队", "日均调用500万次": Chinese has no space between the number and its measure word. The key is the
// number with that word ("8年", "30人", where 人, 名 and 位 are one). With 万 or 亿 it is the number alone, because a CV moves
// the word freely ("调用300万次", "调用量达300万"). Not read: a year ("2021年"), a rank ("第3名"), a range in any spelling
// ("3-5年") and a number inside a Latin name ("GPT-4").
const ZH_MEASURES = `年(?![级代度])|个月|人(?![${CJK_COUNTER_EXCLUSIONS.人}])|名(?![${CJK_COUNTER_EXCLUSIONS.名}])|位(?!数)|个|次(?![方元])|倍|家|项(?!目)`;
const ZH_COUNT_RE = new RegExp(
  String.raw`(?<![A-Za-z0-9.,_/#+\-–—－~～第])(?<![\d一二两三四五六七八九十]\s?[至到]\s?)(\d[\d,]*(?:\.\d+)?)\s*[+多余]?\s*(?:(百万|千万|万|亿)\s*[+多余]?\s*)?(${ZH_MEASURES})?`,
  'gu',
);
// "五年", "十余人", "两倍". Without 一, like "one" in English, and without 个 and 次, which follow a number in common words
// ("二次开发").
const ZH_NUMERAL_RE = new RegExp(
  String.raw`(?<![第数几十百千万亿零〇一二两三四五六七八九\d.])([二两三四五六七八九]?十[一二三四五六七八九]?|[二两三四五六七八九])(?=\s*[多余]?\s*(?:年(?![级代度])|个月|人(?![${CJK_COUNTER_EXCLUSIONS.人}])|名(?![${CJK_COUNTER_EXCLUSIONS.名}])|倍))`,
  'gu',
);
const ZH_NUMERAL_DIGITS = '一二三四五六七八九';

function zhNumeralValue(raw) {
  const digit = c => (c === '两' ? 2 : ZH_NUMERAL_DIGITS.indexOf(c) + 1);
  const ten = raw.indexOf('十');
  if (ten === -1) return digit(raw);
  return (ten === 1 ? digit(raw[0]) : 1) * 10 + (ten < raw.length - 1 ? digit(raw[ten + 1]) : 0);
}

// A plan: "未来3年", or "前3个月" in a clause that looks forward ("入职后前3个月将梳理现有系统").
const ZH_FORWARD_LEAD_RE = /(?:未来|未來|今后|今後|接下来的?|接下來的?)\s*$/u;
const ZH_HORIZON_LEAD_RE = /[前头頭]\s*$/u;
const ZH_FORWARD_MARKER_RE = /将|將|计划|計劃|打算|希望|准备|準備|入职后|入職後/u;

function isZhPlanHorizon(text, index) {
  const lead = text.slice(Math.max(0, index - 6), index);
  if (ZH_FORWARD_LEAD_RE.test(lead)) return true;
  if (!ZH_HORIZON_LEAD_RE.test(lead)) return false;
  const start = Math.max(...['。', '；', '！', '？', '\n'].map(stop => text.lastIndexOf(stop, index - 1))) + 1;
  const stop = text.slice(index).search(/[。；！？\n]/);
  return ZH_FORWARD_MARKER_RE.test(text.slice(start, stop === -1 ? text.length : index + stop));
}

const ZH_TRAD_TO_SIMP = new Map([
  ['個', '个'], ['項', '项'], ['萬', '万'], ['億', '亿'],
  ['餘', '余'], ['兩', '两'], ['幾', '几'], ['級', '级'],
]);
const ZH_TRAD_TO_SIMP_RE = /[個項萬億餘兩幾級]/gu;

/**
 * @param {string} clean - text with markup already stripped
 * @returns {string[]}
 */
function zhCountClaims(clean, { keepPlanHorizons = false, zhOwned = hanOwnedByZh(clean) } = {}) {
  const hasKana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(clean);
  if (!zhOwned && !hasKana) return [];
  const claims = [];
  const normalized = clean.replace(ZH_TRAD_TO_SIMP_RE, ch => ZH_TRAD_TO_SIMP.get(ch));
  const text = normalized.replace(ZH_NUMERAL_RE, numeral => String(zhNumeralValue(numeral)));
  for (const match of text.matchAll(ZH_COUNT_RE)) {
    const [, rawNumber, magnitude, measure] = match;
    if (!magnitude && !measure) continue;
    // In Japanese the lexicon reads the other measure words, so only what it lacks is read here.
    if (!zhOwned && !magnitude && measure !== '倍') continue;
    const number = rawNumber.replace(/,/g, '');
    if (measure === '年' && !magnitude && YEAR_LIKE.test(number)) continue;
    if (!keepPlanHorizons && !magnitude && (measure === '年' || measure === '个月') && isZhPlanHorizon(text, match.index)) continue;
    const unit = magnitude ? '' : /^[人名位]$/.test(measure) ? '人' : measure;
    claims.push(`${number}${magnitude ?? ''}${unit}`);
  }
  return claims;
}

/**
 * Two steps: the foreign word to its English noun, and that to the noun it shares with others ("personnel" is "staff").
 *
 * @param {string} noun lowercased surface form as it appeared
 * @returns {string}
 */
function canonicalNoun(noun) {
  const base = FOREIGN_NOUNS.get(noun) ?? noun;
  return NOUN_SYNONYMS.get(base) ?? base;
}

// A number with no unit is a claim when it is large ("30M ARR") or an end of a change ("from 30 to 60", "40 → 400").
// Any same number in the sources proves it, because there is nothing else to compare.
const BARE_NUMBER = String.raw`(?<![\p{L}\p{N}.,])\d[\d,.]*`;
const BARE_MAGNITUDE = String.raw`(?:\s?(?:${SPELLED_MAGNITUDE_ALT})\b|[kKmMbB](?![\p{L}\p{N}]))`;
const NUMBER_TOKEN_RE = new RegExp(String.raw`${BARE_NUMBER}(${BARE_MAGNITUDE})?`, 'giu');
const RANGE_END = String.raw`${BARE_NUMBER}${BARE_MAGNITUDE}?`;
// Only with "from": "3 to 5 years" is as often written "3-5 years", and the two must not differ. An arrow is always a
// change. The unit can follow either number ("from 20 engineers to 40"), so the words between them are caught too.
const RANGE_GAP = String.raw`(?:\s*%|\s*[\p{L}][\p{L}\p{M}'’/-]*(?:\s+[\p{L}][\p{L}\p{M}'’/-]*){0,3}?)`;
const RANGE_RE = new RegExp(
  String.raw`\bfrom\s+(${RANGE_END})(${RANGE_GAP})?\s+to\s+(${RANGE_END})|(${RANGE_END})(${RANGE_GAP})?\s*(?:→|->|⟶|➔|➜|=>)\s*(${RANGE_END})`,
  'dgiu',
);

/** "30M" is "30m", "1,200." is "1200". */
function bareNumberKey(raw) {
  return normalizeClaim(compactMagnitude(raw.replace(/[.,]+$/, '')));
}

/** What the number patterns read. */
function metricText(text) {
  // "10-year" becomes "10 years" for known nouns only, so the name of a product stays as it is.
  return spellNumbers(stripMarkup(text, { keepLineBreaks: true })).replace(
    /(?<![\p{L}\p{N}-])(\d[\d,.]*)[-‑–]([\p{L}]+)(?![\p{L}])/gu,
    (whole, number, rawNoun) => {
      const noun = rawNoun.toLowerCase();
      const plural = METRIC_NOUNS.includes(noun) ? noun : METRIC_NOUNS.includes(`${noun}s`) ? `${noun}s` : null;
      return plural ? `${number} ${plural}` : whole;
    },
  );
}

/** With the place where each one starts. */
function unitClaims(clean, { keepPlanHorizons, zhOwned }) {
  const found = [];
  for (const pattern of SIMPLE_CLAIM_PATTERNS) {
    for (const match of clean.matchAll(pattern)) {
      // A number about the company the letter goes to, as in countMatches.
      if (isEmployerSubjectFigure(clean, match)) continue;
      found.push({ index: match.index, claim: canonicalMetric(match[0]) });
    }
  }
  for (const match of countMatches(clean, { keepPlanHorizons, zhOwned })) {
    // Groups 1 and 2 are for languages with spaces, 3 and 4 for those without.
    const number = match[1] ?? match[3];
    const canonical = canonicalNoun((match[2] ?? match[4]).toLowerCase());
    // "2024年" is a year. Only for years: "2019 users" is a count.
    if (match[3] !== undefined && canonical === 'years' && YEAR_LIKE.test(number.replace(/[,.]/g, ''))) continue;
    found.push({ index: match.index, claim: normalizeClaim(`${compactMagnitude(number)} ${canonical}`) });
  }
  return found;
}

/**
 * Large numbers and ends of a range that no pattern with a unit has read. An end takes the unit of the other one: "from 30
 * to 60%" claims 30% too, and "40 → 400 deals" claims 40 deals.
 */
function bareClaims(clean, options) {
  const spans = [];
  for (const pattern of SIMPLE_CLAIM_PATTERNS) {
    for (const match of clean.matchAll(pattern)) spans.push([match.index, match.index + match[0].length]);
  }
  for (const match of clean.matchAll(COUNT_CLAIM_RE)) spans.push([match.index, match.index + match[0].length]);
  const covered = (index) => spans.some(([from, to]) => index >= from && index < to);
  const assertsNothing = (index) => NEGATION_LEAD_RE.test(clean.slice(Math.max(0, index - 40), index))
    || isEmployerSubjectFigure(clean, { index });
  const claims = new Set();
  const addBare = (raw, index) => {
    const key = bareNumberKey(raw);
    if (!YEAR_LIKE.test(key) && !assertsNothing(index)) claims.add(key);
  };
  // The number with the words that follow the other one.
  const borrow = (number, unitText) => unitClaims(`${number.replace(/[.,]+$/, '')}${unitText}`, options).filter(({ index }) => index === 0);
  for (const match of clean.matchAll(RANGE_RE)) {
    const [lowGroup, gapGroup, highGroup] = match[1] === undefined ? [4, 5, 6] : [1, 2, 3];
    const end = (group) => ({ raw: match[group], index: match.indices[group][0], end: match.indices[group][1] });
    const low = end(lowGroup);
    const high = end(highGroup);
    if (assertsNothing(low.index)) continue;
    const lineEnd = clean.indexOf('\n', high.end);
    const tail = clean.slice(high.end, lineEnd === -1 ? clean.length : lineEnd);
    const gap = match[gapGroup] ?? '';
    for (const [point, unitText] of [[low, tail], [high, gap]]) {
      if (covered(point.index)) continue;
      const borrowed = unitText ? borrow(point.raw, unitText) : [];
      for (const { claim } of borrowed) claims.add(claim);
      if (!borrowed.length) addBare(point.raw, point.index);
    }
  }
  for (const match of clean.matchAll(NUMBER_TOKEN_RE)) {
    if (match[1] !== undefined && !covered(match.index)) addBare(match[0], match.index);
  }
  return claims;
}

/** Every number that needs proof. */
export function metricClaims(text, { keepPlanHorizons = false, zhOwned } = {}) {
  const clean = metricText(text);
  const resolvedZhOwned = zhOwned ?? hanOwnedByZh(clean);
  const options = { keepPlanHorizons, zhOwned: resolvedZhOwned };
  const claims = new Set(unitClaims(clean, options).map(({ claim }) => claim));
  for (const claim of bareClaims(clean, options)) claims.add(claim);
  for (const claim of zhCountClaims(clean, options)) claims.add(claim);
  return claims;
}

// A number and a word in any language. Only to see that counts were there which nothing could read, never to make a
// claim. The second half is for Chinese, Japanese and Korean, whose measure word can be one character ("45名"). Each half
// has its own start, because in "3隻の船と45羽の鳥" a letter stands before the 45.
const GENERIC_COUNT_RE = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(\d[\d,.]*)\s*\+?\s*` +
  String.raw`(?:[\p{L}][\p{L}\p{M}-]*[\s]+){0,${MODIFIER_WINDOW}}([\p{L}][\p{L}\p{M}]{2,})` +
  String.raw`|(?<!\p{N})(\d[\d,.]*)\s*([\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]{1,3})`,
  'giu',
);

/**
 * Links as their text, number words as digits and "2-week" as "2 week", so one count written in two ways is one count.
 * The same text for every reader of these counts, so their positions fit together.
 *
 * @param {string} text
 * @returns {string}
 */
function unreadCountText(text) {
  return spellNumbers(collapseMarkdownLinks(stripMarkup(String(text ?? ''))))
    .replace(/(\d)-(?=\p{L})/gu, '$1 ');
}

/**
 * @param {string} text
 * @returns {{span: string, index: number, number: string}[]}
 */
function countShapedMatches(text) {
  const clean = unreadCountText(text);

  // "$120k and closed a deal" looks like a count, but the patterns for money have checked it already.
  const covered = [];
  for (const pattern of SIMPLE_CLAIM_PATTERNS) {
    for (const m of clean.matchAll(pattern)) covered.push([m.index, m.index + m[0].length]);
  }
  const alreadyChecked = (i) => covered.some(([from, to]) => i >= from && i < to);

  const out = [];
  for (const m of clean.matchAll(GENERIC_COUNT_RE)) {
    const number = m[1] ?? m[3];
    if (YEAR_LIKE.test(number.replace(/[,.]/g, ''))) continue;
    // A money pattern starts one character earlier, at its sign.
    if (alreadyChecked(m.index) || alreadyChecked(m.index + m[0].indexOf(number))) continue;
    out.push({ span: m[0].trim(), index: m.index, number });
  }
  return out;
}

/**
 * @param {string} text
 * @returns {string[]}
 */
function countShapedSpans(text) {
  return countShapedMatches(text).map(({ span }) => span);
}

/**
 * Says that a document has counts nothing could read, so an empty result is not taken for a clean one. It warns and does
 * not block, or every document in a language without a noun list would stop. Only with two such counts or more and none
 * that was read. Known limit: one known noun silences it, and unreadCountClaims() reads the rest.
 *
 * @param {string} targetText
 * @returns {{reason: string, message: string, spans: string[]}|null}
 */
export function diagnoseCoverage(targetText) {
  const spans = countShapedSpans(targetText);
  if (spans.length < 2) return null;
  // Every match, plans included: the question is only whether the noun list could read a count here.
  COUNT_CLAIM_RE.lastIndex = 0;
  // The text the spans come from, so the two readings agree.
  const plain = unreadCountText(targetText);
  const recognized = [...plain.matchAll(COUNT_CLAIM_RE)];
  // Chinese counts, plans included, were read as well.
  if (recognized.length > 0 || zhCountClaims(plain, { keepPlanHorizons: true }).length > 0) return null;
  return {
    reason: 'no-count-claims-recognized',
    message:
      `${spans.length} count-like claims are present but none matched the metric extractor, so no ` +
      'count in this document was checked against your sources. The noun tables in cv-lexicons.mjs ' +
      'cover English plus every language with a mode set under modes/; this document appears to use ' +
      'nouns outside them. Percentages, currency and multipliers were still checked. Verify the ' +
      'counts by hand, add the nouns to cv-lexicons.mjs, or list them in allow_metrics in ' +
      'config/cv-facts.json once confirmed.',
    spans,
  };
}

// Before a number these name a place or a range, not a count. Without "over" and "up to": "over 40 warehouses" is a count.
const COUNT_SCOPE_PREPOSITIONS = new Set([
  'across', 'in', 'within', 'through', 'throughout', 'per', 'for', 'into',
  'between', 'among', 'via', 'under', 'around', 'about', 'at', 'on', 'from', 'by',
]);

function countShapeIsNotACount(clean, index) {
  const before = clean.slice(0, index);
  // "70:20:10" is a ratio. "Published: 33 plugins" is a count.
  if (/\d\s*[:/]\s*$/.test(before)) return true;
  // "GPT-4" is a name. "10-15 warehouses" is a range, so it is read.
  if (/[A-Za-z]-$/.test(before)) return true;
  return false;
}

// "across 3 regions" can be compared only when a source counts the same noun. verifyFacts decides what it is.
function countInScopePhrase(clean, index) {
  const before = clean.slice(0, index);
  const wordBefore = (before.match(/([A-Za-z]+)\s*$/) || [])[1] ?? '';
  return COUNT_SCOPE_PREPOSITIONS.has(wordBefore.toLowerCase());
}

/**
 * Counts whose noun is not in the list ("33 plugins"). The words stay as they are written, and a source proves the count
 * with the same number and the same noun. A shared word beside the noun proves nothing ("open roles", "open source plugins").
 *
 * @param {string} text
 * @returns {{claim: string, number: string, index: number, words: string[], nouns: string[]}[]}
 */
export function unreadCountClaims(text) {
  const clean = unreadCountText(text);
  // What the noun list has read is a claim already.
  const readMatches = [...clean.matchAll(COUNT_CLAIM_RE)];
  const read = readMatches.map((m) => [m.index, m.index + m[0].length]);
  const isRead = (i) => read.some(([from, to]) => i >= from && i < to);
  const shaped = countShapedMatches(text);
  // isDisclosedRequirement() picks one number of the clause, so it needs all of them.
  const matchLike = (span, index) => Object.assign([span], { index });
  const allMatches = [
    ...readMatches,
    ...shaped.map(({ span, index }) => matchLike(span, index)),
  ].sort((a, b) => a.index - b.index);
  const out = [];
  for (const { index, number, span } of shaped) {
    if (isRead(index)) continue;
    if (countShapeIsNotACount(clean, index)) continue;
    // "7pt": a unit, not a noun.
    if (/^[\d.,]+\p{L}/u.test(span)) continue;
    // The same exceptions as for the other counts: "your team maintains 33 plugins", "this role requires 7 years".
    const match = matchLike(span, index);
    if (isDisclosedRequirement(clean, match, allMatches)) continue;
    if (isEmployerFigure(clean, match)) continue;
    // "1,200", "1.200" and "1 200" are one number, as in normalizeClaim. "1.5" stays.
    const digits = number
      .replace(/(\d)[,.\s\u00a0\u202f](?=\d{3}(?!\d))/g, '$1')
      .replace(/[,\s]/g, '')
      .replace(/\.$/, '');
    if (!digits) continue;
    const head = countPhraseWords(span);
    if (!head.length) continue; // Chinese and Japanese have no space to cut at
    // A word that is not English makes it unread: a Turkish "90 günde" can stand in an English letter.
    if (!head.every(word => /^[a-z][a-z-]*$/.test(word))) continue;
    out.push({
      claim: `${digits} ${head.join(' ')}`,
      number: digits,
      index,
      words: head.filter(word => word.length > 2 && !COUNT_PHRASE_STOPS.has(word)),
      nouns: countedNouns(head),
      scopeCount: countInScopePhrase(clean, index),
    });
  }
  return out;
}

// These end the phrase: "33 open source plugins for an e-commerce framework" counts plugins.
const COUNT_PHRASE_STOPS = new Set([
  'for', 'of', 'with', 'in', 'on', 'at', 'to', 'from', 'by', 'and', 'or', 'across', 'per',
  'over', 'into', 'via', 'as', 'than', 'through', 'within', 'under', 'between', 'after',
  'before', 'during', 'against', 'about', 'plus', 'using', 'including', 'among', 'without',
  'that', 'which', 'who', 'whose', 'where', 'when', 'while',
]);

/** Words after the noun that are not the noun: "25 plugins written in Go", "Shipped 25 plugins successfully". */
const TRAILING_PARTICIPLE_RE = /(?:ed|built|made|written|done|run|led|grown|known|seen|shown|given|taken|sold|told|found|held|kept|won|sent|spent|drawn|chosen|broken|driven|spoken|worn|torn|sworn|begun|struck|taught|caught|bought|brought|fought|sought|thought)$/;
const TRAILING_ADVERB_RE = /ly$/;

function singularNoun(word) {
  if (/ies$/.test(word) && word.length > 4) return `${word.slice(0, -3)}y`;
  if (/(?:ch|sh|ss|x|z)es$/.test(word)) return word.slice(0, -2);
  if (/s$/.test(word) && !/(?:ss|us)$/.test(word)) return word.slice(0, -1);
  return word;
}

/** One noun only, so a shared last word ("25 services built", "25 scripts built") never stands for it. */
function countedNouns(head) {
  const word = countedNounWord(head);
  return word === null ? [] : [singularNoun(word)];
}

/** As it is written, without the words that can follow it. */
function countedNounWord(head) {
  if (!head.length) return null;
  let at = head.length - 1;
  while (at > 0 && TRAILING_ADVERB_RE.test(head[at])) at -= 1;
  if (at > 0 && TRAILING_PARTICIPLE_RE.test(head[at])) at -= 1;
  return head[at];
}

/** The same number and the same noun. */
function unreadBacks(source, target) {
  const amount = ({ claim, number }) => Math.round(number * (MAGNITUDES[SPELLED_MAGNITUDES.get(claim.split(' ')[1])] ?? 1) * 1000);
  return amount(source) === amount(target)
    && source.nouns.some(noun => target.nouns.includes(noun));
}

/** The words after the number, up to the first word that ends the phrase. */
function countPhraseWords(span) {
  const words = span.trim().split(/\s+/).slice(1); // without the number
  const stop = words.findIndex(word => COUNT_PHRASE_STOPS.has(word.toLowerCase()));
  return (stop === -1 ? words : words.slice(0, stop))
    .map(word => word.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '').toLowerCase())
    .filter(Boolean);
}

/**
 * An entry of allow_metrics counts as it is written and as the patterns read it: `77 repos` is `77 repositories`, and a
 * bare `$900k` may match no pattern at all.
 */
function allowedMetricSet(sourceText, allowMetrics, options) {
  const allowed = sourceMetricClaims(sourceText, options);
  for (const entry of allowMetrics || []) {
    allowed.add(normalizeClaim(entry));
    for (const canonical of sourceMetricClaims(String(entry), options)) allowed.add(canonical);
  }
  return allowed;
}

// generate-pdf.mjs prints € and £ as currency codes, and this check reads the printed page. The patterns know
// "50 000 EUR" and not "50 000 €", so a source is read in both ways.
function spellAtsCurrency(text) {
  return text.replace(/€/g, 'EUR ').replace(/£/g, 'GBP ');
}

/** "3-5 engineers" as "from 3 to 5 engineers", so each number has the noun. */
function spellRanges(text) {
  return text.replace(/(?<![\p{L}\p{N}.,-])(\d[\d,.]*)\s?[-‑–—]\s?(?=\d)/gu, 'from $1 to ');
}

/** Every number in the source also proves a number without a unit, because nothing else can be compared there. */
export function sourceMetricClaims(text, options) {
  const claims = metricClaims(text, options);
  for (const claim of metricClaims(spellAtsCurrency(text), options)) claims.add(claim);
  // Only for the source: in the document "3-5 engineers" makes no two claims.
  for (const claim of metricClaims(spellRanges(text), options)) claims.add(claim);
  for (const match of metricText(text).matchAll(NUMBER_TOKEN_RE)) claims.add(bareNumberKey(match[0]));
  for (const claim of [...claims]) for (const same of sameAmounts(claim)) claims.add(same);
  return claims;
}

/**
 * `missing` says that there is no file, so no phrase was checked. That is no error, but the caller must say it: it looks
 * the same as a check that found nothing.
 *
 * @param {string} path absolute path to the configuration file
 * @returns {{missing: boolean, config: {allow_metrics: string[], allow_facts: string[], allow_swaps: string[], forbidden_phrases: string[], warn_phrases: string[]}}}
 * @throws when the file exists but is unparseable or has a non-array key
 */
export function loadFactConfig(path) {
  const keys = ['allow_metrics', 'allow_facts', 'allow_swaps', 'forbidden_phrases', 'warn_phrases'];
  if (!existsSync(path)) return { missing: true, config: Object.fromEntries(keys.map(key => [key, []])) };
  const config = JSON.parse(readFileSync(path, 'utf-8').replace(/^\uFEFF/, ''));
  for (const key of keys) {
    if (config[key] == null) config[key] = [];
    else if (!Array.isArray(config[key])) throw new Error(`${key} must be an array in ${path}`);
  }
  // Here and not only in the drift check, so a broken entry fails for every document and names the file.
  const badSwap = config.allow_swaps.find(entry => !splitSwap(entry));
  if (badSwap !== undefined) throw new Error(`${SWAP_FORMAT} in ${path}, got: ${badSwap}`);
  return { missing: false, config };
}

// Small words that tell English from es, pt, fr, de, it and tr. A word that English shares with one of them ("a", "in",
// "as") is in neither list, and "per", "do" and "no" are out because English CVs use them.
const ENGLISH_FUNCTION_WORDS = new Set([
  'the', 'and', 'of', 'to', 'for', 'with', 'from', 'by', 'at', 'on', 'is', 'was',
  'were', 'are', 'that', 'this', 'which', 'into', 'over', 'our', 'my', 'their',
  'its', 'has', 'have', 'had', 'been', 'it', 'or', 'not', 'also',
]);
const OTHER_FUNCTION_WORDS = new Set([
  'el', 'la', 'los', 'las', 'del', 'y', 'en', 'para', 'con', 'por', 'una', 'que', 'se', 'al', 'su', 'sus', 'como', 'es', 'de',
  'le', 'les', 'des', 'du', 'et', 'pour', 'avec', 'par', 'une', 'dans', 'sur', 'au', 'aux', 'est', 'qui',
  'der', 'die', 'das', 'den', 'dem', 'und', 'für', 'mit', 'von', 'zu', 'ein', 'eine', 'auf', 'bei', 'im', 'ist', 'sich', 'nicht',
  'os', 'da', 'dos', 'em', 'com', 'um', 'na', 'ao', 'não',
  'il', 'gli', 'di', 'nel', 'della', 'che', 'è',
  've', 'bir', 'ile', 'için', 'bu', 'olarak', 'daha',
]);

/**
 * For the checks whose lists are English. Not English: more than 30% letters outside the Latin script, or two small words
 * or more of another language and more of them than English ones. A very short text counts as English, so it is checked.
 *
 * @param {string} text plain text, after stripMarkup
 * @returns {boolean}
 */
function looksEnglish(text) {
  const letters = text.match(/\p{L}/gu) ?? [];
  const nonLatin = text.match(/(?!\p{Script=Latin})\p{L}/gu) ?? [];
  if (letters.length && nonLatin.length / letters.length > 0.3) return false;
  let english = 0;
  let other = 0;
  for (const word of proseWords(text)) {
    const lower = word.toLowerCase();
    if (ENGLISH_FUNCTION_WORDS.has(lower)) english++;
    else if (OTHER_FUNCTION_WORDS.has(lower)) other++;
  }
  return !(other >= 2 && other > english);
}

/**
 * Without words in capitals (`MIT` is not the German `mit`) and without addresses: "com" is Portuguese for "with". An
 * address must start a word, or a long text without spaces is read again from every letter.
 */
function proseWords(text) {
  const prose = text.replace(/(?<!\S)(?:\S+@\S+|\S+:\/\/\S+)|(?<![\p{L}\p{N}-])[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+\S*/gu, ' ');
  const words = [];
  for (const [word] of prose.matchAll(/[\p{L}]+/gu)) {
    if (word.length > 1 && word === word.toUpperCase()) continue;
    words.push(word);
  }
  return words;
}

// Only words that no other language here uses. Without `le`, `de`, `en` and `la`, which three of them share.
const FRENCH_FUNCTION_WORDS = new Set([
  'des', 'du', 'et', 'pour', 'avec', 'par', 'une', 'dans', 'sur', 'au', 'aux', 'est', 'qui',
  'sont', 'ont', 'cette', 'ces', 'leurs', 'chez',
]);
// `les` is also a Spanish pronoun, so it speaks neither for nor against French.
const FRENCH_AMBIGUOUS_WORDS = new Set(['les']);
// French uses these too, so they do not speak against it.
const FRENCH_SHARED_WORDS = new Set([
  ...FRENCH_FUNCTION_WORDS, ...FRENCH_AMBIGUOUS_WORDS, 'le', 'de', 'en', 'la', 'que', 'se', 'es', 'y', 'il', 'da', 'di',
]);
// "Des Moines", "Chez Panisse": with a capital, in a sentence and before another capital, the word is part of a name. At the
// start of a line ("Chez Acme, j'ai dirigé …") it is French. Spaces and tabs only, because a new line is such a start.
const FRENCH_NAME_WORD_RE = new RegExp(
  `(?<=[\\p{L}\\p{N}][,;)]?[ \\t]+)(?:${[...FRENCH_FUNCTION_WORDS].map(word => word[0].toUpperCase() + word.slice(1)).join('|')})(?=[ \\t]+\\p{Lu}\\p{L})`,
  'gu',
);

/**
 * As looksEnglish: two words or more that only French has, and more of them than of English or any other language. A text
 * that proves nothing is not French, so it is still reported as not checked.
 *
 * @param {string} text plain text, after stripMarkup
 * @returns {boolean}
 */
function looksFrench(text) {
  const letters = text.match(/\p{L}/gu) ?? [];
  const nonLatin = text.match(/(?!\p{Script=Latin})\p{L}/gu) ?? [];
  if (letters.length && nonLatin.length / letters.length > 0.3) return false;
  let french = 0;
  let english = 0;
  let other = 0;
  for (const word of proseWords(text.replace(FRENCH_NAME_WORD_RE, ' '))) {
    const lower = word.toLowerCase();
    if (FRENCH_FUNCTION_WORDS.has(lower)) french++;
    else if (ENGLISH_FUNCTION_WORDS.has(lower)) english++;
    else if (OTHER_FUNCTION_WORDS.has(lower) && !FRENCH_SHARED_WORDS.has(lower)) other++;
  }
  return french >= 2 && french > english && french > other;
}

/**
 * "Dirigé la migration." is too short for looksFrench and has no foreign word that looksEnglish knows, so it would pass as
 * English and unchecked. Only a verb with an accent counts: "Des Moines" also stands in English texts.
 *
 * @param {string} text plain text, after stripMarkup
 * @returns {boolean}
 */
function hintsFrench(text) {
  let french = 0;
  let english = 0;
  for (const word of proseWords(text)) {
    const lower = word.toLowerCase();
    if (FR_ACCENTED_PARTICIPLES.has(lower)) french++;
    else if (ENGLISH_FUNCTION_WORDS.has(lower)) english++;
  }
  return french > english;
}
// No English word looks like these.
const FR_ACCENTED_PARTICIPLES = new Set([...FR_VERB_TIERS.keys()].filter(form => /[éèêàç]/u.test(form) && /(?:é|ée|és|ées|çu|çue|çus|çues)$/u.test(form)));

// The same characters in Traditional and Simplified form, pair by pair. The verb table is Simplified, so a Traditional text
// must not be read with it: it would pass unread.
const TRADITIONAL_HAN = '們這個與為開發實現設計負責參協經驗從統導帶領對時會來過進業務產項數據團隊戶級員網優構編寫機處際標';
const SIMPLIFIED_HAN = '们这个与为开发实现设计负责参协经验从统导带领对时会来过进业务产项数据团队户级员网优构编写机处际标';

/** Chinese and not Japanese, which mixes in kana. */
function hanOwnedByZh(text) {
  if (/\p{Script=Hangul}/u.test(text)) return false;
  const han = text.match(/\p{Script=Han}/gu) ?? [];
  if (han.length === 0) return false;
  const kana = text.match(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu) ?? [];
  return kana.length <= han.length * 0.05;
}

export function comparisonUsesZh(...texts) {
  return hanOwnedByZh(stripMarkup(texts.filter(text => text != null).map(String).join('\n')));
}

/**
 * The language that the scope and adoption checks read a text in. 'zh' is Simplified Chinese, 'fr-short' is French with too
 * little text to be sure, and null is a language they do not know.
 *
 * @param {string} text plain text, after stripMarkup
 * @returns {'en'|'fr'|'fr-short'|'zh'|null}
 */
function scopeLanguage(text) {
  const letters = text.match(/\p{L}/gu) ?? [];
  const han = text.match(/\p{Script=Han}/gu) ?? [];
  if (letters.length && han.length / letters.length > 0.3) {
    if (!hanOwnedByZh(text)) return null;
    const traditional = han.filter(char => TRADITIONAL_HAN.includes(char)).length;
    const simplified = han.filter(char => SIMPLIFIED_HAN.includes(char)).length;
    return traditional <= simplified ? 'zh' : null;
  }
  // French first, because looksEnglish says yes to every text with fewer than two foreign words it knows.
  if (looksFrench(text)) return 'fr';
  if (looksEnglish(text)) return hintsFrench(text) ? 'fr-short' : 'en';
  return null;
}

/**
 * Why the scope and adoption checks did not run, or null. Without this a document they cannot read would look clean.
 *
 * @param {'en'|'fr'|'fr-short'|'zh'|null} targetLanguage
 * @param {'en'|'fr'|'fr-short'|'zh'|null} sourceLanguage
 * @returns {string|null}
 */
function scopeLanguageGap(targetLanguage, sourceLanguage) {
  const advice = 'Check ownership verbs and adoption claims by hand.';
  if (targetLanguage === 'fr-short' || sourceLanguage === 'fr-short') {
    const subject = targetLanguage === 'fr-short' && sourceLanguage === 'fr-short'
      ? 'The document and its sources'
      : targetLanguage === 'fr-short' ? 'The document' : 'Its sources';
    return `${subject} read as French, but too short to confirm it, so the scope-verb, bullet-drift and adoption ` +
      `checks did not run. ${advice}`;
  }
  if (targetLanguage && targetLanguage === sourceLanguage) return null;
  // English with a language that is not covered: there is no other name to give.
  const plain = language => language !== 'zh' && language !== 'fr';
  if (plain(targetLanguage) && plain(sourceLanguage)) {
    const targetEnglish = targetLanguage === 'en';
    const sourceEnglish = sourceLanguage === 'en';
    const subject = !targetEnglish && !sourceEnglish
      ? 'The document and its sources are'
      : !targetEnglish ? 'The document is' : 'Its sources are';
    return `${subject} not in English, so the scope-verb, bullet-drift and adoption checks did not run: their word lists ` +
      `cover only English, French and Simplified Chinese. ${advice}`;
  }
  const name = language => (language === 'zh' ? 'Simplified Chinese'
    : language === 'fr' ? 'French'
      : language === 'en' ? 'English' : 'a language the checks do not cover');
  return `The document is in ${name(targetLanguage)} and its sources are in ${name(sourceLanguage)}, so the ` +
    `scope-verb, bullet-drift and adoption checks did not run: they compare a document only with sources in the same language. ${advice}`;
}

function resolveInputPath(path, cwd = process.cwd()) {
  return isAbsolute(path) ? path : join(cwd, path);
}

// No name is this long. A longer one is more than a pattern can hold, so it counts as not found, which blocks.
const MAX_SOURCE_LOOKUP_LENGTH = 500;

// normalizeTextForATS in generate-pdf.mjs rewrites these signs, and cv.md keeps the original. A dash gets its own mark, so
// "Acme\u2014Staff Engineer" still has a border before the title and "Staff Engineer - Platform" still matches.
const FOLDED_DASH = '\uE000';
function foldAtsGlyphs(text) {
  return text
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/\s*\u2192\s*/g, ' to ')
    .replace(/\s*\u2190\s*/g, ' from ')
    .replace(/\s*[\u2191\u2193]\s*/g, ' ')
    .replace(/(?<![lL])\s*\u00B7\s*|\s*\u00B7\s*(?![lL])|\s+\u00B7\s*|\s*\u00B7\s+/g, ' | ')
    .replace(/\s*\u2022\s*/g, ' | ');
}

/** Whole words only. */
function sourceContainsFact(sourceText, value) {
  if (sourceSpellsFact(sourceText, value)) return true;
  const source = foldAtsGlyphs(sourceText).replace(/[\u2014\u2013]/g, FOLDED_DASH);
  return sourceSpellsFact(source, foldAtsGlyphs(value).replace(/[\u2014\u2013]/g, '-'));
}

function sourceSpellsFact(sourceText, value) {
  if (value.length > MAX_SOURCE_LOOKUP_LENGTH) return false;
  const isDate = dateEndpoints(value) !== null;
  const normVal = isDate ? value.replace(/\s*--\s*/g, ' - ') : value;
  const normSrc = isDate ? sourceText.replace(/\s*--\s*/g, ' - ') : sourceText;
  const escaped = normVal
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\s+/g, '\\s+')
    .replace(/-/g, `[-${FOLDED_DASH}]`);
  return new RegExp(`(?:^|[^\\p{L}\\p{N}+#/-])${escaped}(?=$|[^\\p{L}\\p{N}+#/-])`, 'iu').test(normSrc);
}

/**
 * Markdown links as the text that a reader sees, so a claim can reach over a link. Read by the rules of CommonMark:
 * `[a](https://x/Foo_(bar) "t")`, `[a][id]`, `[a][]` and `[id]: https://x "t"`. A bracket with no link after it stays.
 */
export function collapseMarkdownLinks(text, { keepLines = false, assumeDefined = false } = {}) {
  // keepLines keeps the number of lines, because claimEvidence names them. assumeDefined takes every `[label][ref]` as a
  // link, for a line that is read without its definitions.
  const keep = (link, label) => {
    if (!keepLines) return label;
    const start = /^\[\s*/.exec(link)[0].length;
    const lineBreaks = (span) => span.replace(/[^\n]/g, '');
    return lineBreaks(link.slice(0, start)) + label + lineBreaks(link.slice(start + label.length));
  };
  let out = '';
  let i = 0;
  const opener = /\[\s*([^\][]*?)\s*\]\(/y;
  while (i < text.length) {
    if (text[i] === '[') {
      opener.lastIndex = i;
      const m = opener.exec(text);
      if (m) {
        let depth = 1;
        let j = opener.lastIndex;
        while (j < text.length && depth > 0) {
          if (text[j] === '\\') { j += 2; continue; }
          if (text[j] === '(') depth++;
          else if (text[j] === ')') depth--;
          j++;
        }
        if (depth === 0) {
          out += keep(text.slice(i, j), m[1]);
          i = j;
          continue;
        }
      }
    }
    out += text[i++];
  }
  // Only with a definition is it a link. Else both brackets are text: `[Python] [SQL]` keeps SQL.
  const labelKey = (label) => label.trim().replace(/\s+/g, ' ').toLowerCase();
  const defined = new Set([...out.matchAll(/^[^\S\r\n]{0,3}\[([^\][]+)\]:/gm)].map(d => labelKey(d[1])));
  const isDefined = (key) => assumeDefined || defined.has(key);
  // The labels that links use: `ref` in `[text][ref]` when it is defined, else each bracket for itself.
  const used = new Set();
  for (const m of text.matchAll(/\[([^\][]*)\](?:\s?\[([^\][]*)\])?(?![(:])/g)) {
    const ref = m[2]?.trim() ? labelKey(m[2]) : null;
    if (ref && isDefined(ref)) {
      used.add(ref);
      continue;
    }
    used.add(labelKey(m[1]));
    if (ref) used.add(ref);
  }
  out = out.replace(/\[\s*([^\][]*?)\s*\]\s?\[([^\][]*)\]/g, (link, label, ref) =>
    isDefined(labelKey(ref.trim() ? ref : label)) ? keep(link, label) : link);
  // A definition is taken out. By CommonMark it starts its line, with no paragraph above it, its target stands on that line
  // or the next, a title may follow, and nothing else does. Anything else is text. The pass repeats, because one definition
  // can stand under another. One that no link uses (`[Languages]: Python`) is a line of the CV: a mark holds its place, and
  // it comes back at the end.
  const sp = String.raw`[^\S\r\n]`;
  const wrap = String.raw`\r?\n(?!${sp}*$)`;
  const title = String.raw`(?:"(?:[^"\r\n]|${wrap})*"|'(?:[^'\r\n]|${wrap})*'|\((?:[^()\r\n]|${wrap})*\))`;
  const paragraphAbove = String.raw`^(?!${sp}{0,3}#{1,6}(?:${sp}|$))(?!\uE000\d+\uE001\r?\n)${sp}*\S[^\r\n]*\r?\n`;
  const definition = new RegExp(String.raw`^(?<!${paragraphAbove})${sp}{0,3}\[[^\][]+\]:${sp}*(?:\r?\n${sp}*)?(?:<[^<>\r\n]*>|\S+)(?:(?:${sp}+|${sp}*\r?\n${sp}*)${title})?${sp}*(?=\r?$)`, 'gm');
  const unused = [];
  for (let before = ''; before !== out;) {
    before = out;
    out = out.replace(definition, (span) => {
      if (used.has(labelKey(/\[([^\][]+)\]/.exec(span)[1]))) return keepLines ? blankSpan(span) : ' ';
      unused.push(span);
      return `\uE000${unused.length - 1}\uE001`;
    });
  }
  return unused.length ? out.replace(/\uE000(\d+)\uE001/g, (_, n) => unused[n]) : out;
}

// \x60 is a backtick. A real one in a pattern would look like a template to the test that checks `--help`.
/** The end of a code block, also of one that is never closed. */
function markdownFenceEnd(text, start, fence, quoteDepth, listIndent) {
  const nextLine = /(?:\r\n?|\n)([^\r\n]*)/g;
  const linePrefix = /^((?: {0,3}>[ \t]?)*)( *)/;
  const closer = /^(\x60{3,}|~{3,})[ \t]*$/;
  nextLine.lastIndex = start;
  for (let line; (line = nextLine.exec(text));) {
    const [, quotes, padding] = linePrefix.exec(line[1]);
    const depth = quotes.replace(/[^>]/g, '').length;
    if (depth < quoteDepth || (listIndent > padding.length && line[1].slice(quotes.length).trim())) {
      return nextLine.lastIndex - line[1].length;
    }
    if (depth !== quoteDepth || padding.length > listIndent + 3) continue;
    const close = closer.exec(line[1].slice(quotes.length + padding.length))?.[1];
    if (close?.[0] === fence[0] && close.length >= fence.length) return nextLine.lastIndex;
  }
  return text.length;
}

// An entry of cv.md with `<!-- visibility: hidden -->` right under its heading never reaches a CV. With `ask` it does only
// when the run names it (--allow-ask=<id>), after the person agreed for this application. The id comes from the heading,
// so a new heading ends an old approval. The entry still serves for interviews and the profile.
const VISIBILITY_MARKER_RE = /^[ \t]*<!--[ \t]*visibility:[ \t]*(hidden|ask)[ \t]*-->[ \t]*$/i;
// "C#" stays "C#": # signs at the end count only after a space.
const ENTRY_HEADING_RE = /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/;
const FENCE_RE = /^ {0,3}(\x60{3,}|~{3,})/; // \x60 is a backtick

export function visibilityId(title) {
  const text = String(title ?? '');
  // Letters of every script stay, so "项目" has an id. Latin accents go: "Café Ölund" is cafe-olund.
  const slug = text
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
  if (slug || !text.trim()) return slug;
  // A title of signs or emoji only.
  return `entry-${createHash('sha256').update(text.trim()).digest('hex').slice(0, 8)}`;
}

/**
 * An entry ends at the next heading of the same or a higher level. `employment` is true right under an Experience section,
 * where the heading names an employer ("TechFin Corp -- Austin, TX").
 *
 * @param {string} markdown
 * @returns {Array<{id: string, title: string, visibility: 'hidden'|'ask', employment: boolean, start: number, end: number}>}
 */
export function withheldEntries(markdown) {
  const text = String(markdown ?? '');
  const lines = [];
  let offset = 0;
  for (const raw of text.split(/(?<=\n)/)) {
    lines.push({ raw, line: raw.replace(/\r?\n$/, ''), start: offset });
    offset += raw.length;
  }
  // A `#` in a code block or in a comment is no heading, so headings are read with the comments blanked. The mark itself is
  // a comment, so it is read from the original line.
  const masked = maskMarkdownComments(text).split(/(?<=\n)/).map((raw) => raw.replace(/\r?\n$/, ''));
  const inFence = [];
  const visible = [];
  let fence = null;
  for (const line of masked) {
    if (fence) {
      inFence.push(true);
      visible.push('');
      const close = FENCE_RE.exec(line);
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length && !line.trim().slice(close[1].length).trim()) fence = null;
      continue;
    }
    inFence.push(false);
    visible.push(line);
    // "\x60\x60\x60a\x60b" is code inside a line and opens no block.
    const open = FENCE_RE.exec(line);
    if (open && !(open[1][0] === '\x60' && line.slice(open[0].length).includes('\x60'))) fence = open[1];
  }
  const headingAt = (index) => (inFence[index] ? null : ENTRY_HEADING_RE.exec(visible[index]));
  const entries = [];
  // The headings above this line, the outer one first.
  const parents = [];
  lines.forEach((entry, index) => {
    const heading = headingAt(index);
    if (!heading) return;
    const level = heading[1].length;
    while (parents.length && parents[parents.length - 1].level >= level) parents.pop();
    const parent = parents[parents.length - 1];
    const title = heading[2].trim();
    parents.push({ level, experience: isExperienceHeading(headingText(normalizePandocLine(visible[index].trim()), level) ?? '') });
    let next = index + 1;
    while (next < lines.length && !lines[next].line.trim()) next++;
    const marker = next < lines.length ? VISIBILITY_MARKER_RE.exec(lines[next].line) : null;
    if (!marker) return;
    let end = text.length;
    for (let after = index + 1; after < lines.length; after++) {
      const other = headingAt(after);
      if (other && other[1].length <= level) { end = lines[after].start; break; }
    }
    const employment = Boolean(parent?.experience);
    entries.push({ id: visibilityId(title), title, visibility: marker[1].toLowerCase(), employment, start: entry.start, end });
  });
  return entries;
}

/** Always when hidden, and with `ask` unless this run names it. */
function entryWithheld(entry, allowAsk) {
  return entry.visibility === 'hidden' || !allowAsk.includes(entry.id);
}

/** Blanked, so the line numbers stay. */
function maskWithheldEntries(markdown, entries, allowAsk = []) {
  let text = String(markdown ?? '');
  for (const entry of [...entries].sort((a, b) => b.start - a.start)) {
    if (!entryWithheld(entry, allowAsk)) continue;
    text = text.slice(0, entry.start) + blankSpan(text.slice(entry.start, entry.end)) + text.slice(entry.end);
  }
  return text;
}

/** Its text is no evidence any more and fails by itself. This finds its name, which can stand alone. */
export function withheldEntryClaims(targetText, entries, allowAsk = []) {
  const plain = normalizeFact(foldPdfPunctuation(stripMarkup(targetText)));
  const seen = new Set();
  const claims = [];
  for (const entry of entries) {
    if (!entryWithheld(entry, allowAsk) || seen.has(entry.id)) continue;
    const names = withheldNames(entry.title, entry.employment);
    if (!names.length) continue;
    const named = names.some((name) => {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'u').test(plain);
    });
    if (!named) continue;
    seen.add(entry.id);
    claims.push({ kind: entry.visibility === 'hidden' ? 'hidden' : 'ask-first', value: entry.title, id: entry.id });
  }
  return claims;
}

/**
 * Each id must name exactly one entry marked `ask`. Any other stops the run, so a typo never passes as consent.
 *
 * @param {string[]} requested - Slugged ids from --allow-ask.
 * @param {Array<{id: string, visibility: string}>} entries - Withheld entries of every source.
 * @returns {string[]} The requested ids, all of them valid.
 * @throws {Error} When an id names no entry, a hidden one, or more than one.
 */
export function approvedAskIds(requested, entries) {
  const problems = [];
  for (const id of requested) {
    const matches = entries.filter((entry) => entry.id === id);
    if (matches.length === 0) problems.push(`--allow-ask=${id} names no ask-first entry (a typo, or a renamed heading?)`);
    else if (matches.some((entry) => entry.visibility === 'hidden')) problems.push(`--allow-ask=${id} names a hidden entry, which no run can approve`);
    else if (matches.length > 1) problems.push(`--allow-ask=${id} names ${matches.length} ask-first entries; rename one heading so each id names one entry`);
  }
  if (problems.length) throw new Error(`${problems.join('; ')}. Fix the id or the heading, never the marker`);
  return [...requested];
}

/** The signs that sanitizeText in generate-pdf.mjs rewrites, so "Harbor–Scanner" still matches. */
function foldPdfPunctuation(text) {
  return String(text ?? '')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/\u2026/g, '...')
    .replace(/[\u200B\u200C\u200D\u2060\uFEFF]/g, '')
    .replace(/\u00A0/g, ' ')
    .replace(/\s*\u2192\s*/g, ' to ')
    .replace(/\s*\u2190\s*/g, ' from ')
    .replace(/\s*[\u2191\u2193]\s*/g, ' ');
}

// "TechFin Corp -- Austin, TX": a document can name the employer alone. Not at a single hyphen, which is often part of a
// name. A project counts only with its whole title, or "Python -- Data tool" would block every CV with Python in it.
const HEADING_SEPARATOR_RE = /\s+(?:-{2,3}|[\u2013\u2014])\s+/;

/** By CommonMark a new line is a space, and one space goes from each end when both ends have one. */
function codeSpanText(code) {
  const text = code.replace(/\r\n?|\n/g, ' ');
  return /^ [\s\S]* $/.test(text) && /[^ ]/.test(text) ? text.slice(1, -1) : text;
}

/** The whole title, and for a job also its employer. */
function withheldNames(title, employment = false) {
  // What a document shows: no Pandoc `{#id .class}`, no backticks. A backtick without its pair stays.
  const shown = String(title).replace(/\s*\{[^{}]*\}\s*$/, '')
    .replace(/(?<!\x60)(\x60+)(?!\x60)([\s\S]*?[^\x60])\1(?!\x60)/g, (_, ticks, code) => codeSpanText(code));
  // The definitions are not at hand here, so `[Harbor Scanner][hs]` counts as a link.
  const raw = stripMarkup(collapseMarkdownLinks(shown, { assumeDefined: true }));
  const full = normalizeFact(foldPdfPunctuation(raw));
  if (!full) return [];
  if (!employment) return [full];
  const first = normalizeFact(foldPdfPunctuation(raw.split(HEADING_SEPARATOR_RE)[0]));
  return first && first !== full && first.length >= 3 ? [full, first] : [full];
}

function withheldClaimAdvice({ kind, id }) {
  return kind === 'hidden'
    ? 'cv.md marks this entry hidden: it never goes in a generated document'
    : `cv.md marks this entry ask-first: use it only after the candidate agrees for this application, then check it with verify-cv-facts.mjs --allow-ask=${id}`;
}

/** Without touching a comment that is shown as an example in code. */
function maskMarkdownComments(text) {
  if (!text.includes('<!--')) return text;
  // In the order of the text: a comment, a code block and a pair of backticks each own what is in them.
  const fenceOpen = /^(?<quotes>(?: {0,3}>[ \t]?)*)(?<padding> {0,3})(?<list>(?:[-+*]|\d{1,9}[.)]) {1,4})?(?:(?<backtickFence>\x60{3,})[^\x60\r\n]*|(?<tildeFence>~{3,})[^\r\n]*)(?=\r?$)/;
  const indentedLine = /(?: {4}| {0,3}\t)[^\r\n]*/.source;
  // Four spaces in a list can hold a real comment, so indented text is code only at the start of the file or under a heading.
  const indentedBlock = String.raw`(?:(?<![\s\S])|(?<=^#{1,6}[ \t][^\r\n]*\r?\n[ \t]*\r?\n))${indentedLine}(?:\r?\n${indentedLine})*`;
  const backtickRun = /(?<span>\x60+)/.source;
  const htmlBlock = /^ {0,3}<\/?(?<html>address|article|aside|blockquote|details|dialog|div|dl|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|menu|nav|ol|p|section|summary|table|tbody|td|th|thead|tr|ul)(?=[ \t/>]|\r?$)/i;
  const tokens = new RegExp([fenceOpen.source, indentedBlock, htmlBlock.source, /\\[\\\x60<]|<!--/.source, backtickRun].join('|'), 'gim');
  const blockStart = /^ {0,3}(?:<!--|#{1,6}(?=[ \t]|\r?$)|(?:[-+*]|\d{1,9}[.)])(?=[ \t]))/;
  // In CRLF, ^ can match between the two characters.
  const blankLine = /^(?<!\r)[ \t]*\r?$/;
  const htmlBlockEnd = new RegExp(blankLine.source, 'gm');
  const spanBoundaries = new RegExp([fenceOpen.source, htmlBlock.source, blockStart.source, blankLine.source, backtickRun].join('|'), 'gim');
  let result = '';
  let copied = 0;
  const maskComment = start => {
    const close = text.indexOf('-->', start + '<!--'.length);
    const end = close === -1 ? text.length : close + '-->'.length;
    result += text.slice(copied, start) + blankSpan(text.slice(start, end));
    copied = end;
  };
  for (let token; (token = tokens.exec(text));) {
    const [marker] = token;
    const { quotes, padding, list, backtickFence, tildeFence, span, html } = token.groups;
    const fence = backtickFence ?? tildeFence;
    if (fence) {
      const quoteDepth = quotes.replace(/[^>]/g, '').length;
      const listIndent = list ? padding.length + list.length : 0;
      tokens.lastIndex = markdownFenceEnd(text, tokens.lastIndex, fence, quoteDepth, listIndent);
    } else if (span) {
      // Only the same number of backticks closes it, and never past the end of the paragraph.
      spanBoundaries.lastIndex = tokens.lastIndex;
      for (let close; (close = spanBoundaries.exec(text)) && close.groups.span;) {
        if (close.groups.span.length !== span.length) continue;
        tokens.lastIndex = spanBoundaries.lastIndex;
        break;
      }
    } else if (html) {
      // In a block of HTML the signs of markdown are plain text, and comments go even in what looks like code.
      htmlBlockEnd.lastIndex = tokens.lastIndex;
      const end = htmlBlockEnd.exec(text)?.index ?? text.length;
      for (let start = text.indexOf('<!--', tokens.lastIndex); start !== -1 && start < end; start = text.indexOf('<!--', copied)) {
        maskComment(start);
      }
      tokens.lastIndex = Math.max(end, copied);
    } else if (marker === '<!--') {
      maskComment(token.index);
      tokens.lastIndex = copied;
    }
  }
  return result + text.slice(copied);
}

/**
 * @param {string} targetText generated candidate-facing HTML/Markdown/text
 * @param {{ sourcePaths?: string[], planTexts?: string[], configPath?: string, cwd?: string, evidence?: boolean, allowAsk?: string|string[] }} options
 *   planTexts: what the person wrote for this one document, such as the answers for a letter. They prove only a number that
 *   the document states as a plan. Never give the letter itself, or it would prove its own claims.
 * @returns {{ verdict: 'pass'|'warn'|'block', invented: string[], unverifiableCounts: string[], unsupportedFacts: object[], advisoryFacts: object[], forbidden: string[], warnings: string[] }}
 * @throws when the config is invalid
 */
export function verifyFacts(targetText, {
  sourcePaths = DEFAULT_SOURCES,
  planTexts = [],
  configPath = DEFAULT_CONFIG,
  cwd = getCallbackRoot(),
  evidence = false,
  allowAsk = [],
} = {}) {
  const requestedAsk = [...new Set((Array.isArray(allowAsk) ? allowAsk : [allowAsk]).map(visibilityId).filter(Boolean))];
  const allowedAsk = [];
  const withheld = [];
  // Read once, so the evidence names the text that was checked. What stands in a comment proves nothing, and line breaks
  // stay, so the line numbers are right.
  const sourceTexts = sourcePaths.map(path => {
    const raw = readIfExists(resolveInputPath(path, cwd));
    if (/\.(?:md|markdown|mdown|mkd)$/i.test(path)) withheld.push(...withheldEntries(raw));
    return raw;
  }).map((raw, index) => {
    if (index === 0) allowedAsk.push(...approvedAskIds(requestedAsk, withheld));
    const path = sourcePaths[index];
    if (/\.(?:md|markdown|mdown|mkd)$/i.test(path)) {
      // An entry that is held back proves nothing either.
      return maskMarkdownComments(maskWithheldEntries(raw, withheldEntries(raw), allowedAsk));
    }
    return /\.html?$/i.test(path) ? raw.replace(/<!--[\s\S]*?(?:-->|$)/g, blankSpan) : raw;
  });
  // An empty line between the files, or the last line of one would be joined with the first of the next.
  const sourceText = sourceTexts.join('\n\n');
  const { missing: configMissing, config } = loadFactConfig(resolveInputPath(configPath, cwd));
  const metricOptions = { zhOwned: comparisonUsesZh(targetText, sourceText, ...planTexts, ...(config.allow_metrics || [])) };
  const allowed = allowedMetricSet(sourceText, config.allow_metrics, metricOptions);
  const targetClaims = metricClaims(targetText, metricOptions);
  const planned = plannedClaims(targetText, planTexts, metricOptions);
  // Line breaks stay for finding the language: "Chez" at the start of a line is French, inside a line it is part of a name.
  // A sentence over two lines is joined first.
  const languageText = text => joinSoftWraps(stripMarkup(markEmphasisBoundaries(text), { keepLineBreaks: true, keepBlankLines: true }));
  const scopeTargetLanguage = scopeLanguage(languageText(targetText));
  const countGap = diagnoseCoverage(targetText);
  // Counts whose noun is not in the list, compared with the same reading of the sources. Only when the warning about the
  // whole document is silent, and only in English: elsewhere such a count is mostly another form of a known noun.
  const unreadReadable = !countGap && scopeTargetLanguage === 'en';
  const unreadTarget = unreadReadable ? unreadCountClaims(targetText) : [];
  const unreadSource = unreadReadable ? sourceTexts.flatMap(text => unreadCountClaims(text)) : [];
  const unreadSourceBacks = (span) => unreadSource.some(source => unreadBacks(source, span));
  // Compared only when a source counts the same noun: nothing here knows what the noun means, so a block would be a guess.
  const sharesSourceNoun = (span) => unreadSource
    .some(source => source.nouns.some(noun => span.nouns.includes(noun)));
  const unreadInvented = unreadTarget
    .filter(sharesSourceNoun)
    .filter(span => !unreadSourceBacks(span))
    .map(span => span.claim)
    .filter(claim => !allowed.has(claim) && !planned.has(claim));
  // The others are named and do not block, so "40 warehouses" does not pass in silence.
  const unverifiableCounts = unreadTarget
    .filter(span => !sharesSourceNoun(span))
    // "across 3 regions" stays out of that note.
    .filter(span => !span.scopeCount)
    .filter(span => !unreadSourceBacks(span))
    .map(span => span.claim)
    .filter(claim => !allowed.has(claim) && !planned.has(claim));
  const invented = [
    ...[...targetClaims].filter(claim => !allowed.has(claim) && !planned.has(claim)),
    ...unreadInvented,
  ];
  // Links as their text, or a claim that reaches over a link never finds its words ("[Fabrikam](https://…) (Director)").
  // File by file, because an open `**` at the end of one would pair with the first of the next. Empty lines stay until the
  // links are gone, because they end a definition.
  const sourceLookup = normalizeFact(sourceTexts
    .map(text => collapseMarkdownLinks(stripMarkup(text, { keepLineBreaks: true, keepBlankLines: true })))
    .join('\n'));
  const allowedFacts = new Set(config.allow_facts.map(normalizeFact));
  const unsourced = ({ value }) => !sourceContainsFact(sourceLookup, value) && !allowedFacts.has(value);
  const fieldClaims = structuredFieldClaims(targetText).filter(unsourced);
  const associations = structuredAssociationClaims(targetText, sourceTexts, config);
  const skillClaims = skillToolClaims(targetText);
  const namedCandidates = [
    ...factClaims(targetText, sourceLookup),
    ...skillClaims.filter(claim => claim.blocking),
  ];
  const namedFacts = [
    ...namedCandidates,
    ...fieldClaims.filter(claim => claim.blocking).map(({ kind, value }) => ({ kind, value })),
  ].filter(unsourced);
  // Each source for itself, because one in HTML would turn off the hard breaks of the others.
  const sourceLanguageText = sourceTexts.map(languageText).join('\n\n');
  const languageGap = scopeLanguageGap(scopeTargetLanguage, scopeLanguage(sourceLanguageText));
  // Not looked up word for word in the sources, as the claims above are: a bullet that says too much can use words that
  // stand somewhere else in cv.md.
  const scopeFacts = languageGap ? [] : scopeInflationClaims(targetText, sourceText, scopeTargetLanguage);
  // Not twice for one bullet: the scope check says more. One that the person allowed must not hide another fault.
  const scopeLines = new Set(scopeFacts.filter(({ value }) => !allowedFacts.has(value)).map(({ line }) => line));
  // Only English and French have a list for this.
  const driftFacts = (languageGap || !DRIFT_LANGUAGES[scopeTargetLanguage]
    ? []
    : bulletDriftClaims(targetText, sourceText, { allowSwaps: config.allow_swaps, allowFacts: config.allow_facts, language: scopeTargetLanguage }))
    .filter(({ line }) => !scopeLines.has(line));
  // Not looked up in the sources: the sentence about a teammate can hold the same words.
  const comparedFacts = [
    ...delegatedAuthorshipClaims(targetText, sourceText),
    ...scopeFacts,
    ...driftFacts.filter(({ blocking }) => blocking),
    ...associations.blocked,
  ]
    .filter(({ value }) => !allowedFacts.has(value));
  // These only warn. The list cannot know every way to say it, and a block would have a true bullet rewritten.
  const advisoryFacts = [
    ...(languageGap ? [] : adoptionClaims(targetText, sourceText, scopeTargetLanguage)),
    ...associations.advisory,
    ...fieldClaims.filter(claim => !claim.blocking).map(({ kind, value, line }) => ({ kind, value, line })),
    ...driftFacts.filter(({ blocking }) => !blocking),
    ...skillClaims.filter(claim => !claim.blocking).filter(unsourced),
  ].filter(({ value }) => !allowedFacts.has(value));
  const unsupportedFacts = [...withheldEntryClaims(targetText, withheld, allowedAsk), ...namedFacts, ...comparedFacts]
    .filter((claim, index, claims) => claims.findIndex(other => other.kind === claim.kind && other.value === claim.value) === index);
  const forbidden = config.forbidden_phrases
      .filter(Boolean)
      .filter(phrase => stripMarkup(targetText).toLowerCase().includes(String(phrase).toLowerCase()));
  const warnings = config.warn_phrases
      .filter(Boolean)
      .filter(phrase => stripMarkup(targetText).toLowerCase().includes(String(phrase).toLowerCase()));
  // What could not be read turns a pass into a warning and never changes a block. One object, so `coverage.reason` stays.
  const priorCoverage = !languageGap ? countGap
    : countGap ? { ...countGap, message: `${countGap.message} ${languageGap}` }
      : { reason: 'scope-not-checked', message: languageGap, spans: [] };
  const coverage = associations.warnings.length
    ? { reason: 'associations-not-checked', spans: [], ...priorCoverage,
      message: [priorCoverage?.message, ...associations.warnings].filter(Boolean).join(' ') }
    : priorCoverage;
  const blocked = invented.length || unsupportedFacts.length || forbidden.length;
  // Only --json shows it.
  const sourceMetrics = evidence ? sourceMetricClaims(sourceText) : null;
  const evidenceFields = evidence ? {
    evidence: claimEvidence(
      [
        ...[...targetClaims].filter(claim => sourceMetrics.has(claim)).map(value => ({ kind: 'metric', value })),
        ...[...namedCandidates, ...structuredFieldClaims(targetText), ...skillClaims.filter(claim => !claim.blocking)]
          .filter(({ value }) => sourceContainsFact(sourceLookup, value)),
        // factClaims leaves out the tools of a Chinese list that the sources name, and those have a line.
        ...zhToolClaims(stripMarkup(targetText))
          .filter(value => sourceNamesZhTool(sourceLookup, value))
          .map(value => ({ kind: 'tool', value, zhList: true })),
      ],
      sourcePaths.map((path, index) => ({ path, text: sourceTexts[index] })),
    ),
  } : {};
  return {
    verdict: blocked ? 'block' : (warnings.length || advisoryFacts.length || coverage || unverifiableCounts.length) ? 'warn' : 'pass',
    invented,
    unverifiableCounts,
    unsupportedFacts,
    advisoryFacts,
    forbidden,
    warnings,
    coverage,
    // Not part of the verdict, but the caller must say that no phrase was checked.
    configMissing,
    withheld: withheld.map(({ id, title, visibility }) => ({ id, title, visibility, approved: visibility === 'ask' && allowedAsk.includes(id) })),
    ...evidenceFields,
  };
}

/**
 * The first line of a source that proves each claim. `source` is null when only a wrapped line does. A claim that passed
 * because the person allowed it, or because of a plan, is not here.
 *
 * @param {{kind: string, value: string}[]} claims claims the gate found in the sources
 * @param {{path: string, text: string}[]} files the raw source files, in order
 * @returns {{kind: string, value: string, source: string|null, line: number|null, text: string|null}[]}
 */
function claimEvidence(claims, files) {
  const lines = files.flatMap(({ path, text }) => sourceFileLines(path, text));
  for (const entry of lines) {
    entry.metrics = sourceMetricClaims(entry.text);
    entry.lookup = normalizeFact(stripMarkup(entry.text));
  }
  const seen = new Set();
  const found = [];
  const supports = (entry, { kind, value, zhList }) => (
    kind === 'metric' ? entry.metrics.has(value)
      : zhList ? sourceNamesZhTool(entry.lookup, value)
        : sourceContainsFact(entry.lookup, value));
  for (const claim of claims) {
    const { kind, value } = claim;
    const key = `${kind}\n${value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const hit = lines.find(entry => supports(entry, claim));
    found.push({ kind, value, source: hit?.path ?? null, line: hit?.number ?? null, text: hit?.raw.trim() ?? null });
  }
  return found;
}

/** Line breaks stay, so the line numbers do too. */
function blankSpan(span) {
  return span.replace(/[^\n]/g, ' ');
}

/** Without scripts and styles, and links as their text. */
function sourceFileLines(path, text) {
  const visible = collapseMarkdownLinks(String(text).replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\b[^>]*>/gi, blankSpan), { keepLines: true });
  const raw = String(text).split(/\r?\n/);
  const lines = [];
  visible.split(/\r?\n/).forEach((line, index) => {
    if (line.trim()) lines.push({ path, number: index + 1, text: line, raw: raw[index] });
  });
  return lines;
}

/** "I have 6 months of experience … and will review incidents": the "will" must not turn the 6 months into a plan. */
const PAST_TIME_CLAIM_RE = /\b(?:have|has|had|spent|worked)\s+(?:[\p{L}\p{M}-]+\s+){0,4}\d[\d,.]*\s*\+?\s*(?:months|years|weeks|days)\b/giu;
const PAST_ACHIEVEMENT_VERB_RE = /\b(?:grew|increased|improved|reduced|generated|achieved|delivered|managed|led)\b/i;
// Also without "that": "the 20% I achieved".
const RELATIVE_SUBJECT_RE = /^\s+(?:(?:that|which)\s+)?(?:I|we|you|they|he|she|it|(?:my|our|the)\s+team)\s+(?:(?:had|have|previously|already)\s+)*$/i;
const DURATION_INTRO_RE = /^\s*(?:over|in|within|for|during|across)\b[^,;:]*?\d[\d,.]*\s*\+?\s*(?:days|weeks|months|years)\s*$/i;
// A Turkish plan, only when the number belongs to the change itself. A plan later in the text does not cover it.
const TR_PERCENT_PLAN_RE = /(?<![\p{L}\p{N}])(%\d+(?:[.,]\d+)?)\s+(?:oran[ıI]nda\s+)?\p{L}+(?:(?:may[ıI]|mey[iİ])\s+(?:planl[ıI]yorum|hedefl[iİ]yorum|amaçl[ıI]yorum)|(?:acağ[ıI]m|eceğ[iİ]m))(?![\p{L}\p{M}])/giu;

/** A whole sentence, so "Over 6 months, …" finds the "I will" in its next clause. */
function sentenceBounds(text, index) {
  const isSentenceEnd = (i) => {
    const c = text[i];
    if (c === '\n') return true;
    if (c !== '.' && c !== '!' && c !== '?') return false;
    return !(/\d/.test(text[i - 1] ?? '') && /\d/.test(text[i + 1] ?? ''));
  };
  let start = 0;
  for (let i = index - 1; i >= 0; i--) if (isSentenceEnd(i)) { start = i + 1; break; }
  let end = text.length;
  for (let i = index; i < text.length; i++) if (isSentenceEnd(i)) { end = i; break; }
  return { start, end };
}

function pastClaimMetrics(span, options = {}) {
  const claims = new Set();
  const add = (text) => {
    for (const claim of metricClaims(text, { ...options, keepPlanHorizons: true })) claims.add(claim);
  };
  for (const match of span.matchAll(PAST_TIME_CLAIM_RE)) add(match[0]);
  for (const [index, segment] of span.split(FORWARD_MARKER_RE).entries()) {
    // "will have increased" is a plan. Only this verb is skipped: a later one in the clause still needs proof.
    const firstVerb = PAST_ACHIEVEMENT_VERB_RE.exec(segment);
    const futurePerfect = index > 0 && firstVerb
      && /^\s*(?:already\s+)?have\s+(?:already\s+)?$/i.test(segment.slice(0, firstVerb.index));
    const part = futurePerfect ? segment.slice(firstVerb.index + firstVerb[0].length) : segment;
    for (let i = 0; i < part.length;) {
      const { end } = clauseBounds(part, i, { extendCoordinated: false });
      const clause = part.slice(i, end);
      const verb = clause.search(PAST_ACHIEVEMENT_VERB_RE);
      if (verb >= 0) {
        const beforeVerb = clause.slice(0, verb);
        for (const pattern of PERCENT_CLAIM_PATTERNS) {
          for (const match of beforeVerb.matchAll(pattern)) {
            if (RELATIVE_SUBJECT_RE.test(beforeVerb.slice(match.index + match[0].length))) {
              claims.add(canonicalMetric(match[0]));
            }
          }
        }
        for (const claim of metricClaims(clause.slice(verb), options)) {
          if (claim.endsWith('%')) claims.add(claim);
        }
      }
      i = end + 1;
    }
  }
  return claims;
}

/** Words of planning, or a length of time in a sentence that has them. */
function isPlanAssertion(span, sentence) {
  if (FORWARD_MARKER_RE.test(span)) return true;
  return DURATION_INTRO_RE.test(span) && FORWARD_MARKER_RE.test(sentence);
}

/**
 * The numbers that the person's own answers prove as a plan: "I will read the last 6 months of incident reviews", but not "I
 * have 6 months of experience".
 *
 * @param {string} targetText
 * @param {string[]} planTexts
 * @returns {Set<string>}
 */
function plannedClaims(targetText, planTexts, options = {}) {
  const planText = planTexts.filter(text => typeof text === 'string').join('\n');
  if (!planText.trim()) return new Set();
  // With the plans, which are left out everywhere else: they are the proof here.
  const inPlans = sourceMetricClaims(planText, { ...options, keepPlanHorizons: true });
  // Also counts with a noun that is not in the list: "I will publish 3 plugins".
  const unreadInPlans = unreadCountClaims(planText);
  const forwardUnread = [];
  const pastUnread = new Set();
  const clean = spellNumbers(stripMarkup(targetText, { keepLineBreaks: true }));
  const forward = new Set();
  const past = new Set();
  for (let i = 0; i < clean.length;) {
    const { start, end } = clauseBounds(clean, i);
    const span = clean.slice(start, end);
    const { start: s0, end: s1 } = sentenceBounds(clean, i);
    const sentence = clean.slice(s0, s1);
    const planAssertion = isPlanAssertion(span, sentence);
    const pastInSpan = pastClaimMetrics(span, options);
    const remaining = clean.slice(i, end);
    // Turkish has two letters I, with and without a dot. Only the number of the plan goes, the rest is still checked.
    const nonTurkishPlans = remaining.replace(TR_PERCENT_PLAN_RE, (match, percent) => {
      forward.add(canonicalMetric(percent));
      return match.slice(percent.length);
    });
    for (const claim of metricClaims(nonTurkishPlans, options)) {
      if (pastInSpan.has(claim)) past.add(claim);
      else if (planAssertion) forward.add(claim);
      else past.add(claim);
    }
    // The same for nouns that are not in the list. "I published 3 plugins" is no plan.
    for (const claim of unreadCountClaims(remaining)) {
      // Only what comes after the word of planning: "I published 3 plugins and will publish more".
      if (planAssertion && FORWARD_MARKER_RE.test(remaining.slice(0, claim.index))) forwardUnread.push(claim);
      else pastUnread.add(claim.claim);
    }
    i = end + 1;
  }
  const plannedUnread = forwardUnread
    .filter(claim => !pastUnread.has(claim.claim))
    .filter(claim => unreadInPlans.some(plan => unreadBacks(plan, claim)))
    .map(claim => claim.claim);
  return new Set([
    ...[...forward].filter(claim => inPlans.has(claim) && !past.has(claim)),
    ...plannedUnread,
  ]);
}

/** Names the files that were read, so nobody looks somewhere else. */
function factSourceAdvice({ letterAnswers = false } = {}) {
  if (!letterAnswers) {
    return 'cv.md and article-digest.md do not contain these claims. Add career evidence to one of them. A verified exception belongs in config/cv-facts.json.';
  }
  return [
    'These claims are not in cv.md, article-digest.md, or the answers and inputs supplied for this letter.',
    'Those answers support only a number the letter states as a plan, never an employer, title, tool, or past experience.',
    'Add career evidence to cv.md or article-digest.md.',
    'A plan stays in those answers. Do not copy that plan into cv.md.',
    'A verified exception belongs in config/cv-facts.json.',
  ].join(' ');
}

/** `value` is exactly what allow_facts needs, so the person can copy it. */
function scopeClaimAdvice({ value }) {
  return `the source gives this work a weaker verb than the CV. If the CV is right, add "${value}" to allow_facts in config/cv-facts.json`;
}

/** Throws when something blocks. */
export function assertFacts(targetText, options = {}) {
  const result = verifyFacts(targetText, options);
  if (result.verdict === 'block') {
    const details = [];
    if (result.invented.length) details.push(`metric-like claims absent from sources: ${result.invented.join(', ')}`);
    if (result.unsupportedFacts.length) details.push(`non-metric facts absent from sources: ${result.unsupportedFacts.map((claim) => {
      const { kind, value, sourceLine } = claim;
      if (kind === 'scope') return `${kind}=${value} (source says: ${sourceLine}; ${scopeClaimAdvice(claim)})`;
      if (kind === 'drift') return `${kind}=${value} (source says: ${sourceLine}; ${driftClaimAdvice(claim)})`;
      if (kind === 'hidden' || kind === 'ask-first') return `${kind}=${value} (${withheldClaimAdvice(claim)})`;
      return sourceLine ? `${kind}=${value} (source says: ${sourceLine})` : `${kind}=${value}`;
    }).join(', ')}`);
    if (result.forbidden.length) details.push(`forbidden phrases found: ${result.forbidden.join(', ')}`);
    throw new Error(`Fact check failed${options.label ? ` for ${options.label}` : ''}: ${details.join('; ')}. ${factSourceAdvice({ letterAnswers: Array.isArray(options.planTexts) })}`);
  }
  return result;
}

function parseCliArgs(args) {
  const sourcePaths = [];
  let targetArg = '';
  let configPath = DEFAULT_CONFIG;
  let json = false;
  let help = false;
  const allowAsk = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith('--allow-ask=')) {
      const ids = arg.slice('--allow-ask='.length).split(',').map((id) => id.trim()).filter(Boolean);
      if (!ids.length) throw new Error('--allow-ask= requires an entry id');
      allowAsk.push(...ids);
      continue;
    }
    if (arg === '--source' || arg === '--config') {
      const next = args[i + 1];
      if (!next || next.startsWith('-')) throw new Error(`${arg} requires a path`);
      if (arg === '--source') sourcePaths.push(args[++i]);
      else configPath = args[++i];
    } else if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--json') {
      json = true;
    } else if (arg.startsWith('--')) {
      throw new Error(`unknown option: ${arg}`);
    } else if (!targetArg) {
      targetArg = arg;
    } else {
      throw new Error(`unexpected extra positional argument: ${arg}`);
    }
  }
  return { targetArg, sourcePaths, configPath, json, help, allowAsk };
}

function usage() {
  return `Usage: node engine/verify-cv-facts.mjs <generated-document> [--source path] [--config path] [--allow-ask=<id>[,<id>]] [--json]

Checks generated candidate-facing text for unsupported metrics and explicitly asserted
non-metric facts (employers, titles, tools, delegated-work authorship, scope-verb
inflation, unsourced adoption claims, and bullets whose verb drifted from the
source bullet they restate) absent from source files.
Default sources: cv.md and article-digest.md.
A cover letter also reads the answers supplied for that letter, which support
only a number the letter states as a plan. The rendered letter is not a source.
Default config:  config/cv-facts.json (optional)
--json also lists, under "evidence", the source line behind each claim that passed.
A cv.md entry whose first line under its heading is <!-- visibility: hidden --> is never
evidence, and a document that names it is blocked. <!-- visibility: ask --> works the same
until the run names it: --allow-ask=<id>, the heading as a slug (lowercase, dashes),
after the candidate agreed for this application. An id that names no ask-first entry,
a hidden one, or more than one stops the check with an error.`;
}

export function printAdvisoryFacts(facts = [], print = console.warn) {
  for (const claim of facts) {
    const { kind, value, line, sourceLine } = claim;
    if (kind === 'drift') {
      print(`  - possible verb drift: ${value}`);
      if (line && line !== value) print(`      CV:     ${line}`);
      if (sourceLine) print(`      source: ${sourceLine}`);
      const advice = driftClaimAdvice(claim);
      print(`      ${advice[0].toUpperCase()}${advice.slice(1)}`);
      continue;
    }
    print(`  - unsourced ${kind} claim: ${value}`);
    if (line && line !== value) print(`      CV: ${line}`);
  }
}

/**
 * Every reason for a warning, for the command and for each script that makes a PDF, so none of them leaves one out.
 *
 * @param {{warnings?: string[], advisoryFacts?: object[], unverifiableCounts?: string[], coverage?: {message: string, spans: string[]}|null}} result
 * @param {(line: string) => void} [print]
 */
export function printFactWarnings(result, print = console.warn) {
  for (const phrase of result.warnings ?? []) print(`  - advisory phrase: ${phrase}`);
  printAdvisoryFacts(result.advisoryFacts, print);
  for (const claim of result.unverifiableCounts ?? []) {
    const noun = countedNounWord(countPhraseWords(claim)) ?? claim.trim().split(/\s+/).pop();
    print(`  - count not checked: this CV states "${claim}"; no source counts ${noun}`);
  }
  if (result.coverage) {
    print(`  - not checked: ${result.coverage.message}`);
    for (const span of result.coverage.spans.slice(0, 8)) print(`      ${span}`);
  }
}

/** Gives back the exit code. */
export function runCli(args = process.argv.slice(2)) {
  let parsed;
  try {
    parsed = parseCliArgs(args);
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    return 1;
  }
  if (parsed.help || !parsed.targetArg) {
    console.log(usage());
    return parsed.help ? 0 : 1;
  }
  const targetPath = resolveInputPath(parsed.targetArg);
  if (!existsSync(targetPath)) {
    console.error(`ERROR: target file not found: ${parsed.targetArg}`);
    return 1;
  }
  // A --source that is not there is a typo. Read as empty it would block every claim. article-digest.md may be missing.
  const missingSources = parsed.sourcePaths.filter((p) => !existsSync(resolveInputPath(p)));
  if (missingSources.length > 0) {
    console.error(`ERROR: --source file not found: ${missingSources.join(', ')}`);
    return 1;
  }
  if (parsed.sourcePaths.length === 0 && !existsSync(DEFAULT_SOURCES[0])) {
    console.error(`ERROR: cv.md not found: ${DEFAULT_SOURCES[0]}`);
    return 1;
  }
  try {
    const target = readFileSync(targetPath, 'utf-8');
    // The PDF step has yet to render the links in a built CV.
    const result = verifyFacts(/\.html?$/i.test(targetPath) ? collapseMarkdownLinks(target, { keepLines: true }) : target, {
      sourcePaths: parsed.sourcePaths.length ? parsed.sourcePaths : DEFAULT_SOURCES,
      configPath: parsed.configPath,
      cwd: process.cwd(),
      evidence: parsed.json,
      allowAsk: parsed.allowAsk,
    });
    // On stderr, so --json stays readable, and with every verdict: "passed" would say too much.
    if (result.configMissing) {
      console.error(`⚠️  fact-gate config not found: ${parsed.configPath} — forbidden/advisory phrase checks did not run.`);
    }
    if (parsed.json) {
      console.log(JSON.stringify(result));
      return result.verdict === 'block' ? 1 : 0;
    }
    if (result.verdict === 'pass') {
      console.log(`CV fact check passed: ${basename(targetPath)}`);
      return 0;
    }
    if (result.verdict === 'warn') {
      console.error(`CV fact check warning: ${basename(targetPath)}`);
      printFactWarnings(result, console.error);
      return 0;
    }
    console.error(`CV fact check failed: ${basename(targetPath)}`);
    if (result.invented.length) {
      console.error('\nMetric-like claims absent from sources:');
      for (const claim of result.invented) console.error(`  - ${claim}`);
    }
    if (result.unsupportedFacts.length) {
      console.error('\nNon-metric facts absent from sources:');
      for (const claim of result.unsupportedFacts) {
        const { kind, value, line, sourceLine } = claim;
        console.error(`  - ${kind}: ${value}`);
        if (line && line !== value) console.error(`      CV:     ${line}`);
        if (sourceLine) console.error(`      source: ${sourceLine}`);
        if (kind === 'scope' || kind === 'drift') {
          const advice = kind === 'scope' ? scopeClaimAdvice(claim) : driftClaimAdvice(claim);
          console.error(`      ${advice[0].toUpperCase()}${advice.slice(1)}`);
        }
        if (kind === 'hidden' || kind === 'ask-first') {
          const advice = withheldClaimAdvice(claim);
          console.error(`      ${advice[0].toUpperCase()}${advice.slice(1)}`);
        }
      }
    }
    if (result.forbidden.length) {
      console.error('\nForbidden phrases found:');
      for (const phrase of result.forbidden) console.error(`  - ${phrase}`);
    }
    console.error(`\n${factSourceAdvice()}`);
    return 1;
  } catch (err) {
    if (parsed.json) {
      console.log(JSON.stringify({ verdict: 'block', invented: [], unsupportedFacts: [], advisoryFacts: [], unverifiableCounts: [], forbidden: [], warnings: [], coverage: null, evidence: [], errors: [err.message] }));
      return 1;
    }
    console.error(`ERROR: ${err.message}`);
    return 1;
  }
}

if (isMainModule(import.meta.url)) {
  process.exitCode = runCli();
}
