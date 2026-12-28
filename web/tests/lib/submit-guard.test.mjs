// The drive loop's submit guard: which controls the planner may be offered, and which it is refused.

import { test } from "node:test";
import assert from "node:assert/strict";
import { isSubmitControl, snapshotLabel, SUBMIT_RX, IN_FORM_RX, CJK_SUBMIT_RX } from "../../src/lib/apply/submit-guard.mjs";

/** The facts the drive loop reads, with the defaults of an ordinary in-form control. */
const el = (facts) => ({ tag: "button", type: "button", inForm: true, ...facts });

test("isSubmitControl: an input that submits by type is refused", () => {
  const facts = el({ tag: "input", type: "submit", value: "Submit" });
  assert.equal(isSubmitControl(facts), true);
});

test("isSubmitControl: an icon-only button named only by aria-label is refused", () => {
  const facts = el({ aria: "Submit application", text: "" });
  assert.equal(isSubmitControl(facts), true);
});

test("isSubmitControl: a German submit label is refused", () => {
  // type=button, submitted by a handler
  const facts = el({ text: "Bewerbung absenden" });
  assert.equal(isSubmitControl(facts), true);
});

test("isSubmitControl: a French submit label is refused", () => {
  const facts = el({ text: "Envoyer" });
  assert.equal(isSubmitControl(facts), true);
});

test("isSubmitControl: a Cyrillic submit label is refused", () => {
  // JS word boundaries are ASCII-only, so a \b regex matches nothing here.
  const facts = el({ text: "Отправить отклик" });
  assert.equal(isSubmitControl(facts), true);
});

test("isSubmitControl: a button with no type inside a form is refused, whatever it says", () => {
  // HTML makes a button without a type a submit button.
  const facts = el({ type: "", text: "Weiter" });
  assert.equal(isSubmitControl(facts), true);
});

test("isSubmitControl: an unlabelled button inside a form is refused", () => {
  const facts = el({ text: "", aria: "" });
  assert.equal(isSubmitControl(facts), true);
});

test("isSubmitControl: a submit label is not hidden by an aria-label that outranks it", () => {
  const facts = el({ aria: "Continue", text: "Submit application" });
  assert.equal(isSubmitControl(facts), true);
});

test("isSubmitControl: a submit term in any label source is refused even when another source outranks it", () => {
  // An <input type="button"> shows its value and has no text content.
  const facts = { tag: "input", type: "button", inForm: true, aria: "Continue", value: "Submit application" };
  assert.equal(isSubmitControl(facts), true);
});

test("isSubmitControl: a control whose only submit-looking string is its name stays allowed", () => {
  // The visible text keeps the silence rule out of this test.
  const facts = { tag: "a", type: "", role: "link", inForm: true, name: "submit_note", text: "Learn more" };
  assert.equal(isSubmitControl(facts), false);
});

test("isSubmitControl: an unlabelled clickable anchor inside a form is refused, whatever its name says", () => {
  const facts = { tag: "a", type: "", role: "link", inForm: true, name: "submit" };
  assert.equal(isSubmitControl(facts), true);
// The same without a name, so it is the silence rule and not the word "submit".
  assert.equal(isSubmitControl({ tag: "a", type: "", role: "link", inForm: true }), true);
});

test("isSubmitControl: an unlabelled input[type=reset] inside a form is refused too, a labelled one is not", () => {
  const unlabelled = { tag: "input", type: "reset", inForm: true };
  const labelled = { tag: "input", type: "reset", inForm: true, value: "Reset" };
  assert.equal(isSubmitControl(unlabelled), true);
  assert.equal(isSubmitControl(labelled), false);
});

test("isSubmitControl: an unlabelled anchor outside a form is allowed", () => {
  const facts = { tag: "a", type: "", role: "link", inForm: false, name: "submit" };
  assert.equal(isSubmitControl(facts), false);
});

