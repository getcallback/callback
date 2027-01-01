import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPackage, indiaTax, leaving, offerChanges, offerFigures, ownProject, packageSums } from '../../agent/ctc.mjs';

const line = (kind, amount, counted = 'in fixed', per = 'year') => ({ kind, name: kind, amount, per, counted, quote: '' });
const offer = (over) => ({ currency: 'INR', total: null, lines: [], variable: null, once: [], stock: null, start_on: null, notice: null, probation: null, bond: null, ...over });
const day = '2026-12-24';

test('income tax follows the published slabs, and a rupee more never costs more than a rupee', () => {
  // Tax before cess at each taxable income, from the table on incometax.gov.in.
  for (const [taxable, tax] of [[12e5, 0], [16e5, 120_000], [20e5, 200_000], [24e5, 300_000], [50e5, 1_080_000], [60e5, 1_380_000 * 1.1]]) assert.equal(Math.round(indiaTax(taxable + 75_000)), Math.round(tax * 1.04));
  assert.equal(Math.round(indiaTax(1_210_000 + 75_000)), 10_400);
  assert.equal(Math.round(indiaTax(5_100_000 + 75_000)), Math.round(1_180_000 * 1.04));
});

test('a CTC is taken apart: what is paid each month, what is only counted, and what the parts leave out', () => {
  const sums = packageSums(offer({
    total: { amount: 4_200_000, quote: '' }, variable: { amount: 400_000, percent_of_fixed: null, in_total: true },
    lines: [line('basic', 150_000, 'in fixed', 'month'), line('allowance', 1_500_000), line('employer_pf', 216_000, 'in total'), line('gratuity', 86_580, 'in total')],
    stock: { amount: 2_000_000, years: 4, in_total: false, listed: true },
  }), day);
  assert.equal(sums.paid, 3_300_000);
  assert.equal(Math.round(sums.missing), 4_200_000 - 3_300_000 - 400_000 - 216_000 - 86_580);
  assert.equal(Math.round(sums.whole), 3_300_000 + 400_000 + 216_000 + 86_580 + 500_000);
  const expected = (3_300_000 - 216_000 - indiaTax(3_300_000) - 2_500) / 12;
  assert.deepEqual([Math.round(sums.month.low), Math.round(sums.month.high)], [Math.round(expected), Math.round(expected)]);
  assert.ok(sums.month.more > 0 && sums.month.more < 400_000);
});

test('what they may decide not to pay is never in the sum that is certain', () => {
  const sums = (promised, over) => { const { sure, unsure, whole } = packageSums(offer({ currency: 'USD', lines: [line('fixed', 178_000)], variable: { amount: null, percent_of_fixed: 10, in_total: false, promised, quote: '' }, ...over }), day); return [sure, unsure, whole].map(Math.round); };
  assert.deepEqual(sums(false), [178_000, 17_800, 195_800]);
  assert.deepEqual(sums(true), [195_800, 0, 195_800]);
  assert.deepEqual(sums(false, { lines: [line('basic', 178_000)] }), [178_000, 17_800, 195_800], 'a share of a "base salary" is a share of the pay too');
  const stock = { what: '', amount: 40_000, years: 4, in_total: false, quote: 'worth $40,000' };
  assert.deepEqual([sums(false, { stock: { ...stock, listed: false } })[0], sums(false, { stock: { ...stock, listed: true } })[0]], [178_000, 188_000]);
});

