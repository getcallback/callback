// The rules of verify-cv-facts.mjs, one case for each: numbers, plans, names, titles,
// verbs that claim too much, and claims about who uses the work.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { metricClaims, verifyFacts, collapseMarkdownLinks, normalizeClaim, factClaims, scopeInflationClaims, adoptionClaims } from '../engine/verify-cv-facts.mjs';
import { auditClaims } from './helpers/audit-claims.mjs';

// With no config file, the phrase lists are empty.
const missingConfigPath = fileURLToPath(new URL('./no-such-cv-facts.json', import.meta.url));
const check = (label, actual, expected) => test(label, () => assert.deepEqual(actual, expected));

const source = [
  'Reached 16,181 active users and 289,760 enrollments across 80 courses.',
  'Cut infrastructure cost 60%. Managed a $550K budget.',
  'Certified partners earned 2x more. Authored 80+ open-access technical guides.',
].join(' ');

check('truthful modifier restatement', auditClaims('Reached 16,181 users', source).invented, []);
check('inflated modifier count', auditClaims('Reached 94,772 active users', source).invented, ['94772 users']);
check('new training noun', auditClaims('Drove 900,000 enrollments', source).invented, ['900000 enrollments']);
check('truthful currency', auditClaims('Managed a $550K budget', source).invented, []);
check('inflated currency', auditClaims('Managed a $900K budget', source).invented, ['$900k']);
check('truthful multiplier', auditClaims('Partners earned 2x more', source).invented, []);
check('noun synonym', auditClaims('Authored 80 articles', source).invented, []);
check('ordinary year is ignored', auditClaims('Joined the team in 2013', source).invented, []);

const claimsOf = (text) => [...metricClaims(text)].sort().join(' | ');
check('nearest noun wins over a farther one', claimsOf('15+ years scaling teams and platforms'), '15 years');
check('nearest noun wins across three modifiers', claimsOf('20+ years leading engineering organizations'), '20 years');
check('the plain phrasing of the same fact agrees', claimsOf('I have 15+ years of experience.'), '15 years');
check('a verbatim experience line is not invented',
  auditClaims('15+ years scaling teams and platforms', '15+ years of experience.').invented, []);
check('a 3-modifier single-noun phrase still resolves', claimsOf('~5 live Cloud Run deployments'), '5 deployments');
check('and its 2-modifier paraphrase agrees', claimsOf('~5 Cloud Run deployments'), '5 deployments');
check('two counts in one sentence stay distinct', claimsOf('8 years supporting 40 engineers'), '40 engineers | 8 years');

check('a proposed plan horizon is not a claim',
  claimsOf("I'd welcome the chance to talk through how I'd approach the first 90 days."), '');
check('the same closing in the fuller phrasing',
  claimsOf('I would welcome a conversation about the first 90 days.'), '');
check('an end-to-end audit stops reporting it',
  auditClaims("I'd approach the first 90 days by listening.", 'No numbers here.').invented, []);
check('a past-tense window behind the same lead is still a claim',
  claimsOf('Revenue grew in the first 12 months.'), '12 months');
check('a forward-looking sentence keeps a claim with no horizon lead',
  claimsOf('I would bring 20 years of experience.'), '20 years');
check('an ordinary time metric is untouched',
  claimsOf('Cut deployment time to 2 days.'), '2 days');
check('a marker in a neighbouring sentence does not reach',
  claimsOf('I would be glad to help. Revenue grew in the first 12 months.'), '12 months');
check('a non-time noun behind the same construction is unaffected',
  claimsOf("I'd start with the first 3 teams."), '3 teams');
check('a bare modal is a forward marker too',
  claimsOf('My first 90 days would centre on the pipeline.'), '');
check('a reader-facing plan question is one as well',
  claimsOf('How would you approach the first 90 days?'), '');
check('and a proposal framed with should',
  claimsOf('Glad to talk through how the first 90 days should go.'), '');
check('an ability modal is not a forward marker',
  claimsOf('Revenue could be traced to the first 12 months.'), '12 months');
check('a marker in a later clause does not suppress',
  claimsOf('Revenue grew in the first 99 months, and I would be glad to repeat it.'), '99 months');
