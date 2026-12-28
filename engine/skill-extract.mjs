#!/usr/bin/env node
/**
 * skill-extract.mjs: the shared list of skills and their spellings, so that a CV that says "k8s"
 * covers a job post that says "Kubernetes".
 */

// analyze-patterns.mjs has a smaller list of its own.
const SKILL_TOKENS = [
  // Languages
  'JavaScript', 'TypeScript', 'Python3', 'Python', 'Ruby', 'Java', 'Golang', 'Rust', 'PHP',
  'Kotlin', 'Swift', 'Scala', 'Elixir', 'C\\+\\+', 'C#', 'C Sharp', '\\.NET', 'dotnet', 'SQL',
  // Frontend / frameworks
  // "Vue" is also a French noun ("une vue d'ensemble", "point de vue"), so it does not count before
  // d/de/des/du/sur or after a French determiner or adjective. A version makes it the framework again
  // ("de Vue 3"). "Vue en" counts only before a word such as "production".
  // "Next JS" and the like are listed, because the space would split the name in two.
  'React Native', 'ReactJS', 'React JS', 'React', 'Angular', 'Vue\\.?js', 'Vue JS', '(?:Vue(?=\\s+\\d)|(?<!\\b(?:de|du|des|une|un|la|le|les|cette|ce|cet|mon|ma|ton|ta|son|sa|par|bon|bonne|beau|bel|belle|nouveau|nouvel|nouvelle|meilleur|meilleure|autre|tout|toute|m\\u00eame|meme|seul|seule|petit|petite|grand|grande|premier|premi\\u00e8re|premiere)\\s+)Vue(?!\\s+(?:d|de|des|du|sur)(?!\\w)|\\s+d[\'\u2019])(?!\\s+en(?!\\w)(?!\\s*(?:production|d\\u00e9veloppement|developpement|dev|\\u00e9quipe|equipe|test)(?!\\w))))', 'Svelte', 'Next\\.?js', 'Next JS',
  'Django', 'Flask', 'FastAPI', 'Rails', 'Laravel', 'Symfony', 'Spring',
  'Node\\.?js', 'NodeJS', 'Node JS', 'ASP\\.NET',
  // Data stores
  'MongoDB', 'Mongo', 'MySQL', 'PostgreSQL', 'Postgres', 'Redis', 'Elasticsearch',
  'Snowflake', 'BigQuery', 'Databricks', 'DynamoDB', 'Cassandra',
  // APIs / messaging
  'GraphQL', 'gRPC', 'Kafka', 'RabbitMQ',
  // Cloud / infra
  'AWS', 'Amazon Web Services', 'GCP', 'Google Cloud Platform', 'Google Cloud', 'Azure', 'Docker', 'Kubernetes', 'k8s', 'Terraform',
  'Ansible', 'Helm', 'Jenkins', 'GitHub Actions', 'GitLab CI', 'Git', 'CI/CD', 'CICD',
  'Prometheus', 'Grafana', 'Datadog', 'Supabase', 'Inngest', 'Linux',
  // Data / ML / AI
  'PyTorch', 'TensorFlow', 'scikit-learn', 'Scikit Learn', 'Pandas', 'NumPy', 'Spark', 'PySpark',
  'Airflow', 'dbt', 'MLOps', 'MLflow', 'LangChain', 'LlamaIndex',
  'Hugging Face', 'RAG', 'LLMs?', 'Prompt Engineering',
  'Machine Learning', 'Computer Vision', 'NLP',
  // Two skills, no alias between them: job posts ask for each by its own name.
  'Function Calling', 'Tool Calling',
  // Other spellings, each with one name in CANONICAL. upskill compares by that name, so a spelling
  // that is missing turns a skill on the CV into a gap.
  // No verb forms ('fine-tune'): "fine-tune campaign spend" is not about models. The noun is matched
  // by FINE_TUNING_PATTERN.
  'HuggingFace', 'Hugging-Face', 'ML Ops', 'ML-Ops', 'sklearn',
  'Retrieval-Augmented Generation', 'Retrieval Augmented Generation',
  'Large Language Models?', 'Natural Language Processing',
  // Analytics / enterprise
  'Tableau', 'Power BI', 'PowerBI', 'Looker', 'Salesforce', 'SAP', 'Oracle',
  // Work tracking and design
  'Jira', 'Figma',
  // Testing
  'JUnit', 'TestNG', 'NUnit', 'xUnit', 'MSTest', 'Cucumber', 'Mockito',
  'Jest', 'pytest', 'Selenium', 'Playwright', 'Cypress', 'Karate', 'Postman',
  'TDD', 'BDD',
  // Observability. 'ELK' is also an animal and a town.
  'OpenTelemetry', 'OTel', 'ELK', 'Splunk', 'CloudWatch',
  // Certificates and methods. The longest form comes first, so that 'Lean Six Sigma' wins over 'Six
  // Sigma'. Every usual spelling is here: a missing one tells people to earn what they already have.
  'PMI-ACP', 'PMI ACP', 'PgMP', 'CAPM', 'PMBOK', 'PMP',
  'PRINCE2', 'PRINCE 2',
  'Certified Scrum Product Owner', 'Certified ScrumMaster', 'Certified Scrum Master', 'CSPO',
  'ITIL', 'COBIT', 'TOGAF',
  'Lean Six Sigma', 'Lean Six-Sigma', 'Six Sigma', 'Six-Sigma',
  'CISSP', 'CISM', 'CIPP',
  // Not 'CSM': in job posts it mostly means Customer Success Manager, and every such post would seem
  // to ask for a certificate. 'SAFe' is matched below, with its case.

  // Marketing and revenue operations, the longest form first
  'Account-Based Marketing', 'Account Based Marketing', 'ABM',
  'Demand-Side Platform', 'Demand Side Platform', 'DSPs', 'DSP',
  // Only the media senses of the word, see below.
  'Programmatic Advertising', 'Programmatic Display', 'Programmatic Media',
  'Programmatic Buying',
  'Media Agency Management', 'Media Agencies', 'Media Agency',
  'Demand Generation', 'Demand Gen',
  'Marketing Automation', 'Marketing Operations',
  'Revenue Operations', 'RevOps',
  'Lifecycle Marketing', 'Growth Marketing', 'Product Marketing',
  'Partner Marketing', 'Performance Marketing', 'Field Marketing',
  'Content Marketing', 'Email Marketing',
  'Paid Media', 'Paid Social', 'Paid Search',
  'Conversion Rate Optimization',
  'Marketing Mix Modeling', 'Media Mix Modeling', 'Incrementality',
  'Lead Scoring', 'Marketing Attribution',
  'SEMrush', 'SEO', 'SEM', 'PPC',
  // Platforms, so that what a marketing CV lists counts as known
  'HubSpot', 'Marketo', 'Pardot', 'Braze', 'Klaviyo', 'OneSignal', 'Intercom',
  'Ahrefs', 'Demandbase', '6sense', 'Google Tag Manager', 'Google Analytics',
  'Google Ads', 'GA4', 'Amplitude', 'Mixpanel', 'n8n', 'Zapier',
  // Left out, because the other meaning would make a gap of everyday text: 'CRO' (Chief Revenue
  // Officer), 'GEO' (geography), 'Programmatic' alone ("programmatic access to the API"), 'Segment',
  // 'Iterable' (a term in code), 'MOps' and 'MMM'.
];