test('a variable part inside a CTC is never counted as certain, with its share or without a figure', () => {
  const inside = (over) => { const { paid, variable, sure, month } = packageSums(offer({ total: { amount: 4_400_000, quote: '' }, variable: { amount: null, percent_of_fixed: null, in_total: true, quote: '', ...over } }), day); return [paid, variable, sure, Boolean(month)]; };
  assert.deepEqual(inside({ percent_of_fixed: 10 }).map((n) => (typeof n === 'number' ? Math.round(n) : n)), [4_000_000, 400_000, 4_000_000, true]);
  assert.deepEqual(inside(), [null, null, null, false], 'nobody can say how much of it is certain');
  assert.equal(inside({ in_total: false })[2], 4_400_000);
  assert.equal(Math.round(packageSums(offer({ total: { amount: 4_400_000, quote: '' }, lines: [line('basic', 1_600_000)], variable: { amount: null, percent_of_fixed: 10, in_total: true, quote: '' } }), day).variable), 400_000, 'a basic pay that is a part of the fixed pay is not all of it');
  const holds = (over) => packageSums(offer({ total: { amount: 6_000_000, quote: '' }, ...over }), day).sure;
  assert.deepEqual([holds({ stock: { what: 'ESOPs', amount: null, in_total: true } }), holds({ once: [{ name: 'Joining bonus', amount: null, in_total: true, quote: '' }] })], [null, null], 'shares or a bonus inside it, without a figure');
  assert.deepEqual([holds({ stock: { what: 'ESOPs', amount: null, in_total: false } }), holds({ lines: [line('fixed', 4_500_000)], stock: { what: 'ESOPs', amount: null, in_total: true } })], [6_000_000, 4_500_000]);
});

test('one fixed figure without PF gives a range, and says why', () => {
  const { paid, month } = packageSums(offer({ lines: [line('fixed', 4_000_000)] }), day);
  assert.equal(paid, 4_000_000);
  assert.ok(month.low < month.high && month.high * 12 < 4_000_000);
  assert.match(month.assumed.join(' '), /does not mention PF.*Basic pay is half/s);
});

test('a pension share without a figure is guessed by the rule of India only there', () => {
  const lines = [line('fixed', 172_000), line('employer_pf', null, 'on top')];
  assert.equal(packageSums(offer({ currency: 'USD', lines }), day).whole, 172_000, 'a 401(k) match of "up to 4%" is no 12% of half the salary');
  assert.equal(packageSums(offer({ lines }), day).whole, 172_000 + 0.12 * 86_000);
});

test('their PF inside one figure with other benefits is not taken from the fixed pay again', () => {
  const { month } = packageSums(offer({ lines: [line('fixed', 3_800_000), line('basic', 1_520_000), { ...line('benefit', 300_000, 'in total'), name: 'Employer PF, gratuity and insurance' }] }), day);
  // By hand: 38,00,000 less 75,000 is taxed 3,00,000 up to 24 lakh and 30% of the 13,25,000 above it, so 6,97,500, and 7,25,400 with 4% cess.
  // Then 12% of 15,20,000 (1,82,400) or the least PF (36,000) comes off, and 2,500 of professional tax, over 12 months.
  assert.deepEqual([Math.round(month.low), Math.round(month.high)], [240_808, 253_008]);
  assert.match(month.assumed.join(' '), /PF together with other benefits, and no figure for PF alone/);
  assert.doesNotMatch(month.assumed.join(' '), /does not mention PF|their share/);
});

test('no monthly figure for another currency, or once the rates are out of date', () => {
  const same = { lines: [line('fixed', 4_000_000)] };
  assert.equal(packageSums(offer({ ...same, currency: 'USD' }), day).month, null);
  assert.equal(packageSums(offer(same), '2027-04-01').month, null);
});

test('their notice against the start date', () => {
  assert.deepEqual(leaving('2027-01-18', 60, day), { mine: 60, last_day: '2027-02-22', resign_by: null, short_by: 36 }, 'the day to resign has gone');
  assert.equal(leaving('2027-04-05', 30, day).resign_by, '2027-03-05', 'the Friday before, as on the page after they sign');
  assert.equal(leaving('2027-04-05', 30, day, 'germany').resign_by, '2027-02-26', 'one given in March ends with April');
  assert.equal(leaving('2027-04-01', 30, day).short_by, 0);
  assert.equal(leaving('2027-04-01', null, day), null);
});

