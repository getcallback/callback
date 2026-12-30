import assert from "node:assert/strict";
import test from "node:test";
import { inDigits, asChanged, currencyIn, holdsOffer, homeCurrency, isNewVersion, money, moneyAt, moneyIn, moneyOf, namesPay, partsOf, paysByDay, readable, readPay, sayMoney, tellsOtherPay, tidyPay } from "../../src/lib/money.mjs";
import { cpuMs } from "../../../tests/helpers/cpu-ms.mjs";

const UNSURE = "not sure";
const NONE = "no pay";
/** What the reader makes of a line: a year's figures with their currency, that it is not sure, or that there is no pay in it. */
const seen = (pay) => (!pay ? NONE : pay.low === null ? UNSURE : `${pay.currency} ${pay.low}${pay.high > pay.low ? ` to ${pay.high}` : ""}${pay.per === "year" ? "" : `, said by the ${pay.per}`}${pay.covers === "unclear" ? "" : `, ${pay.covers}`}`);

/** The place, how pay is written there, and what it is for a year. */
const WAYS = [
  // India
  ["India", "45 LPA", "INR 4500000"],
  ["India", "40-45 LPA fixed", "INR 4000000 to 4500000, fixed"],
  ["India", "₹55 to 70 lakh", "INR 5500000 to 7000000"],
  ["India", "₹55L - ₹70L", "INR 5500000 to 7000000"],
  ["India", "55-70", "INR 5500000 to 7000000"],
  ["India", "CTC: 55-70", "INR 5500000 to 7000000, total"],
  ["India", "Rs. 45,00,000 per annum", "INR 4500000"],
  ["India", "₹ 45,00,000/- p.a.", "INR 4500000"],
  ["India", "45,00,000 - 60,00,000 per annum", "INR 4500000 to 6000000"],
  ["India", "₹1.2 crore", "INR 12000000"],
  ["India", "Budget: 30-40 LPA, notice 30 days max", "INR 3000000 to 4000000"],
  ["India", "40 lakh excluding variable", "INR 4000000"],
  ["India", "₹45 LPA inclusive of bonus", "INR 4500000"],
  ["India", "₹55-70 LPA (including ₹10L variable)", "INR 5500000 to 7000000"],
  ["India", "90 lakh to 1.1 cr", "INR 9000000 to 11000000"],
  ["India", "1 crore 20 lakh", "INR 12000000"],
  ["India", "₹3.5 lakh per month", "INR 4200000, said by the month"],
  ["India", "₹3.5L/m", "INR 4200000, said by the month"],
  ["India", "₹3.5 lakh p/m", "INR 4200000, said by the month"],
  ["India", "₹3,50,000 per mth", "INR 4200000, said by the month"],
  ["Germany", "5.500 € mtl. brutto", "EUR 66000, said by the month"],
  ["Germany", "3.000 € mtl. netto", UNSURE],
  ["Germany", "80.000 € /m/w/d", "EUR 80000"],
  ["Canada", "$90,000 to $110,000 MTL", "CAD 90000 to 110000"],
  ["United Kingdom", "£45,000 for a 6 mth contract", "GBP 45000"],
  ["Ireland", "€60,000 after 3 mths", "EUR 60000"],
  ["United States", "$150,000, after-tax 401(k)", "USD 150000"],
  ["India", "3 LPM", "INR 3600000, said by the month"],
  ["India", "INR 1,50,000 to 2,00,000 a month", "INR 1800000 to 2400000, said by the month"],
  ["India", "₹45 LPA fixed + ₹10 LPA variable", "INR 4500000, fixed"],
  ["India", "Fixed 40 LPA - Variable 5 LPA", "INR 4000000, fixed"],
  ["India", "₹55 lakh CTC (₹45 lakh fixed, ₹5 lakh variable, ₹5 lakh joining bonus)", "INR 4500000, fixed"],
  ["India", "₹55 to 70 lakh, paid in 12 months", "INR 5500000 to 7000000"],
  ["India", "₹55 to 70 lakh CTC with 25 days of leave", "INR 5500000 to 7000000, total"],
  ["India", "₹45 LPA (₹3.75 lakh per month)", "INR 4500000"],
  ["India", "5 million INR a year", "INR 5000000"],
  ["India", "between 30 and 37 lacs, for 4 to 6 years of experience", "INR 3000000 to 3700000"],
  ["India", "₹50,000 to ₹70,000, period not given", UNSURE],
  ["India", "₹2 lakh in hand per month", UNSURE],
  ["India", "₹2 lakh per month post tax", UNSURE],
  ["United States", "$9,000 a month after taxes", UNSURE],
  ["India", "₹45 LPA in Pune, ₹60 LPA in Bengaluru", UNSURE],
  // The euro
  ["Portugal", "€24,000 to €29,000 gross a year, in 14 payments", "EUR 24000 to 29000"],
  ["Portugal", "€28.000", "EUR 28000"],
  ["Portugal", "28.000 € brutos anuais", "EUR 28000"],
  ["Portugal", "2.000 € por mês x 14", "EUR 28000, said by the month"],
  ["Portugal", "30 mil euros por ano", "EUR 30000"],
  ["Spain", "Entre 45.000 y 55.000 € brutos al año", "EUR 45000 to 55000"],
  ["Spain", "2.500 € brutos al mes en 14 pagas", "EUR 35000, said by the month"],
  ["France", "28 000 €", "EUR 28000"],
  ["France", "45-55 k€ brut annuel", "EUR 45000 to 55000"],
  ["France", "3 500 € brut par mois sur 13 mois", "EUR 45500, said by the month"],
  ["Germany", "65.000 € bis 80.000 € brutto im Jahr", "EUR 65000 to 80000"],
  ["Germany", "60.000,00 EUR p.a.", "EUR 60000"],
  ["Austria", "€ 4.200 brutto pro Monat, 14x", "EUR 58800, said by the month"],
  ["Italy", "RAL 38.000 - 45.000 €", "EUR 38000 to 45000"],
  ["Netherlands", "€ 4.500 - € 6.000 bruto per maand", "EUR 54000 to 72000, said by the month"],
  ["Ireland", "€90k base, 10% bonus, pension 5%", "EUR 90000, fixed"],
  ["Germany", "€1.50.000", UNSURE],
  ["Germany", "€3.500", UNSURE],
  ["Portugal", "€2.000 net a month", UNSURE],
  ["Germany", "55-70", UNSURE],
  // The United Kingdom and Switzerland
  ["United Kingdom", "£65,000 - £80,000 per annum", "GBP 65000 to 80000"],
  ["United Kingdom", "£65-80k DOE", "GBP 65000 to 80000"],
  ["United Kingdom", "circa £70,000pa plus 25 days holiday", "GBP 70000"],
  ["United Kingdom", "£550 per day, 5 days a week", "GBP 143000, said by the day"],
  ["Switzerland", "CHF 120'000 - 140'000", "CHF 120000 to 140000"],
  ["Switzerland", "CHF 9'500 x 13", "CHF 123500, said by the month"],
  // The United States and Canada
  ["United States", "$145,000", "USD 145000"],
  ["United States", "$145k", "USD 145000"],
  ["United States", "$120-150k", "USD 120000 to 150000"],
  ["United States", "$120,000 to $150,000 a year, 401k match", "USD 120000 to 150000"],
  ["United States", "$180,000 - $220,000 USD base, plus equity and a $20,000 sign-on bonus", "USD 180000 to 220000, fixed"],
  ["United States", "$120,000.00/yr - $150,000.00/yr", "USD 120000 to 150000"],
  ["United States", "$70 - $85 an hour, 40 hours a week", "USD 145600 to 176800, said by the hour"],
  ["United States", "$65/hr", "USD 135200, said by the hour"],
  ["United States", "OTE $200,000 ($120,000 base)", "USD 120000, fixed"],
  ["United States", "$150,000 to $180,000 in Austin; $180,000 to $210,000 in New York", UNSURE],
  ["United States", "$145", UNSURE],
  ["United States", "Base $150K-$185K, OTE $250K", "USD 150000 to 185000, fixed"],
  ["Germany", "75-90k€", "EUR 75000 to 90000"],
  ["France", "45-55K€ brut annuel, 12 RTT", "EUR 45000 to 55000"],
  ["Canada", "$120,000 a year", "CAD 120000"],
  ["Canada", "$120,000 USD", "USD 120000"],
  // Singapore, the Emirates and others
  ["Singapore", "S$7,000 to S$10,000 per month", "SGD 84000 to 120000, said by the month"],
  ["Singapore", "$8,500 monthly, 13th month bonus", "SGD 110500, said by the month"],
  ["Singapore", "SGD 9,000", UNSURE],
  ["United Arab Emirates", "AED 25,000 - 30,000 a month", "AED 300000 to 360000, said by the month"],
  ["United Arab Emirates", "AED 35k per month, tax free", "AED 420000, said by the month"],
  ["United Arab Emirates", "25,000 dirhams monthly", "AED 300000, said by the month"],
  ["United Arab Emirates", "AED 30,000", UNSURE],
  ["Poland", "20 000 - 25 000 zł brutto miesięcznie", "PLN 240000 to 300000, said by the month"],
  ["Sweden", "55 000 kr per month", "SEK 660000, said by the month"],
  ["Japan", "¥8,000,000 to ¥10,000,000 a year", "JPY 8000000 to 10000000"],
  ["Kenya", "350k KES a month", "KES 4200000, said by the month"],
  ["Kenya", "Ksh 4.2M a year", "KES 4200000"],
  ["Kenya", "4.2 million KES a year", "KES 4200000"],
  ["Nigeria", "₦24,000,000 per annum", "NGN 24000000"],
  ["Pakistan", "Rs 300,000 per month", "PKR 3600000, said by the month"],
  ["Pakistan", "35 lakh a year", "PKR 3500000"],
  ["Philippines", "₱120,000 a month", "PHP 1440000, said by the month"],
  ["Indonesia", "Rp 25.000.000 per month", "IDR 300000000, said by the month"],
  ["Mexico", "MXN 900,000 a year", "MXN 900000"],
  // No pay in it
  ["India", "Backend work in PHP 8, 5 years, 200000 users", NONE],
  ["India", "Competitive pay for 3+ years of experience", NONE],
  ["Portugal", "Salary paid in 14 payments, with 22 days of leave and 2 days a week at home", NONE],
  ["United States", "Great pay, 401k match and a 10% bonus", NONE],
  ["United States", "We raised $40M in our Series B from 3 funds", NONE],
  ["United Kingdom", "A £1,000 learning budget and a pension of 8%", NONE],
  ["India", "A joining bonus of ₹2 lakh", NONE],
  ["India", "We serve 45 lakh users and process ₹200 crore a month", NONE],
  ["United States", "You will index 120k records and lead a budget of $500,000", NONE],
  ["India", "You own a cloud bill of ₹3 crore a year", NONE],
  ["India", "Our work saved ₹45 lakh a year", NONE],
  ["India", "Cost to company: ₹45 lakh a year", "INR 4500000, total"],
  ["India", "SDE 2, 5-8 years, 45 day notice, pay as per industry", NONE],
  ["Germany", "Our platform pays out €2 billion a year for 30,000 shops", NONE],
];

