import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { rightWords } from '../../web/src/lib/you/start.mjs';
import { answerVisa, askAboutFiling, checkSponsor, letterWithPermit, ownPermit, permitPace, permitTold, permitWords, offerVisa, ukWords, usWords, visaAnswers, visaFor, visaNeeded, workRights, filesLate, permitDay, permitEnds, countryNamed, countryTyped, movedTo, placeFor, wantsPermit, wouldMove } from '../../agent/sponsor.mjs';
import { paperFor } from '../../agent/person.mjs';
import { buildRegisterIndex, lookupSponsor, parseRegister } from '../../engine/sponsor-check.mjs';

const job = (city, { view = 'best', workplace = 'office', cities } = {}) => ({ city, place: `${city}, in the office`, view, cities, read: { workplace } });
const india = { authorized_in: ['India'], needs_sponsorship: false };

test('a visa comes up only for a job that would move them to a country I can name', () => {
  const country = (one, location = india) => visaFor([one].flat(), location)?.country ?? null;
  assert.deepEqual(['London', 'Manchester, UK', 'Leeds, England, United Kingdom'].map((city) => country(job(city))), Array(3).fill('UK'));
  assert.deepEqual(['San Francisco, CA', 'New York', 'London, KY, USA', 'Austin, Texas, United States'].map((city) => country(job(city))), Array(4).fill('US'));
  assert.deepEqual(['Bengaluru', 'Berlin', 'London, ON', 'London, Ontario', 'East London', 'Manchester', 'Boston', 'Cambridge, MA', 'New South Wales', 'London or New York', 'London, UK or New York, US', 'Remote, UK'].map((city) => country(job(city))), Array(12).fill(null));
  assert.deepEqual([job('London', { workplace: 'remote' }), job('London', { view: 'weak' }), job('Bengaluru', { cities: ['Bengaluru', 'London'] }), { ...job(null), place: 'not given' }].map((one) => country(one)), Array(4).fill(null));
  assert.equal(visaFor([job('London')], {}).needs, false, 'not told yet is a question, never an answer');
});

test('an answer about one country can be changed both ways and says nothing about another', () => {
  const uk = answerVisa(india, 'United Kingdom', 'need');
  assert.deepEqual(uk, { authorized_in: ['India'], needs_visa_in: ['United Kingdom'], needs_sponsorship: true });
  assert.deepEqual([visaFor([job('London')], uk).needs, visaFor([job('New York')], uk).needs], [true, false]);
  assert.deepEqual(visaAnswers(uk).map((row) => [row.where, row.needs]), [['India', false], ['the UK', true]]);
  const back = answerVisa(uk, 'United Kingdom', 'free');
  assert.deepEqual(back, { authorized_in: ['India', 'United Kingdom'], needs_visa_in: [], needs_sponsorship: false });
  assert.equal(visaFor([job('London')], back), null);
  assert.deepEqual(answerVisa({ authorized_in: ['India', 'UK'] }, 'United Kingdom', 'need').authorized_in, ['India'], 'the same country under another name');
  const mine = { ...india, country: 'India', permit_guessed: true };
  assert.deepEqual([answerVisa(mine, 'India', 'free').permit_guessed, answerVisa(mine, 'Germany', 'need').permit_guessed], [false, undefined], 'once they answer for where they live, it is no guess');
  assert.match(workRights(uk), /any employer: India\. .*need a permit: United Kingdom\. .*never say/);
});

test('a permit that goes with the employer is never called free to use for another one', () => {
  const card = answerVisa({}, 'Germany', 'tied');
  assert.deepEqual(card, { authorized_in: ['Germany'], needs_visa_in: ['Germany'], needs_sponsorship: true });
  assert.deepEqual(visaAnswers(card), [{ name: 'Germany', where: 'Germany', can: true, needs: true }]);
  assert.equal(visaNeeded(job('Berlin, Germany'), card).can, true);
  assert.match(workRights(card), /goes with their employer, so a new one has to sponsor them, or get approval, before they can start: Germany\./);
  const words = (where) => rightWords({ where, can: true, needs: true });
  assert.deepEqual(['the US', 'the United States', 'the UK', 'the Netherlands', 'Singapore'].filter((where) => !/A new employer has to sponsor you before you can start\./.test(words(where))), []);
  assert.deepEqual(['Germany', 'India', 'Canada'].filter((where) => !/may need approval before you can start\./.test(words(where))), [], 'in Germany nobody sponsors, and elsewhere I do not know');
  const open = answerVisa(card, 'Germany', 'open');
  assert.deepEqual(open, { authorized_in: ['Germany'], needs_visa_in: [], needs_sponsorship: false, open_permit_in: ['Germany'] }, 'a permit of their own is not the same as needing none');
  assert.match(workRights(open), /their own in Germany.*never say that they will not need a sponsor there later/);
  assert.deepEqual(answerVisa(open, 'Germany', 'free').open_permit_in, []);
});

