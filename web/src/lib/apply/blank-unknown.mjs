/**
 * Drops drafted answers the profile does not state. The planner is told to leave those blank and still returns a guess, so this
 * runs on the draft and again on the fill body. A value stays only when the profile states it or the person edited the field.
 * A question addressed to an AI has no answer in a profile, so there only an edit counts.
 */
import fs from "node:fs";
import { readPay } from "../money.mjs";
import { loadYaml } from "../core/yaml-document.mjs";
import { getProfilePath } from "../core/profile-path.mjs";
import { isAboutAiHere, isAiDirectedField } from "./ai-directed-field.mjs";
import { asksPresentPay } from "./sensitive-questions.mjs";
import { othersIn } from "./told-once.mjs";

/**
 * @param {string} root
 * @returns {Record<string, unknown>}
 */
export function readApplyProfile(root) {
  const file = getProfilePath(root);
  try {
    const doc = loadYaml(fs.readFileSync(file, "utf8"));
    return doc && typeof doc === "object" ? /** @type {Record<string, unknown>} */ (doc) : {};
  } catch (err) {
    // A missing profile states nothing. A broken one must not look the same, or every answer is blanked with no reason.
    if (/** @type {NodeJS.ErrnoException} */ (err)?.code === "ENOENT") return {};
    const message = err instanceof Error ? err.message : "could not read the profile";
    throw new Error(`${file}: ${message}`);
  }
}