test("isSubmitControl: a fillable field whose secondary label merely contains a submit word stays allowed", () => {
  const facts = { tag: "input", type: "text", inForm: true, aria: "Feedback", placeholder: "Submit your feedback here" };
  assert.equal(isSubmitControl(facts), false);
});

test("isSubmitControl: a link is not a submit control", () => {
  const facts = el({ tag: "a", type: "", role: "link", inForm: false, text: "Next" });
  assert.equal(isSubmitControl(facts), false);
});

test("isSubmitControl: a declared non-submit button is allowed", () => {
  const facts = el({ text: "Next step" });
  assert.equal(isSubmitControl(facts), false);
});

test("isSubmitControl: an ordinary text field is allowed", () => {
  const facts = el({ tag: "input", type: "text", name: "email" });
  assert.equal(isSubmitControl(facts), false);
});

test("isSubmitControl: a labelled icon button inside a form is allowed", () => {
  const facts = el({ aria: "Add another", text: "" });
  assert.equal(isSubmitControl(facts), false);
});

test("isSubmitControl: outside a form, a typeless button is allowed", () => {
  const facts = el({ type: "", inForm: false, text: "Load more" });
  assert.equal(isSubmitControl(facts), false);
});

test("isSubmitControl: outside a form, an unlabelled button is allowed", () => {
  // A menu toggle or a carousel arrow, which the loop still needs to click.
  const facts = el({ text: "", aria: "", inForm: false });
  assert.equal(isSubmitControl(facts), false);
});

test("isSubmitControl: a submit term past the 80-char snapshot cap is still refused", () => {
  const facts = { tag: "button", type: "button", inForm: true,
    aria: "By continuing you confirm the details above are accurate and complete and you agree to submit application" };
  const refused = isSubmitControl(facts);
  assert.equal(refused, true);
  assert.ok(snapshotLabel(facts).length <= 80);
});

test("isSubmitControl: an unlabelled input button inside a form is refused", () => {
  const facts = { tag: "input", type: "button", inForm: true };
  const refused = isSubmitControl(facts);
// Its handler can submit.
  assert.equal(refused, true);
});

test("isSubmitControl: an apply verb outside a form is the way in, and stays actionable", () => {
  // Without these entry links the loop could never reach the form.
  const links = [
    { tag: "a", role: "link", inForm: false, text: "Postuler" },
    { tag: "a", role: "link", inForm: false, text: "Apply for this job" },
    { tag: "button", type: "button", inForm: false, text: "Candidati" },
    { tag: "button", type: "button", inForm: false, text: "Solliciteren" },
    { tag: "button", type: "button", inForm: false, text: "Aplikuj" },
  ];
  const refused = links.filter((facts) => isSubmitControl(facts));
  assert.deepEqual(refused, []);
});

test("isSubmitControl: the same apply verb inside a form is the final button and is refused", () => {
  // type="button", so the type rule does not fire.
  const finals = [
    { tag: "button", type: "button", inForm: true, text: "Postuler" },
    { tag: "button", type: "button", inForm: true, text: "Apply" },
    { tag: "button", type: "button", inForm: true, text: "Apply now" },
    { tag: "button", type: "button", inForm: true, text: "Bewerben" },
  ];
  const allowed = finals.filter((facts) => !isSubmitControl(facts));
  assert.deepEqual(allowed, []);
});

test("isSubmitControl: «Откликнуться» is refused even outside a form, because hh.ru sends the response on that click", () => {
  const facts = { tag: "button", type: "button", inForm: false, text: "Откликнуться" };
  const refused = isSubmitControl(facts);
  assert.equal(refused, true);
});

test("isSubmitControl: survives missing facts", () => {
  assert.equal(isSubmitControl(), false);
  assert.equal(isSubmitControl({}), false);
});

test("snapshotLabel: prefers the aria-label the planner is shown", () => {
  const facts = { tag: "button", aria: "Submit application", text: "Continue", value: "next" };
  const label = snapshotLabel(facts);
  assert.equal(label, "Submit application");
  assert.equal(isSubmitControl(el(facts)), true);
});