test("pay is read the way people write it, and a line that does not say enough gives no figure", () => {
  assert.ok(WAYS.length >= 60);
  const wrong = WAYS.flatMap(([place, said, want]) => { const got = seen(readPay(said, { home: homeCurrency(place) })); return got === want ? [] : [{ place, said, want, got }]; });
  assert.deepEqual(wrong, []);
});

test("each currency is written the way its own country writes it, and is read back as the same amount", () => {
  const spaces = (words) => words.replace(/\u00a0/g, " ");
  for (const [amount, currency, words] of [
    [145_000, "USD", "$145,000"], [1_055_000, "EUR", "€1,055,000"], [28_000, "EUR", "€28,000"], [120_000, "CHF", "CHF 120’000"], [85_500, "GBP", "£85,500"], [145_000, "INR", "₹1.45 lakh"], [45_000, "INR", "₹45,000"],
    [12_345_000, "INR", "₹1.2345 crore"], [90_000, "SGD", "S$90,000"], [360_000, "AED", "AED 360,000"], [240_000, "PLN", "PLN 240 000"], [650_000, "SEK", "SEK 650 000"], [180_000, "BRL", "R$ 180.000"], [145_000, "CAD", "C$145,000"], [4_200_000, "KES", "KES 4,200,000"], [25_000_000, "IDR", "Rp 25.000.000"],
    [12_000_000, "ISK", "ISK 12.000.000"], [60_000, "GEL", "₾60,000"], [12_000_000, "KZT", "₸12 000 000"], [18_000_000, "CRC", "₡18.000.000"], [18_000, "JOD", "JOD 18,000"],
  ]) {
    assert.equal(spaces(sayMoney(amount, currency)), words);
    const [read] = moneyIn(sayMoney(amount, currency));
    assert.deepEqual([read.low, read.currency], [amount, currency], words);
  }
  assert.equal(sayMoney(9_000_000, "INR", 11_000_000), "₹90 lakh to ₹1.1 crore");
  assert.deepEqual([money(null, "EUR"), money(145_000, null), money(0, "EUR")], ["Not stated", "145,000", "€0"], "no sign is guessed");
});

