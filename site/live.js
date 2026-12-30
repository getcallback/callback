/**
 * The window on the website: one made-up job search, from the first morning to a signed offer.
 * `S` is all there is to know, `views` turn it into HTML, `next` says what happens by itself, `draw` moves things from where they were to where they are.
 * Everybody in it is made up. Nothing is sent, saved or fetched.
 */

/** `here`: why it stands where it does among the best ones, as agent/shortlist.mjs asks for it. @typedef {{ here: string, co: string, title: string, place: string, pay?: string, when: string, old?: boolean, score: string, says: string, what: string, why: string, but: string, have: string[], miss: string, line: string, word: string, proof: string[], up: string, upSay: string, post: string }} Job */

/** @type {Record<string, Job>} */
export const JOBS = {
  lumen: {
    co: "Lumen Labs", title: "Senior AI Engineer, Claims", place: "Remote", pay: "₹55 to 70 lakh fixed", when: "Posted 2 days ago", score: "5.0", says: "Excellent match",
    here: "An assistant for insurance claims, very close to your own work, but you are on call one quarter in three.",
    what: "Build the assistant that settles simple insurance claims without a person.", why: "You already built this kind of assistant, on 2.4 million claims.", but: "They want one quarter in three spent on call.",
    have: ["4+ years", "Python", "Language models or search"], miss: "Kafka or streaming data", line: "Built streaming pipelines with Kafka", word: "Kafka",
    proof: ["dates", "skills", "K1"], up: "K6", upSay: "They ask about being on call, so that line goes up.",
    post: "You will own the assistant that settles simple claims. We work in Python, new claims arrive over Kafka, and everybody is on call one quarter in three.",
  },
  quill: {
    co: "Quillstack", title: "AI Engineer, Search", place: "Bengaluru, 2 days in the office", when: "Posted 3 days ago", score: "4.8", says: "Excellent match",
    here: "You know Noor Ashby there, and you would own search in a small team, but the post does not state the pay.",
    what: "Make answers over long documents that a person can check.", why: "Your reranker work is exactly what the first project needs.", but: "Pay is not stated. Ask before the first call.",
    have: ["3+ years", "Python", "Search and reranking"], miss: "Rust", line: "Wrote the search service in Rust", word: "Rust",
    proof: ["dates", "skills", "K2"], up: "K4", upSay: "They ask for fast answers, so that line goes up.",
    post: "You will make our search answer in seconds, with the source beside every sentence. We use Python for the models and Rust for the service.",
  },
  orrery: {
    co: "Orrery Science", title: "Research Engineer, Evaluation", place: "Remote", when: "Posted 8 days ago", score: "4.6", says: "Excellent match",
    here: "Your tests would decide whether a model ships, but they would like published papers.",
    what: "Design the tests that decide whether a science model ships.", why: "You wrote a 1,800 question evaluation set from nothing.", but: "They would like published papers. You have one, from a workshop.",
    have: ["4+ years", "Python", "Evaluation"], miss: "Reinforcement learning", line: "Trained agents with reinforcement learning", word: "reinforcement learning",
    proof: ["dates", "skills", "K3"], up: "K3", upSay: "They ask for evaluation, so that line goes first.",
    post: "You will decide what a good answer is, and build the tests that say so. It helps if you have worked on reinforcement learning.",
  },
  hollis: {
    co: "Hollis Voice", title: "Applied AI Engineer", place: "Remote", when: "Posted yesterday", score: "4.5", says: "Excellent match",
    here: "You would make notes that a clinic can trust, but it is all speech, which you have not worked on.",
    what: "Turn phone calls into notes a clinic can trust.", why: "Your evaluation work is what a clinic will ask about first.", but: "It is all speech, which you have not worked on.",
    have: ["3+ years", "Python", "Evaluation"], miss: "Voice or speech work", line: "Built speech recognition for call centres", word: "speech recognition",
    proof: ["dates", "skills", "K3"], up: "K3", upSay: "They ask how you test, so that line goes first.",
    post: "You will turn calls between patients and clinics into notes. We look for people who have worked with speech and who test everything.",
  },
  pinwheel: {
    co: "Pinwheel Data", title: "LLM Engineer", place: "Remote", when: "Posted 6 days ago", score: "4.2", says: "Strong match",
    here: "A small team that ships every week, but the post names no country, so ask if India is fine.",
    what: "Let people ask a warehouse questions in plain English.", why: "A small team that ships every week, like yours.", but: "“Remote” with no country given. Ask if India is fine.",
    have: ["3+ years", "Python", "Language models"], miss: "Snowflake or Databricks", line: "Moved every report to Snowflake", word: "Snowflake",
    proof: ["dates", "skills", "K1"], up: "K5", upSay: "They ask what an answer costs, so that line goes up.",
    post: "You will build the model that turns a question into a query, and keep an eye on what each answer costs. Our data lives in Snowflake.",
  },
  larkspur: {
    co: "Larkspur Learning", title: "AI Engineer", place: "Bengaluru, 3 days in the office", when: "Posted 71 days ago", old: true, score: "4.1", says: "Strong match",
    here: "You would see children use it in week one, but the post is old, so ask if the job is still open.",
    what: "Mark homework and explain the marks.", why: "You would see children use it in week one.", but: "It has been open for 71 days. Ask if it still is.",
    have: ["3+ years", "Python", "Language models"], miss: "React", line: "Built the teachers’ pages in React", word: "React",
    proof: ["dates", "skills", "K1"], up: "K3", upSay: "They ask how you know an answer is right, so that line goes first.",
    post: "You will build the model that marks homework and says why. You will also build pages in React, and visit a school every month.",
  },
  mosslight: {
    co: "Mosslight", title: "Founding AI Engineer", place: "Bengaluru, 5 days in the office", pay: "₹40 to 55 lakh and equity", when: "Posted 9 days ago", score: "4.0", says: "Strong match",
    here: "You would choose everything as their first AI hire, but it is five days a week in the office.",
    what: "Build the first AI features of an app that plans gardens.", why: "You would choose everything, from the model to the tests.", but: "Five days a week in the office.",
    have: ["4+ years", "Python", "Language models"], miss: "Frontend work in TypeScript", line: "Built the first version of the app in TypeScript", word: "TypeScript",
    proof: ["dates", "skills", "K1"], up: "K5", upSay: "They are careful with money, so that line goes up.",
    post: "You will be the first person here who works on AI. You choose the tools, build the first version in TypeScript, and stay to see it grow.",
  },
};
/** The ones I would skip. They have no application, so the search never goes on with them. */
export const REST = {
  nimbus: {
    co: "Nimbus Freight", title: "Data Scientist, Pricing", place: "Hamburg, 5 days in the office", pay: "€48,000", when: "Posted 5 days ago", score: "2.5", says: "Not a match",
    warn: "I would skip this one.", because: "You would have to move, and it is not AI work. A job under 4.0 usually takes more time than it is worth.",
    post: "Set lorry prices from last year’s trips. You work in our office in Hamburg, five days a week.",
  },
  talent: {
    co: "Global Talent Bridge", title: "Remote AI Specialist", place: "Remote", pay: "$180,000", when: "Posted yesterday", score: "", says: "", fake: true,
    warn: "Skip this one. The post looks fake.", because: "It asks you for money. No real employer does that.",
    post: "Earn $180,000 from your home, no interview needed. <mark>A refundable fee of $150 confirms your seat.</mark> Write to us on WhatsApp today.",
  },
};
/** In the order of the comparison, which is not the one of the scores. */
const FIRST = ["lumen", "quill", "orrery", "hollis", "mosslight"];
const MORE = ["pinwheel", "larkspur"];
const anyJob = (id) => JOBS[id] ?? REST[id];

/** The lines of the CV. `long` is how it stands in the files of the person, `short` how it can be said with less. A line has one row or two, and a second row is used at least to half: the test measures it. */
export const LINES = {
  K1: { long: "Built the assistant that answers questions over <b>2.4 million insurance claims</b>, used by <b>310 adjusters every week</b>, and links each sentence to the line it came from", short: "Built the assistant that <b>310 adjusters</b> use every week, over <b>2.4 million insurance claims</b>" },
  K2: { long: "Cut <b>wrong answers from 14% to 3%</b> with a hybrid search index, a reranker trained on 9,000 judged pairs, and a rule that an answer must quote its source or not be given", short: "Cut <b>wrong answers from 14% to 3%</b> with a reranker trained on 9,000 judged pairs" },
  K3: { long: "Wrote <b>the evaluation set of 1,800 real questions</b> that every release is now measured against, so a change that makes search worse is caught before it ships", short: "Wrote <b>the evaluation set of 1,800 real questions</b> every release is measured against" },
  K4: { long: "Brought <b>the slowest answers down from 11 seconds to 3</b> by caching search results, reranking 40 passages instead of 200 and streaming the reply", short: "Brought <b>the slowest answers down from 11 seconds to 3</b> by reranking fewer passages" },
  K5: { long: "<b>Halved the cost of each answer</b> by sending easy questions to a smaller model, and passing a question up when the small model’s answer and its source do not agree", short: "<b>Halved the cost of each answer</b> by sending easy questions to a smaller model" },
  K6: { long: "Runs the on-call rota with two other engineers, and wrote the guide for the next person on call that took <b>the usual outage from 50 minutes to 12</b>", short: "Wrote the guide for people on call that took <b>the usual outage from 50 minutes to 12</b>" },
  F1: { long: "Built the model that reads scanned invoices in 6 languages for <b>40 finance teams</b>", short: "Built the model that reads invoices at <b>40 finance teams</b>" },
  F2: { long: "Raised <b>field accuracy from 88% to 97%</b> by fine-tuning it on 25,000 corrected invoices", short: "Raised <b>field accuracy from 88% to 97%</b>" },
  F3: { long: "Moved training to a pipeline, so a new model ships <b>every week instead of every quarter</b>", short: "Shipped a new model <b>every week, not every quarter</b>" },
};