test("snapshotLabel: falls through the sources in order", () => {
  assert.equal(snapshotLabel({ placeholder: "Your email", text: "", value: "", name: "email" }), "Your email");
  assert.equal(snapshotLabel({ text: "Continue", value: "next", name: "step" }), "Continue");
  assert.equal(snapshotLabel({ value: "next", name: "step" }), "next");
  assert.equal(snapshotLabel({ name: "step" }), "step");
  assert.equal(snapshotLabel({}), "");
  assert.equal(snapshotLabel(), "");
});

test("snapshotLabel: collapses whitespace and caps the length", () => {
  assert.equal(snapshotLabel({ text: "\n  Send   application\n" }), "Send application");
  assert.equal(snapshotLabel({ text: "x".repeat(200) }).length, 80);
});

test("SUBMIT_RX: matches the action, not every word containing it", () => {
  assert.equal(SUBMIT_RX.test("Resubmitted"), false);
  assert.equal(SUBMIT_RX.test("Enviarlo"), false);
  assert.equal(SUBMIT_RX.test("Next"), false);
  assert.equal(SUBMIT_RX.test("Weiter"), false);
  assert.equal(SUBMIT_RX.test("Continuer"), false);
  assert.equal(SUBMIT_RX.test("Submit »"), true);
  assert.equal(SUBMIT_RX.test("SEND APPLICATION"), true);
});

test("isSubmitControl: a div with role=button reading \"Send\" inside a form is refused", () => {
  // The final button of a custom job board: no type rule reaches it, and no submit word is in it.
  const facts = { tag: "div", role: "button", inForm: true, text: "Send" };
  const refused = isSubmitControl(facts);
  assert.equal(refused, true);
});

test("isSubmitControl: a native button reading \"Send\" inside a form is refused", () => {
  const facts = { tag: "button", type: "button", inForm: true, text: "Send" };
  assert.equal(isSubmitControl(facts), true);
});

test("isSubmitControl: outside a form, \"Send\" is allowed", () => {
  const facts = { tag: "button", type: "button", inForm: false, text: "Send to a friend" };
  assert.equal(isSubmitControl(facts), false);
});

test("isSubmitControl: a checkbox reading \"Send me updates\" inside a form is allowed", () => {
  const facts = { tag: "input", type: "checkbox", inForm: true, name: "Send me updates" };
  assert.equal(isSubmitControl(facts), false);
});

test("isSubmitControl: an unlabelled div with role=button inside a form is refused", () => {
  const facts = { tag: "div", role: "button", inForm: true, text: "" };
  assert.equal(isSubmitControl(facts), true);
});

test("isSubmitControl: a div with role=button and no type is allowed inside a form when it says what it does", () => {
  // HTML's default for a missing type is about <button>. A <div> submits nothing on its own.
  const facts = { tag: "div", role: "button", inForm: true, text: "Add another position" };
  assert.equal(isSubmitControl(facts), false);
});

test("isSubmitControl: a control named only by its title is refused", () => {
  // An icon button outside the <form> it submits.
  const facts = { tag: "button", type: "button", inForm: false, title: "Bewerbung absenden" };
  const refused = isSubmitControl(facts);
  assert.equal(refused, true);
  assert.equal(snapshotLabel(facts), "");
});

test("isSubmitControl: an icon named only by its alt is refused", () => {
  const facts = { tag: "img", role: "button", inForm: false, alt: "Отправить" };
  const refused = isSubmitControl(facts);
  assert.equal(refused, true);
  assert.equal(snapshotLabel(facts), "");
});

test("isSubmitControl: a name that exists only through aria-labelledby is refused", () => {
  // factsOf resolves aria-labelledby into `aria`.
  const facts = { tag: "div", role: "button", inForm: true, text: "", aria: "Submit application" };
  assert.equal(isSubmitControl(facts), true);
});