check('a soft-wrapped line does not join two clauses',
  claimsOf('I would be glad to help\nRevenue grew in the first 99 months'), '99 months');
check('a past-perfect contraction is not a forward marker',
  claimsOf("I'd completed the migration in the first 12 months."), '12 months');
check("but 'd before a base verb still is", claimsOf("I'd approach the first 90 days."), '');
check('a decimal horizon is still a plan', claimsOf('My first 1.5 years would focus on the pipeline.'), '');
const verdictOf = (t) => {
  const r = verifyFacts(t, { sourcePaths: [], configPath: missingConfigPath });
  return `${r.verdict}${r.coverage ? ' +' + r.coverage.reason : ''}`;
};
const exampleCv = fileURLToPath(new URL('../templates/cv-example.md', import.meta.url));
const backed = verifyFacts('- Reduced model deployment time to 4 hours.', { sourcePaths: [exampleCv], configPath: missingConfigPath, evidence: true });
check('a passing claim names the source line behind it', [backed.verdict, backed.evidence], ['pass', [{
  kind: 'metric', value: '4 hours', source: exampleCv, line: 25,
  text: '- Reduced model deployment time from 2 weeks to 4 hours with CI/CD pipeline (GitHub Actions + SageMaker)',
}]]);
check('links keep their line numbers for evidence',
  collapseMarkdownLinks('[Profile\nlink](https://example.invalid)\n[a\nb][ref]\n\n[ref]:\nhttps://x.invalid\nKafka', { keepLines: true }).split('\n').length, 8);
check('a line break before a link label stays before it',
  collapseMarkdownLinks('[\nKafka](https://example.invalid) [\nSpark][r]\n\n[r]: https://x.invalid', { keepLines: true }).split('\n\n')[0], '\nKafka \nSpark');
check('brackets with no reference definition are text, not a link',
  collapseMarkdownLinks('Skills: [Python] [SQL] [AWS]'), 'Skills: [Python] [SQL] [AWS]');
check('a resolved reference does not use the definition named by its text',
  collapseMarkdownLinks('[Portfolio][p]\n\n[Portfolio]: Kafka\n\n[p]: https://example.invalid/work').replace(/\s+/g, ' ').trim(),
  'Portfolio [Portfolio]: Kafka');
check('a used definition under an unused one is still removed',
  collapseMarkdownLinks('[Project][p]\n\n[unused]: https://example.invalid/other\n[p]: https://example.invalid/kafka').replace(/\s+/g, ' ').trim(),
  'Project [unused]: https://example.invalid/other');
check('no evidence unless asked',
  'evidence' in verifyFacts('- Reduced model deployment time to 4 hours.', { sourcePaths: [exampleCv], configPath: missingConfigPath }), false);
check('two plan horizons do not trigger a coverage warning',
  verdictOf("I'd approach the first 90 days by listening, and the first 30 days by shipping."), 'pass');
check(
  'allow_metrics override',
  auditClaims('Reached 94,772 users', source, { allow_metrics: ['94,772 users'] }).invented,
  []
);
check('a synonym-spelled exception is honoured',
  auditClaims('Maintained 77 repositories', source, { allow_metrics: ['77 repos'] }).invented, []);
check('the canonical spelling still works',
  auditClaims('Maintained 77 repositories', source, { allow_metrics: ['77 repositories'] }).invented, []);
check('a currency exception survives the folding',
  auditClaims('Managed a $900K budget', source, { allow_metrics: ['$900K'] }).invented, []);
check('an unrelated exception still leaves the claim invented',
  auditClaims('Maintained 77 repositories', source, { allow_metrics: ['12 repos'] }).invented, ['77 repositories']);
check(
  'forbidden phrase',
  auditClaims('A proven track record', source, { forbidden_phrases: ['proven track record'] }).forbidden,
  ['proven track record']
);

const opsSource = [
  'Managed 20 staff across shift coverage: 8 scientists and 12 support personnel.',
  'Built out four facilities and ran a research program across 45 hectares.',
  'Held temperature setpoints across 3 production rooms.',
].join(' ');

check('truthful headcount', auditClaims('Managed 20 staff', opsSource).invented, []);
check('inflated headcount is caught', auditClaims('Managed 45 staff', opsSource).invented, ['45 staff']);
check('inflated specialist count is caught',
  auditClaims('Led 30 scientists', opsSource).invented, ['30 scientists']);