const REAL = "Here I am quick. In real life an application takes about 4 minutes.";
/** Where the CV stands while I write it: how long each step stays, and what I say to it. */
const PREP = [
  [1000, () => REAL],
  [420, () => REAL],
  [420, () => REAL],
  [900, () => REAL],
  [1300, (job) => job.upSay],
  [1100, () => "One line says the same with fewer words."],
  [1300, () => "Your internship goes, because your last two jobs say more."],
  [1100, (job) => `They ask for ${job.miss}. Is there a line for that?`],
  [1100, (job) => `“${cap(job.word)}” is nowhere in your files, so I leave it out.`],
  [1500, (job) => `“${cap(job.word)}” is nowhere in your files, so I leave it out.`],
  [1500, () => "Now I check every number against your files."],
  [0, () => "One page, and every line is yours. Press a line to say it another way."],
];
const READY = PREP.length - 1;

/** What I type into their form. The last answer is about the job. */
const ANSWERS = [
  ["name", "Full name", () => "Tara Quill"], ["mail", "Email", () => "tara@example.com"], ["live", "Where do you live?", () => "Bengaluru, India"], ["work", "Are you allowed to work in India?", () => "Yes"],
  ["when", "Notice period", () => "30 days"], ["cv", "CV", () => "Tara Quill, CV.pdf"],
  ["why", "Why do you want to work here?", (job) => `The job is to ${job.what[0].toLowerCase()}${job.what.slice(1)} At Kitebird Labs I built an assistant that 310 people use every week, and took its wrong answers from 14% to 3%.`],
];
/** A box to agree to something is never mine to tick, on any form. */
export const THEIRS = "I agree to hear of other jobs";
const FULL = ANSWERS.length + 1, SENT = FULL + 1;

/** The answers to pick from when they practise. */
const SAID = {
  a: "An outage woke me at 2 am. I took back the change from that evening, then wrote a guide for the next person. The usual outage went from 50 minutes to 12.",
  b: "We had an outage once. It was stressful, but the team handled it.",
  c: "I care a lot about quality, so things rarely break.",
};
/** A few plain rules for an answer in an interview. The app asks Claude. @returns {[string, string]} what they know now, and what to change first */
export function hear(words) {
  if (words.trim().split(/\s+/).length < 6) return ["That is over before they can picture it.", "Take four sentences: what broke, what you looked at first, what you changed, and what is different now."];
  if (!/\b(once|night|day|evening|morning|time|when|last|outage|incident|broke|failed|down)\b/i.test(words)) return ["They asked for one time that it broke. This is about every day.", "Pick one night. Say what broke, what you did, and what is different now."];
  if (!/\bI (?!am\b|was\b|think|thought|feel|felt|believe|care|like|love|guess|had\b)\w+/i.test(words)) return ["They know that it broke and that you were there. What you did is still open.", "Say what you looked at first and what you changed. Your guide that took the usual outage from 50 minutes to 12 is the end of this story."];
  if (!/\d/.test(words)) return ["They know what broke and what you did. How much it helped is still open.", "End with a number. Your guide took the usual outage from 50 minutes to 12."];
  return ["Strong. They know what broke, what you did and what is different now.", "Say how you knew what was wrong. That is what they will ask next."];
}

/** Both offers, a year in lakh. `month` is what agent/ctc.mjs works out for them. */
export const OFFERS = {
  mine: { letter: 60, fixed: 60, more: 0, month: "₹3,21,000 to ₹3,67,000", notice: "60 days", back: "Nothing", by: "Friday 5 February" },
  brindle: { letter: 62, fixed: 50, more: 12, month: "₹2,83,000 to ₹3,22,000", notice: "90 days", back: "₹3 lakh, if you leave within 24 months", by: "Wednesday 3 February" },
};
const WEIGHED = 3;

/** @typedef {ReturnType<typeof start>} State */
export const start = () => ({
  m: 1, view: "today", job: "lumen", mine: "lumen", open: false, post: false, rest: "", no: /** @type {string[]} */ ([]), gone: "",
  prep: 0, line: "", short: /** @type {string[]} */ ([]), back: false,
  form: 0, mail: 0, said: "", own: false, told: false, ring: false, kept: false, offer: 0, yes: "", signed: false,
  goto: false, q: "", full: false, away: false, shut: false,
  small: false, // the window is so narrow that the paper shows its short lines
});
/** The best job they have not turned down. */
const best = (S) => [...FIRST, ...MORE].find((id) => !S.no.includes(id));
/** Where each moment begins, whatever came before it. @type {((S: State) => Partial<State>)[]} */
const SCENES = [
  () => ({ view: "today" }), () => ({ view: "jobs" }), () => ({ view: "cv" }),
  () => ({ view: "form", prep: READY }), () => ({ view: "reply", prep: READY, form: SENT, mail: 1 }), () => ({ view: "practice", prep: READY, form: SENT, mail: 4 }),
  () => ({ view: "today", prep: READY, form: SENT, mail: 4, ring: true }), () => ({ view: "offers", prep: READY, form: SENT, mail: 4, kept: true }),
];

const cap = (words) => words[0].toUpperCase() + words.slice(1);
const esc = (words) => words.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const icon = (name) => `<svg class="live-i" aria-hidden="true"><use href="#live-i-${name}"/></svg>`;
const tile = (co, m = "") => `<span class="live-tile" aria-hidden="true"${m && ` data-m="${m}"`}>${co[0]}</span>`;
const button = (words, act, kind = "") => `<button type="button" class="live-b ${kind}" data-do="${act}"${kind === "live-cap" ? "" : ` data-m="b-${act}"`}>${words}</button>`;
/** The one green button. It is one thing for the whole search, so it travels from place to place. */
const go = (words, act, href = "") => `<${href ? `a href="${href}"` : 'button type="button"'} class="live-b live-go" data-do="${act}" data-m="go"><i data-m="go-ground" data-s></i><span>${words}</span></${href ? "a" : "button"}>`;

/* The views. */

const row = (S, id, more = "", why = "") => {
  const job = anyJob(id);
  const on = S.view === "jobs" && S.job === id;
  return `<li data-m="job-${id}" data-to="line-no"><a class="live-row" href="#live-jobs" data-do="job ${id}"${on ? ' aria-current="true"' : ""}>${tile(job.co)}<span class="live-who"><b>${job.title}</b><span>${job.co}, ${job.place}</span>${more}</span>${why && `<span class="live-why">${why}</span>`}<span class="live-score">${job.fake ? "<em>Likely fake</em>" : job.score}${job.old ? "<small>Old post</small>" : ""}</span></a></li>`;
};

const DAYS = ["", "Monday 4 January", "Monday 4 January", "Monday 4 January", "Monday 4 January", "Friday 8 January", "Friday 8 January", "Thursday 21 January", "Thursday 28 January"];
const WHEN = "Tuesday 19 January at 3 pm";
/** The same, in the pieces that a row may end between. Each of them travels by itself. */
const when = (kind) => ["Tuesday", "19 January", "at 3 pm"].map((part, i) => `<span class="live-piece" data-${kind}="when${i}">${part}</span>`);
/** @param {string} before @param {string} after what stays in one row with the day and with the hour */
const onDay = (before, after) => { const [day, date, hour] = when("m"); return `<span class="live-keep">${before} ${day}</span> ${date} <span class="live-keep">${hour}${after}</span>`; };

/** The one thing Today asks for: what it is, why, and the button. */
function todo(S) {
  const id = S.m < 3 ? best(S) : S.mine, job = JOBS[id];
  if (!job) return ["Nothing needs you today.", "I look for new jobs again tomorrow morning.", go("Start again", "again")];
  if (S.signed) return [`You signed with ${S.yes === "mine" ? job.co : "Brindle"}.`, "I have stopped looking, and I keep everything you have."];
  if (S.m === 8) return ["You have two offers.", "I put them beside each other, by what they really pay.", go("See both offers", "see offers")];
  if (S.m === 7) return ["Nothing needs you today.", `You met ${job.co} on Tuesday. If they do not write by Friday 29 January, I will help you ask.`];
  if (S.mail === 4) return [`You meet ${job.co} ${onDay("on", ".")}`, "With Imran Vale, who leads the team. 45 minutes.", go("Practise for it", "see practice")];
  if (S.mail === 3) return [`${job.co} wants to meet you.`, "I have your reply ready.", go("See what they wrote", "see reply")];
  if (S.form === SENT) return ["Nothing needs you today.", `Now ${job.co} has to answer.`, S.mail ? go("Paste what a company wrote", "see reply") : ""];
  if (S.form === FULL) return ["Your form is filled in, and not sent yet.", "Check it in the other window and press Submit there.", go("Show me the form", "see form")];
  if (S.m > 2 && S.prep === READY) return [`Your application to ${job.co} is ready.`, "Read the CV once before you send it.", go("Check it and apply", S.m === 3 ? "see cv" : "see form")];
  if (S.m > 2) return [`I am writing your CV for ${job.co}.`, "I tell you when it is ready.", go("See how far I am", "see cv")];
  return [`${job.co} looks right for you.`, job.here, go("Read the job", `read ${id}`, "#live-jobs")];
}

