import { pass, fail, ROOT } from './helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\nskill-extract.mjs (shared skill tokenizer)');

try {
  const { extractSkills, canonicalize } = await import(pathToFileURL(join(ROOT, 'engine/skill-extract.mjs')).href);

  const s1 = extractSkills('Needs k8s, golang and Postgres experience; NodeJS a plus');
  for (const expected of ['Kubernetes', 'Go', 'PostgreSQL', 'Node.js']) {
    if (!s1.has(expected)) fail(`extractSkills missing canonical ${expected} (got ${[...s1].join(',')})`);
  }
  if ([...s1].every(x => x !== 'k8s' && x !== 'Postgres')) pass('extractSkills canonicalizes k8s→Kubernetes, golang→Go, Postgres→PostgreSQL, NodeJS→Node.js');
  else fail(`extractSkills left a raw alias in the set: ${[...s1].join(',')}`);

  // \b boundaries would drop all four.
  const s1b = extractSkills('Requires C++ and C# on .NET, plus SQL.');
  if (['C++', 'C#', '.NET', 'SQL'].every(x => s1b.has(x))) pass('extractSkills matches symbol-edge skills C++/C#/.NET/SQL');
  else fail(`extractSkills symbol skills => ${[...s1b].join(',')}`);

  const s1d = extractSkills('Skills: Go, Rust, TypeScript');
  const s1e = extractSkills('willing to go the extra mile; ready to GO live');
  const s1f = extractSkills('Own the Go-to-market strategy and Go-live support');
  const s1g = extractSkills('Backend in Go/Rust (Go preferred). We ship Go.');
  if (s1d.has('Go') && !s1e.has('Go') && !s1f.has('Go') && s1g.has('Go')) {
    pass('extractSkills Go pass: capitalized/punctuation-adjacent count; prose "go"/"GO" and Go-to-market/Go-live do not');
  } else {
    fail(`extractSkills Go handling => list=${s1d.has('Go')} prose=${s1e.has('Go')} hyphen=${s1f.has('Go')} punct=${s1g.has('Go')}`);
  }

  // A line that opens with "Go" is usually the verb.
  const goNamed = ['Go or Rust in production', '- Go, Python and SQL', 'Go is a plus.', '- Go tooling and modules',
    'Python or Go to build backend services', 'Go above and beyond. Go or Rust in production',
    'Python or\nGo to build backend services', 'Python or\r\nGo to build backend services', 'Kotlin and\nGo to build services',
    'Kotlin and \nGo to build services', 'Use e.g. Go to build backend services', 'A compiled language, i.e. Go to build CLIs',
    'Pick a compiled language. E.g. Go to build backend services', 'A compiled language, I.E. Go to build CLIs'];
  const goVerbs = ['Go above and beyond for our customers', '- Go beyond the brief when it matters', '* Go the extra mile for a colleague',
    'Be a champion for our customers. Go above and beyond.', '- Go to market strategy for new regions', '- Go live with the new system',
    'Go To Market Lead', '## What we value\n- Go above and beyond for our customers',
    'Responsibilities\nGo above and beyond for our customers', 'Sales Director\nGo above and beyond for our customers',
    '- Mentor colleagues; and\n  - Go above and beyond', 'We hire across the U.S. Go above and beyond for our customers.'];
  const goMissed = goNamed.filter(text => !extractSkills(text).has('Go'));
  const goLeaks = goVerbs.filter(text => extractSkills(text).has('Go'));
  if (goMissed.length === 0 && goLeaks.length === 0) {
    pass('extractSkills Go pass: a sentence, list item or line that opens "Go above", "Go beyond", "Go the", "Go to" or "Go live" is the verb, also after "U.S." and as a list item after "and"; the language still counts after it, inside a sentence, on a line that goes on after "or"/"and", and after "e.g." or "i.e." in any letter case');
  } else {
    fail(`Go verb openers => missed=${goMissed.join(' | ')} leaked=${goLeaks.join(' | ')}`);
  }

  const s1c = extractSkills('familiar with graphql, pytorch and postgresql');
  if (['GraphQL', 'PyTorch', 'PostgreSQL'].every(x => s1c.has(x))) pass('extractSkills lowercase mentions resolve to canonical casing');
  else fail(`extractSkills lowercase canonical => ${[...s1c].join(',')}`);

  const cv = extractSkills('Expert in Java and AWS.');
  if (!cv.has('JavaScript') && cv.has('Java') && cv.has('AWS')) pass('extractSkills does not let "Java" swallow "JavaScript"');
  else fail(`extractSkills Java/JavaScript boundary => ${[...cv].join(',')}`);

  if (canonicalize('k8s') === 'Kubernetes' && canonicalize('graphql') === 'GraphQL' && canonicalize('SomeNicheFramework') === 'SomeNicheFramework') {
    pass('canonicalize maps aliases + display casing and passes unknown tokens through unchanged');
  } else {
    fail(`canonicalize => k8s=${canonicalize('k8s')} graphql=${canonicalize('graphql')} unknown=${canonicalize('SomeNicheFramework')}`);
  }

  // 'SAFe' must never come from the word "safe". A token with no CANONICAL entry is title-cased silently.
  const certificationCases = [
    ['pmp', 'PMP'],
    ['pmi-acp', 'PMI-ACP'],
    ['pgmp', 'PgMP'],
    ['capm', 'CAPM'],
    ['pmbok', 'PMBOK'],
    ['prince2', 'PRINCE2'],
    ['certified scrummaster', 'Certified ScrumMaster'],
    ['cspo', 'CSPO'],
    ['itil', 'ITIL'],
    ['cobit', 'COBIT'],
    ['togaf', 'TOGAF'],
    ['lean six sigma', 'Lean Six Sigma'],
    ['six sigma', 'Six Sigma'],
    ['cissp', 'CISSP'],
    ['cism', 'CISM'],
    ['cipp', 'CIPP'],
    // The CV and the post may spell one credential differently: both must give the same name.
    ['certified scrum master', 'Certified ScrumMaster'],
    ['certified scrum product owner', 'CSPO'],
    ['pmi acp', 'PMI-ACP'],
    ['prince 2', 'PRINCE2'],
    ['lean six-sigma', 'Lean Six Sigma'],
    ['six-sigma', 'Six Sigma'],
  ];
  const certFailures = [];
  for (const [raw, display] of certificationCases) {
    const found = extractSkills(`Requires ${raw} certification.`);
    if (!found.has(display)) certFailures.push(`extract "${raw}" => ${[...found].join(',') || '(none)'}`);
    if (canonicalize(raw) !== display) certFailures.push(`canonicalize("${raw}") => ${canonicalize(raw)}`);
  }
  if (certFailures.length === 0) {
    pass(`extractSkills + canonicalize cover all ${certificationCases.length} certification tokens`);
  } else {
    fail(`certification coverage => ${certFailures.join(' | ')}`);
  }

  const lss = extractSkills('Lean Six Sigma Black Belt preferred.');
  if (lss.has('Lean Six Sigma') && !lss.has('Six Sigma')) pass('extractSkills prefers "Lean Six Sigma" over the shorter "Six Sigma"');
  else fail(`extractSkills Lean Six Sigma precedence => ${[...lss].join(',')}`);

  const certs = extractSkills('PMP and PMI-ACP required; ITIL and CISSP preferred; SAFe a plus.');
  if (certs.has('PMP') && certs.has('PMI-ACP') && certs.has('ITIL') && certs.has('CISSP') && certs.has('SAFe')) {
    pass('extractSkills recognizes certifications alongside the case-sensitive SAFe match');
  } else {
    fail(`extractSkills certifications => ${[...certs].join(',')}`);
  }

  const prose = extractSkills('Maintain a safe working environment; safety is our priority.');
  if (!prose.has('SAFe')) pass('extractSkills does not read the word "safe" in prose as the SAFe certification');
  else fail(`extractSkills prose-safe boundary => ${[...prose].join(',')}`);

  // 'SAFety' differs only by what follows it, and 'SAFe 6' must still match.
  const safetyProse = extractSkills('SAFety training programs run quarterly.');
  if (!safetyProse.has('SAFe')) pass('extractSkills does not read "SAFety" as the SAFe certification (trailing word boundary)');
  else fail(`extractSkills SAFety boundary => ${[...safetyProse].join(',')}`);

  const safeVersioned = extractSkills('SAFe 6 rollout experience required.');
  if (safeVersioned.has('SAFe')) pass('extractSkills still matches the versioned "SAFe 6" form');
  else fail(`extractSkills SAFe 6 => ${[...safeVersioned].join(',') || '(none)'}`);

  if (canonicalize('safe') === 'safe' && canonicalize('SAFe') === 'SAFe') {
    pass('canonicalize leaves "safe" unchanged and does not fold it into "SAFe"');
  } else {
    fail(`canonicalize safe-boundary => safe=${canonicalize('safe')} SAFe=${canonicalize('SAFe')}`);
  }

  // In job posts 'CSM' mostly means Customer Success Manager. The second check stops it becoming a token.
  const csm = extractSkills('This role is part Customer Success Manager (CSM), partnered with an AE.');
  if (!csm.has('Certified ScrumMaster')) pass('extractSkills does not treat "CSM" as a certification (Customer Success Manager collision)');
  else fail(`extractSkills CSM collision => ${[...csm].join(',')}`);

  const csmAlone = extractSkills('CSM required.');
  if (!csmAlone.has('CSM') && !csmAlone.has('Certified ScrumMaster')) {
    pass('extractSkills does not admit a standalone "CSM" as a skill under any name');
  } else {
    fail(`extractSkills standalone CSM => ${[...csmAlone].join(',')}`);
  }

  const marketingCases = [
    ['ABM', 'ABM'],
    ['account-based marketing', 'ABM'],
    ['account based marketing', 'ABM'],
    ['DSP', 'DSP'],
    ['demand-side platform', 'DSP'],
    ['demand side platform', 'DSP'],
    ['programmatic display', 'Programmatic'],
    ['programmatic advertising', 'Programmatic'],
    ['programmatic media', 'Programmatic'],
    ['media agency management', 'Media Agency Management'],
    ['media agency', 'Media Agency Management'],
    ['demand generation', 'Demand Generation'],
    ['demand gen', 'Demand Generation'],
    ['marketing automation', 'Marketing Automation'],
    ['marketing operations', 'Marketing Operations'],
    ['revenue operations', 'RevOps'],
    ['revops', 'RevOps'],
    ['lifecycle marketing', 'Lifecycle Marketing'],
    ['product marketing', 'Product Marketing'],
    ['partner marketing', 'Partner Marketing'],
    ['performance marketing', 'Performance Marketing'],
    ['growth marketing', 'Growth Marketing'],
    ['field marketing', 'Field Marketing'],
    ['content marketing', 'Content Marketing'],
    ['email marketing', 'Email Marketing'],
    ['paid media', 'Paid Media'],
    ['paid social', 'Paid Social'],
    ['paid search', 'Paid Search'],
    ['conversion rate optimization', 'Conversion Rate Optimization'],
    ['marketing mix modeling', 'Media Mix Modeling'],
    ['media mix modeling', 'Media Mix Modeling'],
    ['seo', 'SEO'],
    ['sem', 'SEM'],
    ['ppc', 'PPC'],
    ['hubspot', 'HubSpot'],
    ['marketo', 'Marketo'],
    ['pardot', 'Pardot'],
    ['braze', 'Braze'],
    ['klaviyo', 'Klaviyo'],
    ['onesignal', 'OneSignal'],
    ['intercom', 'Intercom'],
    ['semrush', 'SEMrush'],
    ['ahrefs', 'Ahrefs'],
    ['demandbase', 'Demandbase'],
    ['6sense', '6sense'],
    ['google ads', 'Google Ads'],
    ['google analytics', 'Google Analytics'],
    ['ga4', 'GA4'],
    ['google tag manager', 'Google Tag Manager'],
    ['amplitude', 'Amplitude'],
    ['mixpanel', 'Mixpanel'],
    ['n8n', 'n8n'],
    ['zapier', 'Zapier'],
  ];
  const marketingFailures = [];
  for (const [raw, display] of marketingCases) {
    const found = extractSkills(`Experience with ${raw} required.`);
    if (!found.has(display)) marketingFailures.push(`extract "${raw}" => ${[...found].join(',') || '(none)'}`);
    if (canonicalize(raw) !== display) marketingFailures.push(`canonicalize("${raw}") => ${canonicalize(raw)}`);
  }
  if (marketingFailures.length === 0) {
    pass(`extractSkills + canonicalize cover all ${marketingCases.length} marketing/GTM tokens`);
  } else {
    fail(`marketing vocabulary coverage => ${marketingFailures.join(' | ')}`);
  }

  const mktPrecedence = extractSkills('Own media agency management and account-based marketing.');
  if (mktPrecedence.has('Media Agency Management') && mktPrecedence.has('ABM')) {
    pass('extractSkills prefers the longest marketing form ("Media Agency Management", "Account-Based Marketing")');
  } else {
    fail(`marketing precedence => ${[...mktPrecedence].join(',')}`);
  }

  const realGap = extractSkills(
    "ABM: 'Building a world-class Account-Based Marketing capability' is a CORE REMIT, " +
    "and 'deep expertise across… ABM' sits in the basic quals"
  );
  if (realGap.has('ABM')) pass('extractSkills finds ABM in a report-shaped soft_gap sentence');
  else fail(`soft_gap sentence => ${[...realGap].join(',') || '(none)'}`);

  // Left out on purpose: each has an everyday meaning that would invent gaps.

  const cro = extractSkills('This role reports to the CRO and partners with Sales.');
  if (!cro.has('CRO') && !cro.has('Conversion Rate Optimization')) {
    pass('extractSkills does not treat "CRO" as a skill (Chief Revenue Officer collision)');
  } else {
    fail(`CRO collision => ${[...cro].join(',')}`);
  }

  const geo = extractSkills('Supports customers across the EMEA geo and the APAC geo.');
  if (!geo.has('GEO')) pass('extractSkills does not read a geography "geo" as Generative Engine Optimization');
  else fail(`GEO collision => ${[...geo].join(',')}`);

  const progAccess = extractSkills('Provides programmatic access to the billing API.');
  if (!progAccess.has('Programmatic')) {
    pass('extractSkills does not read "programmatic access" as programmatic media buying');
  } else {
    fail(`programmatic-access collision => ${[...progAccess].join(',')}`);
  }

  const segmentProse = extractSkills('Define the enterprise segment and re-route each segment through the journey.');
  if (!segmentProse.has('Segment')) pass('extractSkills does not read an audience "segment" as the Segment CDP');
  else fail(`Segment collision => ${[...segmentProse].join(',')}`);

  // 'Iterable' is also a programming word, and jd-skill-gap reads engineering posts.
  const iterableProse = extractSkills('The function accepts any iterable and returns a generator.');
  if (!iterableProse.has('Iterable')) pass('extractSkills does not read a programming "iterable" as the Iterable ESP');
  else fail(`Iterable collision => ${[...iterableProse].join(',')}`);

  // Demandbase is a tool, not an ABM program: an alias would hide a real gap.
  if (canonicalize('demandbase') === 'Demandbase' && canonicalize('abm') === 'ABM') {
    pass('canonicalize keeps Demandbase and ABM distinct (platform familiarity is not program ownership)');
  } else {
    fail(`Demandbase/ABM conflation => demandbase=${canonicalize('demandbase')} abm=${canonicalize('abm')}`);
  }

  const dbOnly = extractSkills('**Paid:** Google Ads, Demandbase');
  if (dbOnly.has('Demandbase') && !dbOnly.has('ABM')) {
    pass('a CV line listing Demandbase does not put ABM in the known-skills set');
  } else {
    fail(`Demandbase line leaked ABM => ${[...dbOnly].join(',')}`);
  }

  const semBoundary = extractSkills('Search: SEMrush, Google Ads/AdWords');
  if (semBoundary.has('SEMrush') && !semBoundary.has('SEM')) {
    pass('extractSkills matches SEMrush without also firing the shorter SEM token');
  } else {
    fail(`SEM/SEMrush boundary => ${[...semBoundary].join(',')}`);
  }
  const qaCases = [
    ['junit', 'JUnit'], ['testng', 'TestNG'], ['nunit', 'NUnit'],
    ['xunit', 'xUnit'], ['mstest', 'MSTest'], ['cucumber', 'Cucumber'],
    ['mockito', 'Mockito'], ['jest', 'Jest'], ['pytest', 'pytest'],
    ['selenium', 'Selenium'], ['playwright', 'Playwright'],
    ['cypress', 'Cypress'], ['karate', 'Karate'], ['postman', 'Postman'],
    ['tdd', 'TDD'], ['bdd', 'BDD'],
    ['opentelemetry', 'OpenTelemetry'], ['otel', 'OpenTelemetry'],
    ['elk', 'ELK'], ['splunk', 'Splunk'], ['cloudwatch', 'CloudWatch'],
  ];
  const qaFailures = [];
  for (const [raw, display] of qaCases) {
    const found = extractSkills(`Requires ${raw} experience.`);
    if (!found.has(display)) qaFailures.push(`extract "${raw}" => ${[...found].join(',') || '(none)'}`);
    if (canonicalize(raw) !== display) qaFailures.push(`canonicalize("${raw}") => ${canonicalize(raw)}`);
  }
  if (qaFailures.length === 0) pass(`extractSkills covers all ${qaCases.length} testing/observability tokens (recognition + canonical form)`);
  else fail(`testing/observability coverage => ${qaFailures.join(' | ')}`);

  const jd = extractSkills('Core Java, Spring Boot, JUnit, Cucumber; TDD/BDD discipline | Observability: Grafana, ELK/Loki, Splunk, CloudWatch');
  const wanted = ['JUnit', 'Cucumber', 'TDD', 'BDD', 'ELK', 'Splunk', 'CloudWatch'];
  if (wanted.every(x => jd.has(x))) pass('extractSkills recovers the JUnit/Cucumber/TDD/BDD + log-stack gaps from a real gap row');
  else fail(`report-463 gap row => ${[...jd].join(',')}`);

  const aiCases = [
    ['huggingface', 'Hugging Face'], ['sklearn', 'scikit-learn'],
    ['large language model', 'LLMs'], ['large language models', 'LLMs'],
    ['retrieval-augmented generation', 'RAG'], ['retrieval augmented generation', 'RAG'],
    ['natural language processing', 'NLP'],
  ];
  const aiFailures = [];
  for (const [raw, display] of aiCases) {
    const found = extractSkills(`Requires ${raw} experience.`);
    if (!found.has(display)) aiFailures.push(`extract "${raw}" => ${[...found].join(',') || '(none)'}`);
    if (canonicalize(raw) !== display) aiFailures.push(`canonicalize("${raw}") => ${canonicalize(raw)}`);
  }
  if (aiFailures.length === 0) pass(`extractSkills covers all ${aiCases.length} AI/ML alternate spellings (recognition + canonical form)`);
  else fail(`AI/ML spelling coverage => ${aiFailures.join(' | ')}`);

  const aiNegatives = [
    ['Fine tuning the funnel to lift ROAS', 'Fine-tuning'],
    ['Fine-tune campaign spend across paid channels', 'Fine-tuning'],
    ['Experience with small language models on edge devices', 'LLMs'],
    ['Answer natural language questions over the warehouse', 'NLP'],
  ];
  const aiLeaks = aiNegatives.filter(([text, skill]) => extractSkills(text).has(skill));
  if (aiLeaks.length === 0) pass('the AI/ML spellings stay off "fine tuning"/"fine-tune" prose, small language models and "natural language" prose');
  else fail(`AI/ML spelling over-match => ${aiLeaks.map(([text, skill]) => `${skill} in "${text}"`).join(' | ')}`);

  // Fine-tuning counts only as its own list entry or beside another model skill.
  const fineTuningNamed = [
    'Fine-tuning', 'finetuning', 'fine tuning',
    'AI/ML: PyTorch, Hugging Face, Fine-tuning, RAG',
    'Techniques: Fine-tuning, distillation, quantization',
    '- **Fine-tuning** (LoRA, QLoRA)',
    '| Fine-tuning | Medium | No production runs yet |',
    'Experience fine-tuning LLMs for classification',
    'LLM fine-tuning and evaluation',
    'Experience with model fine-tuning, evaluation and deployment',
    'Fine-tuning of models for intent classification',
    // The line of templates/cv-example.md.
    '- Built NLP pipeline for document classification (BERT fine-tuning, 94% accuracy on legal docs)',
  ];
  const ftMissed = fineTuningNamed.filter(text => !extractSkills(text).has('Fine-tuning'));
  for (const raw of ['fine-tuning', 'finetuning', 'fine tuning']) {
    if (canonicalize(raw) !== 'Fine-tuning') ftMissed.push(`canonicalize("${raw}") => ${canonicalize(raw)}`);
  }
  if (ftMissed.length === 0) pass(`extractSkills reads Fine-tuning in all ${fineTuningNamed.length} list and model-context shapes`);
  else fail(`Fine-tuning missed => ${ftMissed.join(' | ')}`);

  const fineTuningProse = [
    'Fine-tuning the funnel to lift ROAS',
    'Owned paid acquisition, fine-tuning bids and budgets across Google Ads and Meta',
    'Fine-tuning PostgreSQL queries and indexes cut p95 latency by 40%',
    'Fine-tuning Spark jobs for cost on Databricks',
    'Fine-tuning dbt models to cut warehouse spend',
    'Fine-tuning attribution models in GA4',
    'Fine-tuning: dbt models to cut warehouse spend',
  ];
  const ftLeaks = fineTuningProse.filter(text => extractSkills(text).has('Fine-tuning'));
  if (ftLeaks.length === 0) pass('extractSkills does not read fine-tuning of funnels, bids, queries, Spark jobs, dbt and attribution models, or a label over prose as the ML skill');
  else fail(`Fine-tuning prose leak => ${ftLeaks.join(' | ')}`);

  const toolCases = [
    ['jira', 'Jira'], ['JIRA', 'Jira'], ['figma', 'Figma'], ['linux', 'Linux'],
    ['git', 'Git'], ['GIT', 'Git'], ['oracle', 'Oracle'],
    ['machine learning', 'Machine Learning'], ['Machine learning', 'Machine Learning'],
  ];
  const toolFailures = [];
  for (const [raw, display] of toolCases) {
    const found = extractSkills(`Requires ${raw} experience.`);
    if (!found.has(display)) toolFailures.push(`extract "${raw}" => ${[...found].join(',') || '(none)'}`);
    if (canonicalize(raw) !== display) toolFailures.push(`canonicalize("${raw}") => ${canonicalize(raw)}`);
  }
  if (toolFailures.length === 0) pass(`extractSkills covers all ${toolCases.length} work-tool, Oracle and Machine Learning spellings (recognition + canonical form)`);
  else fail(`work-tool coverage => ${toolFailures.join(' | ')}`);

  const gitHosts = extractSkills('Code on GitHub and GitLab; GitHub Actions and GitLab CI pipelines');
  if (!gitHosts.has('Git') && gitHosts.has('GitHub Actions') && gitHosts.has('GitLab CI')) {
    pass('extractSkills does not read GitHub or GitLab as Git, and still matches GitHub Actions and GitLab CI');
  } else {
    fail(`Git boundary => ${[...gitHosts].join(',')}`);
  }

  // 'Excel' is case-sensitive, and "Excel at" or "Excel in" at the start of a sentence is the verb.
  const excelNamed = ['Advanced Excel (pivot tables, VLOOKUP)', 'Microsoft Excel, Word', 'MS-Excel', 'Reporting in Excel.',
    'Skills: Excel, SQL', 'Microsoft Excel at an advanced level', 'Excel integration with Power BI',
    'Excel at stakeholder management. Reporting in Excel.', 'Microsoft Word and\nExcel at an advanced level',
    'Office tools, e.g. Excel at an advanced level', 'Office tools, E.G. Excel at an advanced level',
    'Microsoft Word and\n• Excel at an advanced level',
    'Microsoft Word or\r\n  - Excel at a basic level (pivot tables)',
    'Microsoft Word and\n• Excel at an advanced level\nof proficiency',
    '- Excel at an advanced level of proficiency',
    '- Excel at a basic level\r\n  OF PROFICIENCY',
    '- Excel at an advanced level, especially in creating pivot tables',
    '- Excel at an advanced level, especially in creating\npivot tables',
    '- Excel at an advanced level, especially in creating pivot\r\n  tables',
    '- Excel at an advanced level of proficiency in\ncreating workbooks',
    '- Excel at an advanced level of proficiency with e.g. pivot tables',
    '- Excel at an advanced level of proficiency in I.E. building workbooks',
    '- Excel at intermediate level; Power BI is a plus', '- Excel at expert level.',
    '- Excel at an advanced level\n- Of the reporting tools, Power BI is optional.'];
  const excelProse = ['You will excel in a fast-paced environment', 'Do you excel under pressure?', 'Ambition to excel', 'Excellent written communication',
    'Excel at stakeholder management', 'Our team is growing. Excel in a fast-paced environment', '## Requirements\n- Excel in a fast-paced environment',
    'Worked with clients in the U.S. Excel at stakeholder management.', '- Mentor colleagues; and\n- Excel in a fast-paced environment',
    'Mentor colleagues and\n• Excel at stakeholder management',
    '- Excel at an advanced level of stakeholder management',
    '- Excel at an advanced level\nof stakeholder management',
    '- Excel at an advanced level, especially in stakeholder management',
    '- Excel at an advanced level, especially in coordinating teams\n- Create pivot tables',
    '- Excel at an advanced level, especially in coordinating teams\n2) Create pivot tables',
    '- Excel at an advanced level of proficiency in stakeholder management',
    '- Excel at an advanced level of proficiency with e.g. stakeholder management. Pivot tables are a plus.',
    '- Excel at an advanced level of proficiency\r\n  in stakeholder management',
    '- Excel at an advanced level of proficiency, especially in coordinating teams',
    '- Excel at an advanced level;\r\n  Particularly at coordinating teams',
    '- Excel at an advanced level  \r\n  Of stakeholder management'];
  const excelMissed = excelNamed.filter(text => !extractSkills(text).has('Excel'));
  const excelLeaks = excelProse.filter(text => extractSkills(text).has('Excel'));
  if (excelMissed.length === 0 && excelLeaks.length === 0 && canonicalize('excel') === 'excel' && canonicalize('Excel') === 'Excel') {
    pass('extractSkills Excel pass: the capitalized spreadsheet counts, including proficiency phrases; verb openers and "Excellent" do not');
  } else {
    fail(`Excel handling => missed=${excelMissed.join(' | ')} leaked=${excelLeaks.join(' | ')} canonicalize(excel)=${canonicalize('excel')}`);
  }

  // 'Agile' is left out: see the note above EXCEL_SKILL_PATTERN in skill-extract.mjs.
  const agileProse = ['We are driven to be agile and adaptable', 'Flexible hours with potential for agile working'];
  const agileLeaks = agileProse.filter(text => extractSkills(text).has('Agile'));
  if (agileLeaks.length === 0) pass('extractSkills does not read "agile and adaptable" or "agile working" as the Agile method');
  else fail(`Agile prose leak => ${agileLeaks.join(' | ')}`);

  if (extractSkills('').size === 0 && extractSkills(null).size === 0) pass('extractSkills returns an empty set for empty/null input');
  else fail('extractSkills should return {} for empty/null');
} catch (e) {
  fail(`skill-extract tests crashed: ${e.message}`);
}
