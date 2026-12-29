/**
 * drive-action.mjs: turns one planner action into something done to the page (drive.ts calls it once per turn).
 * It applies the never-submit rule of submit-guard.mjs on the element as it is at the moment of acting, so every
 * new action has to go through that same check. Tested in tests/lib/apply-drive.test.mjs.
 */

import { CJK_IN_FORM_RX, CJK_SUBMIT_RX, IN_FORM_RX, isSubmitControl, snapshotLabel, SUBMIT_RX } from "./submit-guard.mjs";

/**
 * What the guard decides on, read from the live DOM. See submit-guard.mjs.
 *
 * @typedef {{ ref: string, tag: string, type: string, role: string, inForm: boolean,
 *             aria: string, placeholder: string, text: string, value: string,
 *             name: string, title: string, alt: string, group: string, question: string,
 *             option: string, identity: string }} ElementFacts
 */

/**
 * One planner action, as parsed from its reply.
 *
 * @typedef {{ action: string, ref?: string,
 *            expected?: { label?: string, group?: string, question?: string, option?: string, identity?: string } }} DriveAction
 */

/**
 * What executing one action came to. `refusal` is set when the action was refused, or when the page tried to submit
 * because of it and was stopped. `note` is its sentence for the person ("" when there is nothing to add).
 *
 * @typedef {{ detail: string, note: string,
 *             refusal?: import("./issue").DriveStep["refusal"] }} ActionOutcome
 */

/** Read one element's facts. The snapshot and the check before acting share this one reader, so they cannot disagree.
 *  Playwright runs it in the page from its source, so it closes over nothing here.
 *
 *  @param {Element} el
 *  @param {string | null} ref
 *  @returns {ElementFacts} */
