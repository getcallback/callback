/**
 * Which part of their CV answers which field, where a form asks for past jobs and schools one by one.
 * The labels are short and mean other things elsewhere ("Location", "Start date"), so each is read by the fields around it.
 */

/** @typedef {{ year: number, month: number | null } | null} Moment */
/** @typedef {{ dates: string, from: Moment, to: Moment, now: boolean, left?: boolean }} Span `left`: they told me that they left, and the CV does not say when */
/** @typedef {{ jobs: (Span & { title: string, company: string, place: string, did: string[] })[], schools: (Span & { school: string, degree: string, subject: string, result: string })[], languages: { name: string, level: string }[], skills: string }} Past what agent/form.mjs reads from the CV of this job */
/** @typedef {{ jobs: number, schools: number }} Used how many of each the form has by now */

import { addressPart } from "./address.mjs";

/** What a form writes behind a question to say whether it needs an answer. */
const NEEDED = /\((?:optional|required|freiwillig|pflichtfeld|erforderlich|facultatif|obligatoire|opcional|obligatori[oa]|obrigatóri[oa]|optioneel|verplicht|facoltativo)\)/g;
export const questionKey = (text) => String(text ?? "").normalize("NFC").toLowerCase().replace(NEEDED, " ").replace(/[^\p{L}\p{N}+#]+/gu, " ").trim();
export const monthName = (month) => new Date(Date.UTC(2000, month - 1)).toLocaleDateString("en", { month: "long", timeZone: "UTC" });
export const twoDigits = (month) => String(month).padStart(2, "0");

const FROM = /^(?:start(?:ed|ing)?|from)(?: date)?(?: (?:month|year|mm yyyy))?$|^(?:month|year|date) (?:started|from)$|^(?:date of joining|joining date|start of course)$/;
const TO = /^(?:end(?:ed)?|to|until|left)(?: date)?(?: (?:month|year|mm yyyy))?$|^(?:month|year|date) (?:ended|left|to)$|^(?:date of (?:relieving|leaving)|relieving date|end of course)$/;
const PARTS = {
  jobs: {
    title: /^(?:job|position|role)(?: title)?$|^(?:title|designation)$/,
    company: /^(?:company|employer|organi[sz]ation)(?: name)?$/,
    place: /^(?:job |work |office )?(?:location|city)$/,
    from: FROM, to: TO,
    now: /^(?:i )?(?:currently|still) (?:i )?work(?:ing)?(?: (?:here|there|in this role))?$|^(?:this is )?(?:my )?current (?:job|position|role)$/,
    did: /^(?:(?:job|role|work) )?(?:description|responsibilities|duties)$|^(?:description|duties) (?:and|of) (?:your )?(?:responsibilities|duties|role)$|^what (?:did you do|you did)(?: there)?$/,
  },
  schools: {
    school: /^(?:school|college|university|institution|institute)(?: (?:or )?(?:university|college|institution))?(?: name)?$/,
    degree: /^(?:degree|qualification)(?: (?:type|name|obtained|earned))?$|^course$/,
    subject: /^(?:field of study|major|discipline|subject|area of study|course of study|(?:branch )?speciali[sz]ation|branch)$/,
    result: /^(?:c?gpa|grade|overall result)(?: gpa)?$/,
    from: FROM, to: new RegExp(`${TO.source}|^(?:expected )?graduation(?: (?:date|year|month))?$|^(?:year|date) of (?:graduation|passing|completion)$`),
  },
};
const STARTS = { jobs: ["title", "company"], schools: ["school", "degree"] };
const partOf = (kind, key) => Object.keys(PARTS[kind]).find((part) => PARTS[kind][part].test(key));

/** Between the fields of one job or school these ask where that was. At the end of the last one they ask where the person lives, unless an earlier one had the same field. */
const WHERE = /^(?:location|city|country)(?: (?:city|country|city country|and country))?$/;

/** The jobs and schools that the form asks for, each with its fields. Without dates or a description, "Company" and "Title" can be about somebody else, such as a referee. */
function blocksOf(fields) {
  const blocks = [];
  let block = null;
  const between = (one) => one?.fields.push(...one.where.splice(0));
  for (const field of fields) {
    const key = questionKey(field.label);
    let part = block && partOf(block.kind, key);
    const dated = block?.fields.some((one) => one.part === "from" || one.part === "to");
    if (part && block.fields.some((one) => one.key === key)) part = null;
    else if (block && (WHERE.test(key) || addressPart(key)) && (dated || !part)) { block.where.push({ field, key, part: part ?? "where" }); continue; }
    if (!part) {
      const kind = Object.keys(STARTS).find((one) => STARTS[one].includes(partOf(one, key)));
      if (kind) { between(block); blocks.push(block = { kind, fields: [], where: [] }); }
      else if (dated) block = null;
      if (!kind) continue;
      part = partOf(kind, key);
    } else between(block);
    block.fields.push({ field, key, part });
  }
  // "EducationDetails[0].location" says itself that it is of the school that "EducationDetails[0].degree" is of.
  const row = ({ field }) => field.nativeName?.match(/^.+\[\d+\]/)?.[0];
  for (const one of blocks) one.fields.push(...one.where.filter((last) => (row(last) && row(last) === row(one.fields[0])) || blocks.some((other) => other !== one && other.kind === one.kind && other.fields.some((field) => field.key === last.key))));
  // "Position" and "Start date" alone are the job they apply for, and when they could start.
  return blocks.filter(({ kind, fields: own }) => (kind === "schools" || own.some(({ part }) => ["company", "to", "now", "did"].includes(part))) && own.some(({ part }) => (kind === "jobs" ? ["from", "to", "now", "did"] : ["subject", "from", "to", "result"]).includes(part)) || (kind === "schools" && own.length > 1));
}

/** A day of theirs as this field takes it. Without a value, `note` says what the CV has. */
function day({ type, options = [], whole_day: wants }, key, at) {
  if (!at) return {};
  const whole = at.month ? `${monthName(at.month)} ${at.year}` : String(at.year);
  if (/\byear\b|^graduation$/.test(key)) return { value: String(at.year) };
  if (/\bmonth\b/.test(key)) {
    if (!at.month) return { note: `Your CV gives only the year, ${at.year}.` };
    const [name, short] = [monthName(at.month).toLowerCase(), monthName(at.month).slice(0, 3).toLowerCase()];
    const listed = options.find((option) => { const said = option.toLowerCase(); return said.includes(name) || said === short || Number(said) === at.month; });
    return options.length ? { value: listed, note: `Your CV says ${whole}.` } : { value: type === "select" ? monthName(at.month) : type === "number" ? String(at.month) : twoDigits(at.month) };
  }
  if (type === "date" || wants) return { note: `Your CV says ${whole}, and the form wants a day too.` };
  return { value: /\bmm yyyy$/.test(key) && at.month ? `${twoDigits(at.month)}/${at.year}` : whole };
}

/** What they did there: all of it, or as many whole lines as the field takes. */
function lines({ type, maxLength = Infinity }, did) {
  const all = type === "textarea" ? did : [did.map((line) => line.replace(/^- /, "")).join(". ")];
  let text = "";
  for (const line of all) {
    const more = text ? `${text}\n${line}` : line;
    if (more.length > maxLength) break;
    text = more;
  }
  return text ? { value: text } : did.length ? { note: `${maxLength} characters here, and your CV says more.` } : {};
}

const NOW = /^(?:your )?(?:(?:current|present|most recent|latest)(?: (?:(?:or|and) )?(?:most recent|last|previous))?|last (?:(?:or|and) )?(?:current|present)) (?:(company|employer|organi[sz]ation)(?: name)?|(?:job |role )?(?:title|role|position|designation))$/;
/** "Where have you most recently worked?" wants a name. "Where have you worked?" wants all of them. */
const WORKS_AT = /^(?:where|(?:what|which) (?:company|employer|organi[sz]ation)) (?:(?:do|are) you (?:(?:currently|now) )?(?:work|working|employed)|(?:did|have) you (?:last|most recently) work(?:ed)?)(?: (?:at|for|by|with))?(?: (?:currently|now))?$/;
/** The company or the title that a question about their present or last job wants. Null: it asks something else, or I do not know. @param {string} label @param {Past["jobs"]} jobs newest first */
export function jobAsked(label, jobs) {
  const key = questionKey(label);
  const [asked, company] = key.match(NOW) ?? [];
  const at = WORKS_AT.test(key);
  const job = (asked || at) && (jobs.find((one) => one.now) ?? (/recent|latest|last|previous/.test(key) ? jobs[0] : null));
  return (job && (company || at ? job.company : job.title)) || null;
}

const HIGHEST = /^(?:what (?:is|s) )?(?:your |the )?highest (?:(?:level|degree) of )?(?:(?:educational?|academic) )?(?:qualification|degree|education)(?: (?:level|held|obtained|earned|attained|completed|achieved)| you (?:have |ve )?(?:held|obtained|earned|attained|completed|achieved))?$|^level of education$/;
/** In a survey about who they are, "Decline to self-identify" stands beside the degrees, and that is theirs to answer. */
const SURVEY = /\b(?:decline|(?:prefer|rather|choose) not|self[- ]?identify)\b/i;
const LEVELS = [/\b(?:ph\.? ?d|doctor)/i, /\b(?:master|m\.? ?(?:tech|sc|eng|ed|e|com|ca|ba|a|s)\b)/i, /\b(?:bachelor|b\.? ?(?:tech|sc|eng|ed|e|com|ca|ba|a|s)\b)/i];
/** A school exam from before any degree, as in "HSC", "Class XII" and "10th Standard". Most CVs from India name them beside the degree. */
const SCHOOL_EXAM = /^(?:(?:cbse|icse|isc)\W+(?=\S))?(?:(?:h\.?s|s\.?s|s\.?s\.?l|aiss|ais|ics|is)\.?[ce]{1,2}\.?|p\.?u\.?c\.?|pre[- ]university|plus two|(?:(?:class|std\.?|standard|grade) )?(?:xii(?:th)?|x(?:th)?|12(?:th)?|10(?:th)?)(?: (?:class|std\.?|standard|grade|board))?|(?:higher |senior |upper )?secondary(?: (?:school|education|certificate|examination))*|intermediate|matric(?:ulation)?|high school(?: diploma)?)(?=$|\W)(?![- ]*(?:day|week|month|year)s?\b)/i;
/** "HSC (M.S. Board)" is a school exam of Maharashtra, and no Master of Science. */
const levelOf = (text) => LEVELS.findIndex((level) => level.test(text.replace(/\bm\.? ?s\.? board\b/i, "")));
/** The school of their highest degree, among those they finished. Null when a degree is of a kind I cannot place beside another. @param {Past["schools"]} schools */
function highest(schools, today = new Date()) {
  const ended = schools.filter(({ degree, now, to }) => degree && !now && !(to && new Date(to.year, (to.month ?? 1) - 1) > today));
  const degrees = ended.filter(({ degree }) => levelOf(degree) >= 0 || !SCHOOL_EXAM.test(degree));
  const held = degrees.some(({ degree }) => levelOf(degree) >= 0) ? degrees : ended; // a course beside a school exam is no degree
  return held.length < 2 ? held[0] : held.some(({ degree }) => levelOf(degree) < 0) ? null : held.sort((a, b) => levelOf(a.degree) - levelOf(b.degree))[0];
}

/**
 * @param {{ id: string, label: string, type: string, options?: string[], maxLength?: number, nativeName?: string, whole_day?: boolean }[]} fields @param {Past | null} past @param {Used} [used] what earlier pages of the form have
 * @returns {{ answers: Map<string, { value?: string, note?: string, blank?: boolean }>, used: Used }} `blank`: it is right to leave it empty
 */
export function pastAnswers(fields, past, used = { jobs: 0, schools: 0 }) {
  const answers = new Map();
  const after = { ...used };
  if (!past) return { answers, used: after };
  const top = highest(past.schools);
  for (const field of fields) {
    const key = questionKey(field.label);
    const job = jobAsked(field.label, past.jobs);
    if (job && field.type !== "checkbox") answers.set(field.id, { value: job });
    if (top && HIGHEST.test(key) && !field.options?.some((option) => SURVEY.test(option))) {
      const same = (field.options ?? []).filter((option) => levelOf(option) >= 0 && levelOf(option) === levelOf(top.degree));
      answers.set(field.id, { value: same.length === 1 ? same[0] : top.degree });
    } else if (top && PARTS.schools.school.test(key) && fields.some(({ label }) => HIGHEST.test(questionKey(label)))) answers.set(field.id, { value: top.school });
    if (/^(?:your |key |technical )?skills$/.test(key) && past.skills) answers.set(field.id, { value: past.skills });
  }
  for (const { kind, fields: own } of blocksOf(fields)) {
    const [one, all] = [past[kind][after[kind]++], past[kind].length];
    const what = kind === "jobs" ? "job" : "school";
    for (const { field, key, part } of own) {
      answers.set(field.id, !one ? { note: `Your CV has ${all ? `${all} ${what}${all === 1 ? "" : "s"}` : `no ${what}`}, and this asks for one more.` }
        : part === "where" ? { note: one.place ? `Your CV says “${one.place}”.` : `Your CV does not say where this ${what} is.` }
        : part === "now" ? { value: one.now ? "Yes" : "No" }
        : part === "to" && one.now ? { blank: true, note: kind === "jobs" ? "You work there now, so this stays empty." : "You are still there, so this stays empty." }
        : part === "to" && one.left ? { note: "You told me that you left, and your CV does not say when." }
        : part === "from" || part === "to" ? (one.from || one.to ? day(field, key, one[part]) : { note: one.dates ? `Your CV says “${one.dates}”.` : undefined })
        : part === "did" ? lines(field, one.did) : { value: one[part] });
    }
  }
  return { answers, used: after };
}