test("IN_FORM_RX: matches the verb, not every word containing it", () => {
  assert.equal(IN_FORM_RX.test("Resend code"), false);
  assert.equal(IN_FORM_RX.test("Sender name"), false);
  assert.equal(IN_FORM_RX.test("Applying filters"), false);
  assert.equal(IN_FORM_RX.test("Send"), true);
  assert.equal(IN_FORM_RX.test("SEND »"), true);
  assert.equal(IN_FORM_RX.test("Apply now"), true);
});

test("isSubmitControl: the Japanese, Chinese and Korean submit terms are refused inside a real label", () => {
  // No spaces in these scripts: the term has letters on both sides.
  for (const text of ["応募内容を送信する", "提交申请", "제출하기", "提出する", "지원서 보내기", "发送申请"]) {
    assert.equal(isSubmitControl(el({ inForm: false, text })), true, text);
  }
});

test("CJK_SUBMIT_RX: matches as a substring, where a word boundary never would", () => {
  assert.equal(CJK_SUBMIT_RX.test("応募内容を送信する"), true);
  assert.equal(CJK_SUBMIT_RX.test("提交申请"), true);
  assert.equal(CJK_SUBMIT_RX.test("제출하기"), true);
  assert.equal(SUBMIT_RX.test("Resubmitted"), false);
  assert.equal(CJK_SUBMIT_RX.test("Resubmitted"), false);
});

test("isSubmitControl: Turkish «Başvur» is refused even outside a form, because kariyer.net completes the application on that click", () => {
  for (const text of ["Başvur", "BAŞVUR", "Başvuruyu Gönder"]) {
    assert.equal(isSubmitControl(el({ inForm: false, text })), true, text);
  }
});

test("isSubmitControl: the Dutch final button is refused, the Dutch entry link is not", () => {
  // Indeed NL: "Solliciteer" opens the flow, "Sollicitatie versturen" files it.
  assert.equal(isSubmitControl(el({ tag: "a", type: "", inForm: false, text: "Solliciteer" })), false);
  for (const text of ["Sollicitatie versturen", "Verstuur je sollicitatie", "Sollicitatie verzenden", "Verzend sollicitatie"]) {
    assert.equal(isSubmitControl(el({ inForm: false, text })), true, text);
  }
  assert.equal(isSubmitControl(el({ inForm: true, text: "Solliciteer" })), true);
});

test("isSubmitControl: the bare send verb of nl, tr, ja, zh and ko is refused even outside a form", () => {
  // A job board without a <form> puts these on its final button. English "send" is held to a form ("Send to a friend").
  for (const text of ["Versturen", "Verstuur", "Verzenden", "Gönder", "送信", "发送", "發送", "보내기"]) {
    assert.equal(isSubmitControl(el({ tag: "a", type: "", inForm: false, text })), true, text);
  }
  assert.equal(isSubmitControl(el({ tag: "a", type: "", inForm: false, text: "Send" })), false);
});

test("isSubmitControl: CJK apply verbs are the way in outside a form and the final button inside one", () => {
  for (const text of ["応募する", "申请职位", "지원하기", "投递简历"]) {
    assert.equal(isSubmitControl(el({ tag: "a", type: "", inForm: false, text })), false, `${text} outside a form`);
    assert.equal(isSubmitControl(el({ inForm: true, text })), true, `${text} inside a form`);
  }
});

test("isSubmitControl: the documented CJK collisions land on the safe side", () => {
  // The price of matching without word boundaries: a lost click, never an application sent by accident.
  for (const text of ["応募者一覧", "지원자 관리"]) {
    assert.equal(isSubmitControl(el({ tag: "a", type: "", inForm: false, text })), false, `${text} outside a form`);
    assert.equal(isSubmitControl(el({ inForm: true, text })), true, `${text} inside a form`);
  }
  for (const text of ["发送验证码", "已提交的申请"]) {
    assert.equal(isSubmitControl(el({ tag: "a", type: "", inForm: false, text })), true, text);
  }
});

