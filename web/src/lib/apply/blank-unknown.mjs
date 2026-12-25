/**
 * blank-unknown.mjs — drop drafted answers the profile does not state.
 *
 * The planner is told to leave sponsorship, salary, and demographic questions
 * blank. It still returns a guess, and the fill posts any non-empty string.
 * This gate runs on the draft and again on the fill body. A value stays only
 * when the profile states that fact, or when the person edited the field.
 *
 * A question addressed to an AI filling the form has no profile
 * answer at all: on the fill body it keeps a value only when the person
 * edited the field, so a planner draft never reaches the form through it.
 */
import fs from "node:fs";
import { readPay } from "../money.mjs";
import { loadYaml } from "../core/yaml-document.mjs";
import { getProfilePath } from "../core/profile-path.mjs";
import { isAiDirectedField } from "./ai-directed-field.mjs";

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
    // A missing profile states nothing. A broken or unreadable one must not
    // look the same, or every stated answer is blanked with no reason.
    if (/** @type {NodeJS.ErrnoException} */ (err)?.code === "ENOENT") return {};
    const message = err instanceof Error ? err.message : "could not read the profile";
    throw new Error(`${file}: ${message}`);
  }
}

/**
 * @param {{ type?: string, label?: string } | null | undefined} field
 * @returns {string | null}
 */
export function classifyApplyQuestion(field) {
  if (!field || field.type === "file") return null;
  const q = String(field.label || "").toLowerCase().replace(/\s+/g, " ").trim();
  if (!q) return null;
  if (/gender|\brac(?:e|ial)\b|ethnic|veteran|disability|self-identif|pronouns?\b|hispanic|latin[oa]|sexual orientation/.test(q)) return "eeo";
  if (/felony|conviction|convicted|criminal background/.test(q)) return "legal";
  if (/salary history|compensation history|wage history|pay history|\b(?:current|previous|prior|last) (?:salary|compensation|pay|wage)\b/.test(q)) return "salary-history";
  const visa = visaQuestionKind(q);
  if (visa) return visa;
  if (/salary|compensation|pay expectation|desired pay|\bwage\b/.test(q)) return "salary";
  if (/how did you hear|where did you hear|how did you find|referral source/.test(q)) return "source";
  // "in total do you have" and a bare "overall" are the profile total.
  // "in Total Rewards" names a discipline, so it stays blank, as do "with Python"
  // and "for Python".
  if (/years of (?:relevant )?experience in total(?:\s+do\s+you\s+have\b)?(?:\s*[?.!]|$)/.test(q)) return "years";
  if (/years of (?:relevant )?experience (?:overall|altogether)\b/.test(q)) return "years";
  if (/years of (?:relevant )?experience (?:with|in|using|as|on|for)\b/.test(q)) return "years-specific";
  if (/years of experience|years of relevant/.test(q)) return "years";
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

function visaQuestionKind(q) {
  if (sponsorshipDeclined(q)) return "work-authorization";
  if (asksIfSponsorshipRequired(q)) return "sponsorship";
  if (WORK_AUTH_RE.test(q)) {
    if (mentionsSponsorship(q)) return "auth-unresolved";
    return "work-authorization";
  }
  if (mentionsSponsorship(q)) return "sponsorship";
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
    return years;
  }

  if (category === "start-date") {
    return text(doc.start_date) || text(availability.start_date) || text(asRecord(doc.cover_letter).start_from);
  }

  if (category === "relocation") {
    if (typeof location.willing_to_relocate !== "boolean") return null;
    return yesNo(field, location.willing_to_relocate);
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
    if (isAiDirectedField(field)) {
      out[field.id] = "";
      continue;
    }
    const category = classifyApplyQuestion(field);
    if (!category) continue;
    out[field.id] = statedAnswer(category, field, profile) ?? "";
  }
  return out;
}