test('the CV says that they may work where the job is, and a sponsor they need is said to them alone', () => {
  const [germany, home] = [{ countries: ['Germany'] }, { countries: ['India'] }];
  const told = (right, country = 'Germany', before = { ...india, country: 'India' }) => ({ ...before, ...answerVisa(before, country, right) });
  const { free, open, tied, need } = Object.fromEntries(['free', 'open', 'tied', 'need'].map((right) => [right, permitWords(germany, told(right))]));
  assert.deepEqual(free, { line: 'Right to work in Germany', note: null });
  assert.deepEqual(open, { line: 'Right to work in Germany for any employer', note: null }, 'such a permit ends, so no word about a sponsor');
  assert.deepEqual([tied.line, need.line], [null, null]);
  assert.match(tied.note, /for one employer only.*You decide when to tell them\.$/);
  assert.match(need.note, /^You need a work permit in Germany\. I leave that off your CV and out of your letter\./);
  assert.deepEqual([permitWords(germany, { country: 'India' }), permitWords(germany, {}), permitWords(undefined, told('free'))], Array(3).fill({ line: null, note: null }), 'not told, or no study: nothing');

  const line = (where, location, today) => permitWords(where, location, today).line;
  assert.equal(line({ countries: ['United Arab Emirates'] }, told('free', 'UAE')), 'Right to work in the UAE', 'one country under two names');
  assert.equal(line(home, told('free')), null, 'where they live nobody has to be told');
  assert.equal(line({ ...home, permission: 'refused' }, told('free')), 'Right to work in India', 'unless the post turns away who needs a visa');
  assert.equal(line({ countries: [], permission: 'refused' }, told('free')), 'Right to work in India', 'a job that names no country is done from home');
  assert.equal(line({ ...home, permission: 'refused' }, { ...told('free'), permit_guessed: true }), null, 'a guess of mine is nobody\u2019s answer');
  assert.equal(line({ countries: ['United Kingdom', 'the Netherlands'] }, told('free', 'Netherlands', told('free', 'UK'))), 'Right to work in the Netherlands and the UK');
  const us = { countries: ['United States'] };
  assert.deepEqual([line(us, told('free', 'United States')), line(us, told('open', 'United States'))], ['Authorized to work in the US without sponsorship', 'Authorized to work in the US for any employer'], 'in the words of its forms');
  assert.deepEqual([line({ ...home, permission: 'offered' }, told('free')), line({ countries: [], permission: 'offered' }, told('free')), line({ ...germany, permission: 'offered' }, told('free'))], [null, null, 'Right to work in Germany'], 'a post that offers visas asks nothing of somebody who lives there');
  assert.match(permitWords({ ...home, permission: 'offered' }, told('tied', 'India')).note, /You decide when to tell them/);
  const ending = { ...told('open', 'India'), permit_ends: '2027-02-11' };
  assert.deepEqual(['2027-02-11', '2027-02-12'].map((day) => line({ ...home, permission: 'refused' }, ending, day)), ['Right to work in India for any employer', null]);
});