function today(S) {
  const [title, why, act = ""] = todo(S);
  const first = FIRST.filter((id) => !S.no.includes(id) && id !== (S.m > 2 ? S.mine : best(S))); // the panel above speaks of that one
  return `<div class="live-view live-today" data-k="today" data-g="today">
  <p class="live-date" data-m="date-${S.m > 4 ? S.m : 1}">${DAYS[S.m]}</p>
  <section class="live-panel" data-m="panel"><h3 tabindex="-1">${title}</h3><p>${why}</p>${act}</section>
  ${first.length ? `<div class="live-head" data-m="head-new"><h4>${S.m < 5 ? "New and worth your time" : "Best jobs you have not started"}</h4><a href="#live-jobs" data-do="see jobs">See all jobs</a></div>
  <ul class="live-list" data-list>${first.map((id) => row(S, id, "", JOBS[id].here)).join("")}</ul>` : ""}
</div>`;
}

function list(S) {
  const seen = (ids) => ids.filter((id) => !S.no.includes(id));
  const rest = Object.keys(REST).filter((id) => !S.no.includes(id));
  return `<div class="live-side-list" data-list>
  <h3 class="live-big" tabindex="-1">Jobs</h3>
  <h4 data-m="head-first">Look at these first</h4><ul class="live-list">${seen(FIRST).map((id) => row(S, id)).join("")}</ul>
  ${seen(MORE).length ? `<h4 data-m="head-more">More good matches</h4><ul class="live-list">${seen(MORE).map((id) => row(S, id)).join("")}</ul>` : ""}
  ${S.no.length ? `<button type="button" class="live-fold" data-m="line-no" data-do="fold no" aria-expanded="${S.rest === "no"}">Not for me<span>${S.no.length}</span>${icon("chevron-right")}</button>${S.rest === "no" ? `<ul class="live-list">${S.no.map((id) => row(S, id)).join("")}</ul>` : ""}` : ""}
  ${rest.length ? `<button type="button" class="live-fold" data-m="line-rest" data-do="fold rest" aria-expanded="${S.rest === "rest"}">The rest<span>${rest.length}</span>${icon("chevron-right")}</button>${S.rest === "rest" ? `<ul class="live-list">${rest.map((id) => row(S, id)).join("")}</ul>` : ""}` : ""}
</div>`;
}

function detail(S) {
  const id = S.job, job = anyJob(id), k = (part) => `data-m="${part}-${id}"`;
  if (!job) return `<div class="live-job" data-k="none"><h3 tabindex="-1" data-m="none">That was the last one.</h3><p data-m="none-why">I look again tomorrow morning.</p></div>`;
  const good = JOBS[id], no = S.no.includes(id);
  return `<article class="live-job" data-k="job-${id}" data-g="detail">
  ${button(`${icon("arrow-left")}Jobs`, "close", "live-quiet live-back")}
  <header ${k("top")}>${tile(job.co)}<div><h3 tabindex="-1">${job.title}</h3><p>${job.co}, ${job.place}</p><p class="live-meta">${job.pay ? `<span>${job.pay}</span>` : ""}<span>${job.when}</span>${good ? `<span class="live-good">${icon("badge-check")}Verified</span>` : ""}</p></div>${good || !job.fake ? `<p class="live-mark"><b>${job.score}</b><span>${job.says}</span></p>` : ""}</header>
  <div class="live-acts" ${k("acts")}>${no ? button("Take it back", `back ${id}`) : good ? go("Get my application ready", `prepare ${id}`) + button("See the post", "post") + button("Not for me", `no ${id}`, "live-quiet") : button("Not for me", `no ${id}`) + button("See the post", "post", "live-quiet")}</div>
  ${good ? `<dl class="live-panel live-two" ${k("fit")}><div><dt>Why it fits</dt><dd>${job.why}</dd></div><div><dt class="live-careful">Why it may not fit</dt><dd>${job.but}</dd></div></dl>`
    : `<section class="live-panel live-warn" ${k("fit")}><h4>${job.fake ? icon("triangle-alert") : ""}${job.warn}</h4><p>${job.because}</p></section>`}
  ${S.post || !good ? `<section class="live-post" ${k("post")}><h4>What they wrote</h4><blockquote>${job.post}</blockquote></section>`
    : `<p class="live-what" ${k("what")}>${good.what}</p>
  <div class="live-two live-needs" data-k="needs"><section><h4 ${k("have")}>What you have</h4><ul>${good.have.map((need, i) => `<li data-m="need-${id}-${i}">${need}</li>`).join("")}</ul></section><section><h4 ${k("miss")}>What is missing</h4><ul><li data-m="need-${id}-3">${good.miss}</li></ul></section></div>`}
</article>`;
}

const jobs = (S) => `<div class="live-view live-jobs${S.open ? " live-open" : ""}" data-k="jobs" data-g="jobs">${list(S)}${detail(S)}${S.gone ? `<p class="live-toast" data-m="toast">${anyJob(S.gone).co} is in Not for me.${button("Undo", "undo")}</p>` : ""}</div>`;

/** Whether a line stands there shortened: by me, or because they chose the other way of saying it. */
const short = (S, id) => S.short.includes(id) !== (id === "K5" ? S.prep >= 5 : S.small && id[0] === "K");

/** The order of the lines at Kitebird: what the job asks about goes first or second. */
function order(S) {
  const { up } = JOBS[S.mine], lines = ["K1", "K2", "K3", "K4", "K5", "K6"];
  if (S.prep < 4) return lines;
  const rest = lines.filter((id) => id !== up);
  return up === "K3" ? [up, ...rest] : [rest[0], up, ...rest.slice(1)];
}

function cv(S) {
  const job = JOBS[S.mine], done = S.prep === READY, proof = job.proof;
  const looked = S.prep > 0 && S.prep < 4 ? proof[S.prep - 1] : S.prep === 4 ? job.up : S.line;
  const spare = ["K3", "K4", "K6"].filter((id) => id !== job.up); // a phone has no room for them
  const line = (id) => `<li data-m="cv-${id}" class="${looked === id ? "live-on" : ""}${spare.includes(id) ? " live-spare" : ""}"><button type="button" data-do="line ${id}" aria-pressed="${S.line === id}">${LINES[id][short(S, id) ? "short" : "long"]}</button></li>`;
  const intern = `<li data-m="intern"><span><b>Research Intern</b> at Example Institute</span><time>Jan 2021 – Jun 2021</time></li>`;
  const out = S.prep >= 6 && !S.back;
  const sheet = `<div class="live-sheet" data-m="sheet" data-come="translateY(104%)" role="group" aria-label="The CV of Tara Quill">
    <p class="live-name" data-m="cv-name">Tara Quill</p><p class="live-role" data-m="cv-role">AI Engineer building assistants people can check</p><p class="live-contact" data-m="cv-contact"><span>Bengaluru</span><span>tara@example.com</span><span>tara.example.com</span></p>
    <p class="live-rule" data-m="cv-h1">Professional Experience</p>
    <p class="live-post-line${looked === "dates" ? " live-on" : ""}" data-m="cv-e1"><span><b>Senior AI Engineer</b> at <b>Kitebird Labs</b></span><time>Mar 2024 – Now</time></p>
    <ul data-list>${order(S).map(line).join("")}${S.prep === 7 || S.prep === 8 ? `<li class="live-draft${S.prep === 8 ? " live-false" : ""}" data-m="draft">${job.line.replace(job.word, "<u>$&</u>")}</li>` : ""}</ul>
    <p class="live-post-line" data-m="cv-e2"><span><b>Machine Learning Engineer</b> at <b>Fernway Systems</b></span><time>Jul 2021 – Feb 2024</time></p>
    <ul data-list>${["F1", "F2", "F3"].map(line).join("")}</ul>
    ${out ? "" : `<ul class="live-bare">${intern}</ul>`}
    <p class="live-rule" data-m="cv-h2">Skills</p><p class="live-skills${looked === "skills" ? " live-on" : ""}" data-m="cv-skills">Python, retrieval, reranking, evaluation, fine-tuning, PyTorch, PostgreSQL, Docker, AWS</p>
    <p class="live-rule" data-m="cv-h3">Education</p><p data-m="cv-edu"><b>B.Tech, Computer Science</b>, Example Institute</p>
  </div>`;
  const said = { dates: "Your dates show it", skills: "Python, retrieval, reranking, evaluation" };
  const needs = [...job.have, job.miss].map((need, i) => {
    const at = proof[i], found = at && S.prep > i;
    const why = i === 3 ? (S.prep >= 9 ? '<small class="live-careful">Nothing on the page proves this</small>' : "") : found ? `<small>${said[at] ?? LINES[at].short.replace(/<.?b>/g, "")}</small>` : "";
    return `<li data-m="need-${S.mine}-${i}"${S.prep === i + 1 && i < 3 ? ' class="live-on"' : ""}><span class="live-tick">${found ? icon("check") : i === 3 && S.prep >= 9 ? icon("x") : ""}</span><span><b>${need}</b>${why}</span></li>`;
  }).join("");
  const proven = Math.min(S.prep, 3);
  const about = S.line ? `<section class="live-line" data-k="line-${S.line}"><div class="live-head"><h4 data-m="line-h">This line</h4>${button("Done", "line", "live-link")}</div><fieldset data-m="line-ways-${S.line}"><legend class="sr">How it is said</legend>${[["long", "As it was"], ["short", "Shorter"]].map(([way, name]) => `<label><input type="radio" name="live-way" data-do="way ${way}"${(short(S, S.line) ? "short" : "long") === way ? " checked" : ""}><span>${LINES[S.line][way].replace(/<.?b>/g, "")}<small>${name}</small></span></label>`).join("")}</fieldset></section>` : "";
  return `<div class="live-view live-cv" data-k="cv" data-g="cv">
  <div class="live-desk"><i class="live-desk-ground" data-m="desk"></i>${sheet}</div>
  <aside class="live-aside">
    <h3 class="live-aside-h" tabindex="-1" data-m="cv-title">Your CV for ${job.co}</h3>
    ${about || `<section data-k="needs"><h4 data-m="needs-h">What the job asks for</h4><p class="live-small-p" data-m="needs-p">The page proves ${proven} of 4.</p><ul class="live-need-list">${needs}</ul></section>
    ${out ? `<section data-k="out"><h4 data-m="out-h">What I left out</h4><ul class="live-out">
      <li><span class="live-strip" data-m="intern"><b>Research Intern</b> at Example Institute</span><small data-m="intern-why">Your last two jobs say more. ${done ? button("Ask for it back", "intern", "live-link") : ""}</small></li></ul></section>` : ""}`}
    <div class="live-acts live-end">${done ? go("Check it and apply", "form") : button("Skip to the end", "skip", "live-quiet")}</div>
  </aside>
</div>`;
}