export const factsOf = (el, ref) => {
  const field = /** @type {HTMLInputElement} */ (el);
  const tag = el.tagName.toLowerCase();
  const flat = (/** @type {string | null} */ s) => (s || "").replace(/\s+/g, " ").trim();
  // A control named through aria-labelledby has no aria-label, and the guard would classify an empty string.
  let aria = flat(el.getAttribute("aria-label"));
  if (!aria) {
    const ids = flat(el.getAttribute("aria-labelledby")).split(" ").filter(Boolean);
    aria = flat(ids.map((id) => document.getElementById(id)?.textContent || "").join(" ")).slice(0, 200);
  }
  const labelText = (node) => {
    const id = node.getAttribute("id");
    const external = id && typeof document !== "undefined" ? document.querySelector(`label[for="${CSS.escape(id)}"]`) : null;
    const wrap = node.closest("label");
    const host = external || wrap;
    if (!host) return "";
    const copy = host.cloneNode(true);
    copy.querySelectorAll("input, select, textarea, button").forEach((control) => control.remove());
    return flat(copy.textContent).slice(0, 200);
  };
  const ownLabel = labelText(el);
  // As extraction does: aria-label comes before the visible label. A UUID or a generic prompt is not a name.
  const usable = (s) => {
    const t = flat(s);
    if (!t) return "";
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(t)) return "";
    if (/^(start typing|select\b|choose|search\b|type\b|--|please select|e\.?g\.?)/i.test(t)) return "";
    return t.slice(0, 200);
  };
  const choiceLabel = (node) => {
    const named = usable(node.getAttribute("aria-label"));
    if (named) return named;
    const ids = flat(node.getAttribute("aria-labelledby")).split(" ").filter(Boolean);
    if (ids.length && typeof document !== "undefined") {
      const fromIds = usable(ids.map((id) => document.getElementById(id)?.textContent || "").join(" "));
      if (fromIds) return fromIds;
    }
    return labelText(node);
  };
  const option = (() => {
    const type = flat(el.getAttribute("type")).toLowerCase();
    if (type !== "radio" && type !== "checkbox") return "";
    const value = flat(field.value);
    const name = field.name || "";
    const ownChoice = choiceLabel(el);
    let labels = [ownChoice];
    if (name && typeof document !== "undefined") {
      // Only this form's group: a control with the same name in another form is not an option of this question.
      const nodes = Array.from(document.querySelectorAll(`input[type="${CSS.escape(type)}"][name="${CSS.escape(name)}"]`))
        .filter((node) => node.form === field.form);
      if (nodes.length) labels = nodes.map((node) => choiceLabel(node));
    }
    const shared = labels.length > 1 && labels.every((text) => text && text === labels[0]);
    // As in extract.ts: a label that all share is the question, so the value is the choice.
    if (!ownChoice || ownChoice === name || (shared && value)) return (value || ownChoice).slice(0, 200);
    return (ownChoice || value).slice(0, 200);
  })();
  // Same order as labelFor in extract.ts: a heading in the field wrapper comes before the placeholder and the input name.
  const pure = (node) => {
    if (!node) return "";
    if (typeof node.cloneNode !== "function") return flat(node.textContent);
    const copy = node.cloneNode(true);
    if (copy.querySelectorAll) copy.querySelectorAll("input, select, textarea, option, button, [role=option]").forEach((control) => control.remove());
    return flat(copy.textContent);
  };
  const shown = (node) => {
    // As isVisibleNode in extract.ts: a visibility:hidden label keeps its layout box, and must not name the field.
    if (typeof getComputedStyle === "function" && getComputedStyle(node).visibility === "hidden") return false;
    let current = node;
    const body = typeof document !== "undefined" ? document.body : null;
    while (current && current !== body) {
      if (current.offsetParent != null) return true;
      if (typeof getComputedStyle !== "function") return false;
      if (getComputedStyle(current).display !== "contents") return false;
      current = current.parentElement;
    }
    return body != null && current === body;
  };
  const otherControl = (container) => {
    if (!container?.querySelectorAll) return false;
    const ownName = field.name || "";
    for (const node of Array.from(container.querySelectorAll("input, textarea, select"))) {
      if (node === el) continue;
      const nodeType = flat(node.getAttribute?.("type")).toLowerCase();
      const nodeTag = String(node.tagName || "").toLowerCase();
      if (nodeTag === "input" && ["hidden", "submit", "button", "image", "reset"].includes(nodeType)) continue;
      // As isEligibleControl in extract.ts: a hidden control is not another question. A styled radio or checkbox hides
      // its own input, so it still counts while one of its labels or its parent renders.
      const hiddenStyle = (n) => typeof getComputedStyle === "function" && getComputedStyle(n).visibility === "hidden";
      if (node.offsetParent == null || hiddenStyle(node)) {
        if (nodeType !== "radio" && nodeType !== "checkbox") continue;
        const rendered = (proxy) =>
          !!proxy && (typeof proxy.getClientRects !== "function" || proxy.getClientRects().length > 0) && !hiddenStyle(proxy);
        const labels = Array.from(node.labels ?? []);
        if (!labels.some(rendered) && !rendered(node.parentElement)) continue;
      }
      if (typeof node.closest === "function" && node.closest('[class*="autofill" i]')) continue;
      if (nodeType === "radio" && ownName && (node.name || "") === ownName) continue;
      const shell = typeof node.closest === "function" && node.closest('[class*="select__"], .select-shell');
      if (shell && node.getAttribute?.("role") !== "combobox" && el.getAttribute("role") === "combobox") continue;
      return true;
    }
    return false;
  };
  const firstShown = (container, selector) => {
    if (!container?.querySelectorAll) return "";
    const lab = Array.from(container.querySelectorAll(selector)).find((node) => shown(node));
    return lab ? usable(pure(lab)) : "";
  };
  const identity = (() => {
    const named = usable(aria);
    if (named) return named;
    const fromLabel = usable(ownLabel);
    if (fromLabel) return fromLabel;
    const grp = typeof el.closest === "function"
      ? el.closest('[class*="field-entry" i], [class*="fieldEntry" i], [class*="form-group" i], [class*="question" i], [class*="field__" i], [class*="__field" i], fieldset, [class*="field" i]')
      : null;
    if (grp && !otherControl(grp)) {
      const fromGroup = firstShown(grp, 'label, legend, [class*="question-title" i], [class*="heading" i], [class*="label" i], [class*="title" i]');
      if (fromGroup) return fromGroup;
    }
    let parent = el.parentElement;
    for (let i = 0; i < 4 && parent; i += 1, parent = parent.parentElement) {
      if (otherControl(parent)) break;
      const fromParent = firstShown(parent, 'label, legend, [class*="label" i], [class*="title" i], h3, h4, h5');
      if (fromParent) return fromParent;
    }
    return usable(field.placeholder) || usable(field.name);
  })();
  return {
    ref: ref || el.getAttribute("data-co-ref") || "",
    tag,
    type: flat(el.getAttribute("type")).toLowerCase(),
    role: flat(el.getAttribute("role")).toLowerCase() || (tag === "a" ? "link" : tag),
    // `.form` also covers a control placed outside its form by form="id".
    inForm: Boolean(field.form) || el.closest("form") !== null,
    aria,
    placeholder: field.placeholder || "",
    // Capped here because a [role="button"] can wrap a whole section.
    // Known limit: isSubmitControl does not see a submit phrase after character 200.
    text: flat(el.textContent).slice(0, 200),
    value: field.value || "",
    name: field.name || "",
    // Only for the guard: they name a button that is just an icon, and never reach the snapshot line. Same limit as `text`.
    title: flat(el.getAttribute("title")).slice(0, 200),
    alt: flat(el.getAttribute("alt")).slice(0, 200),
    group: (() => {
      const rg = el.closest("[role=radiogroup], fieldset");
      if (!rg) return "";
      const own = flat(rg.getAttribute("aria-label"));
      if (own) return own.slice(0, 200);
      const ids = flat(rg.getAttribute("aria-labelledby")).split(" ").filter(Boolean);
      const named = flat(ids.map((id) => document.getElementById(id)?.textContent || "").join(" "));
      if (named) return named.slice(0, 200);
      return flat(rg.querySelector("legend")?.textContent || "").slice(0, 200);
    })(),
    question: ownLabel,
    option,
    identity,
  };
};