test('the letter says it once, and what it says goes when it is no longer true', () => {
  const line = 'Right to work in Germany';
  const letter = letterWithPermit('I built a timetable tool.\n', line);
  assert.equal(letter, 'I built a timetable tool.\n\nI have the right to work in Germany.');
  assert.deepEqual([letterWithPermit(letter, line), letterWithPermit('I need no sponsor in Germany.', line), letterWithPermit('Hello.', null)], [letter, 'I need no sponsor in Germany.', 'Hello.']);
  assert.equal(letterWithPermit(letter, null, line), 'I built a timetable tool.');
  assert.match(letterWithPermit(letter, 'Authorized to work in the US for any employer', line), /\n\nI am authorized to work in the US for any employer\.$/);
  assert.equal(letterWithPermit('I built it.\n\nI may work in Germany without a sponsor.', line, 'May work in Germany without a sponsor'), 'I built it.\n\nI have the right to work in Germany.', 'a letter from before this version');
  assert.ok(permitTold(letter));
  const german = 'Ich habe ein Werkzeug für Fahrpläne gebaut und mit der Bahn eingeführt.';
  const said = letterWithPermit(german, 'Right to work in Germany and Switzerland');
  assert.equal(said, `${german}\n\nIch darf in Deutschland und der Schweiz arbeiten.`, 'in the language of the letter');
  assert.equal(letterWithPermit(said, line), said, 'once');
  assert.equal(letterWithPermit(said, 'Authorized to work in the US without sponsorship', 'Right to work in Germany and Switzerland'), `${german}\n\nIch darf ohne Sponsoring in den USA arbeiten.`);
  assert.equal(letterWithPermit(`${german}\n\nI have the right to work in Germany.`, 'Right to work in Germany for any employer', line), `${german}\n\nIch darf in Deutschland für jeden Arbeitgeber arbeiten.`, 'one from before this version');
  assert.equal(letterWithPermit(german, 'Right to work in Japan'), `${german}\n\nI have the right to work in Japan.`, 'no German word of mine for a country I do not have one for');
  assert.equal(letterWithPermit(`${german} Ich habe eine Niederlassungserlaubnis.`, line), `${german} Ich habe eine Niederlassungserlaubnis.`);
  for (const said of ['I am authorized to work in Germany.', 'I can work in Germany without a visa.', 'I hold an EU Blue Card.', 'I am a German citizen.']) assert.equal(letterWithPermit(said, line), said, 'said already');
  for (const other of ['Our sponsors use my dashboard.', 'I built the card payments that Visa checks.', 'I was allowed to work on the core team.']) assert.equal(permitTold(other), null, other);
});

test('one job says so only where they told me they need a visa, on any list and in any country', () => {
  const said = { authorized_in: ['India'], needs_visa_in: ['United Kingdom', 'Germany'] };
  const at = (one) => visaNeeded(one, said);
  assert.deepEqual(at(job('London', { view: 'weak' })), { country: 'UK', name: 'United Kingdom', where: 'the UK', can: false });
  assert.deepEqual(at(job('Berlin, Germany')), { country: null, name: 'Germany', where: 'Germany', can: false });
  assert.deepEqual([job('San Francisco, CA'), job('Bengaluru'), job('London', { workplace: 'remote' }), job('London', { cities: ['London', 'Bengaluru'] }), { ...job(null), place: 'not given' }].map(at), Array(5).fill(null));
  assert.equal(visaNeeded(job('London'), {}), null, 'not told yet says nothing');
});

test('a job names its country by its city, by its listing or in my study of it, and a city in two countries is no guess', () => {
  const said = { country: 'Brazil', authorized_in: ['Brazil'], needs_visa_in: ['Portugal', 'Ireland'] };
  const at = (city, more = {}) => visaNeeded({ ...job(city), ...more }, said)?.name ?? null;
  assert.deepEqual([at('Lisbon'), at('Porto'), at('Porto', { listed_in: 'Porto, Portugal' }), at('Porto', { countries: ['Portugal'] })], ['Portugal', null, 'Portugal', 'Portugal']);
  assert.deepEqual([at('Dublin'), at('Dublin', { listed_in: 'London, UK; Dublin, Ireland' }), at('Dublin', { listed_in: 'Dublin, Ohio' })], [null, 'Ireland', null]);
  assert.deepEqual([at('Lisbon', { listed_in: 'Lisbon, Ohio' }), at('Lisbon', { cities: ['Lisbon', 'Barcelona'] }), at('Lisbon', { countries: ['Portugal', 'Spain'] })], [null, null, null]);
  assert.equal(at('Lisbon', { listed_in: 'Pune, India' }), 'Portugal', 'a listing that leaves the place out does not speak against it');
  const open = { read: { workplace: 'office', open_to_them: 'yes' } };
  assert.equal(visaNeeded({ ...job('London'), ...open, listed_in: 'Remote, India' }, { country: 'India', needs_visa_in: ['United Kingdom'] })?.name, 'United Kingdom', 'an office in London is not at home in India');
  assert.deepEqual([at('Lisbon', open), at('Porto', { ...open, listed_in: 'Porto, Portugal' })], ['Portugal', 'Portugal'], 'open to someone in Brazil is not the same as done from there');
});

