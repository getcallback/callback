import assert from "node:assert/strict";
import test from "node:test";
import { againstNow, apart, askAboutShares, askedIn, askTime, dayOff, isToSign, leftOut, noticeOf, notSalary, notYet, eachOnce, offerRows, phoneWords, restIsSame, sayAloud, sayNo, sayYes, settledOnPhone, weekAfter, onLeaving, overLimit, payFor, paysNotice } from "../../src/lib/offers.mjs";
import { asMessage } from "../../src/lib/their-language.mjs";

const figures = (over) => ({ currency: "INR", total: null, paid: 4e6, fixed: 4e6, variable: null, stock: null, whole: 4e6, sure: 4e6, unsure: 0, missing: 0, kept: [], month: null, variable_terms: null, once: [], stock_terms: null, start_on: null, answer_by: null, notice: null, probation: null, bond: null, place: null, leaving: null, terms: { compete: null, on_call: null, own_work: null }, ...over });
const shares = (value) => ({ what: "0.15% in options", in_total: false, years: 4, first_months: 12, leaving: null, value });
const joining = { name: "Joining bonus", amount: 1e6, currency: "INR", in_total: true, back: "You repay all of it if you leave within 24 months.", quote: "" };

test("a full year says what it leaves out, and in which money the shares are", () => {
  assert.equal(leftOut(figures({ stock_terms: shares({ amount: 100_000, currency: "USD" }) })), "Without the shares, which are in US dollars.");
  assert.equal(leftOut(figures({ stock_terms: { ...shares({ amount: 100_000, currency: "USD" }), listed: true, last_price: "$100, the closing price" } })), "Without the shares, which are in US dollars.", "they can be sold");
  assert.equal(leftOut(figures({ once: [joining], stock_terms: shares(null) })), "Without what is paid once, and without the shares, because the offer gives them no value in Indian rupees.");
  const inRupees = { ...shares({ amount: 2e6, currency: "INR" }), listed: true };
  assert.equal(leftOut(figures({ stock_terms: { ...shares(null), last_price: "₹900 in the last round" } })), "Without the shares, because I see no stock exchange where you could sell them.", "the offer did say what one was worth");
  assert.equal(leftOut(figures({ stock: 5e5, stock_terms: inRupees })), null);
  assert.equal(leftOut(figures({ stock: 5e5, stock_terms: { ...inRupees, listed: false } })), "Without the shares, because I see no stock exchange where you could sell them.");
});

test("a certain sum says in one line what part of it is not salary", () => {
  const line = (kind, yearly, guess = false) => ({ kind, name: kind, counted: "yes", yearly, guess, quote: "" });
  assert.equal(notSalary(figures({ kept: [line("employer_pf", 120_000), line("gratuity", 50_000), line("insurance", null)] })), "₹1.7 lakh of it is not salary, but PF and gratuity.");
  assert.match(notSalary(figures({ kept: [line("employer_pf", 120_000, true)] })), /^About /);
  assert.equal(notSalary(figures({})), null);
});

test("an offer with shares lists what it does not say, and nothing that has no sense for them", () => {
  const ask = (over) => askAboutShares({ ...shares(null), options: true, listed: false, of_all: "0.15% of the company", price: "at ₹10 each", last_price: "₹900 in the last round", leaving: "You keep what is yours by then.", ...over }).map(({ what }) => what);
  assert.deepEqual(ask({}), [], "it says all of it");
  assert.deepEqual(ask({ of_all: null, price: null, years: null, first_months: null, leaving: null, last_price: null }), ["How many shares are there in all?", "What do I pay for each share?", "When do the shares become mine?", "What happens to my shares when I leave?", "What was the last price of one share?"]);
  assert.deepEqual(ask({ first_months: null }), ["When is the first part of the shares mine?"]);
  assert.deepEqual(ask({ options: false, price: null }), [], "nobody pays for shares they are given");
  assert.deepEqual(ask({ listed: true, options: false, of_all: null, price: null, last_price: null }), [], "anybody can look up a company on a stock exchange");
  assert.deepEqual([askAboutShares(null), askAboutShares({ ...shares(null), years: null })], [[], []], "no shares, or read before I looked for this");
});