const head = (co, title, why, k = title) => `<header class="live-title">${tile(co, `tile-${co}`)}<div data-m="title-${esc(k)}"><h3 tabindex="-1">${title}</h3><p>${why}</p></div></header>`;

function form(S) {
  const job = JOBS[S.mine], n = S.form;
  const [title, why] = n === 0 ? ["Ready to fill in", "Check the answers, and I type them into their form."]
    : n < FULL ? ["I am filling in the form", `${n - 1} of ${ANSWERS.length} answers are in.`]
    : n === FULL ? ["Your form is filled in, and not sent yet", "One box is yours to tick or leave. Then press Submit yourself."]
    : [`Now ${job.co} has to answer.`, "If they do not answer by Monday 11 January, I will help you write a short note."];
  return `<div class="live-view live-form" data-k="form" data-g="form">${head(job.co, title, why)}
  <ul class="live-answers">${ANSWERS.map(([id, ask, say], i) => `<li data-m="ans-${id}"><span class="live-tick">${n > i + 1 ? icon("check") : ""}</span><span>${ask}</span><b>${say(job)}</b></li>`).join("")}<li data-m="ans-theirs"><span class="live-tick"></span><span>${THEIRS}</span><b>Only you can answer this one</b></li></ul>
  <div class="live-acts">${n === 0 ? `${go("Fill it in", "fill")}<p class="live-small-p" data-m="stop-words">I stop before Submit. You press it.</p>` : n < FULL ? button("Skip to the end", "skip", "live-quiet") : ""}</div>
</div>`;
}

/** The employer's page. It is not part of Callback, so it looks like nobody's. */
function their(S) {
  const job = JOBS[S.mine];
  if (S.view !== "form" || S.form === SENT && !S.m) return "";
  const site = `<p class="live-address">jobs.example.com</p>`;
  if (S.form === SENT) return `<section class="live-their" data-m="their" data-form="sent" aria-label="The form of ${job.co}">${site}<div class="live-thanks"><h3 data-m="thanks">Thank you, Tara.</h3><p data-m="thanks-p">We have your application, and we will write to you.</p></div></section>`;
  return `<section class="live-their" data-m="their" data-come="var(--live-come)" data-form="${S.form && "open"}" aria-label="The form of ${job.co}">${site}
  <h3 data-m="their-h">${job.title}</h3><p>${job.co}, ${job.place}</p>
  <dl>${ANSWERS.map(([id, ask, say], i) => `<div class="live-field"><dt>${ask}</dt><dd>${S.form > i + 1 ? `<span data-m="val-${id}" data-from="ans-${id}">${say(job)}</span>` : ""}</dd></div>`).join("")}</dl>
  <label class="live-own" data-m="own"><input type="checkbox">${THEIRS}</label>
  <button type="button" class="live-submit" data-do="submit"${S.form === FULL ? " data-next" : ""}>Submit application</button></section>`;
}

/** What they wrote. The parts that matter travel out of it. */
const letter = () => `Hello Tara, thank you for applying. Could we talk for <mark data-g="long">45 minutes</mark> on <span class="live-keep"><mark>${when("g").join(" ")}</mark>?</span> You would meet <span class="live-keep"><mark data-g="with">Imran Vale</mark>,</span> who leads the team. Please tell us your <span class="live-keep"><mark data-g="ask">notice period</mark>.</span> Priya`;

function reply(S) {
  const { co } = JOBS[S.mine];
  if (S.mail > 2) return `<div class="live-view live-reply" data-k="reply" data-g="reply">${head(co, `${co} wants to meet ${onDay("you on", ".")}`, "This is an invitation.", "meet")}
  <dl class="live-facts"><div><dt data-m="f1">With</dt><dd><span data-m="with">Imran Vale</span></dd></div><div><dt data-m="f2">How long</dt><dd><span data-m="long">45 minutes</span></dd></div><div><dt data-m="f3">They ask for</dt><dd>Your <span data-m="ask">notice period</span></dd></div></dl>
  <div class="live-two"><section><h4 data-m="mine-h">Your reply</h4><blockquote class="live-quote" data-m="mine-q">Hello Priya, thank you. ${WHEN.replace("19 ", "19&nbsp;")} works for me, and I look forward to meeting Imran. My notice period is 30 days. Tara</blockquote></section>
  <section class="live-theirs"><h4 data-m="theirs-h">What they wrote</h4><blockquote class="live-quote" data-m="words">${letter().split(/<[^>]*>/).join("")}</blockquote></section></div>
  <div class="live-acts">${S.mail === 3 ? go("Save it and add it to my calendar", "save") : go("Practise for it", "see practice")}</div></div>`;
  return `<div class="live-view live-reply" data-k="wait" data-g="wait">${head(co, S.mail === 2 ? "I am reading what they wrote." : `Now ${co} has to answer.`, S.mail === 2 ? "I tell you what it means and write your reply." : "You applied on Monday 4 January.")}
  <section class="live-paste" data-m="paste"><h4>Did ${co} write to you?</h4><p>Paste it here and I will tell you what it means and write your reply.</p>
  <div class="live-box">${S.mail === 2 ? `<p data-m="words">${letter()}</p>` : ""}</div>
  <div class="live-acts">${S.mail === 2 ? "" : go("Paste what they wrote", "paste")}</div></section></div>`;
}

function practice(S) {
  const { co } = JOBS[S.mine], [know, fix] = S.told ? hear(S.said) : [];
  return `<div class="live-view live-practice" data-k="practice" data-g="practice"><p class="live-date" data-m="round">Hiring manager at ${co}. Question 1 of about 5.</p>
  <h3 class="live-question" tabindex="-1" data-m="question">Tell me about a time it broke.</h3>
  ${S.told ? `<blockquote class="live-quote" data-m="said">${esc(S.said)}</blockquote>
  <p class="live-verdict" data-m="know">${know}</p>
  <section data-k="fix"><h4 data-m="fix-h">Fix this first</h4><p data-m="fix">${fix}</p>${S.own ? '<p class="live-small-p" data-m="rules">Here a few simple rules read your words, and they stay on this page. In the app, Claude reads them.</p>' : ""}</section>
  <div class="live-acts">${button("Answer it again", "retry")}</div>`
    : `<label class="live-label" for="live-said" data-m="said-l">Answer as you would in the interview.</label><textarea id="live-said" rows="4" data-m="said" data-type="said">${esc(S.said)}</textarea>
  <p class="live-label" data-m="or">Or take one of these</p><ul class="live-ways" data-g="ways" data-list>${Object.entries(SAID).map(([id, words]) => `<li data-m="way-${id}"><button type="button" data-do="say ${id}" aria-pressed="${S.said === words}">${words}</button></li>`).join("")}</ul>
  <div class="live-acts">${go("Send answer", "send")}</div>`}
</div>`;
}

const SAY = [
  ["The pay you want", "I am looking for <b>₹55 lakh fixed a year</b>. Does that fit your budget for this role?"], ["What you earn now", "I would rather talk about what this role is worth."],
  ["When you can start", "My notice period is <b>30 days</b>."], ["When you can talk again", "Can you send me the day, the hour and who will be there by email?"],
];
/** The first two of agent/call.mjs. */
const ASK = ["What is the budget for this role, the fixed part and all of it?", "Which rounds are there, how long do they take, and who decides?"];
const call = () => `<div class="live-view live-call" data-k="call" data-g="call">${head("Brindle", "Brindle", "AI Product Engineer. Bengaluru, 2 days in the office. You applied on Monday 4 January.")}
  <dl class="live-say-list">${SAY.map(([about, words], i) => `<div data-m="say-${i}"><dt>${about}</dt><dd>“${words}”</dd></div>`).join("")}</dl>
  <section class="live-asks" data-m="asks"><h4>Good questions to ask</h4><ol>${ASK.map((ask) => `<li>${ask}</li>`).join("")}</ol></section>
  <label class="live-label" for="live-notes" data-m="notes-l">What they say. Half sentences are fine.</label><textarea id="live-notes" rows="2" data-m="notes"></textarea>
  <div class="live-acts">${go("Save what they said", "keep")}</div></div>`;