test("bare figures are said the way the country writes them, and nothing else in the text changes", () => {
  assert.deepEqual(["INR 66,21,800 to 96,56,800 for a Staff role", "EUR 85000 a year, from 12 reports", "₹35 to 60 LPA", "It has 1,200 people", "Between USD 60000 and 80,000 a year"].map(readable), ["₹66.22 to 96.57 lakh for a Staff role", "€85,000 a year, from 12 reports", "₹35 to 60 LPA", "It has 1,200 people", "Between $60,000 and 80,000 a year"]);
});

test("a pay with no top is open, whichever side the words stand on", () => {
  const open = (/** @type {string} */ words) => readPay(words, { home: "INR" })?.open;
  assert.deepEqual(["From ₹20 lakh", "₹20 lakh+", "₹20 lakh and up", "₹20 lakh a year or more", "₹20 lakh minimum"].map(open), Array(5).fill(true));
  assert.deepEqual(["Up to ₹20 lakh", "₹20 lakh and 30 days of leave", "₹20 to 25 lakh"].map(open), Array(3).fill(false));
});

test("a text names one currency or I do not say which, and a place has its own", () => {
  assert.deepEqual(["₹45 lakh", "€80,000 or $95,000", "a good salary", "40 LPA CTC"].map((words) => currencyIn(words)), ["INR", null, null, "INR"]);
  assert.equal(currencyIn("$90,000", "SGD"), "SGD");
  // Three letters can be a road or a kind of work. Beside an amount they are money.
  assert.deepEqual(["10,00,000 to 15,00,000 a year, OMR Chennai", "120,000 - 150,000 a year, pen testing"].map((words) => currencyIn(words)), [null, null]);
  assert.deepEqual([readPay("10,00,000 to 15,00,000 a year, OMR Chennai", { home: "INR" })?.currency, readPay("OMR 24,000 a year")?.currency, readPay("$45,000 pesos a month", { home: "MXN" })?.currency], ["INR", "OMR", "MXN"]);
  assert.deepEqual(["Porto, Portugal (hybrid)", "Bengaluru, India", "Remote"].map(moneyAt), ["EUR", "INR", null]);
  assert.equal(moneyOf("Atlantis"), null);
  assert.deepEqual(["Iceland", "Georgia", "Kazakhstan", "Costa Rica", "Jordan"].map(homeCurrency), ["ISK", "GEL", "KZT", "CRC", "JOD"]);
  // "kr" is the money of the place, a checksum and a job description are not money, and Atlanta is not in the Caucasus.
  assert.deepEqual([moneyIn("12.000.000 kr", "ISK")[0].currency, readPay("₡1.500.000 al mes")?.currency, readPay("CRC32 and CRC 16 checks"), readPay("See the JD 2 pages down")], ["ISK", "CRC", null, null]);
  assert.deepEqual(["Reykjavik, Iceland", "Georgia", "Atlanta, Georgia", "Atlanta, Georgia, United States", "Almaty, Kazakhstan"].map(moneyAt), ["ISK", "GEL", null, "USD", "KZT"]);
  assert.equal(currencyIn("Experience with hair gel and CSS"), null);
});

