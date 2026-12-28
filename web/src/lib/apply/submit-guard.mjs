/**
 * submit-guard.mjs: the one definition of "this control submits the form", shared by the snapshot that decides which
 * elements the planner may address (drive.ts) and the action path that executes its choice (drive-action.mjs).
 *
 * The planner has no "submit" action, and a control this guard recognises is listed with no ref, so it cannot be named.
 *
 * Known limit: a harmless-looking control can call `form.submit()` in its own handler, or become the submit button
 * after it was read. `armSubmitBlock` in drive-action.mjs stops that in the page.
 */

/**
 * The facts both call sites decide on, read from the live DOM by `factsOf` (drive-action.mjs):
 *
 * - `type`         the authored attribute, "" when absent. Not `el.type`: the DOM resolves a missing button type to
 *                  "submit", which would hide that case.
 * - `role`         explicit role, else the tag (`a` reads as "link")
 * - `aria`         the accessible name: `aria-label`, or the text of the `aria-labelledby` targets
 * - `title` `alt`  names an icon-only control can carry. For the guard only, never on the snapshot line.
 *
 * @typedef {{ tag?: string, type?: string, role?: string, inForm?: boolean,
 *             aria?: string, placeholder?: string, text?: string, value?: string,
 *             name?: string, title?: string, alt?: string }} ElementFacts
 */

// NFC, because the terms below are written precomposed and a label can arrive decomposed (Vietnamese «Nộp» typed with
// combining marks).
const collapse = (s) => (s || "").normalize("NFC").replace(/\s+/g, " ").trim();
// The cap is for the line the planner reads, never for the decision: the guard must see a submit term past it.
const clean = (s) => collapse(s).slice(0, 80);

/**
 * The label the planner is shown for an element. `title` and `alt` are not in it: they widen the guard, not the planner.
 *
 * @param {ElementFacts} [facts]
 */
export function snapshotLabel(facts = {}) {
  return clean(labelSource(facts));
}

const labelSource = (facts) => facts.aria || facts.placeholder || facts.text || facts.value || facts.name;

/**
 * Every string that names this control, for the guard only. Each source is tested on its own: a control whose `aria`
 * says "Continue" and whose `value` says "Submit application" still submits.
 *
 * `name` is left out: it is a machine identifier, and a text box called "submit_note" would be refused.
 */