check('headcount paraphrase is not a fabrication',
  auditClaims('Managed 20 personnel', opsSource).invented, []);
check('inflated site count is caught',
  auditClaims('Built out 12 facilities', opsSource).invented, ['12 facilities']);
check('truthful area', auditClaims('Ran a program across 45 hectares', opsSource).invented, []);
check('inflated area is caught',
  auditClaims('Ran a program across 450 hectares', opsSource).invented, ['450 hectares']);
check('truthful room count', auditClaims('Setpoints across 3 rooms', opsSource).invented, []);
check('inflated room count is caught',
  auditClaims('Setpoints across 30 rooms', opsSource).invented, ['30 rooms']);

const foldSource = 'Reached 16,181 active users across 80 courses. Cut cost 60%.';
check('fabricated full-width metric is caught', auditClaims('Reached ９４，７７２ users', foldSource).invented, ['94772 users']);
check('fabricated Arabic-Indic metric is caught', auditClaims('Reached ٩٤٧٧٢ users', foldSource).invented, ['94772 users']);
check('fabricated Devanagari metric is caught', auditClaims('Reached ९४७७२ users', foldSource).invented, ['94772 users']);
check('fabricated Arabic percentage is caught', auditClaims('Cut cost ٩٩٪', foldSource).invented, ['99%']);
check('truthful Arabic-Indic metric passes', auditClaims('Reached ١٦١٨١ users', foldSource).invented, []);
check('truthful full-width metric passes', auditClaims('Reached １６，１８１ users', foldSource).invented, []);

check('space-grouped thousands compare equal', auditClaims('Reached 16 181 users', foldSource).invented, []);
check('ungrouped compares equal to a grouped source', auditClaims('Reached 16181 users', foldSource).invented, []);
check('a fabricated space-grouped number is still caught', auditClaims('Reached 94 772 users', foldSource).invented, ['94772 users']);
check('a multi-group number folds completely', auditClaims('Reached 1 234 567 users', 'Reached 1234567 active users.').invented, []);
check('an eight-digit multi-group number folds too', auditClaims('Reached 12 345 678 users', 'Reached 12345678 active users.').invented, []);
check('a period-grouped CV matches a comma-grouped source',
  auditClaims('Reached 16.181 users', foldSource).invented, []);
check('a comma-grouped CV matches a period-grouped source',
  auditClaims('Reached 16,181 users', 'Reached 16.181 active users.').invented, []);
check('a fabricated period-grouped number is still caught',
  auditClaims('Reached 94.772 users', foldSource).invented, ['94772 users']);
check('a decimal is not read as grouping',
  auditClaims('Cut build time to 2.5 hours', 'Cut build time to 2.5 hours.').invented, []);
check('an ordinary decimal survives normalization',
  normalizeClaim('2.5 hours'), '2.5 hours');
check('a year is not glued to the next number', auditClaims('Joined in 2026 100 users', foldSource).invented, ['100 users']);

const kinds = (text) => factClaims(text).map((f) => `${f.kind}:${f.value}`);
check('a capitalised CV bullet yields employer + title',
  kinds('- Worked at Initech as a Principal Engineer'),
  ['employer:initech', 'title:principal engineer']);
check('the lowercase phrasing still works',
  kinds('he worked at Initech as a Principal Engineer'),
  ['employer:initech', 'title:principal engineer']);
check('Joined, capitalised', kinds('Joined Globex in 2024'), ['employer:globex']);
check('Employer: label, capitalised', kinds('Employer: Initech'), ['employer:initech']);
check('a connector keeps the title whole', kinds('Served as Head of Data'), ['title:head of data']);
check('an inflated title is a different claim', kinds('Served as Head of Engineering'), ['title:head of engineering']);
check('a longer title survives too', kinds('Served as Vice President of Sales'), ['title:vice president of sales']);
check('the connector works on the worked-at branch too',
  kinds('Worked at Initech as Head of Data'),
  ['employer:initech', 'title:head of data']);
