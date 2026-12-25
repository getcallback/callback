// The rules of salary-gap.mjs: whose figure is which, what may be compared with what,
// and what a move to another province does to an offer.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseAmount } from '../engine/providers/_salary-text.mjs';
import {
  bracketTax, computeRelocationAdjustment, fold, getStatedObservations, loadRelocationTable, mapTrackerToApps,
  matchJurisdiction, normalizeId, parseObservations, relocationForApplication, reportToObservation,
} from '../engine/salary-gap.mjs';

const report = (company, role, pay, num, more = '') => reportToObservation(
  `# Eval: ${company} — ${role}\n\n## Machine Summary\n\n\`\`\`yaml\ncompany: "${company}"\nrole: "${role}"\nadvertised_comp: ${pay ? `"${pay}"` : 'null'}\n${more}\`\`\`\n`, num, '2026-06-20',
);
const log = (...rows) => parseObservations(rows.join('\n'));
const row = (num, company, reportCell = '') => ({ num: String(num), company, role: 'Engineer', report: reportCell, notes: '' });

test('an amount is read in the ways people write it, and prose is not an amount', () => {
  for (const [text, mid] of [
    ['84k', 84000], ['80-90k', 85000], ['90-80k', 85000], ['$80k', 80000], ['82.5k', 82500], ['82,5k', 82500],
    ['$123,684—$254,644 USD', 189164], ['€35.000 - €45.000', 40000], ['40.000', 40000], ['€45.000,00', 45000],
    ['45.000,50', 45000.5], ['45000,50', 45000.5], ['€1.250.000,75', 1250000.75], ['€40.000,00 - €55.000,00', 47500],
    ['$123,684.50', 123684.5], ['1,250', 1250],
  ]) assert.equal(parseAmount(text)?.mid, mid, text);
  for (const text of ['?', '', 'competitive', '9ok']) assert.equal(parseAmount(text), null, text);
});

test('a line of the log is read whole, and an empty currency is unknown', () => {
  assert.deepEqual(parseObservations(''), []);
  assert.equal(log('008\t2026-07-01\tactual\t91k\t\toffer-letter\t')[0].currency, 'UNKNOWN');
  const stated = log(
    '020\t2026-07-01\tstated\t90-95k\tCAD\tuser\ttold them our range\tprescreen\tJane Recruiter',
    '020\t2026-07-08\tstated\t92k\tCAD\tuser\t\tpanel\tJohn Manager',
    '021\t2026-07-02\tstated\t80k\tCAD\tuser\t',
  );
  assert.deepEqual([stated[0].round, stated[0].interviewer, stated[2].round, stated[2].interviewer], ['prescreen', 'Jane Recruiter', '', '']);
  // The number is the same with and without its zeros, and the oldest figure comes first.
  for (const num of ['020', '20']) assert.deepEqual(getStatedObservations(stated, num).map((o) => o.interviewer), ['Jane Recruiter', 'John Manager']);
  assert.equal(getStatedObservations(stated, '21').length, 1);
  assert.deepEqual(getStatedObservations(stated, '999'), []);
});

test('a report gives the advertised pay, and never a guessed currency', () => {
  const acme = report('Acme', 'ML Eng', '80-90k EUR', '001').observation;
  assert.deepEqual([acme.type, acme.source, acme.currency, acme.parsed.mid], ['advertised', 'jd', 'EUR', 85000]);
  assert.equal(report('PlnCo', 'Eng', '450-500k PLN', '011').observation.currency, 'PLN');
  const lower = report('LowCo', 'Eng', '100k eur', '012').observation;
  assert.deepEqual([lower.currency, lower.parsed.mid], ['UNKNOWN', 100000]);
  assert.equal(report('Initech', 'Platform', null, '003').observation, null);
  assert.equal(reportToObservation('no machine summary', '009', '2026-06-01'), null);
});