function usableName(text) {
  const t = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(t)) return "";
  if (/^(start typing|select\b|choose|search\b|type\b|--|please select|e\.?g\.?)/i.test(t)) return "";
  return t.slice(0, 200);
}

/** The name extraction would give a text field: `identity`, or the next best name when that fact is missing.
 *
 * @param {ElementFacts | { aria?: string, question?: string, identity?: string }} [facts]
 * @returns {string}
 */
export function listedFieldLabel(facts) {
  return facts?.identity || usableName(facts?.aria) || usableName(facts?.question) || snapshotLabel(facts || {});
}

/**
 * One snapshot line. It names the option when that differs from the label: two radios that share an accessible name
 * would otherwise look the same to the planner.
 *
 * @param {string} ref
 * @param {string} kind
 * @param {string} label
 * @param {string} [option]
 * @returns {string}
 */
export function snapshotChoiceLine(ref, kind, label, option) {
  const choice = option && option !== label ? ` option "${option}"` : "";
  return `[${ref}] ${kind} "${label}"${choice}`;
}

/** The guard's submit wording, passed into the page because armSubmitBlock closes over nothing. */
export const SUBMIT_WORDING = { always: [SUBMIT_RX, CJK_SUBMIT_RX], inForm: [IN_FORM_RX, CJK_IN_FORM_RX] };

/** Stop the element's page from submitting a form, and watch the control the guard is about to clear. Runs in the page.
 *
 *  Reading the element and then clicking it leaves two gaps: the page can turn the control into the submit button while
 *  Playwright waits for it, or in its own click handler, whose default action then submits. So the page itself refuses:
 *  - a gesture on the watched control once it has become a submit control, and a click on any form's own submit
 *    button, before the page's handlers see it;
 *  - every submit event, `form.submit()` and `form.requestSubmit()`.
 *
 *  The block outlives the action, because a handler can validate first and submit a moment later. releaseSubmitBlock()
 *  lifts it before the person takes over. A navigation drops it, and the next action arms the new page.
 *
 *  Known limit: it does not see a handler that sends the application with its own request from a control that never
 *  read as submit, nor one that calls a `submit` it saved before the first action.
 *
 *  @param {Element} el
 *  @param {{ always: RegExp[], inForm: RegExp[] }} wording */