check('ordinary prose is not a claim', kinds('Worked at the office as a manager'), []);
check('ordinary prose, lowercase', kinds('joined the team as a contractor'), []);
check('an employer ends with its sentence', factClaims('I worked at Kitebird Software. I built the search. In 2023 I joined Lumen.io. There I led a team.').filter(({ kind }) => kind === 'employer').map(({ value }) => value), ['kitebird software', 'lumen.io']);
check('a made-up employer is still found', factClaims('I worked at Initech. I built it.', 'he worked at kitebird software').filter(({ kind }) => kind === 'employer').map(({ value }) => value), ['initech']);

check('a title does not chain across a list-item boundary',
  kinds('<ul><li>Worked at Initech as a Principal Engineer</li><li>Built pipelines</li></ul>'),
  ['employer:initech', 'title:principal engineer']);
const modifierSource = 'Consolidated 25+ services down to ~5 live Cloud Run deployments.';
check(
  'same number, fewer modifiers in the CV',
  auditClaims('25+ services consolidated to ~5 Cloud Run deployments', modifierSource).invented,
  []
);
check(
  'same number, more modifiers in the CV',
  auditClaims('Consolidated to ~5 live production Cloud Run deployments', modifierSource).invented,
  []
);
check(
  'changed number behind three modifiers is caught',
  auditClaims('Consolidated to ~9 live Cloud Run deployments', modifierSource).invented,
  ['9 deployments']
);
check(
  'changed number with the plain phrasing is still caught',
  auditClaims('Consolidated to ~9 Cloud Run deployments', modifierSource).invented,
  ['9 deployments']
);
const numericBarrierSource = 'Ran 7 tests. Logged 40 hours.';
check(
  'a figure still blocks the chain',
  auditClaims('Ran 7 tests over 40 hours', numericBarrierSource).invented,
  []
);
check(
  'no cross-number binding invents evidence',
  auditClaims('Shipped 3 integrations', 'Shipped 3 features across 12 integrations').invented,
  ['3 integrations']
);

check(
  'an inflated magnitude suffix is caught',
  auditClaims('Grew the product to 50k users', 'Reached 50 users.').invented,
  ['50k users']
);
check(
  'a magnitude claim the source supports still passes',
  auditClaims('Grew to 50k users', 'Reached 50k users.').invented,
  []
);
check(
  'a lowercase m suffix is caught too',
  auditClaims('Drove 1.5M downloads', 'Drove 50 downloads.').invented,
  ['1.5m downloads']
);
check(
  'an uppercase B suffix is caught too',
  auditClaims('Reached 2B users', 'Reached 1B users.').invented,
  ['2b users']
);
check(
  'a spelled-out magnitude joins the number',
  [...metricClaims('Reached 50 million users')],
  ['50m users']
);
check(
  'the two spellings of one quantity compare equal',
  auditClaims('Reached 50M users', 'Reached 50 million users.').invented,
  []
);
check(
  'a spelled-out inflation is caught',
  auditClaims('Reached 50 million users', 'Reached 50 users.').invented,
  ['50m users']
);
check(
  'a decimal spelled-out magnitude joins the number',
  [...metricClaims('Served 1.5 million customers')],
  ['1.5m customers']
);
check(
  'a thousand spelled-out magnitude joins the number',
  [...metricClaims('Served 50 thousand users')],
  ['50k users']
);
check(
  'an ordinary modifier is still not a magnitude',
  [...metricClaims('Served 50 active users')],
  ['50 users']
);
check(
  'a word merely starting with a magnitude word is not one',
  [...metricClaims('Served 50 millionaire users')],
  ['50 users']
);
check(
  'a unit beginning with a suffix letter is unaffected',
  [...metricClaims('Shipped 50kg servers')],
  ['50 servers']
);

const scopeOf = (target, source) => scopeInflationClaims(target, source).map(claim => claim.value);
const scopeSource = 'Contributed to the migration to a service architecture. Implemented the ingest pipeline.';

check('an upgraded scope verb is caught',
  scopeOf('Led the migration to a service architecture', scopeSource),
  ['led the migration to a service architecture']);
check('the bare phrasing of the same escalation is caught',
  scopeOf('Led the migration', 'Contributed to the migration'), ['led the migration']);
check('tier 3 over tier 2 is caught',
  scopeOf('Architected the ingest pipeline', scopeSource), ['architected the ingest pipeline']);