test('a job done from home counts where they live, whatever city it names', () => {
  const here = { country: 'United States', authorized_in: ['United States'], needs_visa_in: ['United States'] };
  const at = (one, location = here) => visaNeeded(one, location)?.country ?? null;
  const read = (city, more) => ({ ...job(city), read: { workplace: 'office', open_to_them: 'yes', ...more } });
  assert.deepEqual([read(null, { workplace: 'remote' }), read('New York', { workplace: 'remote', open_to_them: 'unclear' }), read('Austin'), read('Bellevue')].map((one) => at(one)), Array(4).fill('US'));
  assert.deepEqual([read('Berlin', { open_to_them: 'no' }), read(null, { workplace: 'remote', open_to_them: 'no' })].map((one) => at(one)), [null, null]);
  assert.equal(at(read('London', { workplace: 'remote' }), { ...india, country: 'India', needs_visa_in: ['United Kingdom'] }), null, 'from India, a UK company asks for no UK permit');
  assert.equal(visaFor([read(null, { workplace: 'remote' })], { country: 'United States' }).needs, false, 'asked once where they live, too');
});

test('says what the UK list shows, and never that a missing name means no', () => {
  const list = [['Lumen Labs Ltd', 'Skilled Worker'], ['Globex Creative Ltd', 'Creative Worker'], ['Corvane Technologies Ltd', 'Skilled Worker'], ['Northwind Robotics Limited', 'Skilled Worker'], ['Northwind Robotics Holdings Ltd', 'Skilled Worker']];
  const index = buildRegisterIndex(parseRegister(`Organisation Name,Town/City,County,Type & Rating,Route\n${list.map(([name, route]) => `${name},London,,Worker (A rating),${route}`).join('\n')}\n`).organisations);
  const words = (name) => ukWords(lookupSponsor(index, name));
  assert.deepEqual([words('Lumen Labs').good, words('Globex Creative').good, words('Nobody Here').good], [true, false, false]);
  assert.deepEqual([words('Corvane').good, /Check that this is the company/.test(words('Corvane').next)], [false, true], 'a name with a word more may be another company');
  assert.match(words('Northwind').says, /names like Northwind: .* and .*cannot tell/, 'the names are there to judge by');
  assert.match(words('Globex Creative').says, /not the Skilled Worker visa/);
  assert.match(words('Nobody Here').says, /did not find the name Nobody Here .* legal names, so it may be there under another one/);
});

test('a B rating for a Skilled Worker is no yes for a new person, and no other rating counts', () => {
  const rows = ['Lumen Labs Ltd,London,,Worker (B rating),Skilled Worker', 'Lumen Labs Ltd,London,,Worker (A rating),Global Business Mobility: Senior or Specialist Worker',
    'Corvane Ltd,Leeds,,Worker (A rating),Skilled Worker', 'Corvane Ltd,Leeds,,Worker (B rating),Skilled Worker', 'Corvane Ltd,Leeds,,Temporary Worker (B rating),Creative Worker',
    'Northwind Ltd,Bath,,Worker (UK Expansion Worker: Provisional ),Global Business Mobility: UK Expansion Worker', 'Zephyr Ltd,Bath,,Worker,Skilled Worker'];
  const index = buildRegisterIndex(parseRegister(`Organisation Name,Town/City,County,Type & Rating,Route\n${rows.join('\n')}\n`).organisations);
  const words = (name) => ukWords(lookupSponsor(index, name));
  assert.deepEqual(['Lumen Labs', 'Corvane', 'Northwind', 'Zephyr'].map((name) => words(name).good), [false, true, false, true]);
  assert.match(words('Lumen Labs').says, /has a B rating .* cannot sponsor anyone new for a Skilled Worker visa until/);
  assert.match(words('Northwind').says, /not the Skilled Worker visa/);
});