export const armSubmitBlock = (el, wording) => {
  const win = /** @type {any} */ (el.ownerDocument.defaultView);
  // A stop nobody has reported yet belongs to the step before, so it is counted apart from this action's own.
  const previous = win.__coSubmitBlock;
  const late = previous ? previous.late + previous.stopped - previous.read : 0;
  previous?.release();
  const field = /** @type {HTMLInputElement} */ (el);
  const reading = () => [
    el.getAttribute("aria-label"),
    el.getAttribute("title"),
    // The value of a button is its label. The value of a field is the answer.
    el.tagName === "INPUT" ? field.value : "",
    el.textContent,
  ].map((s) => (s || "").normalize("NFC").replace(/\s+/g, " ").trim()).join("\n");
  const pressable = el.matches('button, a, input[type="button"], input[type="reset"], [role="button"], [role="link"]');
  const cleared = pressable ? reading() : "";
  // `.type` and not the attribute: a button that lost its type submits its form.
  const submitsForm = (/** @type {any} */ node) =>
    (node.tagName === "BUTTON" || node.tagName === "INPUT") && (node.type === "submit" || node.type === "image") && !!node.form;
  const becameSubmit = () => {
    if (submitsForm(el)) return true;
    const label = reading();
    // A new label alone is not a submit: a menu button may turn from Open to Close under the pointer.
    if (!pressable || label === cleared) return false;
    const terms = field.form || el.closest("form") ? [...wording.always, ...wording.inForm] : wording.always;
    return label.split("\n").some((name) => terms.some((rx) => rx.test(name)));
  };
  const proto = win.HTMLFormElement.prototype;
  const { submit, requestSubmit } = proto;
  const stop = (/** @type {Event} */ event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    block.stopped++;
  };
  const onGesture = (/** @type {Event} */ event) => {
    const path = event.composedPath();
    // The submit event of a form in a shadow root never reaches the window. The click on its button does.
    if ((path.includes(el) && becameSubmit()) || (event.type === "click" && path.some(submitsForm))) stop(event);
  };
  // A page can keep one of these from an earlier action, so each asks whether ANY block is on now, not its own.
  const guarded = (/** @type {Function} */ original) => /** @this {unknown} */ function (/** @type {unknown[]} */ ...args) {
    const current = win.__coSubmitBlock;
    if (!current) return original.apply(this, args);
    current.stopped++;
    // An old site sends a file off through a frame of its own. That is stopped as well, and the file is not there then.
    if (/** @type {any} */ (this)?.target && win.document.getElementsByName(/** @type {any} */ (this).target)[0]?.tagName === "IFRAME") current.framed++;
  };
  const heldSubmit = guarded(submit);
  const heldRequest = guarded(requestSubmit);
  const gesture = ["pointerdown", "mousedown", "pointerup", "mouseup", "click"];
  const block = {
    stopped: 0,
    framed: 0,
    // How many of `stopped` were already reported. `late` holds the unreported ones of earlier blocks.
    read: 0,
    late,
    actedAt: Date.now(),
    release: () => {
      for (const type of gesture) win.removeEventListener(type, onGesture, true);
      win.removeEventListener("submit", stop, true);
      if (proto.submit === heldSubmit) proto.submit = submit;
      if (proto.requestSubmit === heldRequest) proto.requestSubmit = requestSubmit;
      delete win.__coSubmitBlock;
    },
  };
  // All of it or none: half a block protects nothing, and one that cannot be found again would stop the person's own submit.
  win.__coSubmitBlock = block;
  try {
    for (const type of gesture) win.addEventListener(type, onGesture, true);
    win.addEventListener("submit", stop, true);
    // submit() fires no event at all, so the method itself has to refuse.
    proto.submit = heldSubmit;
    proto.requestSubmit = heldRequest;
    // A frozen prototype ignores the assignment instead of throwing.
    if (proto.submit !== heldSubmit || proto.requestSubmit !== heldRequest) throw new Error("form submission cannot be blocked on this page");
  } catch (error) {
    block.release();
    throw error;
  }
};

/** How many submissions the block stopped since it was armed. Runs in the page when the action is over, so the settling
 *  time starts here: Playwright can wait seconds before it clicks. When there are none yet it waits `ms` first, for a
 *  handler that submits from a later task.
 *
 *  @param {Element} el
 *  @param {number} ms
 *  @returns {Promise<number>} */
const stoppedSubmits = async (el, ms) => {
  const block = /** @type {any} */ (el.ownerDocument.defaultView)?.__coSubmitBlock;
  if (!block) return 0;
  block.actedAt = Date.now();
  if (!block.stopped && ms) await new Promise((resolve) => setTimeout(resolve, ms));
  block.read = block.stopped;
  return block.stopped;
};