test('a figure has to be in the words quoted for it', () => {
  const text = 'Your total CTC is INR 42.5 LPA. Basic pay: Rs. 1,50,000 per month.';
  const made = (amount) => offer({ total: { amount: 4_250_000, quote: 'total CTC is INR 42.5 LPA' }, lines: [{ ...line('basic', amount, 'in fixed', 'month'), quote: 'Basic pay: Rs. 1,50,000 per month' }] });
  assert.equal(checkPackage(made(150_000), text), null);
  assert.match(checkPackage(made(1_800_000), text), /1800000 is not in its quote/);
  for (const day of ['start_on', 'answer_by']) assert.deepEqual(['2028-02-29', '2027-02-29', 'soon'].map((said) => /real days/.test(checkPackage({ ...made(150_000), [day]: said }, text) ?? '')), [false, true, true], 'there is no 29 February in 2027');
});

test('what an offer says about its shares is in its own words', () => {
  const text = 'You get 2,000 stock options at ₹10 each, which is 0.1% of the company.';
  const made = (over) => offer({ stock: { amount: null, quote: '2,000 stock options', of_all: '0.1% of the company', price: 'at ₹10 each', last_price: null, ...over } });
  assert.equal(checkPackage(made({}), text), null);
  assert.match(checkPackage(made({ last_price: '₹900 a share' }), text), /"₹900 a share" is not in the offer/);
});

test('an offer read before this still shows its figures', () => {
  const figures = offerFigures({ pay: { currency: 'INR', fixed: 4_000_000, variable: 500_000, joining: 200_000, benefits: null, equity: 'Options' } }, { today: day });
  assert.deepEqual([figures.paid, figures.variable, figures.whole, figures.sure, figures.once[0].amount], [4_000_000, 500_000, 4_500_000, 4_000_000, 200_000]);
});

test('what an offer ties them to is found among its clauses, and a project of their own is held against it', () => {
  const clause = (about, quote) => ({ about, says: `About ${about}.`, quote });
  const clauses = [clause('Side work', 'Side work, also open source, needs our written agreement before.'), clause('After you leave', 'After the end of the contract you may not work for a company in payroll for 12 months.'), clause('Nights', 'You join the on-call rotation, one week in four.')];
  const terms = (list, projects) => offerFigures({ package: offer({}), clauses: list }, { today: day, projects }).terms;
  assert.deepEqual(terms(clauses), { compete: 'About After you leave.', on_call: 'About Nights.', own_work: 'About Side work.' });
  assert.deepEqual(terms([clause('Duties', 'After your first month you will work with two teams.')]), { compete: null, on_call: null, own_work: null });
  assert.equal(terms([clause('Who owns your own projects', 'You keep the rights to projects you started before.')]).own_work, 'About Who owns your own projects.');
  const lampion = [clause('Who owns Lampion', 'Lampion stays yours.')];
  assert.equal(terms(lampion, ['Lampion']).own_work, 'About Who owns Lampion.');

  const own = (over, projects = ['Lampion']) => ownProject({ text: 'Side work needs our agreement.', clauses, settle: [], ...over }, projects);
  assert.match(own().why, /^About Side work\. Ask for their yes to Lampion in writing/);
  assert.deepEqual([own({}, []), own({ text: 'Lampion stays yours.' }), own({ settle: [{ what: 'Your work on Lampion', why: '' }] }), own({ clauses: lampion }), ...['What you build in your own time stays yours.', 'You keep the rights to projects you started before.'].map((says) => own({ clauses: [{ ...clauses[0], says }] })), own({ promised: [{ promise: 'Lampion is no problem', note: 'The offer asks for a yes in writing.' }] })], [null, null, null, null, null, null, null], 'no project, or it is settled or asked already');
});

test('no variable pay is an answer, and not the same as an offer that leaves it out', () => {
  const text = 'Your salary is €28.000 gross a year. This role has no variable pay.';
  const none = (quote) => offer({ currency: 'EUR', total: { amount: 28_000, quote: 'Your salary is €28.000 gross a year' }, variable: { amount: 0, percent_of_fixed: null, in_total: false, quote } });
  assert.equal(checkPackage(none('This role has no variable pay'), text), null);
  assert.match(checkPackage(none('Your salary is €28.000 gross a year'), text), /amount 0 is not in its quote/);
  assert.deepEqual([packageSums(none(''), day).variable, packageSums(offer({}), day).variable], [0, null]);
});