test('says what a US employer filed', () => {
  const found = { found: true, displayName: 'Lumen Labs', friendlinessTier: 'moderate', totals: { n_lca: 1200, first_year: 2019, last_year: 2025 } };
  assert.match(usWords(found, 'Lumen Labs').says, /filed 1,200 labor condition applications with the US Department of Labor between 2019 and 2025\.$/);
  assert.match(usWords(found, 'Lumen Labs').next, /before it can ask for an H-1B visa\. It does not mean it will for this job/, 'a step before a visa, and no visa');
  assert.deepEqual([usWords(found, 'Lumen').good, /Check that this is the company/.test(usWords(found, 'Lumen').next)], [false, true]);
  assert.equal(usWords({ ...found, friendlinessTier: 'staffing-shop' }, 'Lumen Labs').good, false);
  assert.match(usWords({ found: false, totals: {} }, 'Lumen Labs').says, /found no labor condition applications under the name Lumen Labs\. It may file under another name/);
});

test('the list is fetched the first time it is needed, and a legal name is looked for first', async () => {
  const asked = [];
  const filed = { found: true, displayName: 'LUMEN LABORATORIES CORP.', friendlinessTier: 'strong', totals: { n_lca: 95, first_year: 2020, last_year: 2026 } };
  let here = false;
  const run = async (_, [file, name]) => {
    asked.push(file.endsWith('install.mjs') ? 'get the list' : name);
    if (file.endsWith('install.mjs')) { here = true; return { stdout: '' }; }
    if (!here) throw new Error('no list');
    return { stdout: JSON.stringify(name === 'Lumen Laboratories Corp.' ? filed : { found: false, displayName: name, totals: {} }) };
  };
  const { good, says } = await checkSponsor('Lumen', 'US', ['Lumen Laboratories Corp.'], '/nowhere', run);
  assert.deepEqual([good, asked], [true, ['Lumen Laboratories Corp.', 'get the list', 'Lumen Laboratories Corp.']]);
  assert.match(says, /^LUMEN LABORATORIES CORP\. filed 95 .* That is the legal name I found for Lumen\.$/);
  assert.match((await checkSponsor('Lumen', 'US', ['Other Labs Inc'], '/nowhere', run)).says, /under the name Lumen\./, 'neither name is there, so I say theirs');
  assert.equal(await checkSponsor('Lumen', 'US', [], '/nowhere', async () => { throw new Error('offline'); }), null);
});

test('an old American list is fetched again, once a day when that fails, and the old one still answers', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cb-list-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
  let [since, online, gets] = [ago(99), false, []];
  const run = async (_, [file, ...args]) => {
    if (!file.endsWith('install.mjs')) return { stdout: JSON.stringify({ found: true, displayName: 'Lumen Labs', friendlinessTier: 'strong', totals: { n_lca: 95, first_year: 2020, last_year: 2026 }, installedAt: since }) };
    gets.push(args);
    if (!online) throw new Error('offline');
    since = ago(0);
    return { stdout: '' };
  };
  const at = async () => (await checkSponsor('Lumen Labs', 'US', [], root, run)).at;
  assert.deepEqual([await at(), gets], [since, []], 'not old yet');
  since = ago(101);
  assert.deepEqual([await at(), await at(), gets], [since, since, [['--force']]], 'offline: asked once, and the page says from when the list is');
  rmSync(path.join(root, 'data'), { recursive: true }); // the next day
  online = true;
  assert.deepEqual([await at(), await at(), gets.length], [since, since, 2]);
  assert.ok(since > ago(1));
});

test('a line about their own permit is told from work on permits', () => {
  for (const line of ['Need an employer who can file for me before that', 'One thing matters more: my H-1B ends on 14 February 2027', 'Backend Engineer, H-1B visa holder', 'Need an H-1B petition filed before 14 February', 'Authorized to work in the United States', 'Cut the wait to 12 seconds. I need visa sponsorship.']) assert.ok(ownPermit(line), line);
  for (const line of ['Built the visa sponsorship portal for 300 employers', 'I have built the visa sponsorship portal', 'Cut the time to file an H-1B petition from 9 days to 2', '**Work permit checker** for drivers (Python)', 'Handle H-1B petitions for 40 hires a year', 'Integrated Visa and Mastercard payments']) assert.equal(ownPermit(line), null, line);
});