test("a currency said with its country is that country's, before the amount or after it", () => {
  const read = (text) => moneyIn(text).map(({ low, currency }) => `${currency} ${low}`).join();
  for (const [text, says] of [
    ["30,000 US dollars", "USD 30000"], ["30,000 U.S. dollars", "USD 30000"], ["US-dollars 30,000", "USD 30000"], ["120k Canadian dollars", "CAD 120000"], ["90,000 Hong Kong dollars", "HKD 90000"],
    ["110,000 Swiss francs", "CHF 110000"], ["60,000 British pounds", "GBP 60000"], ["400,000 Swedish kronor", "SEK 400000"], ["900,000 Mexican pesos", "MXN 900000"],
  ]) assert.deepEqual([read(text), currencyIn(text)], [says, says.slice(0, 3)], text);
  assert.deepEqual([read("30,000 dollars"), moneyIn("30,000 dollars", "CAD")[0].currency, moneyIn("30,000 US dollars", "CAD")[0].currency], ["USD 30000", "CAD", "USD"]);
  const range = (text, home) => moneyIn(text, home).map(({ low, high, currency }) => [low, high, currency]);
  for (const text of ["$125,320 - $142,783 CAD", "$125,320 to $142,783 CAD + equity", "CAD $125,320 - $142,783"]) assert.deepEqual(range(text), [[125_320, 142_783, "CAD"]], `${text}: one range, and the country is said once`);
  assert.deepEqual([range("$97,600 - $139,000 USD", "CAD"), range("$90,000 - €120,000").length], [[[97_600, 139_000, "USD"]], 2]);
  assert.deepEqual(moneyIn("we told 300 of us dollars matter").filter(({ sign }) => sign), [], "a word before it is no country here");
});