test('a salary paid 14 times a year is counted 14 times, and only when the offer says so', () => {
  const text = 'You will receive €2.000 gross a month, paid 14 times a year.';
  const made = (salaries_a_year) => offer({ currency: 'EUR', salaries_a_year, lines: [{ ...line('basic', 2_000, 'in fixed', 'month'), quote: '€2.000 gross a month' }] });
  assert.equal(checkPackage(made(14), text), null);
  assert.match(checkPackage(made(13), text), /`salaries_a_year` is 13, and the offer does not say that/);
  assert.deepEqual([packageSums(made(14), day).paid, packageSums(made(undefined), day).paid], [28_000, 24_000]);
  const said = { 13: ['a thirteenth salary', 'Das Gehalt wird dreizehnmal im Jahr gezahlt', 'ein dreizehntes Monatsgehalt', 'un treizième mois', 'in tredici mensilità', 'trece pagas', 'een dertiende maand', 'One month of Annual Wage Supplement'], 14: ['vierzehn Gehälter', 'quatorze mois', 'quattordici mensilità', 'catorce pagas'] };
  for (const [times, words] of Object.entries(said)) for (const one of words) assert.equal(checkPackage(offer({ salaries_a_year: Number(times) }), one), null, one);
});

test('shares in another currency keep their own amount, and never count as rupees or as nothing', () => {
  const shares = { what: 'Stock units', amount: 100_000, in_total: true, years: 4, quote: 'Restricted stock units with a value of USD 100,000 at the date of grant' };
  const figures = offerFigures({ package: offer({ total: { amount: 9_200_000, quote: '' }, lines: [line('fixed', 5_200_000)], stock: shares, once: [{ name: 'Relocation', amount: 5_000, in_total: true, quote: 'a one-time payment of $5,000' }] }) }, { today: day });
  assert.deepEqual([figures.stock, figures.stock_terms.value, figures.once[0].currency], [null, { amount: 100_000, currency: 'USD' }, 'USD']);
  assert.deepEqual([figures.whole, figures.missing], [5_200_000, 4_000_000], 'what they list in rupees, and what is left to explain');
  const rupees = offerFigures({ package: offer({ lines: [line('fixed', 5_200_000)], stock: { ...shares, amount: 2_000_000, quote: 'ESOPs worth INR 20,00,000' } }) }, { today: day });
  assert.deepEqual([rupees.stock, rupees.stock_terms.value.currency, rupees.whole], [500_000, 'INR', 5_200_000], 'nobody can sell them, so they are no pay for a year');
  const euros = offerFigures({ package: offer({ currency: 'EUR', lines: [line('fixed', 60_000)], stock: { ...shares, amount: 20_000, listed: true, in_total: false, quote: 'shares worth 20,000 US dollars' } }) }, { today: day });
  assert.deepEqual([euros.stock, euros.stock_terms.value.currency, euros.sure], [null, 'USD', 60_000], 'US dollars in words are no euros either');
  const abroad = (quote) => { const { stock, stock_terms: terms, whole } = offerFigures({ package: offer({ currency: 'USD', lines: [line('fixed', 150_000)], stock: { ...shares, amount: 200_000_000, in_total: false, quote } }) }, { today: day }); return [stock, terms.value.currency, whole]; };
  assert.deepEqual([abroad('RSUs worth KRW 200,000,000'), abroad('RSUs worth KZT 20,000,000'), abroad('RSUs worth ₸20,000,000')], [[null, 'KRW', 150_000], [null, 'KZT', 150_000], [null, '₸', 150_000]], 'a currency I have no names for is not that of the salary');
});