test('the applications a week are counted back from the last day for an offer, and a short list never reads as enough', () => {
  const pace = (good, sent = 0, today = '2026-12-25') => permitPace('2027-02-02', { today, good, sent });
  assert.equal(pace(14).aim, 'Aim for 6 applications a week until Wednesday 13 January.');
  assert.match(pace(14).why, /^That covers the 14 good jobs on your list, and leaves half of the time until Tuesday 2 February .* I do not know how fast an employer answers\. At companies .* about 3 in 100 people .* ask somebody you know there first\.$/);
  assert.deepEqual([pace(30).aim.slice(0, 11), pace(60, 3).aim.slice(0, 11)], ['Aim for 12 ', 'Aim for 15 '], 'at most the three I prepare each morning');
  assert.match(pace(60, 3).why, /^You sent 3 in the last seven days\. Take the best of the 60 good jobs/);
  assert.deepEqual([pace(1).aim, pace(1).why.slice(0, 11)], ['Send the good job on your list in the next seven days.', 'That is few']);
  assert.deepEqual([pace(0), pace(14, 0, '2027-01-25'), permitPace(null, { today: '2026-12-25', good: 14, sent: 0 })], [null, null, null], 'no number where none is honest');
});

test('the last day of a permit is shown to the few who gave one, and only the US has a last day for an offer', () => {
  const us = { country: 'United States', authorized_in: ['United States'], needs_visa_in: ['United States'], permit_ends: '2027-02-11' };
  const on = (location, today, company) => permitDay(location, { today, company });
  assert.equal(on({ ...us, permit_ends: undefined }, '2026-12-25'), null);
  assert.deepEqual([on({ ...us, permit_ends: '11 Feb 2027' }, '2026-12-25'), permitEnds({ permit_ends: '' }), workRights({ ...us, permit_ends: '11 Feb 2027' }).includes('last day')], [null, null, false], 'a day written by hand in another way stops nothing');
  assert.equal(on(us, '2026-07-01'), null, 'too far off to bring up every day');
  assert.match(on(us, '2026-12-25').title, /you gave me .* the US is Thursday 11 February, 48 days from now/);
  assert.match(on(us, '2026-12-25').why, /up to seven working days .* an offer after Tuesday 2 February is likely to come too late/);
  assert.deepEqual([on(us, '2026-12-25').offer, on(us, '2026-12-25', 'Lumen Labs').offer], ['2027-02-02', null]);
  assert.match(on(us, '2027-02-05').why, /a new offer now is likely to come too late/);
  assert.match(on(us, '2027-02-12').title, /has passed/);
  assert.match(on(us, '2027-02-12', 'Lumen Labs').why, /^If Lumen Labs has filed for you, your new papers name another day\. Tell me that one\. If not, talk to /, 'they work there by now');
  assert.doesNotMatch(on(us, '2026-12-25', 'Lumen Labs').why, /offer/, 'they have signed');
  const germany = { ...us, country: 'Germany', authorized_in: ['Germany'], needs_visa_in: ['Germany'] };
  assert.match(on(germany, '2026-12-25').why, /I do not know how long one takes/);
  assert.match(workRights(us), /not as a contractor either.*Thursday 11 February 2027/);
  assert.doesNotMatch(workRights({ ...germany, permit_ends: undefined }), /contractor|last day/);
  assert.match(filesLate('2027-02-28', us.permit_ends), /17 days too late/);
  assert.deepEqual([filesLate('2027-02-11', us.permit_ends), filesLate('2027-02-28', undefined), filesLate(undefined, us.permit_ends)], [null, null, null]);
});