/** The ways a form asks how long they have worked, or whether it was so many years. */
const ASKS_YEARS = [
  /\bhow many (?:[\w-]+ ){0,3}?(?:years?|yrs?)\b|\bnumber of (?:[\w-]+ ){0,2}?(?:years?|yrs?)\b|\bhow long have you\b|\byoe\b/,
  /\b(?:years?|yrs?)\b['’]?(?: [\p{L}\d&/+#.-]+){0,5}? (?:experience|exp)\b/u,
  /\b(?:experience|exp)\b[^.?!]{0,40}?(?:\bin |[(\-–:,/] ?)(?:in |no\.? of |number of |total )?(?:years?|yrs?)\b/,
  /^\W*(?:years|yrs) (?:of|in|with|using|as|on|at|working)\b/,
  /(?<!\b(?:last|past|previous|next|for|in|within|every) )\b\d+ ?\+? ?(?:or more |plus )?(?:years?|yrs?) (?:of (?!age\b)|in |with |using |as |\w+ing )/,
  /\bhave you\b.*\bfor (?:[a-z]+ ){0,3}\d+ ?\+? ?(?:years?|yrs?)\b/,
];
/** "Total experience", with no word about years. */
const TOTAL = /^\W*(?:total|overall)(?: (?:work|professional))? (?:experience|exp)\W*$/i;
const LIVED = /\b(?:liv(?:e|ed|ing)|resid\w*|address)\b/;
/** The words that ask for all their years. Any other word, such as "Kubernetes" or "relevant", asks about a part of them, and there all their years are a false number. */
const ALL_YEARS = "how many much long number no of total overall altogether combined all in years year yrs yr yoe experience exp work working worked been professional professionally what s is are your the a do you have had so far to date currently please enter state provide specify mention indicate select choose required optional numbers digits";
/** The words that ask whether they would move, and nothing else: no help with it, no cost, no "unwilling", no day. */
const MOVE_WORDS = "are is am i m would will can could do you be your willing open able happy ok okay prepared ready comfortable consider considering to for with within in a the this our role position job relocate relocating relocation relocated and or currently based located live living yes no please select interested flexible willingness opportunity work location office";
const WOULD_THEY_MOVE = /\b(?:willing|open|able|happy|ok|okay|prepared|ready|comfortable|consider|considering|interested|flexible|willingness)\b|\b(?:can|could|will|would) you (?:be )?relocat|^\W*relocat(?:e|ion)\W*$/i;
const asksYears = (q, options) => TOTAL.test(q) || (ASKS_YEARS.some((way) => way.test(q)) && !LIVED.test(q)) || (/\b(?:experience|exp)\b/.test(q) && options.some((option) => /\d.*\b(?:years?|yrs?)\b/i.test(option)));

/**
 * @param {{ type?: string, label?: string, options?: string[] } | null | undefined} field
 * @returns {string | null}
 */
export function classifyApplyQuestion(field) {
  if (!field || field.type === "file") return null;
  const q = String(field.label || "").toLowerCase().replace(/\s+/g, " ").trim();
  if (!q) return null;
  if (/gender|\brac(?:e|ial)\b|ethnic|veteran|disability|self-identif|pronouns?\b|hispanic|latin[oa]|sexual orientation/.test(q)) return "eeo";
  if (/felony|conviction|convicted|criminal background/.test(q)) return "legal";
  if (asksPresentPay(q)) return "salary-history";
  const visa = visaQuestionKind(q);
  if (visa) return visa;
  if (/salary|compensation|pay expectation|desired pay|\bwage\b/.test(q)) return "salary";
  if (/how did you (?:hear|find|learn|come across)|where did you (?:hear|find|learn|come across)|referral source|\bsource of (?:the )?(?:candidate|application)\b/.test(q)) return "source";
  if (asksYears(q, field.options ?? [])) return othersIn(q, ALL_YEARS).length || !/\b(?:experience|exp|yoe|work(?:ed|ing)?)\b/.test(q) ? "years-specific" : "years";
  if (/start date|earliest start|when can you start|date you can start/.test(q)) return "start-date";
  if (/relocat/.test(q)) return "relocation";
  if (/role description|responsibilit/.test(q)) return null;
  if (field.type === "textarea" || /why (do you|are you|us\b|this|join)|cover letter|additional information|tell us|essay|anything else/.test(q)) {
    return "essay";
  }
  return null;
}

function text(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function asRecord(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function mentionsPlace(label, place) {
  const token = String(place).trim().toLowerCase();
  if (!token) return false;
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:[^a-z0-9]|$)`, "i").test(label);
}

const WORK_AUTH_RE = /authori[sz]ed to work|work authori[sz]ation|right to work|eligible to work|legally (?:able|allowed|entitled|permitted|authori[sz]ed) (?:to (?:work|be employed)|in (?:the|this) (?:country|location))/;

function mentionsSponsorship(q) {
  return /sponsor/.test(q);
}

function sponsorshipDeclined(q) {
  if (!mentionsSponsorship(q)) return false;
  return /\bwithout\b[^.]{0,80}sponsor/.test(q)
    || /\b(?:do not|don't|does not)\s+(?:require|requires|required|requiring|need|needs|needed)\b[^.]{0,80}sponsor/.test(q)
    || /\bno\s+need\b[^.]{0,80}sponsor/.test(q)
    || /\bsponsor\w*\b[^.]{0,40}\bnot\s+(?:required|needed)\b/.test(q);
}

function asksIfSponsorshipRequired(q) {
  if (!mentionsSponsorship(q) || sponsorshipDeclined(q)) return false;
  return /\b(?:require|requires|required|requiring|need|needs|needed)\b[^.]{0,80}sponsor/.test(q)
    || /\bsponsor\w*\b[^.]{0,40}\b(?:required|needed)\b/.test(q);
}

/** "Can you work here without the need for a visa?" asks the opposite, and "Do you need to renew your visa?" asks about one they have. */
const TURNED = /\b(?:without|no need|no longer|never)\b|(?<!\bor )\bnot\b|n['\u2019]t\b|\b(?:renew|exten[ds]|transfer|change)/i;
/** "Do you need a visa to work in Germany?" and "Will you require a work permit?" ask the same as a question about a sponsor, without the word. */
export const asksIfVisaNeeded = (label) => !mentionsSponsorship(String(label).toLowerCase()) && !TURNED.test(label) && /\b(?:need|require)\b[^.?]{0,25}\b(?:visa|(?:work|residence) permit)\b/i.test(label);

function visaQuestionKind(q) {
  if (sponsorshipDeclined(q)) return "work-authorization";
  if (asksIfSponsorshipRequired(q)) return "sponsorship";
  if (WORK_AUTH_RE.test(q)) {
    if (mentionsSponsorship(q)) return "auth-unresolved";
    return "work-authorization";
  }
  if (mentionsSponsorship(q) || asksIfVisaNeeded(q)) return "sponsorship";
  return null;
}

function workAuthAffirms(label) {
  if (/\bnot authori[sz]ed\b/.test(label)) return false;
  if (/\b(?:require|need)s?\b[^.]{0,40}\b(?:work )?authori[sz]ation\b/.test(label)) return false;
  return true;
}

function yesNo(field, wantYes) {
  const word = wantYes ? "Yes" : "No";
  if (field.type === "checkbox") return wantYes ? "yes" : "no";
  const options = Array.isArray(field.options) ? field.options : [];
  if (options.length) {
    // "Yes, on a student visa" and "Yes, on a work visa" are two answers, and only they know which.
    const said = options.filter((option) => new RegExp(`^${word}\\b`, "i").test(String(option).trim()));
    return said.length === 1 ? said[0] : null;
  }
  return word;
}

function optionOrText(field, value) {
  const options = Array.isArray(field.options) ? field.options : [];
  if (!options.length) return value;
  const hit = options.find((option) => String(option).trim().toLowerCase() === value.toLowerCase());
  return hit ?? null;
}

/** Whether one choice of a list, such as "2-4", "5+ years", "Less than a year" or "Over 10", is true of this many years. Null for one I cannot read. */
export function holdsYears(option, years) {
  const said = String(option).toLowerCase().replace(/\ba year\b/, "1 year");
  const [all, low, high] = said.match(/(\d+(?:\.\d+)?)(?:\s*(?:years?|yrs?))?(?:\s*(?:-|–|—|to|and)\s*(\d+(?:\.\d+)?))?/) ?? [];
  if (!all) return /^\W*(?:none|no experience)\b/.test(said) ? years === 0 : null;
  if (/month/.test(said) || /\d/.test(said.replace(all, ""))) return null;
  const [from, to] = [Number(low), Number(high ?? low)];
  if (/(?:\b(?:more than|over|above)|>)\s*\d/.test(said)) return years > from;
  if (/(?:\b(?:less than|fewer than|under|below)|<)\s*\d/.test(said)) return years < from;
  if (/\+|≥|\b(?:or|and) (?:more|above|over|up)\b|\bat least\b|\bminimum\b/.test(said)) return years >= from;
  if (/≤|\bup to\b|\bat most\b|\bor (?:less|fewer|under|below)\b/.test(said)) return years <= to;
  return from <= years && years <= to;
}

// A number box cannot hold "$150K-200K", so it gets the low end of a year's pay. A box for rupees may
// count in lakhs, so that one is left for them.
function digitsForNumberBox(range, currency) {
  if (/^\d+$/.test(range)) return range;
  const pay = readPay(range, { home: currency || "USD", own: true });
  return pay?.low && pay.per === "year" && pay.currency !== "INR" ? String(pay.low) : null;
}

/**
 * The profile's own answer for this question, or null when it does not state one.
 * EEO, salary history, and a skill-specific years question never come from the profile.
 *
 * @param {string} category
 * @param {{ type?: string, label?: string, options?: string[] }} field
 * @param {Record<string, unknown>} profile
 * @returns {string | null}
 */
export function statedAnswer(category, field, profile) {
  const doc = asRecord(profile);
  const location = asRecord(doc.location);
  const compensation = asRecord(doc.compensation);
  const availability = asRecord(doc.availability);
  const experience = asRecord(doc.experience);
  const apply = asRecord(doc.apply);

  if (category === "eeo" || category === "salary-history" || category === "legal" || category === "years-specific") return null;

  if (category === "auth-unresolved") return null;

  if (category === "sponsorship") {
    if (typeof location.needs_sponsorship !== "boolean") return null;
    return yesNo(field, location.needs_sponsorship);
  }

  if (category === "work-authorization") {
    const places = Array.isArray(location.authorized_in)
      ? location.authorized_in.filter((place) => typeof place === "string" && place.trim())
      : [];
    const label = String(field.label || "").toLowerCase();
    if (/sponsor/.test(label)) {
      if (typeof location.needs_sponsorship !== "boolean") return null;
      if (location.needs_sponsorship === true && workAuthAffirms(label)) {
        return field.type === "checkbox" ? "no" : yesNo(field, false);
      }
    }
    if (!places.some((place) => mentionsPlace(label, place))) return null;
    const affirm = workAuthAffirms(label);
    return field.type === "checkbox" ? (affirm ? "yes" : "no") : yesNo(field, affirm);
  }

  if (category === "salary") {
    const range = text(compensation.target_range);
    if (!range) return null;
    if (/(?:\/\s*(?:hour|hr|month|mo)\b|\bper\s+(?:hour|month)\b|\bhourly\b|\bmonthly\b)/i.test(String(field.label || ""))) {
      return null;
    }
    if (field.type === "number") return digitsForNumberBox(range, text(compensation.currency));
    return optionOrText(field, range);
  }

  if (category === "source") {
    const source = text(doc.source) || text(apply.source);
    if (!source) return null;
    return optionOrText(field, source);
  }

  if (category === "years") {
    const raw = doc.years_experience ?? experience.years ?? asRecord(doc.candidate).years_of_experience;
    if (raw == null || raw === "") return null;
    // Employers do not all count a doctorate, so only they can say what this form means.
    if (asRecord(doc.candidate).doctoral_years) return null;
    const years = String(raw).trim();
    if (!/^\d+(\.\d+)?$/.test(years)) return null;
    if (!field.options?.length) return TOTAL.test(field.label ?? "") && field.type !== "number" ? `${years} ${years === "1" ? "year" : "years"}` : years;
    // With "3-5" and "5-8" in the list, 5 years fit both, and only they know which.
    const fits = field.options.filter((option) => holdsYears(option, Number(years)));
    return fits.length === 1 ? fits[0] : null;
  }

  if (category === "start-date") {
    return text(doc.start_date) || text(availability.start_date) || text(asRecord(doc.cover_letter).start_from);
  }

  if (category === "relocation") {
    if (typeof location.willing_to_relocate !== "boolean") return null;
    // Somebody who would move has not said yes to every place, so one they never named to me is theirs to answer.
    const places = [location.country, location.work_in, String(location.city ?? "").split(/,| and | or /)].flat().map((place) => text(place));
    const label = String(field.label || "").replace(/\bif (?:it is )?(?:required|needed|necessary|not local)\b/gi, " ")
      .replace(location.willing_to_relocate ? "" : /\bto (?:the )?\p{Lu}.*/u, " "); // a no is a no for every place
    const answer = yesNo(field, location.willing_to_relocate);
    return WOULD_THEY_MOVE.test(label) && !othersIn(`${label} ${answer ?? ""}`, MOVE_WORDS, places).length ? answer : null;
  }

  if (category === "essay") {
    const answers = asRecord(apply.answers);
    const label = String(field.label || "").toLowerCase();
    if (!label) return null;
    for (const [key, value] of Object.entries(answers)) {
      if (key.toLowerCase() === label && text(value)) return text(value);
    }
    return null;
  }

  return null;
}

/**
 * @param {{ fields?: { id: string, type?: string, label?: string, options?: string[] }[], answers?: Record<string, string>, profile?: Record<string, unknown>, edited?: string[] }} input
 * @returns {Record<string, string>}
 */
export function prepareFillAnswers({ fields = [], answers = {}, profile = {}, edited = [] } = {}) {
  const keep = new Set(edited.filter((id) => typeof id === "string"));
  const out = { ...answers };
  for (const field of fields) {
    if (!field?.id || keep.has(field.id)) continue;
    if (isAiDirectedField(field) || isAboutAiHere(field)) {
      out[field.id] = "";
      continue;
    }
    const category = classifyApplyQuestion(field);
    if (!category) continue;
    out[field.id] = statedAnswer(category, field, profile) ?? "";
  }
  return out;
}