test('PF inside the fixed pay with no figure gives a range too, and the fixed pay stays as they count it', () => {
  const pf = (over) => ({ ...line('employer_pf', null), quote: 'fixed (in-hand+pf+everything)', ...over });
  const made = packageSums(offer({ lines: [line('fixed', 6_800_000), pf()] }), day);
  // By hand: half of 68 lakh is basic, so 12% is 4,08,000, taken twice. The higher one takes the least PF, 36,000, twice.
  const hand = (pay, own) => Math.round((pay - own - indiaTax(pay) - 2_500) / 12);
  assert.deepEqual([Math.round(made.month.low), Math.round(made.month.high)], [hand(6_392_000, 408_000), hand(6_764_000, 36_000)]);
  assert.ok(made.month.low > 355_000 && made.month.low < 360_000 && made.month.high > 409_000 && made.month.high < 413_000);
  assert.equal(made.fixed, 6_800_000);
  assert.match(made.month.assumed.join(' '), /names PF and gives no figure for it/);
  const rule = packageSums(offer({ lines: [line('fixed', 6_800_000), line('basic', 3_400_000), pf({ quote: 'Employer PF at 12% of basic' })] }), day).month;
  assert.equal(rule.low, rule.high, 'a rule with a basic pay to put it on is no guess');
});

test('where they would work is read from the offer, also from one read before I asked for it', () => {
  const place = { says: 'Pune, two days a week in the office', quote: '' };
  assert.equal(offerFigures({ package: offer({ place }) }, { today: day }).place, place.says);
  const clauses = [{ about: 'Pay', says: 'It pays 40 lakh.' }, { about: 'Place of work', says: 'You work from Pune.' }];
  assert.equal(offerFigures({ package: offer({}), clauses }, { today: day }).place, 'You work from Pune.');
  assert.equal(offerFigures({ package: offer({}), clauses: [] }, { today: day }).place, null);
});