function offers(S) {
  const job = JOBS[S.mine], { mine, brindle } = OFFERS, n = S.offer, co = S.yes === "brindle" ? "Brindle" : job.co;
  if (S.signed) return `<div class="live-view live-signed" data-k="signed" data-g="signed"><i class="live-green" data-m="green" data-from="go-ground" data-s></i><div><h3 tabindex="-1" data-m="signed-h">You signed with ${co}.</h3><p data-m="signed-p">Congratulations. It took 2 applications and 3 conversations. I have stopped looking, and I keep everything you have.</p><div class="live-acts" data-m="signed-acts"><a href="#start" class="live-b live-go live-last" data-do="leave">Get Callback</a>${button("Start again", "again", "live-quiet")}</div></div></div>`;
  const line = (name, a, b, k) => `<tr class="live-r-${k}"><th scope="row"><span data-m="r-${k}">${name}</span></th><td><span data-m="a-${k}">${a}</span></td><td><span data-m="b-${k}">${b}</span></td></tr>`;
  return `<div class="live-view live-offers" data-k="offers" data-g="offers"><h3 tabindex="-1" class="live-offers-h" data-m="offers-h">Your offers beside each other</h3>
  <table><thead><tr><td></td><th scope="col"><span data-m="a-co">${job.co}</span></th><th scope="col"><span data-m="b-co">Brindle</span></th></tr></thead><tbody>
  <tr class="live-sum"><th scope="row"><span data-m="r-sum">${n ? "Fixed pay, a year" : "The letter says, a year"}</span></th><td><span data-m="a-sum">₹${n ? mine.fixed : mine.letter} lakh</span></td><td><span data-m="b-sum">₹${n ? brindle.fixed : brindle.letter} lakh</span>${n ? `<span class="live-strip live-maybe" data-m="b-more" data-from="b-sum">₹${brindle.more} lakh, if they decide so</span>` : ""}</td></tr>
  ${n > 1 ? line("In your bank, a month", mine.month, brindle.month, "month") : ""}
  ${n > 2 ? line("Where you work", job.place, "Bengaluru, 2 days in the office", "place") + line("Notice to leave them", mine.notice, brindle.notice, "notice") + line("What you would pay back", mine.back, brindle.back, "back") + line("Answer by", mine.by, brindle.by, "by") : ""}</tbody></table>
  ${n < WEIGHED ? `<div class="live-acts live-end">${button("Skip to the end", "skip", "live-quiet")}</div>` : S.yes
    ? `<section class="live-panel live-end" data-m="verdict"><h4>Say yes to ${co}</h4><p>“Thank you for the offer, and for the time you all gave me. I say yes to it as you wrote it. Please send me what I have to sign.”</p><div class="live-acts">${go("We have both signed", "sign")}${button("Not yet", "undo", "live-quiet")}</div></section>`
    : `<section class="live-panel live-end" data-m="verdict"><h4>I would take ${job.co}.</h4><p>All of its pay is certain. If Brindle makes the ₹12 lakh fixed, I think again.</p><div class="live-acts">${go(`Say yes to ${job.co}`, "yes mine")}${button("Say yes to Brindle", "yes brindle", "live-quiet")}</div></section>`}
</div>`;
}

/* The other places of the app, as far as this search has filled them. */
const empty = (title, why, act) => `<div class="live-view live-empty" data-k="empty"><h3 tabindex="-1" data-m="empty-${esc(title)}">${title}</h3><p data-m="empty-p-${esc(title)}">${why}</p>${act}</div>`;
const item = (co, title, sub, act) => `<li data-m="co-${co}"><button type="button" class="live-row" data-do="${act}">${tile(co)}<span class="live-who"><b>${title}</b><span>${sub}</span></span>${icon("chevron-right")}</button></li>`;
const companies = () => `<div class="live-view live-place" data-k="companies"><h3 class="live-big" tabindex="-1">Companies</h3><ul class="live-list" data-list>${[...FIRST, ...MORE].map((id) => item(JOBS[id].co, JOBS[id].co, JOBS[id].what, `job ${id}`)).join("")}</ul></div>`;
function apps(S) {
  if (S.m < 3) return empty("Nothing here yet.", "An application stands here from the moment you start it.", go("See the jobs", "see jobs"));
  const { co, title } = JOBS[S.mine], where = S.m === 8 ? ["Offer", "see offers"] : S.mail > 2 ? ["Interview", "see reply"] : S.form === SENT ? ["Applied", "see reply"] : S.m === 4 ? ["Ready to fill in", "see form"] : ["Ready to check", "see cv"];
  return `<div class="live-view live-place" data-k="apps"><h3 class="live-big" tabindex="-1">Applications</h3><ul class="live-list" data-list>${item(co, title, `${co}. ${where[0]}`, where[1])}${S.m > 4 ? item("Brindle", "AI Product Engineer", `Brindle. ${S.m === 8 ? "Offer" : "Applied"}`, S.m === 8 ? "see offers" : "call") : ""}</ul></div>`;
}
const you = () => `<div class="live-view live-place live-you" data-k="you"><h3 class="live-name-h" tabindex="-1" data-m="you-h">Tara Quill</h3><dl class="live-you-list">${[
  ["What you want", "AI Engineer, in Bengaluru or remote"], ["The pay you ask for", "₹55 lakh fixed a year"], ["The least you would take", "₹42 lakh <small>No employer sees this. It never goes into a CV, a letter or a form.</small>"], ["Notice period", "30 days"], ["Your files", "On this computer"],
].map(([name, words], i) => `<div data-m="you-${i}"><dt>${name}</dt><dd>${words}</dd></div>`).join("")}</dl></div>`;

const VIEWS = { today, jobs, cv, form, reply, practice, call, offers, companies, apps, you };
const PLACES = [["today", "Today", "sun"], ["jobs", "Jobs", "briefcase-business"], ["companies", "Companies", "building-2"], ["apps", "Applications", "send"], ["interviews", "Interviews", "messages-square"], ["you", "You", "circle-user-round"]];
const placeOf = (view) => ({ cv: "apps", form: "apps", reply: "apps", offers: "apps", practice: "interviews", none: "interviews" })[view] ?? view;
VIEWS.none = () => empty("No interview yet.", "When a company invites you, you practise for it here.", "");

/** What stands at the top of the window. @type {Record<string, (S: State) => string[]>} */
const titles = {
  today: () => ["Today"], jobs: (S) => ["Jobs", `${Object.keys(JOBS).filter((id) => !S.no.includes(id)).length} new`], companies: () => ["Companies"], apps: () => ["Applications"], none: () => ["Interviews"], you: () => ["You"],
  cv: (S) => [`Your CV for ${JOBS[S.mine].co}`, S.prep === READY ? "Saved, and it fits on one page" : S.prep === READY - 1 ? "Checking the CV" : "Writing the CV"],
  form: (S) => ["Applications", JOBS[S.mine].co], reply: (S) => ["Applications", JOBS[S.mine].co], practice: (S) => ["Interviews", JOBS[S.mine].co], call: () => ["A recruiter is calling"], offers: () => ["Applications", "2 offers"],
};

/** What I say above the window. @type {Record<string, (S: State) => string>} */
const says = {
  today: (S) => (S.ring ? "Thursday, and your phone rings." : S.m === 7 ? "I keep their words. Then it is quiet." : S.mail === 4 ? "It is in your calendar. Now we can practise." : S.m > 2 ? "Today shows the one thing that waits for you." : "It is 8:30 on a Monday. I have put the new jobs in order."),
  jobs: (S) => (REST[S.job]?.fake ? "I read a post to its end, so that you do not pay for one like this." : "Press any job. I say why it fits, and what may be wrong with it."),
  cv: (S) => PREP[S.prep][1](JOBS[S.mine]),
  form: (S) => (S.form === 0 ? "Their form is open. One question in it is left to you." : S.form < FULL ? "Only what you told me goes in." : S.form === FULL ? "This is where I stop. The button is yours." : "You sent it. Now they have to answer."),
  reply: (S) => ["", "Friday, four days later. An email from them.", "I look for the day, the people and what they want from you.", "They want to meet you. Your answer is written.", "It is in your calendar."][S.mail] || "Now they have to answer.",
  practice: (S) => (S.told ? "One thing to change is enough today." : "Better here than in front of them. Say it badly first."),
  call: () => "Read it out as it stands. The least you would take is not on this page, so it cannot slip out.",
  offers: (S) => (S.signed ? "The search rests. Yours can start today." : S.yes ? "You write it, you sign it. I keep the letter beside it." : ["Two letters, and Brindle has the bigger number.", "₹12 lakh of it comes only if they decide so.", "And this is what reaches your bank.", "Compare them line by line. The choice is yours."][S.offer]),
  companies: () => "Every company I found a job at.", apps: () => "Each application has one place, from the first line to the offer.", none: () => "Your first interview comes with the first yes.", you: () => "All I know about you is what you told me.",
};
/** Time passes only up here, never in the app. */
const later = (S) => (S.signed && S.view !== "offers" ? go("Get Callback", "leave", "#start") : S.view === "form" && S.form === SENT ? go("Four days later", "stop 5") : S.view === "practice" && S.told ? go("Thirteen days later", "stop 7") : S.m === 7 && !S.ring && S.view === "today" ? go("A week later", "stop 8") : "");