check('the closest source line is reported',
  scopeInflationClaims('Led the migration to a service architecture', scopeSource)
    .map(claim => claim.sourceLine),
  ['Contributed to the migration to a service architecture']);

check('an equal verb is not an escalation',
  scopeOf('Implemented the ingest pipeline', scopeSource), []);
check('a stronger source is not an escalation',
  scopeOf('Implemented the ingest pipeline', 'Architected the ingest pipeline.'), []);
check('a bullet with no matching source entry is left alone',
  scopeOf('Led the quarterly hiring committee', scopeSource), []);
check('a source stating the mandate in another sentence is respected',
  scopeOf('Led the payments rewrite',
    'Contributed to the payments rewrite. I led that payments effort end to end.'), []);
check('a source with no scope verb is not evidence of inflation',
  scopeOf('Built the billing migration', 'The billing migration shipped in March.'), []);
check('worked on is participation evidence',
  scopeOf('Built the billing migration', 'Worked on the billing migration.'),
  ['built the billing migration']);
check('and the issue\'s own pairing of it',
  scopeOf('Led the migration', 'Worked on the migration.'), ['led the migration']);
check('worked at is not scope evidence',
  scopeOf('Led the migration', 'Worked at Acme Labs on the migration.'), []);

const compound = 'Contributed to the billing migration and led the payments rewrite.';
check('a compound source does not lend its strong verb to the weak half',
  scopeOf('Led the billing migration.', compound), ['led the billing migration']);
check('and the half that really is tier 3 still passes',
  scopeOf('Led the payments rewrite.', compound), []);
check('a compound TARGET bullet is checked clause by clause',
  scopeOf('Contributed to the billing migration and led the payments rewrite.',
    'Contributed to the payments rewrite.'),
  ['led the payments rewrite']);
check('a bullet opening with a modifier is still checked',
  scopeOf('As tech lead, drove the migration.', 'Contributed to the migration.'),
  ['drove the migration']);
check('the quoted CV line is the whole bullet, not the clause',
  scopeInflationClaims('As tech lead, drove the migration.', 'Contributed to the migration.')
    .map(claim => claim.line),
  ['As tech lead, drove the migration']);
check('led to is a result, not an ownership claim',
  scopeOf('Refactored the pipeline and led to a faster speedup.', 'Contributed to the speedup.'),
  []);
check('a leading job title is not an ownership claim',
  scopeOf('Lead backend engineer for the billing migration.', 'Contributed to the billing migration.'),
  []);
check('a title followed straight by a preposition is not an ownership claim',
  scopeOf('Architect for the payments platform.', 'Contributed to the payments platform.'),
  []);
check('present-tense "Lead the ..." is still an ownership claim',
  scopeOf('Lead the billing migration.', 'Contributed to the billing migration.'),
  ['lead the billing migration']);
check('a plural object after "Lead" is still the verb',
  scopeOf('Lead engineers through the billing migration.', 'Contributed to the billing migration.'),
  ['lead engineers through the billing migration']);

check('a noun homograph does not set the clause tier',
  scopeOf('Led the Google Drive integration.', 'Built the Google Drive integration.'),
  ['led the google drive integration']);

check('a single shared token does not link unrelated entries',
  scopeOf('Designed the onboarding automation.', 'Supported the onboarding revamp for new hires.'),
  []);
check('a repeated word is still one shared token',
  scopeOf('Owned the payments platform migration to payments v2.', 'Contributed to payments.'),
  []);
check('two distinct shared tokens still link',
  scopeOf('Owned the payments platform migration to payments v2.',
    'Contributed to the payments platform.'),
  ['owned the payments platform migration to payments v2']);
check('a participation verb is never flagged',
  scopeOf('Supported the billing migration', 'Worked on the billing migration.'), []);
check('a bulleted CV yields the same claim as a plain sentence',
  scopeOf('- Led the migration', '- Contributed to the migration'), ['led the migration']);
check('a bulleted source is still matched',
  scopeInflationClaims('* Led the migration', '• Contributed to the migration')
    .map(claim => claim.sourceLine),
  ['Contributed to the migration']);

const adoptionOf = (target, source) => adoptionClaims(target, source).map(claim => claim.value).sort();

