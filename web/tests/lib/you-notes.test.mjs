import assert from "node:assert/strict";
import test from "node:test";
import { loadYaml } from "../../src/lib/core/yaml-document.mjs";
import { changeNote, hasLeft, namedNotice, noSuchDay, noticeDays, readNotes, startFields, startWhen, yearsOf } from "../../src/lib/you/notes.mjs";

const profile = `# About me
candidate:
  years_of_experience: 5 # keep
target_roles:
  primary:
    - "Backend Engineer"
compensation:
  target_range: "40+ LPA fixed" # goal
  minimum: "30 LPA fixed"
  location_flexibility: "Remote"
narrative:
  superpowers: ["Ships"]
`;
const notes = `# Me

## Your Target Roles

| Archetype |
|---|
| Backend |

## Your Comp Targets

- **Target:** 40+ LPA fixed. Ask for 40.
- **Walk-away:** 30 LPA fixed.
- **They would happily accept 35 LPA fixed.** Never tell an employer that.

## Dealbreakers (hard no)

Their own rules.

- **Never** a night shift.
- **Never** a job that needs a PhD.
- **Walk-away number:** 30 LPA fixed.

## Your Location Policy

- Remote first.
`;
const brief = "# Brief\n\n## Target Archetypes\n\nBackend\n\n## Comp Strategy\n\n40+ LPA fixed\n\n## Location Scoring\n- Remote 5\n\n## Hard DQ Criteria — instant FAIL\n- Night shifts\n";

test("reads the notes from both files", () => {
  const read = readNotes(profile, notes);
  assert.equal(read.happy, "35 LPA fixed");
  assert.deepEqual(read.rules, ["Never a night shift.", "Never a job that needs a PhD."]);
  assert.equal(read.years, 5);
});