const APPS = { 1: { company: 'Acme', role: 'ML Eng' }, 2: { company: 'Globex', role: 'Data Eng' }, 3: { company: 'Initech', role: 'Platform' }, 4: { company: 'Umbrella', role: 'AI Eng' }, 5: { company: 'Hooli', role: 'AI Lead' } };
const advertised = (num, company, pay) => ({ num, ...report(company, 'Eng', pay, num).observation });
const result = fold([
  ...log(
    '001\t2026-06-20\tdesired\t95k\tEUR\tuser\t',
    '001\t2026-06-28\tactual\t90k\tEUR\trecruiter-verbal\t',
    '001\t2026-07-03\tactual\t84k\tEUR\toffer-letter\t',
    '001\t2026-07-05\tactual\t86k\tEUR\tcontract\tsigned',
    '002\t2026-06-25\tactual\t88k\tEUR\trecruiter-verbal\t',
    '002\t2026-06-29\tactual\t99k\tEUR\trecruiter_verbal\ta source nobody knows',
    '002\t2026-06-30\tactual\t120k\tEUR\ttoString\ta name every object has',
    '007\t2026-06-25\tactual\t70k\tEUR\trecruiter-verbal\tno such application',
    '003\t2026-06-26\tactual\t9ok\tUSD\trecruiter-verbal\ta typing mistake',
    '005\t2026-07-01\tactual\t92k\tUNKNOWN\toffer-letter\t',
    '004\t2026-06-30\tactual\t88k\tGBP\toffer-letter\t',
  ),
  advertised('001', 'Acme', '80-90k EUR'), advertised('002', 'Globex', '100k EUR'), advertised('004', 'Umbrella', '100k USD'), advertised('005', 'Hooli', '95k'),
], APPS, { amount: '90k', currency: 'EUR' });
const application = (num) => result.applications.find((a) => a.num === num);
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.01, `${actual} is not ${expected}`);

test('the signed contract wins over what was said, and the person over their profile', () => {
  const acme = application('1');
  assert.deepEqual([acme.actual.value, acme.actual.source], [86000, 'contract']);
  assert.deepEqual([acme.desired.value, acme.desired.source, acme.advertised.value], [95000, 'user', 85000]);
  near(acme.advToActPct, 1.18);
  near(acme.desiredToActPct, -9.47);
  assert.equal(acme.trail.filter((t) => t.type === 'actual').length, 3);
  const globex = application('2');
  assert.deepEqual([globex.actual.value, globex.actual.source, globex.desired.value, globex.desired.source], [88000, 'recruiter-verbal', 90000, 'profile']);
});

test('two currencies, or an unknown one, are never compared', () => {
  for (const num of ['4', '5']) assert.deepEqual([application(num).advToActPct, application(num).desiredToActPct], [null, null], num);
  for (const currency of ['GBP', 'UNKNOWN']) {
    const { confirmed, meanAdvToActPct, atOrAboveAdvertised, atOrAboveDesired } = result.aggregates.byCurrency[currency];
    assert.deepEqual([confirmed, meanAdvToActPct, atOrAboveAdvertised, atOrAboveDesired], [1, null, 0, 0], currency);
  }
  assert.deepEqual(result.quality.currencyMismatches.map((m) => [m.num, m.comparison, ...m.currencies].join(' ')).sort(), [
    '4 advertised-vs-actual USD GBP', '4 desired-vs-actual EUR GBP', '5 advertised-vs-actual UNKNOWN UNKNOWN', '5 desired-vs-actual EUR UNKNOWN',
  ]);
  const eur = result.aggregates.byCurrency.EUR;
  assert.deepEqual([eur.confirmed, eur.atOrAboveAdvertised, eur.atOrAboveDesired], [2, 1, 0]);
  near(eur.meanAdvToActPct, -5.41);
});

test('a figure that cannot be used is reported', () => {
  assert.deepEqual(result.quality.orphans.map((o) => o.num), ['7']);
  assert.deepEqual(result.quality.unparseable.map((u) => u.raw), ['9ok']);
  assert.deepEqual(result.quality.invalidSources.map((s) => s.source).sort(), ['recruiter_verbal', 'toString']);
  assert.equal(fold([], {}, { amount: 'competitive', currency: 'EUR' }).quality.unparseable[0].source, 'profile');
});

test('applications without a name are counted one by one', () => {
  const none = { company: null, role: null };
  const { byCompanyRole } = fold(log('101\t2026-07-01\tactual\t80k\tEUR\tcontract\t', '102\t2026-07-02\tactual\t85k\tEUR\tcontract\t'), { 101: none, 102: none }, null).aggregates;
  assert.deepEqual(Object.keys(byCompanyRole).sort(), ['#101', '#102']);
  assert.equal(byCompanyRole['#101'].company, 'report #101');
});