/** Submissions stopped after the outcome of their action was read. Each one is returned once.
 *
 *  @param {import("playwright-core").Frame} frame
 *  @returns {Promise<number>} */
export async function takeLateStops(frame) {
  const count = await frame.evaluate(() => {
    const block = /** @type {any} */ (window).__coSubmitBlock;
    if (!block) return 0;
    const unread = block.late + block.stopped - block.read;
    block.late = 0;
    block.read = block.stopped;
    return unread;
  }).catch(() => 0);
  return typeof count === "number" ? count : 0;
}

/** How long the block stays on after the last action: a page that validates over the network submits a moment later. */
const SETTLE_MS = 3000;

/** Lift the block. The person submits from this same page, so this has to run on every way out: see endDrive().
 *
 *  @param {import("playwright-core").Frame} frame
 *  @param {number} [settleMs]
 *  @returns {Promise<number>} the stops nobody has reported, those of the settling time included */
export async function releaseSubmitBlock(frame, settleMs = SETTLE_MS) {
  const left = await frame.evaluate((ms) => {
    const block = /** @type {any} */ (window).__coSubmitBlock;
    return block ? block.actedAt + ms - Date.now() : 0;
  }, settleMs).catch(() => 0);
  if (left > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(left, settleMs)));
  // Read the count in the same step that lifts the block: a submission stopped between the two would go unreported.
  const lift = () => {
    const block = /** @type {any} */ (window).__coSubmitBlock;
    if (!block) return 0;
    block.release();
    return block.late + block.stopped - block.read;
  };
  // A navigation can interrupt the first try and then be abandoned itself, so look once more.
  const late = await frame.evaluate(lift).catch(() => frame.evaluate(lift).catch(() => 0));
  return typeof late === "number" ? late : 0;
}

/** The drive that owns each page. On globalThis because the drive and fill routes can load separate copies of this module.
 *  `ended` means someone else ended it: a newer drive, or the handoff.
 *
 *  @typedef {{ ended: boolean, acting: Promise<unknown>, released?: Promise<number> }} DriveRun
 *  @type {WeakMap<object, DriveRun>} */
const RUNS = (/** @type {any} */ (globalThis).__coApplyDrives ??= new WeakMap());

/** How many handoffs are putting each page in front of the person right now.
 *
 *  @type {WeakMap<object, number>} */
const HANDOFFS = (/** @type {any} */ (globalThis).__coApplyHandoffs ??= new WeakMap());

/** Make the caller the only drive on this page. A client that lost its stream can start a second drive while the first
 *  still runs, and the first to finish would lift the block from under the other. So the older one ends here: it does
 *  not act again, and its cleanup is over before this resolves or never starts.
 *
 *  During a handoff the caller gets a run that has already ended: it would act on the page the person is about to see.
 *
 *  @param {import("playwright-core").Page} page
 *  @returns {Promise<DriveRun>} */
export async function takeDrive(page) {
  if (HANDOFFS.has(page)) return { ended: true, acting: Promise.resolve() };
  const previous = RUNS.get(page);
  const run = { ended: false, acting: previous?.released ?? previous?.acting ?? Promise.resolve() };
  RUNS.set(page, run);
  if (previous) previous.ended = true;
  await run.acting;
  return run;
}

/** Take the block off the page for the person. With `run`, the drive's own cleanup: only if it still owns the page.
 *  Without, the handoff: it ends every drive on the page, also one that starts while the block comes off. Resolves once
 *  the block is off, also when another caller is already taking it off.
 *
 *  @param {import("playwright-core").Page} page
 *  @param {DriveRun} [run]
 *  @returns {Promise<number>} the stops nobody has reported */
export async function endDrive(page, run) {
  let late = 0;
  for (let owner = RUNS.get(page); owner && (!run || owner === run); owner = RUNS.get(page)) {
    if (!run) owner.ended = true;
    owner.released ??= owner.acting.then(() => releaseSubmitBlock(page.mainFrame()));
    late += await owner.released;
    if (RUNS.get(page) === owner) RUNS.delete(page);
  }
  return late;
}

/** Hand the page to the person: end its drive, then `show` the window. No drive starts until the window is shown.
 *
 *  @param {import("playwright-core").Page} page
 *  @param {() => Promise<void>} show */