test('an offer in the US says by when both have to sign, so that the petition is filed before the first day', () => {
  const us = { country: 'United States', authorized_in: ['United States'], needs_visa_in: ['United States'], permit_ends: '2027-02-14' };
  const letter = (over, clauses = []) => ({ clauses, package: { start_on: '2027-02-08', place: { says: 'From home in Austin, Texas' }, check: { days: 10 }, ...over } });
  const said = (location, offer, today = '2027-01-05') => offerVisa(location, offer, today);
  // By hand: 17 working days back from Monday 8 February are three weeks, to 18 January, and two days more.
  const [file, ...more] = said(us, letter());
  assert.equal(file.what, 'They have to file for you before the first day');
  assert.match(file.why, /check can take 10 working days.*7 working days.*from Monday 8 February, you both sign by Wednesday 13 January at the latest, with the public holidays/);
  assert.equal(more.length, 0);
  assert.equal(said(us, letter(), '2027-01-15')[0].what, 'The first day does not leave time to file for you');
  assert.match(said(us, letter({ start_on: '2027-03-01', check: null }))[0].why, /from Sunday 14 February, you both sign by Thursday 4 February/, 'the permit ends before the first day');
  assert.equal(said(us, letter({ start_on: null }), '2027-02-10')[0].what, 'Your permit leaves little time to file for you');
  for (const [why, location, offer] of [['a citizen', { country: 'United States', authorized_in: ['United States'] }, letter()], ['a job elsewhere', us, letter({ place: { says: 'London, United Kingdom' } })], ['a rule I have not read', { country: 'Germany', authorized_in: ['Germany'], needs_visa_in: ['Germany'] }, letter()]]) assert.deepEqual(said(location, offer), [], why);

  const costs = (quote) => said(us, letter({ start_on: null }, [{ quote }])).some(({ what }) => /costs of your visa/.test(what));
  assert.deepEqual(['You agree to repay the legal and filing fees of the H-1B petition if you leave.', 'You repay the signing bonus if you leave.', 'The company files the H-1B petition at its own cost.', 'The visa fees of your spouse are deducted from your pay.'].map(costs), [true, false, false, false]);
  assert.match(askAboutFiling(us, 'We sponsor your H-1B.'), /asks to take that out/);
  assert.doesNotMatch(askAboutFiling(us, 'We sponsor your visa.'), /asks to take that out/, 'the rule on costs is for an H-1B');
  assert.equal(askAboutFiling({ country: 'Germany', needs_visa_in: ['Germany'] }, 'Your H-1B'), '');
});

test('the country follows the place they live in only when that names one', () => {
  assert.deepEqual(['Berlin, Germany', 'Berlin (Deutschland)', 'Leeds, UK', 'Edinburgh, Scotland', 'Utrecht, the Netherlands', 'Boston, MA, USA'].map(countryNamed), ['Germany', 'Germany', 'United Kingdom', 'United Kingdom', 'Netherlands', 'United States']);
  for (const place of ['Berlin', 'London', 'Atlanta, GA', 'Atlanta, Georgia', 'Goa, IN', 'Remote', '']) assert.equal(countryNamed(place), null, place);
  assert.deepEqual(['india', 'Deutschland', 'England', 'usa', 'Pune, India', 'Georgia', 'Scotland', 'Viet Nam', 'the Democratic Republic of the Congo'].map(countryTyped), ['India', 'Germany', 'United Kingdom', 'United States', 'India', 'Georgia', 'United Kingdom', 'Vietnam', 'Congo - Kinshasa'], 'as the only thing in a box');
  assert.deepEqual(['Inida', 'Dubai', 'Earth'].filter(countryTyped), []);
  assert.deepEqual(['Bosnia and Herzegovina', 'Saint Lucia', "Côte d'Ivoire", 'Republic of Ireland'].filter((name) => !countryTyped(name)), [], 'the usual names of countries that the list writes in another way');
});

test('what I had for the old country alone goes when they move', () => {
  assert.deepEqual(movedTo({ location: { country: 'India', authorized_in: ['Germany'] } }, 'Germany'), [['location', 'country', 'Germany']]);
  assert.deepEqual(movedTo({ location: { country: 'India', authorized_in: ['India', 'Germany'], permit_guessed: true, permit_ends: '2027-05-01' }, language: { modes_dir: 'modes/in' } }, 'Germany').slice(1),
    [['location', 'permit_ends', null], ['location', 'permit_guessed', false], ['location', 'authorized_in', ['Germany']], ['language', 'modes_dir', 'modes']]);
});

test('a page is on the paper of the country the job is in, then of theirs, and what they chose comes first', () => {
  const paper = (home, countries, page_format) => paperFor({ countries }, { location: { country: home }, page_format });
  assert.deepEqual([paper('India', ['United States']), paper('Germany', ['Canada']), paper('Canada', ['United States', 'Canada']), paper('USA', []), paperFor(null, { location: { country: 'Canada' } })], Array(5).fill('letter'));
  assert.deepEqual([paper('United States', ['Germany']), paper('India', []), paper('India', ['India', 'United States']), paper(undefined, []), paper('India', ['United States'], 'A4'), paperFor(undefined, {})], Array(6).fill('a4'));
});