test('a row number is not a report number: each figure lands on its own application', () => {
  assert.deepEqual(['029', 29, '*', '', '0'].map(normalizeId), ['29', '29', '*', '', '0']);
  const mapped = mapTrackerToApps([row(1, 'Acme', '[029](../reports/029-acme-2026-01-01.md)'), row(29, 'Globex')], new Map([['29', report('Acme', 'Engineer', '100k EUR', '029')]]));
  assert.deepEqual([mapped.apps[1].company, mapped.apps[29].company], ['Acme', 'Globex']);
  assert.deepEqual(mapped.observations.filter((o) => o.type === 'advertised').map((o) => [o.num, o.parsed.mid]), [['1', 100000]]);
  assert.deepEqual([mapped.ambiguousIds, mapped.sharedReports], [[{ num: '29', linkedBy: '1' }], []]);
  for (const written of ['29', '029']) {
    const { applications, quality } = fold(log(`${written}\t2026-01-05\tactual\t150k\tEUR\trecruiter-verbal\t`), mapped.apps, null);
    assert.deepEqual([quality.orphans, applications.find((a) => a.num === '29').actual.value, applications.find((a) => a.num === '1')?.actual ?? null], [[], 150000, null], written);
  }
  // A report no row links keeps its own number, unless a row has it.
  const loose = new Map([['9', report('Acme', 'Engineer', '80k EUR', '009')]]);
  assert.equal(mapTrackerToApps([row(4, 'Initech')], loose).apps[9].company, 'Acme');
  assert.equal(mapTrackerToApps([row(9, 'RowNine')], loose).apps[9].company, 'RowNine');
});

test('one advertised figure counts once, for the report the link opens', () => {
  const link = '[5](../reports/005-acme-2026-01-01.md)';
  const five = report('Acme', 'Engineer', '100k EUR', '005');
  const shared = mapTrackerToApps([row(1, 'Acme', link), row(2, 'Acme', link)], new Map([['5', five]]));
  assert.deepEqual(shared.observations.filter((o) => o.type === 'advertised').map((o) => o.num), ['1']);
  assert.deepEqual(shared.sharedReports, [{ report: '5', owner: '1', alsoLinkedBy: ['2'] }]);
  const reports = new Map([['5', five], ['6', report('Globex', 'Engineer', '200k EUR', '006')]]);
  const wrong = mapTrackerToApps([row(1, 'Acme', '[5](../reports/006-globex-2026-01-01.md)')], reports);
  assert.deepEqual(wrong.observations.filter((o) => o.num === '1').map((o) => o.parsed.mid), [200000]);
  assert.deepEqual(wrong.mislabeledReports, [{ num: '1', label: '5', report: '6' }]);
  for (const cell of ['[006](../reports/006-globex-2026-01-01.md)', '../reports/006-globex-2026-01-01.md', '[report](../reports/006-globex-2026-01-01.md)']) {
    const right = mapTrackerToApps([row(1, 'Acme', cell)], reports);
    assert.deepEqual([right.mislabeledReports.length, right.observations.filter((o) => o.num === '1').length], [0, 1], cell);
  }
});

test('the place in a report belongs to the row that owns the report', () => {
  const halifax = report('Fictional Corp', 'Engineer', '60k CAD', '050', 'posting_location: "Halifax, NS"\n');
  const link = '[050](../reports/050-fictional-corp-2026-09-01.md)';
  const { apps } = mapTrackerToApps([row(50, 'Fictional Corp', link), row(52, 'Other Corp', link), row(51, 'Third Corp')], new Map([['50', halifax]]));
  assert.deepEqual([50, 52, 51].map((n) => apps[n].postingLocation), ['Halifax, NS', null, null]);
});

const TABLE = {
  'XX-FEDERAL': { jurisdiction_name: 'Testland — Federal', country: 'Testland', level: 'federal', brackets: [{ up_to: 50000, rate: 0.1 }, { up_to: null, rate: 0.2 }] },
  'XX-NORTH': { jurisdiction_name: 'North Testland', country: 'Testland', level: 'provincial', aliases: ['North Testland', ', NT', 'Testville'], brackets: [{ up_to: 30000, rate: 0.05 }, { up_to: null, rate: 0.25 }] },
  'XX-SOUTH': { jurisdiction_name: 'South Testland', country: 'Testland', level: 'provincial', aliases: ['South Testland', ', ST', 'Southburg'], brackets: [{ up_to: 100000, rate: 0.05 }] },
  'YY-OTHER': { jurisdiction_name: 'Otherland', country: 'Otherland', level: 'provincial', aliases: ['Otherland'], brackets: [{ up_to: null, rate: 0.1 }] },
};