check('an unsourced adoption claim is caught',
  adoptionOf('Internal tooling used daily across the engineering org', scopeSource),
  ['across the engineering org', 'used daily']);
check('company-wide reach with no source is caught',
  adoptionOf('Rolled the linter out company-wide', scopeSource), ['company-wide']);
check('a sourced adoption claim passes',
  adoptionOf('Used daily by the team', 'The tool is used daily by the platform team.'), []);
check('a differently worded source adoption claim still supports it',
  adoptionOf('Used daily across the engineering org',
    'Used daily by six teams across the wider org.'), []);
check('organization-wide is caught',
  adoptionOf('Rolled the linter out organization-wide.', scopeSource), ['organization-wide']);
check('organisation-wide is caught too',
  adoptionOf('Rolled the linter out organisation-wide.', scopeSource), ['organisation-wide']);
check('a source that states adoption in its own words supports the claim',
  adoptionOf('Adopted by 3 teams.', 'Three teams adopted the tool.'), []);
check('and a reach claim the source words as a phrase, not a compound',
  adoptionOf('Rolled out company-wide.', 'The tool went out across the whole company.'), []);
check('a standardised source evidences a standard-across claim',
  adoptionOf('Became standard across the platform teams.',
    'Standardised the linter across every team.'), []);
check('and the plural noun does too',
  adoptionOf('Became standard across the platform teams.',
    'Set coding standards for every team.'), []);
check('but a source that claims no standard at all is still caught',
  adoptionOf('Became standard across the platform teams.', 'Implemented a linter.'),
  ['standard across']);
check('a phrase spanning two statements is not a claim',
  adoptionOf('...we used\nDaily standups ran on it.', 'nothing relevant here'), []);
check('every adoption claim carries the line it came from',
  adoptionClaims('Built internal tooling, used daily across the engineering org.', scopeSource)
    .every(claim => typeof claim.line === 'string' && claim.line.length > 0),
  true);

const zhScopeOf = (target, source) => scopeInflationClaims(target, source, 'zh').map(claim => claim.value);
check('zh: unrelated items sharing one bigram do not link',
  zhScopeOf('主导了计费系统迁移。', '参与了日志系统重构。'), []);
check('zh: unrelated items sharing two bigrams do not link',
  zhScopeOf('主导了订单系统性能优化。', '参与了客服工单系统。'), []);
check('zh: the same Latin tool on a different item does not link',
  zhScopeOf('主导了Kafka消息队列迁移。', '参与了Kafka集群扩容。'), []);
check('zh: 参与A，主导B does not vouch for 主导A',
  zhScopeOf('主导了计费系统迁移。', '参与了计费系统迁移，主导了支付模块重构。'), ['主导了计费系统迁移']);
check('zh: 参与A，主导B still vouches for 主导B',
  zhScopeOf('主导了支付模块重构。', '参与了计费系统迁移，主导了支付模块重构。'), []);
check('zh: a noun that starts with a verb is not a scope claim',
  zhScopeOf('负责人：计费系统迁移。', '参与了计费系统迁移。'), []);
check('zh: 负责人 with no punctuation after it is still a noun',
  zhScopeOf('负责人计费系统迁移。', '参与了计费系统迁移。'), []);
check('zh: an object that opens with 人 keeps the verb (主导人工智能)',
  zhScopeOf('主导人工智能平台建设。', '参与人工智能平台建设。'), ['主导人工智能平台建设']);
check('zh: 支持人工智能… is ranked, so it does not vouch for 主导',
  zhScopeOf('主导人工智能平台建设。', '支持人工智能平台建设。'), ['主导人工智能平台建设']);
check('zh: 参与A并主导B still vouches for 主导B',
  zhScopeOf('主导了支付模块重构。', '参与了计费系统迁移并主导了支付模块重构。'), []);
check('zh: 参与A并主导B does not vouch for 主导A',
  zhScopeOf('主导了计费系统迁移。', '参与了计费系统迁移并主导了支付模块重构。'), ['主导了计费系统迁移']);
check('zh: 合并 before a scope verb is not split',
  zhScopeOf('主导了代码合并完成流程改造。', '参与了代码合并完成流程改造。'), ['主导了代码合并完成流程改造']);