test('beside their city stands where they said they will move, only when the job is there', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'moving-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'config'));
  writeFileSync(path.join(root, 'config', 'profile.yml'), 'location:\n  country: "Brazil"\n  city: "Lisbon and Porto"\n');
  const at = (told, quote, countries) => { writeFileSync(path.join(root, 'article-digest.md'), `- São Paulo, Brazil: ${told}\n`); return placeFor('São Paulo, Brazil', { quote, countries }, root).replace('São Paulo, Brazil', ''); };
  const will = 'I will move to Lisbon as soon as I have the job';
  assert.equal(at(will, 'Lisboa, 3 days a week in the office', ['Portugal']), ' (moving to Lisbon)');
  assert.deepEqual([at(will, 'Remote in Portugal', ['Portugal']), at('I am moving to Portugal in May', 'Porto', ['Portugal'])], Array(2).fill(' (moving to Portugal)'));
  assert.deepEqual([at(will, 'Berlin', ['Germany']), at(will, 'Remote', ['Brazil']), at('I would like to move to Lisbon', 'Lisbon', ['Portugal']), at('I will not move to Lisbon', 'Lisbon', ['Portugal']), at(`${will}. No, I am not moving to Lisbon`, 'Lisbon', ['Portugal']), at('I moved the data to Lisbon', 'Lisbon', ['Portugal'])], Array(6).fill(''));
});

test('a CV that says they would move says so again for a job in another of their cities', (t) => {
  assert.deepEqual(['Pune (Open to relocate)', 'Willing to move for the right team', 'Not open to relocation', 'Open to feedback'].map(wouldMove), [true, true, false, false]);
  for (const said of ['Not currently open to relocation', 'No longer willing to relocate', 'Ready to move into a lead role', 'Happy to move between teams', 'Willing to move data to the cloud']) assert.equal(wouldMove(said), false, said);
  const root = mkdtempSync(path.join(tmpdir(), 'would-move-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'config'));
  const at = (more, quote) => { writeFileSync(path.join(root, 'config', 'profile.yml'), `location:\n  country: "Brazil"\n  city: "Natal and Recife"\n${more}`); return placeFor('Recife, Brazil', { quote, countries: ['Brazil'] }, root); };
  const would = '  willing_to_relocate: true\n';
  assert.deepEqual([at(would, 'Office in Natal'), at(would, 'Recife or Natal'), at(would, 'Remote'), at(would, 'Manaus'), at('', 'Office in Natal')], ['Recife, Brazil (open to relocate)', ...Array(4).fill('Recife, Brazil')]);
});

test('of several cities the top of a CV names the one in the post, and otherwise only the country', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cities-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'config'));
  writeFileSync(path.join(root, 'config', 'profile.yml'), 'location:\n  country: "Brazil"\n  city: "Lisbon and Porto"\n');
  const at = (home, quote) => placeFor(home, { quote, countries: [] }, root);
  assert.deepEqual(['Recife', 'Office in Natal, Brazil', 'Remote', ''].map((quote) => at('Recife & Natal, Brazil', quote)), ['Recife, Brazil', 'Natal, Brazil', 'Brazil', 'Brazil']);
  assert.deepEqual([at('Recife, Brazil', 'Remote'), at('Brazil', 'Remote'), at('Recife or Natal, Pernambuco, Brazil', 'Remote'), placeFor('Recife / Natal, Brazil', undefined, root)], ['Recife, Brazil', 'Brazil', 'Brazil', 'Brazil'], 'one city stays');
  assert.deepEqual(['Newcastle, Tyne and Wear, UK', 'Trinidad and Tobago', 'San Francisco or Oakland, CA', 'Lisbon and Porto'].map((home) => at(home, 'Remote')), ['Newcastle, Tyne and Wear, UK', 'Trinidad and Tobago', 'San Francisco, CA', 'Lisbon']);
});

test('words about their permit go on the page only when they ask for them there', () => {
  for (const line of ['I will move to Lisbon as soon as I have the job and the visa, about 3 months', 'I can start once I get a work permit', 'I need the visa first']) assert.ok(ownPermit(line), line);
  for (const line of ['Built the form that people use when they need a visa', 'I have Visa payments behind me', 'I need the build to pass']) assert.equal(ownPermit(line), null, line);
  for (const asked of ['Say on it that I need visa sponsorship', 'Please mention my visa', 'Shorter. Add that I do not need a sponsor']) assert.ok(wantsPermit(asked), asked);
  for (const asked of ['Please leave the visa out of the CV', 'Do not mention my visa', 'I have the visa until May', 'Put the dashboard first\n- I need a visa for Portugal', 'Add my talk', null]) assert.ok(!wantsPermit(asked), asked);
});
