// A tracker URL may hold parentheses ("…-(Remote)_R1234"): an inline scan would stop at `)`.
import { pass, fail } from './helpers.mjs';
import { collectSeenUrls, isOfferSeen } from '../engine/scan.mjs';

console.log('\nScan seen set — tracker URL cells with parentheses');

function check(label, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) pass(label);
  else fail(`${label}: expected ${e}, got ${a}`);
}

const HEADER = [
  '| # | Date | Company | Role | Score | Status | PDF | Report | Notes | URL |',
  '|---|------|---------|------|-------|--------|-----|--------|-------|-----|',
];
const row = (num, company, role, urlCell, notes = '') =>
  `| ${num} | 2026-09-01 | ${company} | ${role} | 4.0/5 | Applied | ❌ | [${num}](reports/${num}-x-2026-09-01.md) | ${notes} | ${urlCell} |`;

const BALANCED = 'https://acme.wd5.myworkdayjobs.com/External/job/Remote-USA/Support-Engineer-(Remote)_R1234';
const UNBALANCED = 'https://globex.wd1.myworkdayjobs.com/Careers/job/Austin/Engineer-Platform)_R77';
const PLAIN = 'https://jobs.example.com/initech/postings/42';

const applicationsText = [
  ...HEADER,
  row(1, 'Acme', 'Support Engineer (Remote)', `[${BALANCED}](${BALANCED})`),
  row(2, 'Globex', 'Engineer (Platform)', UNBALANCED),
  row(3, 'Initech', 'Analyst', PLAIN, 'also listed at https://board.example.org/listing/9'),
].join('\n');

const { seen } = collectSeenUrls({ applicationsText }, {});
const seenOffer = (url) => isOfferSeen({ url }, seen);

check('a balanced-paren URL written as a link is seen whole', seenOffer(BALANCED), true);
check('an unbalanced-paren URL written bare is seen whole', seenOffer(UNBALANCED), true);
check('a plain URL cell is still seen', seenOffer(PLAIN), true);
check('a URL in Notes is still seen (inline scan kept)', seenOffer('https://board.example.org/listing/9'), true);
check('another posting at the same board is not seen',
  seenOffer('https://acme.wd5.myworkdayjobs.com/External/job/Remote-USA/Support-Engineer-(Hybrid)_R5678'), false);

// No table header, so no URL column: the inline scan alone.
{
  const { seen: headerless } = collectSeenUrls({ applicationsText: row(4, 'Hooli', 'PM', PLAIN) }, {});
  check('a headerless row still pins its inline URL', isOfferSeen({ url: PLAIN }, headerless), true);
}