const names = (facts) => {
  const seen = new Set();
  const out = [];
  for (const raw of [facts.aria, facts.placeholder, facts.text, facts.value, facts.title, facts.alt]) {
    const s = collapse(raw);
    if (s && !seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  }
  return out;
};

// Two vocabularies, because the same verb means two things on a job portal.
//
// SUBMIT_TERMS send the application, and are refused wherever they appear. Every entry costs the loop a click, so words
// that only move a form forward ("next", "continue", "weiter") are not here. «Откликнуться» and "başvur" are, because
// on hh.ru and kariyer.net that one click sends the application.
const SUBMIT_TERMS = [
  // en
  "submit", "send application", "finish( application)?", "complete application", "apply (and|&) submit",
  // es
  "enviar", "finalizar", "confirmar candidatura",
  // de
  "absenden", "abschicken", "bewerbung senden", "senden",
  // fr
  "envoyer", "soumettre", "valider ma candidature", "je postule",
  // it
  "invia",
  // pt
  "enviar candidatura", "submeter",
  // nl
  "verzend(en)?", "verstu(ur|ren)", "sollicitatie (versturen|verzenden)",
  // pl
  "wyślij", "prześlij",
  // ru
  "отправить", "откликнуться",
  // ua
  "надіслати", "подати",
  // ar
  "إرسال", "تقديم",
  // id
  "kirim",
  // hi
  "जमा करें", "सबमिट",
  // da
  "indsend", "send ansøgning",
  // nb and nn: Webcruiter, Jobbnorge, Easycruit, Visma Talent and Teamtailor file the application with these. A job
  // board without a <form> needs them here, where "send" in IN_FORM_TERMS does not reach.
  "send(e|a)? søknad(en)?", "send(e|a)? inn", "fullfør( søknad(en)?)?",
  // sv
  "skicka( in)?( ansökan)?",
  // fi
  "lähetä( hakemus)?",
  // cs, sk
  "odeslat( přihlášku)?", "odoslať( žiadosť)?",
  // el
  "υποβολή( αίτησης)?", "αποστολή",
  // tr
  "gönder", "başvur",
];

// IN_FORM_TERMS are refused only on a clickable inside a form. Outside one, "Apply for this job" is the way in that the
// loop exists to click, and "Send to a friend" is a link; inside one, the same word is the final button.
// The nl, tr, ja, zh and ko send verbs are in the global tier instead: there the bare verb IS the final button, also on
// pages without a <form>. The price is a lost click on a button like Indeed NL's "Versturen" for a phone code.
//
// Norwegian "søk" is both "apply" and "search", so the global tier would refuse every search button. The `\p{L}`
// boundaries keep it off "Søknad", "Søker" and "Søkeord".
const IN_FORM_TERMS = [
  "apply( now| for this job)?",
  "postuler", "candidati", "candidatar(-se|-me)?", "solliciteren", "solliciteer", "aplikuj", "bewerben",
  "postular(me|se)?", "відгукнутися", "lamar", "आवेदन करें", "ansøg", "søk",
  "send",
  // vi: file, apply, send. Only in this tier: CareerViet opens the application from the posting page with «nộp đơn ứng
  // tuyển».
  "nộp", "ứng tuyển", "gửi",
];

// The same two tiers for Japanese, Chinese and Korean, matched as substrings: these scripts put no spaces around words,
// so the `\p{L}` boundaries never match. The price is a lost click on labels like 已提交 (sent applications), 发送验证码
// (send a code) or, inside a form, 応募者一覧. A false allow on a real submit button is worse.
const CJK_SUBMIT_TERMS = [
  // ja: submit, send
  "提出", "送信",
  // zh: submit, send (simplified and traditional)
  "提交", "发送", "發送",
  // ko: submit, send
  "제출", "보내기",
];
const CJK_IN_FORM_TERMS = [
  // ja: apply
  "応募",
  // zh: apply, deliver (a résumé)
  "申请", "申請", "投递", "投遞",
  // ko: apply
  "지원",
];

const wordRx = (terms) => new RegExp(`(^|[^\\p{L}])(${terms.join("|")})($|[^\\p{L}])`, "iu");

/**
 * Matches a label naming the submit action. `\p{L}` classes and not `\b`, because JS word boundaries are ASCII-only and
 * never match around Cyrillic. Not global, so the regex holds no `lastIndex` between calls.
 */
export const SUBMIT_RX = wordRx(SUBMIT_TERMS);

/** Matches the in-form tier: refused only on a clickable inside a form. */
export const IN_FORM_RX = wordRx(IN_FORM_TERMS);

const substringRx = (terms) => new RegExp(terms.join("|"), "u");

/** The CJK submit tier: no word boundaries, see CJK_SUBMIT_TERMS. */
export const CJK_SUBMIT_RX = substringRx(CJK_SUBMIT_TERMS);

/** The CJK in-form tier. */
export const CJK_IN_FORM_RX = substringRx(CJK_IN_FORM_TERMS);

const namesSubmit = (s) => SUBMIT_RX.test(s) || CJK_SUBMIT_RX.test(s);
const namesInFormAction = (s) => IN_FORM_RX.test(s) || CJK_IN_FORM_RX.test(s);

/**
 * A control a click can act on. The wording rules are held to this, so a checkbox "Send me updates", or a field whose
 * placeholder says "Apply by…", stays fillable.
 */
const isClickable = (tag, type, role) =>
  tag === "button" || tag === "a" || role === "button" || role === "link" || (tag === "input" && ["button", "submit", "reset", "image"].includes(type));

/**
 * Would clicking this element submit the application? Decided by the type, by HTML's default for a button in a form, by
 * the wording, and by the absence of any wording, because each alone has a blind spot.
 *
 * @param {ElementFacts} [facts]
 */
export function isSubmitControl(facts = {}) {
  const tag = (facts.tag || "").toLowerCase();
  const type = (facts.type || "").toLowerCase();
  const role = (facts.role || "").toLowerCase();
  if (tag === "input" && (type === "submit" || type === "image")) return true;
  // With any type but these three (absent, empty, misspelt), a <button> is still a submit button inside a form.
  const declared = ["submit", "reset", "button"].includes(type);
  if (tag === "button" && (type === "submit" || (!declared && facts.inForm))) return true;
  // The full label from every source, not the 80 characters of the snapshot line: an aria-label "Continue" cannot hide
  // a button that reads "Submit application".
  const named = names(facts);
  if (isClickable(tag, type, role) && named.some(namesSubmit)) return true;
  // `role="button"` counts here and below, but not for the default above: a <div> does not submit on its own, while its
  // handler can call requestSubmit().
  if (facts.inForm && isClickable(tag, type, role) && named.some(namesInFormAction)) return true;
  // No wording at all inside a form is the shape of a submit button we cannot identify: refused rather than guessed at.
  if (!named.length && facts.inForm && isClickable(tag, type, role)) return true;
  return false;
}