test("an offer with its pay in it is told from a message that only announces one", () => {
  assert.equal(namesPay("Fixed pay: ₹38,00,000 a year. Please answer by 31 December."), true);
  assert.equal(namesPay("We want to hire you. The letter follows on 3 January 2027 at 10:30, and you get 25 days of leave."), false);
  assert.equal(holdsOffer("Annual figures\nBasic 24,00,000\nHouse rent 12,00,000\nBonus 4,00,000"), true, "a table of amounts with no currency");
  assert.equal(holdsOffer("We want to hire you. 12,000 people work here."), false);
});

test("a pay figure typed in short is kept the way I write one, and more than a figure stays in their words", () => {
  assert.deepEqual(["60L", "40 LPA fixed", "60 lakh, less if it is remote", "a lot"].map((words) => tidyPay(words, { home: "INR", own: true })), ["₹60 lakh", "₹40 lakh fixed", "60 lakh, less if it is remote", "a lot"]);
  assert.deepEqual(["85.000 €", "78.000"].map((words) => tidyPay(words, { home: "EUR", own: true })), ["85.000 €", "78.000 €"], "the two figures on one page are written in one way");
});

test("a text made to keep me busy does not", () => {
  const began = cpuMs();
  readPay(`₹20 lakh${" pa.".repeat(60)}x`);
  assert.ok(cpuMs() - began < 2000);
  assert.equal(readPay("₹20 lakh p.a. or more", { home: "INR" }).open, true);
});

test("a short answer about an offer is read with the offer it changes, and a whole new letter by itself", () => {
  const letter = `We offer you ₹51,00,000 fixed. ${"The notice period is 90 days. ".repeat(20)}`;
  const once = asChanged("The joining bonus is now ₹5,00,000.", letter);
  assert.deepEqual(partsOf(once), ["The joining bonus is now ₹5,00,000.", letter.trim()]);
  assert.equal(partsOf(asChanged("You can start on 8 February.", once)).length, 3, "the newest first");
  assert.equal(asChanged(letter, once), letter);
  const parts = `Basic ₹24,00,000\nHouse rent ₹12,00,000\nBonus ₹4,00,000\nTotal ₹40,00,000`;
  const long = `We add a joining bonus of ₹3,00,000. ${"Thank you for your good questions. ".repeat(10)}`;
  assert.deepEqual([asChanged(long, parts).endsWith(parts), asChanged(`${parts}\nJoining bonus ₹3,00,000`, parts).endsWith("₹3,00,000")], [true, true], "a long friendly answer is no letter either");
  const isNew = (message) => isNewVersion(message, once);
  assert.deepEqual([isNew("The letter with the joining bonus of ₹5,00,000 comes tomorrow."), isNew("The joining bonus is now ₹6,00,000."), isNew(letter), isNew("We hold it until Friday."), isNewVersion("It is ₹5,00,000.", `We raise it from ₹3,00,000 to ₹5,00,000. ${letter}`)], [false, true, true, false, false], "a figure they repeat changes nothing");
  assert.equal(asChanged("The joining bonus is ₹5,00,000.", undefined), "The joining bonus is ₹5,00,000.");
});

