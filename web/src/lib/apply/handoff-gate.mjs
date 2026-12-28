/**
 * handoff-gate.mjs: whether the employer's window may open. A required question about sponsorship, work authorization or pay
 * must have its value first, and a résumé field this page claimed to fill must have a real file. Citizenship, gender, race,
 * disability and veteran questions are not for this gate.
 */
import { isResumeLabel } from "./resume-label.mjs";
import { asksPresentPay } from "./sensitive-questions.mjs";

const EEO_OR_STATUS =
  /\b(citizen|citizenship|nationality|gender|race|racial|ethnicity|ethnic|disability|disabled|veteran|permanent basis|permanent resident)\b/i;
const SPONSORSHIP = /\b(sponsor|sponsorship|visa)\b/i;
const AUTHORIZATION =
  /\b(work authori[sz]ation|authori[sz]ed to work|legally authori[sz]ed|eligible to work)\b/i;
const COMPENSATION =
  /\b(salary|compensation|desired pay|pay expectation|expected pay|wage expectation)\b/i;

/**
 * @param {string | undefined} label
 * @returns {"sponsorship" | "authorization" | "compensation" | null}
 */
export function screeningKind(label) {
  const text = label || "";
  if (EEO_OR_STATUS.test(text) || asksPresentPay(text)) return null;
  if (SPONSORSHIP.test(text)) return "sponsorship";
  if (AUTHORIZATION.test(text)) return "authorization";
  if (COMPENSATION.test(text)) return "compensation";
  return null;
}

function blank(value) {
  return value == null || String(value).trim() === "";
}

/**
 * @param {{
 *   fields?: { id?: string, type?: string, label?: string, required?: boolean }[],
 *   answers?: Record<string, string>,
 *   cvAttached?: boolean,
 *   steps?: { fieldId?: string, ok?: boolean }[],
 *   unmetLabels?: string[],
 * }} [input]
 * @returns {boolean}
 */
export function handoffAllowed({ fields = [], answers = {}, cvAttached = false, steps = [], unmetLabels = [] } = {}) {
  // verifyFill names empty fields by label and not by id, so one unmet label holds every field with that label.
  const unmet = new Set(unmetLabels.filter((label) => typeof label === "string" && label));

  return fields.every((field) => {
    const missedOnForm = unmet.has(field.label || "");
    if (field.required && screeningKind(field.label) && (blank(answers[field.id]) || missedOnForm)) return false;

    if (field.type === "file" && isResumeLabel(field.label) && (cvAttached || field.required)) {
      const step = steps.find((item) => item.fieldId === field.id);
      return cvAttached && step?.ok === true && !missedOnForm;
    }
    return true;
  });
}