// With its case: "a safe environment" names no certificate. "SAFe 6" and "(SAFe)" count.
const SAFE_CERT_PATTERN = /(?<!\w)SAFe(?!\w)/;

// Between two words there can be several spaces or a tab, but no line break: "Product" at the end of
// one line and "Marketing" on the next are not one skill.
const spaced = (token) => token.replace(/ /g, '[ \\t]+');

// \b fails next to a symbol, so C++, C# and .NET would never match. These two do.
const SKILL_PATTERN = new RegExp(
  '(?<!\\w)(?:' + SKILL_TOKENS.map(spaced).join('|') + ')(?!\\w)',
  'gi'
);

// With its case, because "go" is an everyday word, and not before a hyphen ("Go-to-market", "Go-live").
// "Golang" comes in through the list above.
const GO_SKILL_PATTERN = /(?<!\w)Go(?![\w-])/;

// Where grammar asks for a capital, so that a capital says nothing: the start of a line, after the end
// of a sentence, after a list marker. Not a start: a line after one that ends in "or" or "and", unless
// it opens with a marker, and the text after the period of "e.g." or "i.e.".
// A blank line is no start of its own: trying each one reads the rest of the run again, and thousands
// in a row took seconds.
const SENTENCE_START = String.raw`(?:^(?![^\S\r\n\u2028\u2029]*[\r\n\u2028\u2029])(?<!\b(?:or|and)[ \t]*\r?\n?)|^(?=[ \t]*[-*+•·])|(?<![Ee]\.[Gg]|[Ii]\.[Ee])[.!?])\s*(?:[-*+•·]\s*)?`;