export async function handOver(page, show) {
  HANDOFFS.set(page, (HANDOFFS.get(page) ?? 0) + 1);
  try {
    await endDrive(page);
    await show();
  } finally {
    const others = (HANDOFFS.get(page) ?? 1) - 1;
    if (others) HANDOFFS.set(page, others);
    else HANDOFFS.delete(page);
  }
}

/**
 * Execute one planner action on our own session, and NEVER submit. Never throws: a failed action is told in `detail`.
 *
 * @param {import("playwright-core").Page} page
 * @param {import("playwright-core").Frame} frame
 * @param {DriveAction} act
 * @param {Set<string>} actionable the refs this turn's snapshot offered; any other ref is refused
 * @returns {Promise<ActionOutcome>}
 */
export async function executeAction(page, frame, act, actionable) {
  let detail = "";
  let note = "";
  /** @type {ActionOutcome["refusal"]} */
  let refusal;
  /** @type {import("playwright-core").ElementHandle<SVGElement | HTMLElement> | null} */
  let handle = null;
  try {
    // The check and the action share ONE element handle: resolving the selector again after the check could act on
    // another node. The page can change since the snapshot, so the element is read again, and one we cannot read is refused.
    const ref = act.ref !== undefined && actionable.has(act.ref) ? act.ref : null;
    handle = ref !== null ? await frame.$(`[data-co-ref="${ref}"]`).catch(() => null) : null;
    // The block goes on BEFORE the read, so a change on either side of the read is seen. A page that cannot be blocked
    // is not acted on.
    const armed = handle ? await handle.evaluate(armSubmitBlock, SUBMIT_WORDING).then(() => true, () => false) : false;
    const now = handle && armed ? await handle.evaluate(factsOf, ref).catch(() => null) : null;
    const label = now ? snapshotLabel(now) : "";
    // The snapshot stored listedFieldLabel, which can fall through to the placeholder, so compare that same value.
    const identity = now ? listedFieldLabel(now) : "";
    const target = now && !isSubmitControl(now) ? handle : null;
    const expected = act.expected;
    const drifted = !!(expected && now && (
      label !== (expected.label || "")
      || (now.group || "") !== (expected.group || "")
      || (now.question || "") !== (expected.question || "")
      || (now.option || "") !== (expected.option || "")
      || (expected.identity !== undefined && identity !== expected.identity)
    ));
    if (act.ref !== undefined && !target) {
      // Three different refusals, told apart: a vanished element must not be called a submit button.
      const named = String(act.ref).slice(0, 24);
      if (ref === null) {
        refusal = "not-offered";
        note = "not offered this turn";
        detail = `blocked ref ${named} (not offered this turn)`;
      } else if (!now) {
        refusal = "gone";
        note = "element gone";
        detail = `blocked ref ${named} (gone)`;
      } else {
        refusal = "submit-control";
        note = "refused to click a submit control (the human submits)";
        detail = `blocked submit "${label.slice(0, 40)}"`;
      }
    } else if (drifted && target) {
      // The question on this node changed while the planner was thinking, and the answer was checked against the old one.
      note = "left blank";
      detail = "blocked a field whose label changed";
    } else if (act.action === "click" && target) {
      detail = `click "${label.slice(0, 40)}"`;
      await target.scrollIntoViewIfNeeded().catch(() => {});
      await Promise.all([page.waitForLoadState("domcontentloaded", { timeout: 8000 }).catch(() => {}), target.click({ timeout: 6000 })]);
    } else if (act.action === "scroll") {
      detail = "scroll";
      await page.evaluate(() => window.scrollBy(0, 700)).catch(() => {});
    } else {
      detail = `unknown action ${act.action}`;
    }
  } catch (e) {
    detail = `${act.action} failed: ${e instanceof Error ? e.message.slice(0, 50) : "err"}`;
  } finally {
    // Read on failure too: a click whose event was dropped can still time out.
    const stopped = handle && !refusal ? await handle.evaluate(stoppedSubmits, act.action === "click" ? 200 : 0).catch(() => 0) : 0;
    if (stopped > 0) {
      refusal = "submit-control";
      note = "stopped the page from submitting the form (the human submits)";
    }
    await handle?.dispose().catch(() => {});
  }
  return { detail, note, refusal };
}