check('zh: an adverb before a weaker source verb does not make it vouch',
  zhScopeOf('主导了计费系统迁移。', '深度参与了计费系统迁移。'), ['主导了计费系统迁移']);
check('zh: an adverb before an equal source verb still vouches',
  zhScopeOf('主导了计费系统迁移。', '主要负责计费系统迁移。'), []);
check('zh: 独立 stays part of the verb, not a stripped adverb',
  zhScopeOf('独立负责计费系统迁移。', '负责计费系统迁移。'), []);
check('zh: 参与 rewritten as 主导 is caught',
  zhScopeOf('主导了计费系统迁移。', '参与了计费系统迁移。'), ['主导了计费系统迁移']);
check('zh: the longest verb wins (独立完成 over 完成, 协助 over 完成)',
  zhScopeOf('独立完成数据库切换。', '协助完成数据库切换。'), ['独立完成数据库切换']);
check('zh: a particle does not change the item',
  zhScopeOf('主导计费系统的迁移。', '参与了计费系统迁移工作。'), ['主导计费系统的迁移']);
check('zh: one Latin name plus one bigram links',
  zhScopeOf('主导了Kafka迁移。', '参与Kafka迁移。'), ['主导了kafka迁移']);
check('zh: 负责 to 主导 passes (same tier)',
  zhScopeOf('主导了计费系统迁移。', '负责计费系统迁移。'), []);
check('zh: a subject-led source vouches',
  zhScopeOf('主导了计费系统迁移。', '我负责计费系统迁移。'), []);
check('zh: an unranked source verb vouches',
  zhScopeOf('主导了计费系统迁移。', '推动了计费系统迁移。'), []);
check('zh: the target side is clause-scoped too',
  zhScopeOf('参与了日志系统重构，并主导了计费系统迁移。', '参与了计费系统迁移。'), ['主导了计费系统迁移']);
check('zh: a comma-less 并 splits the target too',
  zhScopeOf('参与了日志系统重构并主导了计费系统迁移。', '参与了计费系统迁移。'), ['主导了计费系统迁移']);
check('zh: a markdown bullet is read like a sentence',
  zhScopeOf('- 主导了计费系统迁移', '- 参与了计费系统迁移'), ['主导了计费系统迁移']);

const zhAdoptionOf = (target, source) => adoptionClaims(target, source, 'zh').map(claim => claim.value).sort();
check('zh: 被全公司采用 without a source warns',
  zhAdoptionOf('内部工具被全公司采用。', '开发了内部工具。'), ['全公司', '被全公司采用']);
check('zh: 推广至全公司 in the source supports it',
  zhAdoptionOf('内部工具被全公司采用。', '内部工具已推广至全公司。'), []);
check('zh: 日活 and 服务…用户 without a source warn',
  zhAdoptionOf('服务日活十万用户。', '开发了内部工具。'), ['日活', '服务日活十万用户']);
check('zh: 微服务 and 用户增长 in the source are not reach evidence',
  zhAdoptionOf('服务十万用户。', '负责微服务拆分和用户增长平台。'), ['服务十万用户']);
check('zh: a verbatim reach statement in the source supports the claim',
  zhAdoptionOf('服务日活十万用户。', '平台服务日活十万用户。'), []);
check('zh: a source that states reach supports the claim',
  zhAdoptionOf('服务十万用户。', '平台用户规模达到十万。'), []);
check('zh: a source with a user count supports the claim',
  zhAdoptionOf('服务十万用户。', '支撑了十万用户的访问。'), []);
check('zh: an English adoption phrase is not read on the zh path',
  zhAdoptionOf('Used daily across the engineering org.', '开发了内部工具。'), []);

  check('zh: a generic Skills clause cannot vouch for a scope upgrade',
  zhScopeOf('主导了计费系统迁移。',
    '参与了计费系统迁移。\n熟悉分布式系统。'),
  ['主导了计费系统迁移']);

check('zh: one shared bigram is not enough for unranked vouching',
  zhScopeOf('主导了计费系统迁移。',
    '参与了计费系统迁移。\n熟悉日志系统。'),
  ['主导了计费系统迁移']);

check('zh: a sufficiently matching unranked clause still vouches',
  zhScopeOf('主导了计费系统迁移。',
    '参与了计费系统迁移。\n熟悉计费系统迁移。'),
  []);