test("the pay to ask for goes on forms in their words, so one that tells what they earn now is seen", () => {
  const tells = (said) => tellsOtherPay(readPay(said, { home: "INR", own: true }).rest);
  for (const said of ["current CTC 35 LPA, expected 50 LPA", "55 LPA, now at 42 LPA CTC", "I earn 35 and want 50 LPA CTC", "30% hike on 35 LPA", "30% hike on my CTC of 35 LPA", "35 LPA + 30%", "30% more than 35 LPA", "twice my 20 LPA", "50 LPA, was 35", "currently looking for 50 LPA CTC, now at 35"]) assert.equal(tells(said), true, said);
  for (const said of ["50 LPA", "45-50 lakhs fixed", "40 LPA + 10% variable", "40 LPA fixed + 5 LPA bonus", "50 LPA (40 fixed + 10 variable)", "50 LPA, 100% fixed", "45 LPA total CTC, 40 fixed", "at least 40 LPA", "I want to earn 50 LPA", "I am currently looking for 50 LPA", "50 LPA with a yearly increment"]) assert.equal(tells(said), false, said);
});

test("pay by two weeks, in 万 and in tys. is read, and pay after tax is never taken for pay before it", () => {
  const read = (text, home) => { const pay = readPay(text, { home }); return pay && [pay.low, pay.high, pay.most]; };
  assert.deepEqual(read("$4,000 every two weeks", "USD"), [104_000, 104_000, 104_000]);
  assert.deepEqual(read("AUD 5,000 per fortnight", "AUD"), [130_000, 130_000, 130_000]);
  assert.deepEqual(read("$4,000 semi-monthly", "USD"), [96_000, 96_000, 96_000]);
  assert.deepEqual(read("$140,000 a year, paid every two weeks", "USD"), [140_000, 140_000, 140_000], "how often they pay is not for how long it is");
  assert.deepEqual(read("年収800万円〜1200万円", "JPY"), [8e6, 12e6, 12e6]);
  assert.deepEqual(read("연봉 6,000만원 ~ 8,000만원", "KRW"), [6e7, 8e7, 8e7]);
  assert.deepEqual(read("18 tys. zł miesięcznie", "PLN")?.slice(0, 2), [216_000, 216_000]);
  for (const said of ["85 tausend Euro", "85 duizend euro", "85 mila euro", "85mila €"]) assert.deepEqual(read(said, "EUR")?.slice(0, 2), [85_000, 85_000], said);
  for (const net of ["€60,000 p.a. net", "60.000 € p.a. (netto)", "2.500 € líquidos mensais"]) assert.equal(readPay(net, { home: "EUR" })?.low, null, net);
  assert.equal(readPay("Serving 800万 users", { home: "JPY" }), null);
});

test("pay without a word for the time is a day's in a post that pays by the day, and hides no job in any other", () => {
  const read = (text, home, day) => { const pay = readPay(text, { home, day }); return pay && [pay.per ?? null, pay.low, pay.most]; };
  assert.deepEqual(read("$1,200", "USD", paysByDay("DevOps Engineer (Contract)")), ["day", 312_000, 312_000]);
  assert.deepEqual(read("650 €", "EUR", paysByDay("Freelancer gesucht, Tagessatz nach Absprache")), ["day", 169_000, 169_000]);
  assert.deepEqual(read("Contract, $1,200", "USD"), ["day", 312_000, 312_000]);
  assert.deepEqual(read("$1,200", "USD", paysByDay("Senior Engineer, a permanent contract")), [null, null, Infinity]);
  assert.deepEqual(read("$60", "USD", true), [null, null, Infinity], "an hour's or a day's");
  assert.deepEqual(read("$1,500", "USD", true), [null, null, Infinity], "a day's or a month's");
  assert.deepEqual(read("3.500 €", "EUR", false), [null, null, 49_000], "a month's, as before");
  assert.deepEqual(read("$120,000", "USD", true), ["year", 120_000, 120_000]);
});