// There the verb has a capital too: "Go above and beyond", "Go to market". extractSkills() takes these
// out before it looks for the language. A list item such as "- Go to build our CLIs" is lost with
// them, which is the cheaper mistake.
const GO_VERB_OPENER = new RegExp(String.raw`${SENTENCE_START}Go\s+(?:[Aa]bove|[Bb]eyond|[Tt]he|[Tt]o|[Ll]ive)\b`, 'gm');

// With its case, because of the verb ("excel in a fast-paced environment"). A text that writes "excel"
// is missed, but a verb that matched would report a requirement the job post never made.
// 'Agile' is not here: case does not tell the method from "agile and adaptable".
const EXCEL_SKILL_PATTERN = /(?<!\w)Excel(?!\w)/;

// At such a start "Excel at" and "Excel in" can be the verb. A level alone names the spreadsheet
// ("Excel at advanced level"). A subject after the level must name a feature of a spreadsheet.
const EXCEL_VERB_OPENER = new RegExp(String.raw`${SENTENCE_START}Excel\s+(at|in)\b`, 'gm');
const EXCEL_PROFICIENCY_LEVEL = /^[ \t]+(?:an?[ \t]+)?(?:basic|intermediate|advanced|expert)[ \t]+level\b[ \t]*/;
const EXCEL_LEVEL_OF_PHRASE = /^(?:(?:\r\n|[\r\n\u2028\u2029])[ \t]*)?of\b([ \t]+proficiency\b)?/i;
const EXCEL_PROFICIENCY_SUBJECT = /^(?:(?:\r\n|[\r\n\u2028\u2029])[ \t]*)?(?:in|at|with)\b/i;
const EXCEL_LEVEL_QUALIFIER = /^[,;:(][ \t]*(?:(?:\r\n|[\r\n\u2028\u2029])[ \t]*)?(?:especially|particularly)[ \t]+(?:in|at|with)\b/i;
const EXCEL_QUALIFIER_END = /[,;.!?)]|(?:\r\n|\r(?!\n)|[\n\u2028\u2029])[ \t]*(?=[\r\n\u2028\u2029•·]|(?:[-*+]|\d+[.)]|#{1,6})[ \t])/;
const EXCEL_FEATURE = /\b(?:pivot\s*tables?|spreadsheets?|workbooks?|formulas?|macros?|VBA|[HVX]LOOKUP|Power\s+Query)\b/i;

// The periods in "e.g." and "i.e." do not end the qualifier.
const LATIN_ABBREVIATION = /\b(?:e\.g|i\.e)\./gi;

function hasExcelFeature(clause) {
  const end = clause.replace(LATIN_ABBREVIATION, abbr => abbr.replace(/\./g, ' ')).search(EXCEL_QUALIFIER_END);
  return EXCEL_FEATURE.test(end === -1 ? clause : clause.slice(0, end));
}

function isExcelProficiency(afterAt) {
  const level = EXCEL_PROFICIENCY_LEVEL.exec(afterAt);
  if (!level) return false;

  let continuation = afterAt.slice(level[0].length);
  const ofPhrase = EXCEL_LEVEL_OF_PHRASE.exec(continuation);
  if (ofPhrase) {
    if (!ofPhrase[1]) return false;
    continuation = continuation.slice(ofPhrase[0].length).replace(/^[ \t]+/, '');
    const subject = EXCEL_PROFICIENCY_SUBJECT.exec(continuation);
    if (subject) return hasExcelFeature(continuation.slice(subject[0].length));
  }
  if (!/^(?:$|[\r\n\u2028\u2029.,;:()])/.test(continuation)) return false;

  const qualifier = EXCEL_LEVEL_QUALIFIER.exec(continuation);
  return !qualifier || hasExcelFeature(continuation.slice(qualifier[0].length));
}

// Case does not help here: "Fine-tuning the funnel" is everyday work. The skill counts only as an entry
// of its own in a list ("PyTorch, Fine-tuning, RAG"), right beside the word "model", or on a line with
// a model skill (MODEL_SKILLS).
const FINE_TUNING_PATTERN = /(?<!\w)fine[- ]?tuning(?!\w)/i;

// Right beside it only: "fine-tuning dbt models" is analytics work.
const MODEL_FINE_TUNING =
  /(?<!\w)models?\s+fine[- ]?tuning(?!\w)|(?<!\w)fine[- ]?tuning\s+(?:of\s+)?models?(?!\w)/i;

// What stands between the entries of a list. Captured, so that split() keeps it: the piece before a
// colon is a label, not an entry ("Fine-tuning: dbt models to cut warehouse spend").
const LIST_ENTRY_SEPARATOR = /([,;:|/()[\]"•·])/;

// The skill and nothing else, apart from a bullet, emphasis or a period.
const FINE_TUNING_ENTRY = /^(?:[-*+]\s+)?[*_]*fine[- ]?tuning[*_.]*$/i;

// Skills that put a line in model territory. No data tools: "fine-tuning Spark jobs" is performance work.
const MODEL_SKILLS = new Set([
  'PyTorch', 'TensorFlow', 'scikit-learn', 'MLOps', 'MLflow', 'LangChain',
  'LlamaIndex', 'Hugging Face', 'RAG', 'LLMs', 'Prompt Engineering',
  'Computer Vision', 'NLP',
]);

// Lowercase → the spelling to show, taken from SKILL_TOKENS without its pattern signs.
const DISPLAY = Object.fromEntries(
  SKILL_TOKENS.map(t => {
    const display = t.replace(/\\/g, '').replace(/\?/g, '');
    return [display.toLowerCase(), display];
  })
);

// Spellings of the SAME skill only. "cloud" must never count as knowing AWS: it would hide a real gap.
const CANONICAL = {
  'k8s': 'Kubernetes',
  'golang': 'Go',
  'postgres': 'PostgreSQL',
  'nodejs': 'Node.js', 'node.js': 'Node.js', 'nodejs.': 'Node.js',
  'vuejs': 'Vue.js', 'vue.js': 'Vue.js',
  'nextjs': 'Next.js', 'next.js': 'Next.js',
  'llm': 'LLMs', 'llms': 'LLMs',
  'finetuning': 'Fine-tuning', 'fine-tuning': 'Fine-tuning',
  'fine tuning': 'Fine-tuning',
  'power bi': 'Power BI', 'powerbi': 'Power BI',
  'github actions': 'GitHub Actions',
  'gitlab ci': 'GitLab CI',
  'ci/cd': 'CI/CD', 'cicd': 'CI/CD', 'ci cd': 'CI/CD',
  'hugging face': 'Hugging Face',
  'react native': 'React Native',
  'prompt engineering': 'Prompt Engineering',
  'computer vision': 'Computer Vision',
  'scikit-learn': 'scikit-learn', 'scikit learn': 'scikit-learn',
  'c++': 'C++', 'c#': 'C#', '.net': '.NET',
  'reactjs': 'React', 'react.js': 'React',
  'mongo': 'MongoDB',
  'amazon web services': 'AWS',
  'google cloud platform': 'GCP', 'google cloud': 'GCP',
  'c sharp': 'C#', 'dotnet': '.NET',
  'python3': 'Python',
  'nlp': 'NLP', 'rag': 'RAG', 'sql': 'SQL', 'aws': 'AWS', 'gcp': 'GCP',
  'grpc': 'gRPC', 'dbt': 'dbt', 'mlops': 'MLOps', 'mlflow': 'MLflow',
  'otel': 'OpenTelemetry',
  'huggingface': 'Hugging Face', 'hugging-face': 'Hugging Face',
  'ml ops': 'MLOps', 'ml-ops': 'MLOps',
  'react js': 'React', 'vue': 'Vue.js', 'vue js': 'Vue.js',
  'next js': 'Next.js', 'node js': 'Node.js',
  'sklearn': 'scikit-learn',
  // PySpark is Spark's Python API, so who lists it knows Spark.
  'pyspark': 'Spark',
  'large language model': 'LLMs', 'large language models': 'LLMs',
  'retrieval-augmented generation': 'RAG', 'retrieval augmented generation': 'RAG',
  'natural language processing': 'NLP',
  // Certificates and methods
  'pmp': 'PMP', 'pmi-acp': 'PMI-ACP', 'pgmp': 'PgMP', 'capm': 'CAPM',
  'pmbok': 'PMBOK', 'prince2': 'PRINCE2', 'cspo': 'CSPO',
  'certified scrummaster': 'Certified ScrumMaster',
  'itil': 'ITIL', 'cobit': 'COBIT', 'togaf': 'TOGAF',
  'lean six sigma': 'Lean Six Sigma', 'six sigma': 'Six Sigma',
  'cissp': 'CISSP', 'cism': 'CISM', 'cipp': 'CIPP',
  'certified scrum master': 'Certified ScrumMaster',
  'certified scrum product owner': 'CSPO',
  'pmi acp': 'PMI-ACP',
  'prince 2': 'PRINCE2',
  'lean six-sigma': 'Lean Six Sigma',
  'six-sigma': 'Six Sigma',
  // Marketing and revenue operations
  'account-based marketing': 'ABM', 'account based marketing': 'ABM',
  'demand-side platform': 'DSP', 'demand side platform': 'DSP', 'dsps': 'DSP',
  // One name, so that one skill does not become four gaps.
  'programmatic advertising': 'Programmatic',
  'programmatic display': 'Programmatic',
  'programmatic media': 'Programmatic',
  'programmatic buying': 'Programmatic',
  // Working with media agencies is one skill too.
  'media agency management': 'Media Agency Management',
  'media agencies': 'Media Agency Management',
  'media agency': 'Media Agency Management',
  'demand gen': 'Demand Generation',
  'revenue operations': 'RevOps',
  'marketing mix modeling': 'Media Mix Modeling',
  // Not here: 'demandbase' for ABM. A seat in the tool is not running such a program, and the alias
  // would hide that gap.
  // Not here: 'safe'. canonicalize() lowercases first, so the everyday word would become the certificate.
};

/**
 * The one name of a skill: 'k8s' → 'Kubernetes', 'graphql' → 'GraphQL'. An unknown word comes back as it is.
 * @param {string} token
 * @returns {string}
 */
export function canonicalize(token) {
  // The keys above have single spaces.
  const key = token.toLowerCase().replace(/\s+/g, ' ');
  // Never title case: "Graphql" would match nothing on the other side.
  return CANONICAL[key] || DISPLAY[key] || token;
}

/**
 * Whether `line` lists fine-tuning as an entry of its own.
 * @param {string} line
 * @returns {boolean}
 */
function listsFineTuning(line) {
  const parts = line.split(LIST_ENTRY_SEPARATOR);
  for (let i = 0; i < parts.length; i += 2) {
    if (parts[i + 1] !== ':' && FINE_TUNING_ENTRY.test(parts[i].trim())) return true;
  }
  return false;
}

/**
 * Whether any line of `text` names fine-tuning as the skill (see FINE_TUNING_PATTERN).
 * @param {string} text
 * @returns {boolean}
 */
function mentionsFineTuning(text) {
  for (const line of text.split('\n')) {
    if (!FINE_TUNING_PATTERN.test(line)) continue;
    if (MODEL_FINE_TUNING.test(line)) return true;
    if (listsFineTuning(line)) return true;
    for (const m of line.matchAll(SKILL_PATTERN)) {
      if (MODEL_SKILLS.has(canonicalize(m[0]))) return true;
    }
  }
  return false;
}

/**
 * The skills a text names, each under its one name.
 * @param {string} text
 * @returns {Set<string>}
 */
export function extractSkills(text) {
  if (!text) return new Set();
  const found = new Set();
  for (const m of text.matchAll(SKILL_PATTERN)) {
    found.add(canonicalize(m[0]));
  }
  if (GO_SKILL_PATTERN.test(text.replace(GO_VERB_OPENER, ' '))) found.add('Go');
  if (SAFE_CERT_PATTERN.test(text)) found.add('SAFe');
  const withoutExcelVerbs = text.replace(EXCEL_VERB_OPENER, (match, preposition, offset) =>
    preposition === 'at' && isExcelProficiency(text.slice(offset + match.length)) ? match : ' ');
  if (EXCEL_SKILL_PATTERN.test(withoutExcelVerbs)) found.add('Excel');
  if (mentionsFineTuning(text)) found.add('Fine-tuning');
  return found;
}