test("the first day stands beside the others with whether they can make it", () => {
  const entry = (leaving, over) => ({ n: "1", answer_by: null, score: null, offer: { not_written: [], figures: figures({ start_on: "2027-04-01", leaving }) }, ...over });
  const day = (...entries) => offerRows(entries).find(({ name }) => name === "Your first day")?.cells.map(({ main, notes }) => [main, ...notes].join(". ").replace(/ \d{4}\b/g, "")); // a day far from today has its year
  assert.deepEqual(day(entry({ mine: 90, last_day: "2027-04-30", resign_by: null, short_by: 30 }), entry({ mine: 30, last_day: "2027-02-05", resign_by: "2027-03-01", short_by: 0 }), entry(null), entry(null, { keeps: true })), [
    "1 April. You cannot make it. If you resign today, your last day is 30 April, 29 days after it",
    "1 April. You can make it if you resign by 1 March", "1 April", "You work there already. What they offer starts on 1 April",
  ]);
  const gone = { mine: 30, resign_by: null, resigned: true };
  assert.deepEqual(day(entry({ ...gone, last_day: "2027-02-05", short_by: 0 }), entry({ ...gone, last_day: "2027-04-30", short_by: 30 })), [
    "1 April. You can make it. Your last day where you work now is 5 February", "1 April. You cannot make it. Your last day where you work now is 30 April, 29 days after it",
  ], "who has resigned hears nothing of resigning");
  assert.equal(day(entry(null, { offer: { not_written: [], figures: figures({}) } })), undefined, "no offer names a day");
});

test("a notice is counted as the offer counts it", () => {
  assert.deepEqual([{ days: 90, quote: "three months notice to the end of a calendar month" }, { days: 30, quote: "one month" }, { days: 60, quote: "60 days in writing" }, { days: 14, quote: "2 weeks" }].map(noticeOf), ["3 months", "1 month", "60 days", "14 days"]);
});

test("a first day when nobody may be there is said", () => {
  assert.deepEqual(["2027-05-01", "2027-02-28", "2029-05-01", "2027-01-01", "2027-06-01"].map(dayOff), ["a Saturday", "a Sunday", "a holiday in many countries", "a holiday in many countries", null]);
});