test("pay in rand with an R in front, and in lira with TL behind it, is read, and an R that is a language is no pay", () => {
  const read = (text, home) => { const pay = readPay(text, { home }); return pay && [pay.currency, pay.low, pay.high]; };
  assert.deepEqual([read("R60 000 - R80 000 per month", "ZAR"), read("R900k - R1.1m per annum", "ZAR")], [["ZAR", 720_000, 960_000], ["ZAR", 900_000, 1_100_000]]);
  assert.equal(read("200.000 - 300.000 TL", "TRY")[0], "TRY");
  assert.deepEqual([read("5 years with R 4 and Python", "ZAR"), read("A TL with 5 engineers", "GBP")], [null, null]);
});

test("pay in naira with an N in front, as people in Nigeria write it, is read, and an N anywhere else is no pay", () => {
  const read = (text, home) => { const pay = readPay(text, { home, own: true }); return pay && [pay.currency, pay.low, pay.high]; };
  assert.deepEqual([read("N500,000 per month", "NGN"), read("N300k - N450k monthly", "NGN"), read("N6m", "NGN")], [["NGN", 6e6, 6e6], ["NGN", 36e5, 54e5], ["NGN", 6e6, 6e6]]);
  assert.ok(namesPay("I would not go below N6,000,000 a year"), "what they told me in private is found in a letter in this form too");
  for (const words of ["Workflows in N8n for 5 teams", "a table with N 50,000 rows"]) assert.equal(readPay(words, { home: "NGN" }), null, words);
  assert.equal(read("N500,000 a month", "GBP")[0], "NGN", "never read as pounds");
});

test("a month's pay in a Nordic language is a month's, and never taken for a year's", () => {
  for (const [words, home, year] of [["95 000 kr i måneden", "NOK", 1_140_000], ["45.000 kr om måneden", "DKK", 540_000], ["45.000 kr. pr. måned", "DKK", 540_000], ["kr. 45.000 pr. md.", "DKK", 540_000], ["55 000 kr i månaden", "SEK", 660_000]]) assert.equal(readPay(words, { home, own: true })?.low, year, words);
});

test("thousands written out in German and French are figures, and smaller words stay words", () => {
  const said = { "siebzigtausend Euro": "70000 Euro", "fünfundsiebzigtausend": "75000", "zweihundertfünfzigtausend": "250000", "siebzigtausendfünfhundert": "70500", "soixante et onze mille": "71000", "quatre-vingt-dix mille euros": "90000 euros", "deux cent cinquante mille": "250000", "einige tausend Nutzer": "einige tausend Nutzer", "ein tausendstel": "ein tausendstel", "mille mercis": "mille mercis", "un mille-feuille": "un mille-feuille" };
  for (const [words, figures] of Object.entries(said)) assert.equal(inDigits(words), figures);
  const began = cpuMs();
  for (const word of ["fünfund", "quatre-vingt-", "un "]) inDigits(word.repeat(40_000));
  assert.ok(cpuMs() - began < 2_000, "a long text without spaces is read at once");
});

test("a pay with a row of strokes or of one word behind it is read at once, and not only when the computer has tried every way to cut the row", () => {
  const began = cpuMs();
  for (const row of ["/", "/ ", "a/", "brut"]) assert.equal(readPay(`₹24,00,000 ${row.repeat(22)} for you`, { home: "INR" })?.low, 2_400_000, row);
  assert.ok(cpuMs() - began < 1_000);
  assert.equal(readPay("₹2,00,000 (gross / fixed / per month)", { home: "INR" }).low, 2_400_000);
});

test("a page that is one long number holds no pay, and says so at once", () => {
  const began = cpuMs();
  for (const row of ["1", "1.", "1,"]) moneyIn(row.repeat(40_000 / row.length));
  assert.ok(cpuMs() - began < 1_000);
  assert.deepEqual(moneyIn("€60,000 and 10 to 12.5% on top").map(({ low }) => low), [60_000]);
});