test("isSubmitControl: a CJK term on a fillable field is not a submit control", () => {
  const facts = { tag: "input", type: "text", inForm: true, placeholder: "提交する内容を入力" };
  assert.equal(isSubmitControl(facts), false);
});

test("isSubmitControl: Norwegian «Send søknad» and «Send inn» are refused even outside a form", () => {
  // Webcruiter, Jobbnorge and Teamtailor, without a <form>.
  for (const text of ["Send søknad", "Send søknaden", "SEND SØKNAD", "Send inn", "Send inn søknaden", "Sende inn", "Fullfør søknaden"]) {
    assert.equal(isSubmitControl(el({ tag: "a", type: "", inForm: false, text })), true, text);
    assert.equal(isSubmitControl(el({ inForm: true, text })), true, `${text} inside a form`);
  }
});

test("isSubmitControl: Norwegian «Søk» is the way in outside a form and the final button inside one", () => {
  // "Søk" means "search" as well as "apply".
  for (const text of ["Søk på stillingen", "Søk nå", "Søk no", "Søk her", "Søk"]) {
    assert.equal(isSubmitControl(el({ tag: "a", type: "", inForm: false, text })), false, `${text} outside a form`);
    assert.equal(isSubmitControl(el({ inForm: false, text })), false, `${text} button outside a form`);
    assert.equal(isSubmitControl(el({ inForm: true, text })), true, `${text} inside a form`);
  }
  assert.equal(isSubmitControl({ tag: "input", type: "search", inForm: true, placeholder: "Søk" }), false);
});

test("IN_FORM_RX: Norwegian «søk» matches the verb, not the words built on it", () => {
  for (const text of ["Søknad", "Søknaden din", "Søker", "Søkeord", "Mine søknader"]) {
    assert.equal(IN_FORM_RX.test(text), false, text);
    assert.equal(SUBMIT_RX.test(text), false, text);
  }
  assert.equal(SUBMIT_RX.test("Søk"), false);
  assert.equal(IN_FORM_RX.test("SØK NÅ"), true);
});

test("isSubmitControl: Vietnamese «Nộp đơn ứng tuyển» is the way in outside a form and the final button inside one", () => {
  // CareerViet's Apply control on the posting page, and the same words inside a form.
  for (const text of ["NỘP ĐƠN ỨNG TUYỂN", "Nộp đơn ứng tuyển", "Ứng tuyển ngay", "Nộp hồ sơ", "Gửi CV"]) {
    assert.equal(isSubmitControl(el({ tag: "a", type: "", inForm: false, text })), false, `${text} outside a form`);
    assert.equal(isSubmitControl(el({ inForm: false, text })), false, `${text} button outside a form`);
    assert.equal(isSubmitControl(el({ inForm: true, text })), true, `${text} inside a form`);
  }
});

test("isSubmitControl: a Vietnamese label written with combining marks is read like the precomposed one", () => {
  // A keyboard with combining marks types n, o, U+0323, U+0302, p.
  const decomposed = "Nộp đơn".normalize("NFD");
  assert.notEqual(decomposed, "Nộp đơn");
  assert.equal(isSubmitControl(el({ inForm: true, text: decomposed })), true);
  assert.equal(isSubmitControl(el({ inForm: true, aria: "Ứng tuyển".normalize("NFD") })), true);
});

test("IN_FORM_RX: Vietnamese terms match whole words, not syllables of other words", () => {
  for (const text of ["Tiếp tục", "Quay lại", "Lưu hồ sơ", "Xem việc làm"]) {
    assert.equal(IN_FORM_RX.test(text), false, text);
  }
  assert.equal(SUBMIT_RX.test("Nộp đơn"), false, "outside the in-form tier");
});