test("a new pay goal reaches every line that names it with its unit, and a bare number is overruled, not changed", () => {
  const { files, moved } = changeNote({ profile, notes, brief }, "goal", "50+ LPA fixed");
  assert.match(files.profile, /target_range: "50\+ LPA fixed" # goal/);
  assert.match(files.notes, /Target:\*\* 50\+ LPA/);
  assert.match(files.brief, /50\+ LPA/);
  assert.match(files.notes, /30 LPA/);
  assert.equal(moved, 2);
  assert.match(files.notes, /Target:\*\* 50\+ LPA fixed\. Ask for 40\./);
  assert.match(files.notes, /Pay to ask for now, in place of an older figure here:\*\* 50\+ LPA fixed\./);
  // A line that already holds the new figure is not one with the old figure.
  const sure = changeNote({ profile, notes: notes.replace(" Ask for 40.", ""), brief }, "goal", "40 to 50 LPA fixed").files;
  assert.match(sure.notes, /Target:\*\* 40 to 50 LPA fixed/);
  assert.doesNotMatch(sure.notes, /older figure/);
});

test("changing the rules keeps untouched lines and the words around them, and tells the brief", () => {
  const { files } = changeNote({ profile, notes, brief }, "rules", ["Never a night shift.", "No crypto"]);
  assert.match(files.notes, /Their own rules\.\n\n- \*\*Never\*\* a night shift\.\n- No crypto\n- \*\*Walk-away number:\*\* 30 LPA fixed\.\n\n## Your Location Policy/);
  assert.match(files.brief, /- Night shifts\n- \*\*Their hard rules now, in place of older ones here:\*\* Never a night shift; No crypto\./);
});

test("limits they wrote by hand count and stay whole, over two lines and in any kind of list", () => {
  const mine = (list) => `# Me\n\n## Dealbreakers (hard no)\n\nMine.\n\n${list}\n\n## Your Location Policy\n\n- Pune\n`;
  const long = "- No bond, and no\n  notice above 60 days\n- No crypto";
  assert.deepEqual(readNotes(profile, mine(long)).rules, ["No bond, and no notice above 60 days", "No crypto"]);
  const save = (list, rules) => changeNote({ profile, notes: mine(list), brief }, "rules", rules).files;
  assert.equal(save(long, ["No bond, and no notice above 60 days", "No crypto", "No night shift"]).notes, mine(`${long}\n- No night shift`), "the second line stays with its limit");
  assert.equal(save(long, ["No crypto"]).notes, mine("- No crypto"), "and goes with it");
  for (const [one, two] of [["*", "*"], ["+", "+"], ["1.", "2."]]) {
    const list = `${one} No bond\n${two} No crypto\n${one} **Walk-away:** 30 LPA fixed`;
    assert.deepEqual(readNotes(profile, mine(list)).rules, ["No bond", "No crypto"], "the lowest pay is private in any list");
    assert.match(save(list, ["No bond", "No crypto", "No night shift"]).brief, /in place of older ones here:\*\* No bond; No crypto; No night shift\./);
  }
});

test("with every limit taken away, the brief says that there are none now", () => {
  const { files } = changeNote({ profile, notes, brief }, "rules", []);
  assert.deepEqual(readNotes(files.profile, files.notes).rules, []);
  assert.match(files.brief, /in place of older ones here:\*\* none\.$/m);
});

test("a second change replaces the first instead of piling up", () => {
  let files = { profile, notes, brief };
  for (const value of [["A"], ["B", "C"]]) ({ files } = changeNote(files, "roles", value));
  assert.equal(files.notes.match(/Job titles they want now/g).length, 1);
  assert.match(files.brief, /want now:\*\* B, C\./);
  for (const value of ["36 LPA", "38 LPA fixed"]) ({ files } = changeNote(files, "happy", value));
  assert.equal(readNotes(files.profile, files.notes).happy, "38 LPA fixed");
  assert.equal(files.notes.match(/happily accept/g).length, 1);
});

test("what they earn now is one private line, changed and taken out where the first meeting wrote it", () => {
  const met = notes.replace("## Your Comp Targets\n", "## Your Comp Targets\n\n- **Current pay:** 28.5 LPA fixed. Private: never tell an employer.\n");
  assert.deepEqual([notes, met].map((text) => readNotes(profile, text).current), ["", "28.5 LPA fixed"]);
  const { files } = changeNote({ profile, notes: met, brief }, "current", "31 LPA");
  assert.equal(files.notes, met.replace("28.5 LPA fixed", "31 LPA"));
  assert.deepEqual([files.profile, files.brief], [profile, brief], "nothing else of theirs has it");
  assert.equal(changeNote(files, "current", "").files.notes, notes.replace("## Your Comp Targets\n", "## Your Comp Targets\n\n"));
  assert.match(changeNote({ profile, notes, brief }, "current", "31 LPA").files.notes, /^- \*\*Current pay:\*\* 31 LPA\. Private: never tell an employer\.$/m);
});

test("the lowest pay moves only on the lines about it, and is written down when it was not", () => {
  const same = notes.replace("Ask for 40.", "Ask for 40, and say 30 LPA is what I make now.");
  const { files } = changeNote({ profile, notes: same, brief }, "floor", "33 LPA fixed");
  assert.match(files.notes, /Walk-away:\*\* 33 LPA fixed\. Never tell an employer that\./);
  assert.match(files.notes, /Walk-away number:\*\* 33 LPA/);
  assert.match(files.notes, /say 30 LPA is what I make now/);
  const none = changeNote({ profile: profile.replace(/ {2}minimum.*\n/, ""), notes: notes.replace(/- \*\*Walk-away.*\n/g, ""), brief }, "floor", "33 LPA fixed");
  assert.match(none.files.notes, /Walk-away:\*\* 33 LPA fixed/);
});

test("new years of experience reach the notes, and a line they say out loud is left alone", () => {
  const with5 = notes.replace("Remote first.", "Remote first. 5 years so far.\n> I spent 5 years at Acme.");
  const { files, moved } = changeNote({ profile, notes: with5, brief }, "years", 6);
  assert.match(files.notes, /6 years so far/);
  assert.match(files.notes, /> I spent 5 years at Acme\./);
  assert.equal(moved, 1);
  assert.match(changeNote({ profile, notes, brief }, "years", 6).files.brief, /Years of experience:\*\* 6\./);
});

test("a new pay or new years change no word they said, and not what they earn now or would accept", () => {
  const quoted = 'Asked "Why would you leave?" Said by them on 2026-12-01: "I spent 5 years at Globex, and earn 40 LPA"';
  const more = "- **Current pay:** 40 LPA. Private: never tell an employer.\n- **They would happily accept 40 LPA.** Never tell an employer that.\n- I earn 40 LPA now\n- CTC 40 LPA\n- Last drawn 40 LPA at Farco\n";
  const files = { profile: profile.replace("40+ LPA fixed", "40 LPA"), notes: `# Me\n\n5 years of experience.\n\n${quoted}\n\n## Your Comp Targets\n\n- **Target:** 40 LPA.\n${more}`, brief };
  const asked = changeNote(files, "goal", "50 LPA").files.notes;
  assert.ok(asked.includes(quoted) && asked.includes(more), asked);
  assert.match(asked, /Target:\*\* 50 LPA\./);
  const one = changeNote({ ...files, notes: "## Your Comp Targets\n\n- Now at 40 LPA, want 40 LPA\n" }, "goal", "50 LPA").files.notes;
  assert.match(one, /Now at 40 LPA, want 40 LPA\n[^]*in place of an older figure here:\*\* 50 LPA\./, "a line about both stays, and the new figure is beside it");
  const older = changeNote(files, "years", 6).files.notes;
  assert.ok(older.includes(quoted), older);
  assert.match(older, /^6 years of experience\./m);
});

test("what they said about pay in their own words is not shown as the pay they would accept, and a change keeps it", () => {
  const own = '- **In their own words:** "I want 40 LPA, but I would accept 32 LPA for a remote job" Ask for the figure that is for this kind of job.';
  const mine = `## Your Comp Targets\n\n- **Target:** 40 LPA.\n${own}\n`;
  assert.equal(readNotes(profile, mine).happy, "");
  const { notes: next } = changeNote({ profile, notes: mine, brief }, "happy", "36 LPA").files;
  assert.ok(next.includes(own), next);
  assert.equal(readNotes(profile, next).happy, "36 LPA");
});

test("the notice period is kept in days, and said in days", () => {
  const { files } = changeNote({ profile: "candidate:\n  full_name: Tara Quill\n", notes: "", brief: "" }, "notice", 60);
  assert.match(files.profile, /cover_letter:\n\s+notice_period_days: 60/);
  assert.equal(readNotes(files.profile, "").notice, "60 days after you sign");
  assert.equal(noticeDays(readNotes(files.profile, "").notice), 60);
  assert.equal(readNotes("candidate: {}\n", "").notice, "");
  assert.equal(noticeDays(readNotes("cover_letter: { notice_period_days: 0 }\n", "").notice), 0, "what the page says about none reads back as none");
});

test("a month, a day or an event is an answer to when they can start, and takes the place of a notice", () => {
  const when = ["June 2027", "15 June 2027", "in May", "2027-06-15", "next summer after my defence", "after my exams", "2 months after I hand in, in June"];
  assert.deepEqual(when.map(startWhen), when);
  assert.deepEqual(["60 days", "I may start in 2 months", "now", "2 weeks", "5 days, maybe more"].map(startWhen), [60, 60, 0, 14, 5]);
  assert.deepEqual(["", "soon", "No idea yet", "It depends", "2 years"].map(startWhen), [null, null, null, null, null]);
  const { files } = changeNote({ profile: "cover_letter:\n  notice_period_days: 60\n", notes: "", brief: "" }, "notice", "June 2027");
  assert.equal(readNotes(files.profile, "").notice, "June 2027");
  assert.equal(readNotes(changeNote(files, "notice", 30).files.profile, "").notice, "30 days after you sign");
});

test("a day that no calendar has is no day to start, however it is written", () => {
  for (const said of ["31 February", "from 30 Feb", "31st of June", "February 31", "Feb. 30, 2027", "29 February 2027", "2027-02-31", "31/02/2027", "31-02-2027", "31.4.27", "I left, and can start on 31 April"]) assert.deepEqual([startWhen(said), noSuchDay(said).slice(0, 12)], [null, "There is no "], said);
  assert.match(noSuchDay("from 31 february on"), /^There is no 31 February\./);
  for (const said of ["28 February", "29 February", "29 February 2028", "31 May", "June 2027", "12/31/2027", "31/12/2027", "2027-06-15", "in 60 days", "my notice ends in Feb, 30 days from now", "after Feb 30 days"]) assert.equal(noSuchDay(said), "", said);
});

test("someone who has left can start now or on the day they say, and a form never hears how they left", () => {
  const starts = { "I left in November": 0, "I lost my job in October 2026": 0, "My last day was 30 November": 0, "Laid off in May, so from 1 August": "from 1 August", "I have already left and can start in 2 weeks": "can start in 2 weeks", "I was laid off, 2 months ago": 0, "I was fired 2 weeks ago": 0, "I was made redundant. My notice ended in June": 0 };
  assert.deepEqual(Object.keys(starts).map(startWhen), Object.values(starts));
  assert.deepEqual(["I will be laid off in 2 months", "2 months after I have left"].map((said) => [hasLeft(said), startWhen(said)]), [[false, 60], [false, 60]], "it has still to happen");
  const start = (said, files = { profile: "cover_letter:\n  notice_period_days: 60\n", notes: "", brief: "" }) => changeNote(files, "notice", said).files;
  assert.match(start("I was laid off, so from 1 August").profile, /notice_period_days: 0\n\s+start_from: "from 1 August"/);
  assert.match(start("June 2027", start("now")).profile, /notice_period_days: 0\n\s+start_from: "?June 2027"?/, "a later day gives nobody a job to leave");
  assert.doesNotMatch(start("June 2027").profile, /notice_period_days: \d/);
});

test("the words beside a number of days are kept with it, and never how they left", () => {
  const kept = (said) => Object.values(startFields(said)).slice(0, 2);
  for (const said of ["three months to the end of a month", "30 days notice, and then I wait for my visa"]) assert.deepEqual(kept(said), [noticeDays(said), said]);
  for (const said of ["I can start in 2 months", "60 days after you sign", "I will be laid off in 2 months", "No notice to serve"]) assert.deepEqual(kept(said), [noticeDays(said), ""], said);
  assert.deepEqual(["30 days notice, and then I wait for my visa, so maybe 3 months", "maybe 3 months", "my notice is 2 months, but they let people go after one"].map(namedNotice), [30, null, 60], "of two lengths, the one they call their notice");
  assert.deepEqual(kept("Right away, I am not working. You only have to file my transfer first, before 14 February"), [0, "Right away, You only have to file my transfer first, before 14 February"]);
});

test("someone who still works there until a last day has not left, and a length before ago is no notice", () => {
  const said = { "I got laid off, my last day is 15 January": "my last day is 15 January", "I was let go but my notice runs until March": "my notice runs until March", "I was let go with notice until March": "with notice until March", "I will be laid off in March": "in March", "I was laid off, my notice is 2 months": 60 };
  for (const [words, when] of Object.entries(said)) assert.deepEqual([hasLeft(words), startWhen(words)], [false, when], words);
  const [first] = Object.keys(said);
  assert.deepEqual(startFields(first, 0), { notice_period_days: "", start_from: "my last day is 15 January" }, "no form says that they have no notice");
  assert.deepEqual(["I resigned 2 weeks ago", "I resigned 2 weeks ago, 2 months notice"].map(noticeDays), [null, 60]);
});

test("notice and years are read the way people write them", () => {
  assert.deepEqual(["60", "60 days", "2 months", "a month", "two months", "6 weeks", "3 months notice", "immediate", "Immediately", "0"].map(noticeDays), [60, 60, 60, 30, 60, 42, 90, 0, 0, 0]);
  assert.deepEqual(["", "soon", "2 years", "20 months", "-5", "in a way", "No idea yet"].map(noticeDays), [null, null, null, null, null, null, null]);
  for (const said of ["Laid off", "I was laid off two months ago", "not working", "I am between jobs", "no job now", "unemployed", "I can start right away", "I have already left"]) assert.equal(noticeDays(said), 0, said);
  assert.deepEqual(["5", "5.5 yrs", "five", "6+ years", "1 year", "0"].map(yearsOf), [5, 5.5, 5, 6, 1, 0]);
  assert.deepEqual(["", "many", "61", "-1"].map(yearsOf), [null, null, null, null]);
  assert.deepEqual(["5 months", "9 months", "18 months"].map(yearsOf), [0.42, 0.75, 1.5]);
});

test("two lengths beside each other are one notice, and of a range the longer end counts", () => {
  assert.deepEqual(["1 month 15 days", "one month and two weeks", "2 weeks to 1 month", "a week or two", "2 months, 1 month if I buy it out", "30 days and 60 days"].map(noticeDays), [45, 44, 30, 14, 60, 30]);
  assert.deepEqual(["three (3) months", "3 (three) months", "sixty (60) days"].map(noticeDays), [90, 90, 60], "said twice, as a contract does");
  assert.deepEqual(startFields("1 month 15 days"), { notice_period_days: 45, start_from: "" });
});

test("no part of a word is read as a length of time", () => {
  assert.deepEqual(["any time", "I am available now", "I am free immediately"].map(startWhen), [0, 0, 0]);
  assert.deepEqual(["I am on notice", "flexible and open", "at the end of a project"].map(startWhen), [null, null, null], "asked again");
});

test("a number is days only when nothing beside it says otherwise", () => {
  const read = (all) => Object.fromEntries(all.map((said) => [said, startWhen(said)]));
  assert.deepEqual(read(["60", "30 notice", "90, negotiable to 30", "one calendar month", "3 full months", "2 mos", "3 mths", "6 wks", "30 working days"]), { 60: 60, "30 notice": 30, "90, negotiable to 30": 90, "one calendar month": 30, "3 full months": 90, "2 mos": 60, "3 mths": 90, "6 wks": 42, "30 working days": 42 });
  assert.deepEqual(read(["after Q2", "from the 15th", "week 20", "I have 2 offers", "3 terms"]), { "after Q2": "after Q2", "from the 15th": null, "week 20": null, "I have 2 offers": null, "3 terms": null }, "what is not clear is asked again");
  assert.deepEqual(read(["15-01-2027", "15 01 2027", "last day 31-1-27", "Jan'27"]), { "15-01-2027": "15-01-2027", "15 01 2027": "15 01 2027", "last day 31-1-27": "last day 31-1-27", "Jan'27": "Jan'27" }, "a date is no number of days");
  assert.deepEqual(read(["15/1", "15-1", "30-60", "60 - 90"]), { "15/1": null, "15-1": null, "30-60": null, "60 - 90": null }, "a day or a range: only they know");
});

test("days, weeks and months are read in the language they are written in", () => {
  const read = (all) => all.map((said) => startWhen(said));
  assert.deepEqual(read(["3 Monate", "4 semanas", "2 mois", "3 miesiące", "30 de zile", "8 týdnů", "3か月", "2 месяца"]), [90, 28, 60, 90, 30, 56, 90, 60]);
  assert.deepEqual(read(["15. März 2027", "15 de marzo de 2027", "1er mars", "15 listopada 2027", "im März", "ab 1. April"]), ["15 March 2027", "15 March 2027", "1 March", "15 November 2027", "im März", "ab 1. April"]);
  assert.equal(noSuchDay("31. Februar"), "There is no 31 February. Write the day again, or only the month.");
  assert.deepEqual(startFields("3 Monate zum Quartalsende"), { notice_period_days: 90, start_from: "3 Monate zum Quartalsende" });
  assert.equal(startWhen("after Julio returns"), "after Julio returns");
});

test("an address stands in the profile alone, keeps its zero, and leaves with the city", () => {
  const home = `${profile}location:\n  country: "Germany"\n  city: "Dresden" # keep\n`.replace("candidate:\n", 'candidate:\n  location: "Dresden, Germany"\n');
  let files = { profile: home, notes, brief };
  for (const [key, value] of [["street", "Beispielstraße 5a"], ["postcode", "01067"], ["state", "Sachsen"]]) ({ files } = changeNote(files, key, value));
  assert.deepEqual([files.notes, files.brief], [notes, brief], "nothing that the agent reads has it");
  assert.match(files.profile, /city: "Dresden" # keep/);
  assert.deepEqual(loadYaml(files.profile).location, { country: "Germany", city: "Dresden", street: "Beispielstraße 5a", postcode: "01067", state: "Sachsen" });
  const said = ({ street, postcode, state }) => [street, postcode, state];
  assert.deepEqual(said(readNotes(files.profile, notes)), ["Beispielstraße 5a", "01067", "Sachsen"]);
  assert.deepEqual(said(readNotes(changeNote(files, "location", "Dresden, Deutschland").files.profile, notes)), ["Beispielstraße 5a", "01067", "Sachsen"], "the same city in other words");
  assert.deepEqual(said(readNotes(changeNote(files, "location", "Berlin, Germany").files.profile, notes)), ["", "", ""]);
  assert.deepEqual(said(readNotes(changeNote(files, "state", "").files.profile, notes)), ["Beispielstraße 5a", "01067", ""]);
  const from = (was, now) => said(readNotes(changeNote({ ...files, profile: files.profile.replace("Dresden, Germany", was) }, "location", now).files.profile, notes))[0];
  assert.deepEqual([from("Bangalore, India", "Bengaluru, Karnataka"), from("Springfield, IL", "Springfield, Missouri"), from("Austin", "Austin, TX")], ["Beispielstraße 5a", "", "Beispielstraße 5a"], "another name for the city is no move, and another state is");
});