/** What comes from outside while the app is open: a mail, or the phone. */
const outside = (S) => (S.view === "reply" && S.mail === 1 ? `<section class="live-card" data-m="card" data-come="translateY(-24px)" aria-label="A new email"><p>${icon("mail")}<b>${JOBS[S.mine].co}</b></p><h4>Could we talk?</h4><p data-m="words">${letter()}</p></section>`
  : S.view === "today" && S.ring ? `<section class="live-card live-ring" data-m="card" data-come="translateY(-24px)" aria-label="Your phone"><p>${icon("phone")}<b>Unknown number</b></p><p class="live-heard">“Hello Tara, this is Ravi from Brindle. Do you have a minute?”</p>${go("A recruiter is calling", "call")}</section>` : "");

/** Everything one can go to by its name. */
const everything = () => [["A recruiter is calling", "call"], ...PLACES.map(([id, name]) => [name, `place ${id}`]), ...Object.entries({ ...JOBS, ...REST }).map(([id, job]) => [`${job.co}, ${job.title}`, `job ${id}`]), ["Start again", "again"]];
export function found(q) {
  const words = q.trim().toLowerCase();
  if (/^https?:\/\/|^www\.|\.\w{2,}\//.test(words)) return "In the app I would open that page and tell you if the job fits. Here nothing leaves this page.";
  const hits = everything().filter(([name]) => name.toLowerCase().includes(words)).slice(0, 7);
  return hits.length ? hits : "Nothing here has that name.";
}
function palette(S) {
  const hits = found(S.q);
  return `<div class="live-veil" data-k="veil" data-do="goto"></div><section class="live-goto" data-m="goto" data-come="translateY(-12px)" role="dialog" aria-label="Go to"><label>${icon("search")}<span class="sr">Go to, or paste anything</span><input type="text" id="live-q" placeholder="Go to, or paste anything" autocomplete="off" spellcheck="false" data-type="q"></label>${typeof hits === "string" ? `<p>${hits}</p>` : `<ul data-list>${hits.map(([name, act]) => `<li><button type="button" data-do="${act}">${name}</button></li>`).join("")}</ul>`}</section>`;
}

const STOPS = ["Morning", "Jobs", "CV", "Form", "Reply", "Practice", "Call", "Offers"];

/** Everything inside `#live-show`. @param {State} S */
export function show(S) {
  const [title, sub] = titles[S.view](S), say = says[S.view](S), done = S.signed && S.view === "offers" ? " inert" : ""; // the end covers the whole app
  return `<div class="live-say"><p aria-live="polite" aria-atomic="true"><span data-m="${esc(say)}">${say}</span>${S.m === 1 && S.view === "today" ? ' <span class="live-try" data-m="try">Go on, press something.</span>' : ""}</p>${later(S)}</div>
<div class="live-stage${S.view === "form" ? " live-half" : ""}">
  ${their(S)}
  <div class="live-win${S.away || S.shut ? " live-gone" : ""}" data-m="win" role="group" aria-label="Callback, with a made-up search" tabindex="-1">
    <i class="live-glass" data-m="glass" data-s></i>
    <div class="live-app${done && " live-done"}">
      <div class="live-lights"><button type="button" data-do="shut" aria-label="Close the window"></button><button type="button" data-do="away" aria-label="Put the window away"></button><button type="button" data-do="full" aria-label="As large as the screen"></button></div>
      <header class="live-bar"${done}><p><b>${title}</b>${sub ? `<span>${sub}</span>` : ""}</p>${button(`${icon("phone")}<span>A Recruiter Is Calling</span>`, "call", "live-cap")}${button(`${icon("search")}<span>Go to, or Paste Anything</span>`, "goto", "live-cap")}</header>
      <nav class="live-nav" aria-label="Places in Callback"${done}><i data-m="nav-ground" data-s></i><ul data-list>${PLACES.map(([id, name, sign]) => `<li data-m="nav-${id}"><button type="button" data-do="place ${id}"${placeOf(S.view) === id ? ' aria-current="page"' : ""}>${icon(sign)}<span>${name}</span></button></li>`).join("")}<li data-m="nav-more"><button type="button" data-do="goto">${icon("ellipsis")}<span>More</span></button></li></ul></nav>
      <div class="live-main"><div class="live-ghosts" data-k="ghosts" data-hold aria-hidden="true"></div>${VIEWS[S.view](S)}</div>
    </div>
    ${S.goto ? palette(S) : ""}
    <div class="live-grip" data-k="grip" data-hold role="separator" aria-orientation="vertical" aria-label="Width of the window" aria-valuenow="100" tabindex="0"></div>
  </div>
  ${outside(S)}
  ${S.away ? '<button type="button" class="live-sign" data-do="bring" data-m="sign"><img src="icon.svg" width="40" height="40" alt="">Bring Callback back</button>' : S.shut ? `<div class="live-closed" data-k="closed"><p data-m="closed">Closed. Your files stay on your computer.</p>${button("Open it again", "bring")}</div>` : ""}
  <div class="live-ghosts" data-k="ghosts" data-hold aria-hidden="true"></div>
</div>
<nav class="live-stops" aria-label="The search, step by step"><ol data-list>${STOPS.map((name, i) => `<li><button type="button" data-do="stop ${i + 1}"${S.m === i + 1 ? ' aria-current="step"' : ""}><i></i><span>${name}</span></button></li>`).join("")}</ol>${button("Start again", "again", "live-quiet")}</nav>
<p class="live-made">Tara Quill and every company here are made up, and nothing you press is sent. I look for new jobs every morning at seven, if you say yes to that.</p>`;
}

/** What happens by itself after a while. Anything the visitor does stops it. @param {State} S @returns {[number, Partial<State>] | null} */
export const next = (S) => (S.view === "cv" && S.prep < READY ? [PREP[S.prep][0], { prep: S.prep + 1 }]
  : S.view === "form" && S.form > 0 && S.form < FULL ? [S.form === 1 ? 420 : 280, { form: S.form + 1 }]
  : S.view === "reply" && S.mail === 2 ? [1900, { mail: 3 }]
  : S.view === "offers" && S.offer < WEIGHED ? [[1700, 1900, 1500][S.offer], { offer: S.offer + 1 }] : null);

const ALL = [...FIRST, ...MORE, ...Object.keys(REST)];
/** The job after this one that is still there. */
const after = (id, no) => ALL.find((other) => !no.includes(other) && ALL.indexOf(other) > ALL.indexOf(id)) ?? ALL.find((other) => !no.includes(other)) ?? "";

/** What each press does. It gives back what is new, or nothing. @type {Record<string, (S: State, arg?: string) => Partial<State> | null | undefined>} */
export const ACTS = {
  see: (S, view) => ({ view, m: view === "jobs" ? Math.max(S.m, 2) : view === "practice" ? 6 : S.m, open: false }),
  place: (S, place) => (place === "interviews" ? { view: S.mail === 4 ? "practice" : "none", m: S.mail === 4 ? Math.max(S.m, 6) : S.m } : { view: place, open: false, ...(place === "jobs" && { m: Math.max(S.m, 2) }) }),
  read: (S, id) => ({ view: "jobs", m: Math.max(S.m, 2), job: id, open: true, post: false }),
  job: (S, id) => ({ view: "jobs", m: Math.max(S.m, 2), job: id, open: true, post: false, gone: "", ...(REST[id] && { rest: "rest" }) }),
  close: () => ({ open: false }),
  post: (S) => ({ post: !S.post }),
  fold: (S, which) => ({ rest: S.rest === which ? "" : which }),
  no: (S, id) => { const no = [...S.no, id]; return { no, gone: id, job: after(id, no), post: false, rest: S.rest === "no" ? "" : S.rest }; },
  back: (S, id) => ({ no: S.no.filter((other) => other !== id), gone: "", rest: "" }),
  prepare: (S, id) => ({ ...start(), ...SCENES[2](S), m: 3, mine: id, job: id, no: S.no }),
  skip: (S) => (S.view === "cv" ? { prep: READY } : S.view === "form" ? { form: FULL } : { offer: WEIGHED }),
  line: (S, id = "") => ({ prep: READY, line: S.line === id ? "" : id }),
  way: (S, way) => (S.line && (way === "short") !== short(S, S.line) ? { short: S.short.includes(S.line) ? S.short.filter((id) => id !== S.line) : [...S.short, S.line] } : null),
  intern: () => ({ back: true }),
  form: () => ({ view: "form", m: 4, form: 0, line: "" }),
  fill: () => ({ form: 1 }),
  submit: (S) => (S.form === FULL ? { form: SENT } : S.form === 0 ? { form: 1 } : null),
  paste: () => ({ mail: 2 }),
  save: () => ({ mail: 4, view: "today" }),
  say: (S, id) => ({ said: SAID[id], own: false }),
  send: (S) => (S.said.trim() ? { told: true } : { said: SAID.a, own: false }),
  retry: () => ({ told: false, said: "", own: false }),
  call: () => ({ view: "call", ring: false }),
  keep: (S) => ({ view: "today", kept: true }),
  yes: (S, who) => ({ yes: who }),
  sign: () => ({ signed: true }),
  stop: (S, n) => { const mine = S.m < 3 ? best(S) ?? "lumen" : S.mine; return { ...start(), ...SCENES[+n - 1](S), m: +n, mine, job: mine, no: S.no.filter((id) => id !== mine) }; },
  again: () => start(),
};

/* From here on it needs a page. */

/** Make `from` say what `to` says, and keep every element that is still there. `gone` gets the ones that are not. */
function morph(from, to, gone) {
  if ("hold" in from.dataset) return;
  for (const { name } of [...from.attributes]) if (!to.hasAttribute(name) && name !== "style") from.removeAttribute(name);
  for (const { name, value } of to.attributes) if (from.getAttribute(name) !== value) from.setAttribute(name, value);
  if (from.type === "radio") from.checked = to.checked;
  if (from.dataset.type === "said") { if (from.value !== to.value) from.value = to.value; } else inside(from, to, gone);
}
function inside(from, to, gone) {
  const name = (node) => node.dataset?.k ?? node.dataset?.m;
  const old = [...from.childNodes], named = new Map(old.filter(name).map((node) => [name(node), node])), plain = old.filter((node) => !name(node));
  let at = from.firstChild;
  for (const want of [...to.childNodes]) {
    let have = name(want) ? named.get(name(want)) : plain[0]?.nodeName === want.nodeName ? plain.shift() : undefined;
    if (have?.nodeName !== want.nodeName) have = undefined;
    if (!have) { from.insertBefore(want, at); continue; }
    named.delete(name(want));
    if (have === at) at = at.nextSibling; else from.insertBefore(have, at);
    if (have.nodeType === 1) morph(have, want, gone); else if (have.data !== want.data) have.data = want.data;
  }
  for (const node of [...named.values(), ...plain]) { gone(node); node.remove(); }
}

/** @param {HTMLElement} root */
function live(root) {
  const box = /** @type {HTMLElement} */ (root.querySelector("#live-show")), $ = (what) => /** @type {HTMLElement} */ (box.querySelector(what));
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const css = getComputedStyle(root), said = (name) => css.getPropertyValue(name).trim();
  const spring = [said("--spring"), said("--live-spring")].find((curve) => curve && CSS.supports("transition-timing-function", curve)) ?? "cubic-bezier(0.2, 0.9, 0.3, 1)";
  const QUICK = parseFloat(said("--quick")) || 160, TRAVEL = parseFloat(said("--travel")) || 420;

  /** @type {State} */ let S = start();
  /** @type {State[]} */ let past = [];
  let timer = 0;
  /** @type {Map<Element, Animation>} */ const moving = new Map();
  /** @type {Animation[]} */ let washes = [];

  /** Change the page, then let everything travel from where it was to where it is. First all is read, then all is moved: one layout for each press. */
  function flip(change) {
    const parts = () => /** @type {NodeListOf<HTMLElement>} */ (box.querySelectorAll("[data-m], [data-g]")), key = (el) => el.dataset.m ?? el.dataset.g, was = new Map();
    for (const el of parts()) {
      const { x, y, width, height } = el.getBoundingClientRect(), look = getComputedStyle(el);
      if (width) was.set(key(el), { x, y, width, height, o: moving.has(el) ? +look.opacity : 1, size: parseFloat(look.fontSize), letters: { fontSize: look.fontSize, lineHeight: look.lineHeight, letterSpacing: look.letterSpacing } });
    }
    for (const run of [...moving.values(), ...washes]) run.cancel();
    moving.clear();
    washes = [];
    const ghosts = [];
    const gone = (node) => {
      if (still.matches || node.nodeType !== 1) return;
      const from = was.get(key(node));
      if (from) ghosts.push([node.cloneNode(true), from, node.dataset, node.closest(".live-main") ? 0 : 1]);
      else if (!key(node)) [...node.children].forEach(gone);
    };
    change(gone);
    if (still.matches) return;

    const now = new Map(), here = new Map();
    for (const el of parts()) { const r = el.getBoundingClientRect(); if (r.width) { now.set(el, [r, was.has(el.dataset.m) ? parseFloat(getComputedStyle(el).fontSize) : 0]); here.set(key(el), r); } }
    const layers = [...box.querySelectorAll(".live-ghosts")].map((layer) => [layer, layer.getBoundingClientRect()]);
    const by = new Map(), fresh = new Set();
    const run = (el, frames, delay = 0) => {
      const play = el.animate(frames, { duration: TRAVEL, easing: spring, fill: "backwards", delay });
      moving.set(el, play);
      play.onfinish = () => { if (moving.get(el) === play) moving.delete(el); };
    };
    for (const [el, [r, fontSize]] of now) {
      if (!el.dataset.m) continue;
      const over = el.parentElement.closest("[data-m]"), [ox, oy] = by.get(over) ?? [0, 0];
      const from = was.get(el.dataset.m) ?? was.get(el.dataset.from);
      if (!from) {
        fresh.add(el);
        const { come } = el.dataset;
        if (!fresh.has(over)) run(el, [{ opacity: come ? 1 : 0, transform: come ?? "translateY(8px)" }, { opacity: 1, transform: "none" }], come ? 0 : 24 + Math.min(moving.size * 8, 80));
        continue;
      }
      const x = from.x - r.x, y = from.y - r.y, ground = "s" in el.dataset;
      by.set(el, [x, y]);
      const letters = ground || !fontSize ? 1 : from.size / fontSize, w = ground ? from.width / r.width : letters, h = ground ? from.height / r.height : letters;
      if (Math.abs(x - ox) + Math.abs(y - oy) < 0.5 && Math.abs(w - 1) + Math.abs(h - 1) < 0.002 && from.o > 0.99) continue;
      run(el, [{ opacity: from.o, transform: `translate(${x - ox}px, ${y - oy}px) scale(${w}, ${h})` }, { opacity: 1, transform: "none" }]);
    }

    // What is gone stays for a moment as a picture of itself, or flies to where it went.
    // When the window itself changed its width, the picture stays outside of it, or it would rearrange itself too.
    const grew = Math.abs((was.get("glass")?.width ?? 0) - (here.get("glass")?.width ?? 0)) > 1;
    for (const [ghost, from, { m, to }, outer] of ghosts) {
      const [layer, corner] = layers[grew || to ? 1 : outer], aim = here.get(to);
      if (here.has(m)) continue;
      for (const el of ghost.querySelectorAll("[data-m]")) if (here.has(el.dataset.m)) el.style.visibility = "hidden";
      for (const el of [ghost, ...ghost.querySelectorAll("*")]) for (const name of ["data-m", "data-g", "data-k", "data-do", "data-next", "id", "name", "for"]) el.removeAttribute(name);
      ghost.inert = true;
      if (to) ghost.classList.add("live-fly");
      Object.assign(ghost.style, from.letters, { position: "absolute", margin: 0, left: `${from.x - corner.x}px`, top: `${from.y - corner.y}px`, width: `${Math.ceil(from.width) + 1}px`, height: `${from.height}px`, right: "auto", bottom: "auto", translate: "none", maxWidth: "none" });
      layer.append(ghost);
      const leave = ghost.animate([{ opacity: from.o, transform: "none" }, ...(aim ? [{ opacity: 1, offset: 0.4 }] : []), { opacity: 0, transform: aim ? `translate(${aim.x - from.x}px, ${aim.y - from.y}px) scale(0.96)` : "none" }], { duration: aim ? TRAVEL : QUICK, easing: aim ? spring : "cubic-bezier(0, 0, 0.2, 1)", fill: "forwards" });
      leave.onfinish = leave.oncancel = () => ghost.remove();
    }
  }

  const small = () => getComputedStyle($(".live-app")).getPropertyValue("--live-small") === "1";
  function draw() {
    S = { ...S, small: small() };
    const held = document.activeElement, mine = box.contains(held), page = document.createElement("template");
    page.innerHTML = show(S);
    flip((gone) => {
      inside(box, page.content, gone);
      // Whoever holds something that is gone goes on at the heading of what came instead.
      if (S.goto && !box.querySelector(".live-goto").contains(document.activeElement)) $("#live-q").focus({ preventScroll: true });
      else if (mine && !(box.contains(document.activeElement) && document.activeElement.checkVisibility({ visibilityProperty: true }))) ($(".live-sign, .live-closed button, .live-say .live-go") ?? [...box.querySelectorAll(".live-main > .live-view h3[tabindex]")].findLast((title) => title.checkVisibility()) ?? $(".live-win")).focus({ preventScroll: true });
    });
    // One after the other: the lines I check, and the words I look for.
    if (!still.matches) washes = [...box.querySelectorAll(S.view === "cv" && S.prep === READY - 1 ? ".live-sheet li > button" : S.mail === 2 ? ".live-box mark" : "live-none")].map((el, i) => el.animate([{ opacity: 0 }, { opacity: 1, offset: 0.25 }, { opacity: 1, offset: 0.7 }, { opacity: S.mail === 2 ? 1 : 0 }], { pseudoElement: "::before", duration: 700, delay: 250 + i * (S.mail === 2 ? 260 : 90), fill: S.mail === 2 ? "forwards" : "none" }));
    clearTimeout(timer);
    const then = next(S);
    if (then) timer = window.setTimeout(() => step(then[1]), then[0]);
    wait();
  }
  function step(patch) {
    S = { ...S, ...patch };
    if (still.matches) for (let then; (then = next(S)); ) S = { ...S, ...then[1] };
    draw();
  }
  /** Something the visitor did, so it can be taken back. */
  function press(patch) {
    if (!patch) return;
    going?.cancel(); // they changed their mind while it was closing
    if (patch.view && $(".live-stage").classList.contains("live-half") !== (patch.view === "form")) size("");
    past = [...past.slice(-40), S];
    step({ goto: false, q: "", away: false, shut: false, ...patch });
  }

  /* The window as a window. */

  const win = () => $(".live-win"), stage = () => $(".live-stage");
  const put = { away: { transform: "translateY(47%) scale(0.05)", opacity: 0 }, shut: { transform: "scale(0.96)", opacity: 0 } };
  const shrink = (how, back) => win().animate([{ transform: "none", opacity: 1, transformOrigin: "50% 50%" }, { opacity: 1, offset: 0.7 }, { ...put[how], transformOrigin: "50% 50%" }], { duration: still.matches ? 0 : TRAVEL, easing: "cubic-bezier(0.5, 0, 0.2, 1)", direction: back ? "reverse" : "normal" });
  /** @type {Animation | undefined} */ let going;
  /** Who had the keyboard before "Go to" opened. @type {Element | null} */ let before = null;
  const WINDOW = {
    away: () => { going?.cancel(); going = shrink("away"); going.onfinish = () => step({ away: true }); },
    shut: () => { going?.cancel(); going = shrink("shut"); going.onfinish = () => { size(""); home(true); step({ shut: true }); }; },
    bring: () => { const how = S.away ? "away" : "shut"; step({ away: false, shut: false }); shrink(how, true); win().focus({ preventScroll: true }); },
    goto: () => { if (!S.goto) before = document.activeElement; step({ goto: !S.goto, q: "" }); if (!S.goto) (before?.isConnected && box.contains(before) ? before : win()).focus({ preventScroll: true }); },
    undo: () => { const was = past.pop(); if (was) { S = was; step({ goto: false, away: false, shut: false }); } },
    full: () => {
      const on = !box.classList.contains("live-full");
      if (on) root.style.minHeight = `${root.offsetHeight}px`; // the page behind keeps its place
      home(true);
      flip(() => {
        win().style.width = "";
        box.classList.toggle("live-full", on);
        if (!box.showPopover) return;
        if (on) { box.popover = "manual"; box.showPopover(); } else { box.hidePopover(); box.removeAttribute("popover"); }
      });
      if (!on) root.style.minHeight = "";
      win().focus({ preventScroll: true });
    },
    leave: () => { if (box.classList.contains("live-full")) WINDOW.full(); },
  };

  /** How wide they pulled it, in pixels. Nothing means as wide as there is room. When the app inside changes its form, its parts travel. */
  function size(px) {
    const el = win(), was = el.style.width, form = () => getComputedStyle($(".live-app")).getPropertyValue("--live-form"), before = form();
    if (was === px) return;
    el.style.width = px;
    if (form() === before) return;
    el.style.width = was;
    flip(() => { el.style.width = px; });
  }
  const pulled = (x) => { const room = stage().clientWidth; size(x > room - 16 ? "" : `${Math.max(Math.min(320, room), x)}px`); $(".live-grip").setAttribute("aria-valuenow", String(Math.round((100 * win().offsetWidth) / room))); };

  /** The window hangs on the pointer by a spring, and goes home on a softer one. */
  const place = { x: 0, y: 0 }, speed = { x: 0, y: 0 }, goal = { x: 0, y: 0 };
  let frame = 0, last = 0, pull = 30;
  function swing(time) {
    const dt = Math.min(time - last, 32) / 1000;
    last = time;
    for (const axis of ["x", "y"]) { speed[axis] += ((goal[axis] - place[axis]) * pull * pull - speed[axis] * 1.64 * pull) * dt; place[axis] += speed[axis] * dt; }
    const near = ["x", "y"].every((axis) => Math.abs(goal[axis] - place[axis]) < 0.2 && Math.abs(speed[axis]) < 4);
    if (near) Object.assign(place, goal);
    win().style.translate = place.x || place.y ? `${place.x}px ${place.y}px` : "";
    frame = near ? 0 : requestAnimationFrame(swing);
  }
  function to(x, y, how) {
    Object.assign(goal, { x, y });
    pull = how;
    if (still.matches) { Object.assign(place, goal); win().style.translate = x || y ? `${x}px ${y}px` : ""; } else if (!frame) { last = performance.now(); frame = requestAnimationFrame(swing); }
  }
  function home(now = false) {
    if (now) { cancelAnimationFrame(frame); frame = 0; for (const it of [place, speed, goal]) Object.assign(it, { x: 0, y: 0 }); win().style.translate = ""; } else to(0, 0, 16);
  }
  /** Follow the pointer until it lets go. A finger never comes here: it scrolls the page. */
  function follow(event, move, end = () => {}) {
    const over = new AbortController(), { signal } = over, el = event.target;
    el.setPointerCapture(event.pointerId);
    el.addEventListener("pointermove", move, { signal });
    for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) el.addEventListener(name, () => { over.abort(); end(); }, { signal });
    event.preventDefault();
    win().focus({ preventScroll: true });
  }
  box.addEventListener("pointerdown", (event) => {
    wait();
    if (event.pointerType === "touch" || event.button || box.classList.contains("live-full")) return;
    const el = /** @type {HTMLElement} */ (event.target);
    if (el.closest(".live-grip")) { const off = win().offsetWidth - event.clientX; follow(event, (at) => pulled(at.clientX + off)); }
    else if (el.closest(".live-bar") && !el.closest("button")) {
      const off = { x: goal.x - event.clientX, y: goal.y - event.clientY };
      follow(event, (at) => to(at.clientX + off.x, at.clientY + off.y, 30), () => { const room = stage().clientWidth; if (Math.abs(goal.x) > room * 0.3 || goal.y < -96 || goal.y > 240) home(); });
    }
  });
  box.addEventListener("dblclick", (event) => { if (event.target.closest(".live-bar") && !event.target.closest("button")) { home(); size(""); } });

  /* What they press, type and hold. */

  const act = (words) => { const [name, arg] = words.split(" "); if (WINDOW[name]) WINDOW[name](); else press(ACTS[name]?.(S, arg)); };
  box.addEventListener("click", (event) => {
    const el = event.target.closest?.("[data-do]");
    if (!el || el.type === "radio" || (el.href && (event.metaKey || event.ctrlKey || event.shiftKey))) return;
    if (el.href && el.dataset.do !== "leave") event.preventDefault();
    if (still.matches) return act(el.dataset.do);
    // On a slow phone the change itself takes longer than an answer may. So the next picture answers, and the one after it shows what is new.
    const words = el.dataset.do;
    el.classList.add("live-held");
    requestAnimationFrame(() => setTimeout(() => { el.classList.remove("live-held"); act(words); }));
  });
  box.addEventListener("change", ({ target }) => { if (target.type === "radio" && target.dataset.do) act(target.dataset.do); });
  box.addEventListener("input", ({ target }) => {
    if (target.dataset.type === "said") { S = { ...S, said: target.value, own: true }; wait(); }
    if (target.dataset.type === "q") step({ q: target.value });
  });
  box.addEventListener("keydown", (event) => {
    wait();
    const el = /** @type {HTMLElement} */ (event.target), key = event.key.toLowerCase(), command = event.metaKey || event.ctrlKey, typing = el.matches("textarea, input:not([type=radio])");
    if (event.repeat && key === "enter" && !typing) return event.preventDefault(); // a key held down is one press
    if (!el.closest(".live-win")) return;
    const items = (list) => [...list.querySelectorAll("a, button")].filter((item) => item.getClientRects().length);
    const take = (what) => { event.preventDefault(); what(); };
    if (command && key === "k") take(WINDOW.goto);
    else if (command && key === "z" && !event.shiftKey && !typing) take(WINDOW.undo);
    else if (key === "escape") {
      if (S.goto) take(WINDOW.goto); else if (S.line) take(() => press({ line: "" })); else if (box.classList.contains("live-full")) take(WINDOW.full); else if (S.open) take(() => press({ open: false }));
    } else if (el.matches(".live-grip") && (key === "arrowleft" || key === "arrowright")) take(() => pulled(win().offsetWidth + (key === "arrowleft" ? -64 : 64)));
    else if (S.goto && typing && key === "enter") take(() => /** @type {HTMLElement} */ ($(".live-goto li button"))?.click());
    else if (S.goto && typing && key === "arrowdown") take(() => /** @type {HTMLElement} */ ($(".live-goto li button"))?.focus());
    else if ((key === "arrowdown" || key === "arrowup") && !typing && el.closest("[data-list]")) take(() => {
      const all = items(el.closest(".live-sheet") ?? el.closest("[data-list]")), there = all.indexOf(el) + (key === "arrowdown" ? 1 : -1);
      if (there < 0 && S.goto) $("#live-q").focus(); else all[there]?.focus();
    });
  });

  /* When nothing happens for a while, the next thing to press breathes once, and never again in this moment. */

  let idle = 0;
  const breathed = new Set();
  function wait() {
    clearTimeout(idle);
    if (!breathed.has(S.m) && !still.matches) idle = window.setTimeout(() => {
      const el = $("[data-next], .live-go"), at = el?.getBoundingClientRect();
      if (!at?.width || at.top < 0 || at.bottom > innerHeight) return;
      breathed.add(S.m);
      el.animate([{ scale: 1 }, { scale: 1.06 }, { scale: 1 }], { duration: 1200, easing: "ease-in-out" });
    }, breathed.size ? 7000 : 2000);
  }
  // Each part of the window that comes into view starts the wait again, so the first breath waits until they are really here.
  new IntersectionObserver(wait, { threshold: [0, 0.2, 0.4, 0.6, 0.8, 1] }).observe(box);

  for (const weight of [400, 600]) document.fonts.load(`${weight} 1em Barlow`); // the letters of the CV are here before the CV is
  draw();
  new ResizeObserver(() => { if (small() !== S.small) draw(); }).observe(win());
  return { get state() { return S; }, press, act };
}

if (typeof document !== "undefined") for (const root of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll(".live"))) live(root);