test('a new version of an offer says what is better, what is worse, what is new and what neither says', () => {
  const version = (text, parts, clauses = [], promised = []) => ({ text, promised, clauses: clauses.map(([about, quote]) => ({ about, says: `It says: ${quote}`, quote })), package: offer({ answer_by: null, start_on: null, notice: null, probation: null, bond: null, total: null, ...parts }) });
  const quoted = (amount, quote) => ({ ...line('fixed', amount), quote });
  const first = version('Fixed pay 48 LPA. Joining bonus 4 lakh, returned in full. You join no company in the same business for a year. Valid until 25 January 2027.', { total: { amount: 5_800_000, quote: 'x' }, lines: [quoted(4_800_000, 'Fixed pay 48 LPA')], answer_by: '2027-01-25', stock: { what: 'Options', amount: null } }, [['Fixed pay', 'Fixed pay 48 LPA'], ['Work elsewhere', 'You join no company in the same business for a year.']], []);
  const second = version('Fixed pay 52 LPA. Joining bonus 4 lakh, returned in part. Valid until 28 January 2027.', { lines: [quoted(5_200_000, 'Fixed pay 52 LPA')], answer_by: '2027-01-28', stock: { what: 'Options', amount: null } }, [['Fixed pay', 'Fixed pay 52 LPA.'], ['Joining bonus', 'Joining bonus 4 lakh, returned in part.'], ['Deadline', 'Valid until 28 January 2027.']], [{ promise: 'Two days at home', state: 'missing' }]);
  const changes = offerChanges(first, second);
  assert.deepEqual(changes.map(({ what, state }) => [state, what]), [
    ['Better', 'Fixed pay, a year'], ['Better', 'The day they want your answer'], ['Gone', 'The whole package'], ['Gone', 'Work elsewhere'], ['New words', 'Joining bonus'],
    ['Still missing', 'What the stock is worth'], ['Still missing', 'The day you start'], ['Still missing', 'Your notice to leave them'], ['Still missing', 'Two days at home'],
  ]);
  assert.equal(changes[0].why, '₹52 lakh. It was ₹48 lakh, so that is ₹4 lakh more.');
  const told = version(`We have money for a year.\n\nThe offer before this message. It still holds, except for what the message changes:\n\n${first.text}`, first.package, [['Their money', 'We have money for a year.'], ['Work elsewhere', 'You join no company in the same business for a year.']]);
  assert.deepEqual(offerChanges(told, second).filter(({ state }) => state === 'Gone').map(({ what }) => what), ['The whole package', 'Work elsewhere'], 'what stood only in an email is not gone from the letter');
  const [shorter, leaving] = ['Probation: 6 months', { quote: 'Notice period after probation: 90 days', days: 90 }];
  const withBoth = version(`${first.text} ${shorter}. ${leaving.quote}.`, { ...first.package, probation: { months: 6, quote: shorter }, notice: leaving }, [['Probation', shorter], ['Notice period', leaving.quote]]);
  assert.deepEqual(offerChanges(withBoth, second).filter(({ state, what }) => state === 'Gone' && /notice|probation/i.test(what)).map(({ what }) => what), ['Your notice to leave them', 'Probation'], 'each is said once');
  const wished = offerChanges({ ...first, settle: [{ what: 'Work elsewhere', why: 'You join no company in the same business for a year. Ask them to leave that out.' }] }, second).find(({ what }) => what === 'Work elsewhere');
  assert.deepEqual([wished.state, wished.why.startsWith('You asked for this.')], ['Better', true], 'a clause they wanted gone is no loss');
  assert.deepEqual(offerChanges(first, { ...second, promised: [{ promise: 'The rest of the offer stays the same', state: 'missing', note: 'x' }] }).filter(({ what }) => /rest/.test(what)), [], 'that is no promise');
  assert.equal(changes[1].why, '28 January. It was 25 January, so that is 3 days later.');
  assert.equal(offerChanges(second, first).find(({ what }) => what === 'Fixed pay, a year').state, 'Worse');
  assert.deepEqual(offerChanges(second, second).filter(({ state }) => state !== 'Still missing'), [], 'the same version changes nothing');
  const noNotice = (text) => offerChanges({ ...second, package: { ...second.package, notice: null } }, { ...second, text, package: { ...second.package, notice: null } }).some(({ what, state }) => what === 'Your notice to leave them' && state === 'Still missing');
  assert.deepEqual([noNotice(second.text), noNotice(`${second.text} Your employment is at will.`)], [true, false], 'at will means that there is no notice');
  const monthly = (amount) => version('', { currency: 'EUR', salaries_a_year: 13, lines: [line('fixed', amount, 'in fixed', 'month')] });
  assert.equal(offerChanges(monthly(5_800), monthly(6_100))[0].why, '€79,300. It was €75,400, so that is €3,900 more.', 'all 13 salaries');
  const matched = (pay, match) => version(`${pay} ${match}`, { lines: [quoted(pay, `${pay}`), { ...line('benefit', null, 'on top'), quote: match }] }, [['Pension', match]]);
  assert.deepEqual(offerChanges(matched(5e6, 'We match 4%'), matched(6e6, 'We match 2%')).slice(0, 2).map(({ what, state }) => [state, what]), [['Better', 'Fixed pay, a year'], ['New words', 'Pension']], 'better pay hides nothing that they take away');
  const joining = (amount, quote) => ({ text: quote, clauses: [], promised: [], package: offer({ once: [{ name: 'Joining bonus', amount, quote }] }) });
  const paidOnce = (a, b) => offerChanges(a, b).find(({ what }) => what === 'Paid once');
  assert.deepEqual(paidOnce(joining(5e5, 'Joining bonus ₹5,00,000'), joining(1e4, 'Joining bonus $10,000')), { what: 'Paid once', why: '$10,000. It was ₹5 lakh. They are in two currencies, so I do not say which is more.', state: 'Different' });
  assert.deepEqual(paidOnce(joining(1e4, 'Joining bonus $10,000'), joining(12e3, 'Joining bonus $12,000')), { what: 'Paid once', why: '$12,000. It was $10,000.', state: 'Better' }, 'both in dollars beside a pay in rupees');
});