test("a yes names the first day only when their notice is over by then", () => {
  const yes = (leaving, over) => sayYes({ keeps: false, answer_by: "2027-01-08", offer: { figures: figures({ start_on: "2027-04-01", leaving }) }, ...over });
  const fine = { mine: 60, last_day: "2027-03-05", resign_by: "2027-01-29", short_by: 0 };
  assert.match(yes(fine), /I say yes to it as you wrote it, with 1 April(?: \d{4})? as my first day\./);
  for (const [why, no] of [["too early", yes({ ...fine, resign_by: null, short_by: 30 })], ["resigning before they answer", yes({ ...fine, resign_by: "2027-01-05" })], ["a notice I do not know", yes(null)]]) assert.doesNotMatch(no, /April|\[/, why);
  assert.match(yes({ ...fine, resign_by: null, resigned: true }), /with 1 April/, "they have resigned, and are free by then");
  assert.doesNotMatch(yes(null, { keeps: true }), /April|sign|first day/);
});

/** What they said on a call, as agent/on-phone.mjs gives it. */
const phone = { at: "2027-01-06T09:00:00Z", fixed: 4.4e6, figures: figures({ fixed: 4.4e6, month: { low: 285_000, high: 285_000 } }), also: [], terms: [
  { id: "pay", what: "Fixed pay", says: "₹44 lakh a year", letter: "₹40 lakh" }, { id: "start", what: "First day", says: "Monday 8 March", letter: "Monday 1 March" }, { id: "office", what: "Days in the office", says: "3 a week", letter: null },
] };

test("a yes after a call says what was said there, and never yes to the letter as it is", () => {
  const entry = { keeps: false, answer_by: "2027-01-12", offer: { figures: figures({ start_on: "2027-03-01" }), phone } };
  const yes = sayYes(entry);
  assert.match(yes, /I say yes to it with what you said on the phone: a fixed pay of ₹44 lakh a year, 3 days a week in the office,? and Monday 8 March as my first day\. Please send me the letter with this in it/);
  assert.doesNotMatch(yes, /as you wrote it/);
  assert.equal(sayYes(entry, "de"), null, "in a language I have no words for it in, I write none");
  assert.match(phoneWords(phone), /^₹44 lakh fixed, about ₹2,85,000 a month$/);
  const [month] = offerRows([{ n: "1", score: null, answer_by: null, offer: { not_written: [], figures: figures({ month: { low: 260_000, high: 260_000 } }), phone } }]).map(({ cells }) => cells[0].notes.join());
  assert.match(month, /₹2,85,000 with what they said on the phone/, "and beside other offers it is not left out");
  assert.deepEqual(["Fixed pay of ₹50 lakh", "The day you start", "No move to another city"].map((what) => settledOnPhone(phone)({ what })), [true, true, false]);
});

test("a letter that is the paper to sign is signed, and no other one is asked for", () => {
  assert.deepEqual([isToSign("Please sign and return this letter by 6 January."), isToSign("We will send the contract soon.")], [true, false]);
  assert.ok(["I attached an updated offer letter. Please sign by tomorrow.", "Bitte senden Sie ihn uns bis zum 1. Februar unterschrieben zurück."].every(isToSign));
  const entry = { keeps: false, answer_by: null, offer: { figures: figures({}) } };
  assert.match(sayYes(entry, "en", true), /I will sign the letter and send it back to you\.$/);
  assert.match(sayYes(entry), /Please send me what I have to sign\.$/);
});

test("what to say on the phone comes from the reply: the pay, what they ask, and that they want it in writing", () => {
  const reply = "Hi Rohan,\n\nThank you for the offer. I am looking for a fixed pay of ₹50 lakh. If that cannot move, which part can?\n\n1. Can the letter say that I work in Pune?\n2. Could you send me the updated letter?\n\nTara";
  assert.deepEqual(sayAloud(reply), ["I am looking for a fixed pay of ₹50 lakh.", "If that cannot move, which part can?", "Can the letter say that I work in Pune?", "Could you put that in a new letter for me?"]);
  const more = "Hi Dana,\n\nThank you for the offer.\n\n1. Sign-on bonus: the offer says I repay all of it if I leave within 12 months. Could you change this so that it counts only if I resign?\n2. Annual bonus: can you confirm that I am part of the one for 2027?\n \nMarcus\n";
  assert.deepEqual(sayAloud(more).slice(0, 2), ["The offer says I repay all of it if I leave within 12 months. Could you change this so that it counts only if I resign?", "Can you confirm that I am part of the one for 2027?"], "said aloud, each says what it is about");
  assert.deepEqual(sayAloud("Liebe Frau Vollmer,\n\nvielen Dank für das Angebot.\n\nKönnen Sie mir bestätigen, dass der Vertrag alles aus Ihrer Nachricht vom 25. Januar enthält?\n\nLena"), ["Können Sie mir bestätigen, dass der Vertrag alles aus Ihrer Nachricht vom 25. Januar enthält?"], "the dot of a day ends no sentence");
  assert.match(sayAloud(reply, phone)[0], /^On our last call you said a fixed pay of ₹44 lakh a year/, "after a call that is what counts");
});

test("the lines for the phone name the pay they ask for and the day, and no heading", () => {
  const reply = "Hi Rohan,\n\nThank you for the offer.\n\n1. Pay (Annexure B). I was told earlier that it would be ₹55 lakh, and the offer has ₹48 lakh. I am asking for ₹55 lakh fixed a year. If that part cannot move, which part can?\n2. Joining date. The offer says 1 March 2027. My notice is 60 days, so my last working day would be 2 April 2027. Could you move the joining date to after that day?\n3. Office days (clause 4). You told me that 2 days are fine. Could you add 2 office days a week to the letter and send me the updated copy?\n\nTara";
  assert.deepEqual(sayAloud(reply), ["I am asking for ₹55 lakh fixed a year.", "If that part cannot move, which part can?", "My notice is 60 days, so my last working day would be 2 April 2027. Could you move the joining date to after that day?", "Could you put that in a new letter for me?"]);
  assert.deepEqual(sayAloud(reply.replace(/1\. Pay.*\n/, "")).slice(1), ["Could you add 2 office days a week to the letter?", "Could you put that in a new letter for me?"], "a question that also asks for the letter is still asked");
  assert.deepEqual(sayAloud("Hi Rohan,\n\nI earn ₹30 lakh now. Could the fixed pay be ₹55 lakh?\n\nTara"), ["Could the fixed pay be ₹55 lakh?", "Could you put that in a new letter for me?"], "what they earn now is never said aloud");
  assert.deepEqual(sayAloud("Hi Rohan,\n\nI currently earn ₹30 lakh, so can the fixed pay be ₹55 lakh? I earn ₹30 lakh now. Could you change this?\n\nTara"), ["Could you change this?", "Could you put that in a new letter for me?"], "nor is it in what comes along with a question");
  assert.deepEqual(sayAloud("Hi Rohan,\n\nI was told that the fixed pay would be ₹55 lakh. Can the letter say that I work in Pune?\n\nTara")[0], "Can the letter say that I work in Pune?", "what they said before is no wish");
});

test("papers that the reply asks for in a list are named in the one sentence on the phone", () => {
  const list = "Could you please send me two documents?\n\n1. The revised offer letter, with all the changes in it:\n- fixed pay of ₹19,25,000\n- work from the Pune office 3 days a week\n\n2. A copy of the service agreement, so that I can read it before I sign.\n\nRegards,\nTara";
  assert.deepEqual(sayAloud(`Hi Rohan,\n\nThank you for the changes. ${list}`), ["Could you please send me two documents: the revised offer letter and a copy of the service agreement?"]);
  assert.deepEqual(sayAloud(`Hi Rohan,\n\nCan the letter say that I work in Pune?\n\n${list}`).at(0), "Can the letter say that I work in Pune?", "and another wish stays");
});

test("a company that pays for the notice up to a limit is never said to pay for all of it", () => {
  const most = (text) => { const pays = paysNotice({ offer: { text } }); return pays && pays.most; };
  assert.equal(most("We will reimburse your notice buyout."), null);
  assert.equal(most("Your notice buyout will be reimbursed up to\nINR 1,50,000 against proof of payment. This amount is recoverable."), "₹1.5 lakh", "the page cut the line");
  assert.equal(most("We will reimburse your notice buyout. The reimbursement is capped at Rs. 1,33,900."), "Rs. 1,33,900", "a rounded figure would say more than the letter");
  assert.equal(most("We will reimburse INR 2,00,000 towards your notice buyout."), "₹2 lakh");
  assert.equal(most("We will pay a joining bonus of INR 5,00,000 and reimburse your notice buyout."), null, "another amount is no limit");
  assert.equal(most("The company, Moss Software Private Limited, will reimburse your notice buyout."), null, "and neither is a name");
  for (const text of ["We will reimburse your notice buyout, up to 30 days.", "We will reimburse 50% of your notice buyout.", "We will reimburse your notice buyout and relocation up to INR 50,000."]) assert.equal(most(text), "a limit", text);
  for (const text of ["We do not reimburse any notice buyout.", "Notice buyout shall not be reimbursed by the company."]) assert.equal(paysNotice({ offer: { text } }), null, text);
  assert.deepEqual([payFor({ by: "letter", most: null }, "your notice"), overLimit({ by: "letter", most: null }), payFor({ by: "phone", most: "a limit" }, "your notice")], ["for your notice", "", "up to a limit for your notice"]);
  assert.match(overLimit({ by: "letter", most: "a limit" }), /^ What is over the limit is yours to pay\./);
});

test("what my reply leaves out is never what it asks, and that the rest stays the same is no promise", () => {
  const reply = "Hi Rohan,\n\nCould my first day be 1 March?\n\nTara";
  assert.deepEqual([askedIn({ what: "The start is close" }, reply), askedIn({ what: "What do I pay for each share?" }, reply)], [true, false]);
  assert.ok(askedIn({ what: "They want you before you can leave" }, "Liebe Frau Vollmer,\n\nkönnen wir den Beginn auf Anfang Mai verschieben?\n\nLena"), "also in the language of the company");
  assert.ok(!askedIn({ what: "The start is close to the day you answer" }, "Liebe Frau Vollmer,\n\nich meine das neue Gehalt und den Beginn am 03.05.2027.\n\nLena"), "their own day said again asks for nothing");
  assert.deepEqual(["The rest of the offer stays the same", "Everything else is unchanged", "The rest is 2 days at home", "Two days at home"].map(restIsSame), [true, true, false, false]);
});

test("what the offer to stay changes is said beside what they have, and a pay they never told me is not made up", () => {
  const said = (now) => againstNow({ title: "Lead AI Engineer", offer: { figures: figures({ start_on: null }), now } }).map(({ why }) => why);
  assert.deepEqual(said({ role: "Senior AI Engineer", pay: "₹36 lakh" }), ["They offer ₹40 lakh a year. You told me that you earn ₹36 lakh now.", "They write Lead AI Engineer. You are Senior AI Engineer now."]);
  assert.deepEqual(said({ role: "Lead AI Engineer", pay: null }), ["They offer ₹40 lakh a year. You have not told me what you earn now, so hold it against your payslip."]);
});

test("with points still open the offer says what to do before a yes", () => {
  assert.deepEqual([1, 7].map(notYet), ["Do not say yes yet: one thing is still open. Send the reply below first.", "Do not say yes yet: 7 things are still open. Send the reply below first."]);
});

test("offers beside each other compare like with like, and a row that says nothing is not drawn", () => {
  const entry = (n, answer_by, over) => ({ n, answer_by, score: null, offer: { not_written: [], figures: figures(over) } });
  const rows = offerRows([
    entry("1", "2026-12-26", { fixed: 5.2e6, paid: 4.85e6, sure: 5.2e6, unsure: 7.8e5, variable: 7.8e5, once: [joining], notice: { days: 60, quote: "" }, stock_terms: shares({ amount: 100_000, currency: "USD" }), place: "Pune, 4.5 days a week in the office. Hours are not given.", kept: [{ kind: "employer_pf", name: "PF", counted: "in fixed", yearly: 249_600, guess: false, quote: "" }, { kind: "gratuity", name: "Gratuity", counted: "in fixed", yearly: 100_048, guess: false, quote: "" }] }),
    entry("2", null, { bond: { says: "You pay back ₹2 lakh if you leave within a year.", quote: "" } }),
  ], new Date(2026, 11, 25));
  const row = (name) => rows.find((one) => one.name === name)?.cells.map(({ main, notes }) => [main, ...notes].join(". "));
  assert.deepEqual(row("Fixed pay, a year"), ["₹52 lakh. With their PF and gratuity inside it", "₹40 lakh. It does not say if PF is inside it"]);
  assert.deepEqual(row("In a full year"), ["₹52 lakh. ₹3.5 lakh of it is not salary, but PF and gratuity. ₹7.8 lakh more is variable, and not certain. ₹10 lakh on top, paid once. Without the shares", "₹40 lakh"]);
  assert.deepEqual(row("Shares"), ["$100,000 over 4 years. The first part after 1 year", "None named"]);
  assert.deepEqual(row("Answer by"), ["Tomorrow, 26 December", "Not stated"]);
  assert.equal(row("On call"), undefined, "neither speaks of it");
  const scored = offerRows([{ ...entry("1", null, {}), score: 4.4 }, entry("2", null, {})]).find(({ name }) => name === "How well it fits you");
  assert.deepEqual(scored.cells.map(({ main }) => main), ["4.4 out of 5", "Not scored"]);
  const promised = entry("1", null, {});
  promised.offer.not_written = ["a second review in June", "a laptop of your choice"];
  assert.deepEqual(offerRows([promised, entry("2", null, {})]).find(({ name }) => /^Promised/.test(name)).cells, [{ main: "A second review in June", notes: ["A laptop of your choice"] }, { main: "Nothing", notes: [] }], "each by its name, never only how many");
  const whole = offerRows([entry("1", null, { total: { amount: 44e5, quote: "" }, paid: null, fixed: null, sure: null, whole: null }), entry("2", null, {})]);
  assert.deepEqual(whole.find(({ name }) => name === "In a full year").cells[0], { main: "₹44 lakh", notes: ["They do not say how much of it is certain"] });
  const tied = offerRows([entry("1", null, { terms: { compete: "You may not work in payroll for 12 months.", on_call: null, own_work: null }, stock_terms: { ...shares(null), options: true, price: "at $4 each", leaving: "You lose what you have not bought after 90 days." } }), entry("2", null, {})]);
  assert.deepEqual(tied.find(({ name }) => name === "Working for a competitor afterwards").cells.map(({ main }) => main), ["You may not work in payroll for 12 months.", "Nothing named"]);
  assert.deepEqual(tied.find(({ name }) => name === "Shares").cells[0].notes, ["They bring you money only when a share is worth more than the price in the offer", "You lose what you have not bought after 90 days."]);
  assert.deepEqual(row("Where you work"), ["Pune, 4.5 days a week in the office", "Not stated"]);
  assert.deepEqual(row("What you would pay back"), ["Joining bonus, ₹10 lakh. You repay all of it if you leave within 24 months.", "You pay back ₹2 lakh if you leave within a year."]);
  for (const empty of ["In your bank, a month", "Promised, but missing or different", "How well it fits you"]) assert.equal(row(empty), undefined, empty);
  const cell = (main) => ({ main, notes: [] });
  const two = [{ name: "Fixed pay, a year", cells: [cell("₹52 lakh"), cell("₹40 lakh")] }, { name: "Notice to leave them", cells: [cell("60 days"), cell("60 days")] }];
  assert.deepEqual(apart(two), { rows: [two[0]], same: [two[1]] }, "what is the same is no help in choosing");
});

test("a note for more time names the day, and says nothing about anybody else", () => {
  assert.equal(askTime("2027-01-14", false), "Thank you for the offer, and for the time you all gave me. I would like to give you my answer by Thursday 14 January. Is that possible for you?");
  assert.deepEqual(["2027-01-06", "2026-12-28", "2027-03-25"].map(weekAfter), ["2027-01-13", "2027-01-04", "2027-04-01"], "the day to ask for when nothing else says one");
  assert.doesNotMatch(askTime("2027-01-14", false) + askTime("2027-01-14", true), /other|another|else|offers/);
});

test("an offer is answered in the language it is in, with the day as that language writes it", () => {
  const entry = { keeps: false, answer_by: null, offer: { figures: figures({ start_on: "2027-02-01", leaving: { resign_by: "2027-01-01", short_by: 0, last_day: "2027-01-31" } }) } };
  assert.match(sayYes(entry, "de"), /^Vielen Dank für das Angebot .* nehme es gern so an, wie es geschrieben ist, mit dem 1\. Februar 2027 als erstem Arbeitstag\./);
  assert.match(askTime("2027-01-15", false, "fr"), /au plus tard le vendredi 15 janvier\./);
  for (const lang of ["de", "fr", "es", "pt", "it", "nl"]) for (const text of [sayYes(entry, lang), sayYes({ ...entry, keeps: true }, lang), sayNo(true, lang), sayNo(false, lang), askTime("2027-01-15", true, lang)]) {
    assert.doesNotMatch(text, /\b(?:thank|offer|you|january|february|undefined|null)\b/i, text);
  }
  assert.match(sayNo(false), /^Thank you for the offer/);
});

test("a yes, a no and more time open with a greeting and end with their name, in the language of the offer", () => {
  const mail = (lang, names) => asMessage(sayNo(false, lang), names, lang).split("\n\n");
  assert.deepEqual(mail("en", { to: "Noor Haddad", me: "Tara Quill" }), ["Hi Noor,", sayNo(false), "Tara Quill"]);
  const opens = { de: "Guten Tag Noor Haddad,", fr: "Bonjour Noor Haddad,", es: "Buenos días, Noor Haddad:", pt: "Olá, Noor Haddad,", it: "Buongiorno Noor Haddad,", nl: "Beste Noor Haddad," };
  const small = (text) => text[0].toLowerCase() + text.slice(1);
  for (const [lang, hello] of Object.entries(opens)) assert.deepEqual(mail(lang, { to: "Noor Haddad", me: "Tara Quill" }), [hello, /^(?:de|it)$/.test(lang) ? small(sayNo(false, lang)) : sayNo(false, lang), "Tara Quill"]);
  assert.deepEqual([mail("en", {}), mail("de", { to: null, me: "" })], [["Hello,", sayNo(false)], ["Guten Tag,", small(sayNo(false, "de"))]], "a name I do not know is left out");
});

test("the words of an offer on leaving before the first day are those on notice, on ending it and on paying back, each once", () => {
  const clause = (quote, about = "Other") => ({ about, says: "x", quote });
  const clauses = [clause("Either side may end this contract with 60 days' notice."), clause("You work from our office on Tuesdays.", "Place"), clause("If you do not join after signing, you pay ₹50,000.", "Joining"), clause("See our privacy notice.")];
  const said = { notice: { days: 60, quote: "60 days' notice" }, probation: { months: 6, says: "x", quote: "The first 6 months are a probation." }, bond: { says: "x", quote: "You stay for 12 months or pay back the training." } };
  assert.deepEqual(onLeaving(clauses, figures(said)), ["Either side may end this contract with 60 days' notice.", "If you do not join after signing, you pay ₹50,000.", "You stay for 12 months or pay back the training."]);
  assert.deepEqual(onLeaving([clauses[1]], figures({})), [], "nothing is said when the offer says nothing");
});

test("the days in the office and one fixed pay are asked about once, by the first point that names them", () => {
  const all = ["Days in the office: 3 a week", "How many days are in the office?", "2 office days", "The office in Pune", "Notice of 60 days"].map((what) => ({ what }));
  assert.deepEqual(eachOnce(all).map(({ what }) => what), ["Days in the office: 3 a week", "The office in Pune", "Notice of 60 days"]);
  const pay = ["₹20 lakh fixed “should be possible”, from a budget of ₹18 to 22 lakh", "Fixed pay of ₹20 lakh", "Fixed pay of ₹24 lakh a year", "Joining bonus of ₹20 lakh"].map((what) => ({ what }));
  assert.deepEqual(eachOnce(pay), [pay[0], pay[2], pay[3]], "another figure is another point");
});