test('tax goes bracket by bracket, and a broken table gives no figure', () => {
  const { brackets } = TABLE['XX-FEDERAL'];
  assert.deepEqual([0, 40000, 60000].map((income) => bracketTax(brackets, income)), [0, 4000, 7000]);
  for (const [rows, income] of [[[], 1000], [null, 1000], [brackets, -1], [[{ up_to: 100, rate: 'bogus' }], 50], [[{ up_to: 100, rate: 0.1 }, { up_to: 50, rate: 0.2 }], 200]]) assert.equal(bracketTax(rows, income), null);
});

test('a place is matched only when it can mean one province', () => {
  const real = loadRelocationTable();
  for (const [place, code] of [
    ['Halifax, NS', 'CA-NS'], ['Halifax, NS (in office on Fridays)', 'CA-NS'], ['Toronto, ON', 'CA-ON'], ['Vancouver, BC', 'CA-BC'], ['Calgary, Alberta', 'CA-AB'],
    ['Austin, TX (on-site)', null], ['Remote, Abu Dhabi', null], ['Waterloo, Iowa', null], ['Hamilton, New Zealand', null], ['Surrey, UK', null],
    ['Hamilton, Quebec', null], ['Hamilton, QC', null], ['Victoria, Prince Edward Island', null], ['', null],
  ]) assert.equal(matchJurisdiction(place, real), code, place);
  assert.equal(matchJurisdiction('Testville', null), null);
  assert.equal(matchJurisdiction('Springfield', { A: { level: 'provincial', aliases: ['Springfield'] }, B: { level: 'provincial', aliases: ['Springfield'] } }), null);
});

test('a move is compared inside one country and one currency only', () => {
  const move = (over) => computeRelocationAdjustment({ grossAnnual: 60000, homeCode: 'XX-NORTH', destCode: 'XX-SOUTH', jurisdictions: TABLE, ...over });
  const south = move();
  assert.deepEqual([south.ok, south.home.takeHome, south.dest.takeHome, south.takeHomeDeltaAbs, south.grossAnnual], [true, 44000, 50000, 6000, 60000]);
  assert.match(south.limitations, /Not financial or tax advice/);
  for (const [over, reason] of [
    [{ grossAnnual: 0 }, 'no-gross-amount'], [{ destCode: 'XX-NORTH' }, 'same-jurisdiction'], [{ destCode: null }, 'no-jurisdiction-match'],
    [{ destCode: 'YY-OTHER' }, 'cross-country-not-supported'], [{ jurisdictions: null }, 'no-table'],
  ]) assert.equal(move(over).reason, reason);
  const real = (currency) => move({ homeCode: 'CA-ON', destCode: 'CA-NS', jurisdictions: loadRelocationTable(), currency });
  for (const currency of ['CAD', 'cad']) assert.ok(real(currency).dest.takeHome < real(currency).home.takeHome, currency);
  for (const currency of ['USD', 'UNKNOWN', undefined]) assert.equal(real(currency).reason, 'currency-mismatch', String(currency));
});

test('an application is compared only when both places and the pay are known', () => {
  const app = { advertised: { value: 60000, period: 'annual', postingLocation: 'Southburg, ST' } };
  const home = { jurisdictions: TABLE, homeLocation: 'Testville, NT' };
  assert.equal(relocationForApplication(app, home).dest.jurisdiction, 'South Testland');
  assert.equal(relocationForApplication({ postingLocation: 'an earlier place', advertised: { ...app.advertised, postingLocation: null } }, home), null);
  assert.equal(relocationForApplication({ advertised: null }, home), null);
  assert.equal(relocationForApplication(app, { ...home, homeLocation: null }), null);
  assert.equal(relocationForApplication(app, { ...home, jurisdictions: null }), null);
});

test('every row of the tax table that ships has a date, a source and brackets that work', () => {
  const real = loadRelocationTable();
  assert.equal(real['CA-FEDERAL'].level, 'federal');
  for (const [code, entry] of Object.entries(real)) {
    assert.match(entry.as_of, /^\d{4}-\d{2}-\d{2}$/, code);
    assert.ok(entry.sources.length > 0, code);
    assert.match(entry.official_source.url, /^https:\/\//, code);
    assert.equal(entry.currency, 'CAD', code);
    assert.notEqual(bracketTax(entry.brackets, 75000), null, code);
  }
});
