import type { Page, Frame } from "playwright-core";
import { whatFor } from "./apply-link.mjs";
import { ASKS_A_YES, CONSENT } from "./sensitive-questions.mjs";

export type ApplyField = {
  id: string; // our stable handle, also set as data-co-field on the live element
  type: "text" | "email" | "tel" | "url" | "number" | "date" | "textarea" | "select" | "checkbox" | "radio" | "file" | "password";
  label: string;
  required: boolean;
  options?: string[];
  maxLength?: number;
  value?: string;
  combobox?: boolean; // react-select-style widget: fill it by typing and clicking, not with selectOption
  many?: boolean; // such a widget that takes more than one choice
  dial?: string; // "+91", when the page shows it beside a phone box
  dial_fixed?: boolean; // and nobody can change it there
  dial_list?: boolean; // the list for that code, whatever it is called
  picked?: boolean; // it takes no letters: a calendar opens there
  whole_day?: boolean; // the example in it is a day: "16 July 2018", "dd/mm/yyyy"
  nativeId?: string; // the live element's id or name, to match a job board's schema (Greenhouse)
  nativeName?: string;
};

/** `around`: what stands around these boxes: the buttons of their form, the heading over it, and whether it is only at the edge of the page. */
export type ExtractedForm = { title: string; url: string; fields: ApplyField[]; around?: { buttons: string[]; heading: string; aside: boolean } };

// Read the form's STRUCTURE and TAG each control with a `data-co-field` id on the LIVE page, which the session keeps
// open, so the fill can find each field again. Runs in the page, so it cannot import anything.
// `known`: what I read here before. Such a field keeps its id, also when the page drew it anew, and the id of any other one starts with "new".
export async function extractForm(ctx: Page | Frame, known: ApplyField[] = []): Promise<ExtractedForm> {
  const data = await ctx.evaluate(({ known, consent, asksYes }) => {
    const normalize = (s: string | null | undefined) => (s || "").replace(/\s+/g, " ").trim();
    // Only for what is shown. A trailing star is read on the full text, before this cut.
    const clean = (s: string | null | undefined) => normalize(s).slice(0, 160);
    // A question is shown whole: its last words are often the instruction ("in 2-3 sentences").
    const title = (s: string | null | undefined) => normalize(s).replace(NEEDED, "$1").replace(/^required\.\s?(?=\p{Lu})/iu, "").slice(0, 600);
    /** The word that a screen reader gets behind the star: "First name*Required" (Teamtailor). */
    const NEEDED = /(?<=\S\s*)([*\u2731])(?:(?:required|mandatory|erforderlich|pflichtfeld|obligatoire|requis|obligatorio|requerido|obrigatório|obbligatorio|verplicht|wymagane|obligatorisk\w*)(?=\s|$)|\s+\(?(?:required|mandatory)\)?$)/i;
    const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s.trim());
    // placeholders that pose as labels (Ashby, react-select)
    const isGenericPh = (s: string) => /^(start typing|select\b|choose|search\b|type\b(?=.)|--|-\s?none\s?-|please select|e\.?g\.?)/i.test(s.trim());
    const named = (s: string | null | undefined) => {
      const t = (s || "").trim();
      return /[\p{L}\p{N}]/u.test(t) && !isUuid(t) && !isGenericPh(t) ? t : ""; // the star of a neighbour is no name
    };
    // A control's own name is a last resort: "linkedin_url" says something, "cards[1][field1]" and "upload_2" do not.
    const readable = (name: string) => (/\d|\[/.test(name) ? "" : named(name));
    // "Attach", "Upload file", "Drop files here": what to do with a file box, not what it is for.
    const onlyUpload = (s: string) => !normalize(s).toLowerCase().replace(/\([^)]*\)/g, " ").replace(/\b(attach|upload|browse|choose|select|add|drop|drag|click|tap|or|and|to|from|here|a|an|the|your|files?|documents?|attachments?|computer|device|options?|on|no|chosen|selected|max|manually|enter)\b/g, " ").replace(/[^\p{L}]+/gu, "");
    const A_CV = /r[eé]sum[eé]|\bcv\b|lebenslauf/i, OTHER_FILE = /letter|portfolio|sample|certificat|transcript|diploma|degree|photo|picture|passport|payslip|proof|\bids?\b/i;
    // A wrapping <label>Gender<select>…</select></label> would swallow all option text (Lever), so controls go first.
    const pure = (node: Element | null): string => {
      if (!node) return "";
      const c = node.cloneNode(true) as Element;
      c.querySelectorAll?.("input, select, textarea, option, button, a[class*='btn' i], [role=option], [role=radio], [role=checkbox], [role=switch], [class*='menu' i], [class*='select2' i]").forEach((n) => n.remove());
      // A code that makes each label different for a screen reader, new at every visit (Clinch): "Last Name 673498e2".
      c.querySelectorAll?.("span").forEach((n) => /^(?=\D*\d)[0-9a-f]{8}$/.test(n.textContent!.trim()) && n.remove());
      return normalize(c.textContent);
    };
    // A heading that also wraps the radios: drop each option's label, so a star after the question stays at the end.
    const textWithoutRadios = (node: Element): string => {
      const copy = node.cloneNode(true) as Element;
      copy.querySelectorAll("input[type=radio]").forEach((radio) => {
        const id = (radio as HTMLInputElement).id;
        const wrapped = radio.closest("label");
        if (wrapped && wrapped !== copy && copy.contains(wrapped)) wrapped.remove();
        else radio.remove();
        if (!id) return;
        copy.querySelectorAll("label").forEach((label) => {
          if (label !== copy && label.getAttribute("for") === id) label.remove();
        });
      });
      return normalize(copy.textContent);
    };

    // A part of the page can keep its boxes to itself (shadow DOM), and no search of the page goes in there. One for cookies or a chat is no form.
    const hosts = Array.from(document.querySelectorAll("*")).filter((one) => one.shadowRoot);
    /** Everything in here that fits, in the order of the page, such parts included. */
    const deep = (css: string, root: Document | Element | ShadowRoot = document): Element[] => {
      if (root.getRootNode() === document && !hosts.some((one) => root.contains(one))) return Array.from(root.querySelectorAll(css));
      const found: Element[] = [];
      const walk = (at: Document | Element | ShadowRoot) => {
        into(at as Element);
        for (const one of Array.from(at.querySelectorAll("*"))) {
          if (one.matches(css)) found.push(one);
          into(one);
        }
      };
      const into = (one: Element) => { if (one.shadowRoot && !/cookie|consent|usercentrics|onetrust|chat|intercom/i.test(`${one.localName} ${one.id}`)) walk(one.shadowRoot); };
      walk(root);
      return found;
    };
    const hostOf = (el: Element) => (el.getRootNode() as ShadowRoot).host as Element | undefined;
    const closest = (el: Element | undefined, css: string): Element | null => (el ? el.closest(css) ?? closest(hostOf(el), css) : null);
    const isIn = (el: Element | undefined, box: Element): boolean => !!el && (box.contains(el) || isIn(hostOf(el), box));
    /** Where the words with an id are for this control. */
    const near = (el: Element) => el.getRootNode() as Document | ShadowRoot;

    // The field WRAPPER. Not a bare `div`: that matches the direct parent, and the real label is one wrapper up.
    function fieldGroup(el: Element): Element | null {
      return el.closest(
        '[class*="field-entry" i], [class*="fieldEntry" i], [class*="form-group" i], [class*="question" i], [class*="field__" i], [class*="__field" i], fieldset, [class*="field" i]',
      );
    }

    const drawn = (node: Element | null) =>
      !!node && node.getClientRects().length > 0 && getComputedStyle(node).visibility !== "hidden";

    // A box only software would find: whoever fills it in is taken for a robot, so it is never read, shown or filled. A
    // menu's own typing box can be tiny, and a file box is often hidden under a drawn button, so neither is judged by
    // how it looks.
    function isTrap(node: Element): boolean {
      const type = ((node as HTMLInputElement).type || "").toLowerCase();
      if (["file", "radio", "checkbox"].includes(type) || node.getAttribute("role") === "combobox") return false;
      const said = `${Array.from((node as HTMLInputElement).labels ?? []).map((l) => l.textContent).join(" ")} ${node.getAttribute("aria-label") ?? ""}`;
      if (/\b(ro)?bots? only\b|\bif you(['\u2019]| a)re (a )?human\b|\bleave th(is|e) (field|box) (blank|empty)(?! (if|when|unless))\b/i.test(said)) return true;
      if (/honey-?_?pot|beecatcher|bot-?_?field/i.test(`${node.id} ${node.getAttribute("name") ?? ""} ${node.getAttribute("data-automation-id") ?? ""} ${node.className}`)) return true;
      // A styled list keeps the page's own list hidden beside what it draws, and that one is real.
      if (node.tagName === "SELECT" || node.parentElement?.querySelector('[role="combobox"], [aria-haspopup]')) return false;
      const box = node.getBoundingClientRect();
      if (box.width < 5 || box.height < 5 || box.right + scrollX <= 0 || box.bottom + scrollY <= 0) return true;
      for (let at: Element | null = node; at && at !== document.body; at = at.parentElement) {
        const style = getComputedStyle(at);
        if (style.opacity === "0" && node.getAttribute("tabindex") === "-1") return true;
        // Hidden from a screen reader with nothing else in there, or cut down to nothing by its own box.
        if (at.getAttribute("aria-hidden") === "true" && at.querySelectorAll("input:not([type=hidden]), textarea, select").length <= 1) return true;
        const cut = at.getBoundingClientRect();
        if (at !== node && style.overflow !== "visible" && (cut.width < 5 || cut.height < 5)) return true;
      }
      return false;
    }

    // A hidden trap or an autofill helper is not a second question, and must not knock out the wrapper's title.
    /** A box that only says "Years", "Months" or "INR", beside the one it is about. */
    const isUnit = (node: Element) => node.matches("input[readonly]") && ((said) => /^(?:years?|months?|weeks?|days?)$/i.test(said) || (/currency\]?$/i.test((node as HTMLInputElement).name) && /^(?:\p{L}{3}|[€$£₹])$/u.test(said)))((node as HTMLInputElement).value.trim());
    /** What such a box beside this one says, and the part that holds the two. */
    function unitBeside(el: Element): { part: Element | null; unit?: string } {
      let part = el.parentElement;
      for (let i = 0; i < 3 && part && !hasOtherControl(part, el) && !Array.from(part.querySelectorAll("input")).some(isUnit); i++) part = part.parentElement;
      return { part, unit: part && !hasOtherControl(part, el) ? (Array.from(part.querySelectorAll("input")).find(isUnit) as HTMLInputElement | undefined)?.value.trim().replace(/^(?:\p{L}{4,}|day)$/iu, (time) => time.toLowerCase()) : undefined };
    }
    /** The other half of a pay with a name for each: "expectedSalary.amount" and "expectedSalary.currency". */
    const otherHalf = (el: Element, half: "amount" | "currency") => {
      const [, of, dot, which, end] = (el as HTMLInputElement).name?.match(/^(.*\w)([._[-]+)(amount|currency)(\]?)$/i) ?? [];
      return which && which.toLowerCase() !== half ? deep("input, select").find((one) => (one as HTMLInputElement).name === `${of}${dot}${half}${end}`) : undefined;
    };

    function isEligibleControl(node: Element): boolean {
      const tag = node.tagName.toLowerCase();
      const type = ((node as HTMLInputElement).type || "").toLowerCase();
      if (tag === "input" && ["hidden", "submit", "button", "image", "reset"].includes(type) || isUnit(node)) return false;
      // A visibility:hidden panel keeps its layout box, so offsetParent alone is not enough.
      if ((node as HTMLElement).offsetParent === null || getComputedStyle(node).visibility === "hidden") {
        // A styled radio, checkbox or file box hides its own <input>, so it still counts while one of its labels or its
        // wrapper renders. Inside a hidden container (Recruitee's "Apply" tab) it does not: a few hidden radios would
        // pass as the form, and the real one would never be opened.
        if (type !== "radio" && type !== "checkbox" && type !== "file") return false;
        const labels = Array.from((node as HTMLInputElement).labels ?? []);
        if (!labels.some(drawn) && !drawn(node.parentElement ?? hostOf(node) ?? null)) return false;
      }
      // The helper has one box. Many sites use the word in the styles of their real boxes: "no-autofill-highlight", "[--ui-autofill-bg:white]".
      let helper = node.closest('[class*="autofill" i]');
      while (helper && !(helper.getAttribute("class") ?? "").split(/\s+/).some((name) => /autofill/i.test(name) && !/[:[]|no-?autofill/i.test(name))) helper = helper.parentElement?.closest('[class*="autofill" i]') ?? null;
      if (helper && helper.querySelectorAll("input:not([type=hidden]), textarea, select").length < 2) return false;
      return !handsOn(node) && !isTrap(node);
    }

    /** The box that hands the choice on to the form, beside a list or a choice that the page draws itself (Material UI, Workable, Radix). What is drawn is the question. */
    const handsOn = (node: Element) => node.matches('input[aria-hidden="true"][tabindex="-1"]') && Array.from(node.parentElement?.children ?? []).some((one) => isList(one) || !!one.querySelector('[role="combobox"]') || (node.matches("[type=radio], [type=checkbox]") && one.matches(DRAWN) && !one.contains(node)));

    /** A choice that the page draws itself, with no real box in it. */
    const DRAWN = ':is([role="radio"], [role="checkbox"], [role="switch"], button[aria-pressed]):not(input)';
    const TOOLS = '[role="toolbar"], [class*="toolbar" i], nav, header';
    const PRESSED = "button[aria-pressed]:not([role=radio], [role=checkbox], [role=switch])";
    const byId = (el: Element, id: string | null) => pure(id ? near(el).getElementById(id) : null);
    /** What such a choice says: in it, in its label, or beside it where the box around both holds no other. */
    const saysChoice = (el: Element) => pure(el) || normalize(el.getAttribute("aria-label")) || pure(el.id ? near(el).querySelector(`label[for="${CSS.escape(el.id)}"]`) : null) || pure(el.closest("label")) || (el.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => byId(el, id)).join(" ").trim()
      || (el.parentElement && deep(`input, ${DRAWN}`, el.parentElement).filter((one) => !handsOn(one)).length === 1 ? pure(el.parentElement) : "");
    const labelsOf = (el: Element) => [...Array.from((el as HTMLInputElement).labels ?? []), el.closest("label"), el.id ? near(el).querySelector(`label[for="${CSS.escape(el.id)}"]`) : null].filter((one): one is Element => !!one);
    /** What stands between the first and the last of these that is no word of theirs. Another control is as good as a word, and so is a picture that says something. */
    function wordsBetween(all: Element[], says: (one: Element) => string): string {
      const outermost = (el: Element): Element => (hostOf(el) ? outermost(hostOf(el)!) : el);
      const at = all.some((one) => near(one) !== near(all[0])) ? all.map(outermost) : all; // each can be in a part of its own
      const [first, last, theirs] = [at[0], at[at.length - 1], new Set<Node>([...at, ...at.flatMap(labelsOf)])];
      const range = document.createRange();
      range.setStartBefore(first);
      range.setEndAfter(last);
      const walk = document.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (node) => (theirs.has(node) || node.nodeName === "SCRIPT" || node.nodeName === "STYLE" ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
      let words = "";
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        if (!(first.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
        if (last.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) break;
        if (node.nodeType === Node.TEXT_NODE) words += node.textContent;
        else if ((node as Element).matches('input:not([type=hidden], [aria-hidden="true"]), textarea, select, [contenteditable]')) return "another";
        else words += (node as Element).getAttribute("alt") ?? "";
      }
      // The words of a choice can also stand beside it, in a box that holds the two of them.
      return normalize(all.filter((one) => !labelsOf(one).length && !pure(one)).map(says).reduce((left, one) => left.replace(one, ""), normalize(words)));
    }
    /** What a box around controls is called: by itself, or by a label that is for it. */
    const nameOf = (box: Element) => normalize(box.getAttribute("aria-label")) || (box.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => byId(box, id)).join(" ").trim() || pure(box.id ? near(box).querySelector(`label[for="${CSS.escape(box.id)}"]`) : null);
    /** A box that says which choices belong together. */
    const GROUP = '[role="radiogroup"], [role="group"], fieldset, [aria-label], [aria-labelledby]';
    const groupOf = (el: Element) => el.parentElement?.closest(GROUP);
    const boxes = new Map<Element, Element | null>();
    /** The box around choices that do not say which ones belong together: as far out as every choice differs and nothing stands between them, and never past a group. */
    function boxAround(el: Element, css: string, says: (one: Element) => string): Element | null {
      if (boxes.has(el)) return boxes.get(el)!;
      let found: Element | null = null;
      let held = [el];
      for (let box = el.parentElement; box && box !== document.body && box.tagName !== "FORM"; box = box.parentElement) {
        const all = deep(css, box).filter((one) => !one.closest(TOOLS));
        if (all.length > held.length) {
          if (all.some((one) => groupOf(one) !== groupOf(el)) || new Set(all.map(says)).size < all.length || wordsBetween(all, says)) break;
          [found, held] = [box, all];
        }
        if (box.matches(GROUP)) break;
      }
      for (const one of held) boxes.set(one, found);
      return found;
    }
    /** The box around the choices of one question. A box to tick and a switch have none: each can be a question by itself. */
    const choiceBox = (el: Element) => (el.matches('[role="radio"]') ? closest(el, '[role="radiogroup"]') ?? boxAround(el, '[role="radio"]:not(input)', saysChoice) : el.matches(PRESSED) ? boxAround(el, PRESSED, saysChoice) : null);
    const WRITES = 'textarea, [contenteditable], input[type="file"]';
    /** Bold and Italic at a box to write in, "Upload a file" and "Paste text" at one for a file: these are about how to answer. A box that a choice opened has words of its own in front. */
    function saysHow(box: Element): boolean {
      let out = box;
      while (out.parentElement && out.parentElement !== document.body && normalize(out.textContent) === normalize(box.textContent)) out = out.parentElement;
      return deep(WRITES, out).some((one) => {
        const range = document.createRange();
        const before = !!(one.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING);
        range.setStartAfter(before ? one : box);
        range.setEndBefore(before ? box : one);
        return !box.contains(one) && !normalize(range.toString());
      });
    }
    const asks = new Map<Element, boolean>();
    /** Buttons of which one is down when the page opens can also be the steps of the form, or how a list is shown. What I read as a question before stays one. */
    function isQuestion(box: Element): boolean {
      if (!asks.has(box)) {
        asks.set(box, true); // groupLabel asks for it too
        const all = deep(PRESSED, box);
        asks.set(box, (!saysHow(box) && !all.some((one) => one.getAttribute("aria-pressed") === "true")) || known.some(({ label }) => label === title(groupLabel(all[0], all.map(saysChoice)))));
      }
      return asks.get(box)!;
    }
    /** The real box that this one is only the picture of, in the same label. */
    const drawnOver = (el: Element) => {
      const box = el.closest("label") ?? el.parentElement!;
      const [real, more] = Array.from(box.querySelectorAll(el.matches('[role="radio"]') ? "input[type=radio]" : "input[type=checkbox]")).filter(isEligibleControl);
      if (!real || more || deep(DRAWN, box).length > 1) return false;
      const [own, its] = [saysChoice(el), pure(labelsOf(real)[0] ?? null)];
      return !own || !its || own === its;
    };
    // A button that stays pressed can be anything: bold letters, a password to show. It is a choice beside another one, and not where a box to tick stands behind the two (Ashby).
    const isChoice = (el: Element) => el.matches(DRAWN) && !el.querySelector("input") && (el.matches(PRESSED) ? !el.closest(TOOLS) && !el.parentElement!.querySelector("input[type=checkbox]") && !!choiceBox(el) && isQuestion(choiceBox(el)!) : !drawnOver(el));

    // Radios and checkboxes group by name within one form only: a newsletter's "consent" box is not ours.
    const sameForm = (a: Element, b: Element) => (a as HTMLInputElement).form === (b as HTMLInputElement).form;
    // Radios without a name (none, or name="") belong together only by the box around them.
    const radioBox = (radio: Element) => radio.closest('[role="radiogroup"], fieldset') ?? ((radio as HTMLInputElement).name ? null : boxAround(radio, "input[type=radio]", (one) => pure((one as HTMLInputElement).labels?.[0] ?? null) || (one as HTMLInputElement).value));
    const sameRadios = (a: Element, b: Element) => near(a) === near(b) && sameForm(a, b) && (a as HTMLInputElement).name === (b as HTMLInputElement).name
      && (!!(a as HTMLInputElement).name || radioBox(a) === radioBox(b));

    // Another control in this box means that its first label belongs to someone else.
    function hasOtherControl(container: Element, el: Element): boolean {
      const ownName = (el as HTMLInputElement).name;
      for (const node of deep(`input, textarea, select, ${DRAWN}`, container)) {
        if (isIn(node, el) || !isEligibleControl(node)) continue;
        if (node.matches(DRAWN)) {
          const box = isChoice(node) && choiceBox(node);
          if (box === false || (box && box === choiceBox(el))) continue;
          return true;
        }
        const type = ((node as HTMLInputElement).type || "").toLowerCase();
        if ((type === "radio" || type === "checkbox") && ownName && (node as HTMLInputElement).name === ownName) continue;
        if (type === "radio" && (el as HTMLInputElement).type === "radio" && !ownName && radioBox(el) && sameRadios(el, node)) continue;
        const dummy = node.closest('[class*="select__"], .select-shell') && node.getAttribute("role") !== "combobox";
        if (dummy && el.getAttribute("role") === "combobox") continue;
        return true;
      }
      return false;
    }

    // display:none and display:contents both have no box, but the text of the second is on screen, so walk up until an
    // ancestor has one.
    function isVisibleNode(node: Element): boolean {
      // A visibility:hidden label keeps its layout box, and the walk below would accept it.
      if (getComputedStyle(node).visibility === "hidden") return false;
      let current: HTMLElement | null = node as HTMLElement;
      while (current && current !== document.body) {
        if (current.offsetParent !== null) return true;
        if (getComputedStyle(current).display !== "contents") return false;
        current = current.parentElement;
      }
      return current === document.body;
    }

    let controls: Element[] | undefined;
    /** Whether these words stand beside this control or above it. Behind the control before it, or over the next column, they are for another one. `over`: they can be for a whole row of choices, which is as wide as it likes. */
    function standsBy(words: Node, el: Element, over: boolean): boolean {
      const range = document.createRange();
      range.selectNode(words);
      const [at, box] = [range.getBoundingClientRect(), el.getBoundingClientRect()];
      const middle = (at.top + at.bottom) / 2;
      const inLine = (one: DOMRect) => one.top < middle && middle < one.bottom;
      if (box.width < 2 || inLine(box)) return true; // a file box is often hidden under its button
      if (!over && at.left >= box.right) return false;
      controls ??= Array.from(document.querySelectorAll("input:not([type=hidden]), textarea, select"));
      const before = controls[controls.indexOf(el) - 1]?.getBoundingClientRect();
      if (!before || before.width < 2) return true;
      return inLine(before) ? at.left < before.left : over || box.top - at.bottom <= at.top - before.bottom + 8;
    }

    /** The words just before a control, on a plain page that has no labels. Not past another control, a label (it can be of either) or a heading of the page. */
    function wordsBefore(el: Element, over = false, most = 300): string {
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT); // a page can have comments in between
      walk.currentNode = el;
      let words = "";
      for (let node = walk.previousNode(); node; node = walk.previousNode()) {
        const at = node.nodeType === Node.TEXT_NODE ? node.parentElement! : node as Element;
        if (at.closest("svg")) continue; // a drawing can hold the name of its file
        if ((el as HTMLInputElement).type === "file" && at.closest("label, button") && onlyUpload(at.closest("label, button")!.textContent || "")) continue; // its own button
        if (at.closest("label, h1, h2, button, select, textarea, script, style, [contenteditable]") || (node === at && at.matches("input, form, table"))) break;
        if (node !== at && isVisibleNode(at)) words = (standsBy(node, el, over) ? node.textContent : "") + words;
        else if (/[\p{L}\p{N}]/u.test(words) && getComputedStyle(at).display !== "inline") break;
      }
      return normalize(words).length <= most ? words : "";
    }

    /** The words right after a box to tick: <input type="radio"> Yes <input type="radio"> No. With "Yes" and "No" in front of their boxes there are none, or "No" would press Yes. */
    function wordsAfter(el: Element): string {
      let words = "";
      let last = "";
      let next: HTMLInputElement | null = null;
      for (let node = el.nextSibling as Element | null; node && (node.nodeType === Node.TEXT_NODE || node.matches?.("b, i, em, strong, span, font, a, input[type=radio], input[type=checkbox]")); node = node.nextSibling as Element | null) {
        if (node.nodeName === "INPUT") [next, last] = [next ?? node as HTMLInputElement, ""];
        else {
          last += node.textContent;
          if (!next) words += node.textContent;
        }
      }
      const plain = (text = "") => normalize(text).toLowerCase();
      return plain(last) && plain(words) !== plain(next?.value) ? words : "";
    }

    /** The code of a country that the page shows in front of a phone box. One in a button follows the number that is typed. */
    function dialBeside(el: Element): { dial?: string; dial_fixed?: boolean } {
      let box = el.parentElement;
      for (let out = 0; out < 3 && box && box.tagName !== "FORM" && !hasOtherControl(box, el); out++, box = box.parentElement) {
        const texts = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        for (let text = texts.nextNode(); text; text = texts.nextNode()) {
          const [, dial] = normalize(text.textContent).match(/^\(?(\+\d{1,3})\)?$/) ?? [];
          if (dial && isVisibleNode(text.parentElement!)) return { dial, dial_fixed: !text.parentElement!.closest('button, [role="button"], [role="combobox"], [tabindex], [class*="iti" i], [class*="flag" i]') };
        }
      }
      return {};
    }
    /** The box for text that a small drawn list stands in front of, on one line: "Mr" before a name, "+91" before a number. */
    const boxBehind = (list: Element) => Array.from(document.querySelectorAll("input:not([type=hidden])")).find((el) => {
      const [at, box] = [list.getBoundingClientRect(), el.getBoundingClientRect()];
      return at.width < box.width && at.right <= box.left + 4 && box.left - at.right < 32 && at.top < box.bottom && box.top < at.bottom && isEligibleControl(el);
    });
    const saysCode = (list: Element) => /^\(?\+\d{1,3}\)?$/.test(normalize(list.textContent));
    /** The name of a drawn list. One label over the list and the box behind it is of the box. */
    function listName(list: Element): string {
      const [label, box] = [labelFor(list), boxBehind(list)];
      return !box || (label && labelFor(box) !== label) ? label : saysCode(list) ? "Country code" : "";
    }
    /** The list of codes that shares a box named "phone" with the number. It can be called "Country" there. */
    const isDialList = (el: Element) => {
      if (isList(el) && saysCode(el) && boxBehind(el)) return true;
      // The list can have a box of its own in there, named "phone-input__country".
      for (let box = el.closest('[class*="phone" i]'); box; box = box.parentElement?.closest('[class*="phone" i]') ?? null) {
        if (Array.from(box.querySelectorAll("input:not([type=hidden]), select, button[role=combobox]")).some((other) => other !== el && ((other as HTMLInputElement).type === "tel" || /phone|mobile/i.test(`${other.id} ${(other as HTMLInputElement).name}`)) && isEligibleControl(other))) return true;
      }
      return undefined;
    };

    /** The control that a page hides behind another it draws in its place (Chosen, an editor), with its label. */
    function behind(el: Element): { label: string; over: Element } | null {
      const over = el.nextElementSibling;
      const label = Array.from((el as HTMLSelectElement).labels ?? []).find(isVisibleNode);
      return label && over && !drawn(el) && drawn(over) ? { label: pure(label), over } : null;
    }
    const editors = new Map<Element, { label: string; of: Element }>();
    for (const of of Array.from(document.querySelectorAll("textarea"))) {
      const hidden = behind(of);
      const inside = hidden ? of.parentElement!.querySelectorAll("[contenteditable]") : [];
      if (hidden && inside.length === 1) editors.set(inside[0], { label: hidden.label, of });
    }

    /** The label over a box, or in front of it, that belongs to nothing by itself: a row of labels stands over a row of boxes. */
    function labelNear(el: Element): string {
      const box = el.getBoundingClientRect();
      const boxes = Array.from(document.querySelectorAll("input:not([type=hidden]), textarea, select")).filter((one) => one !== el && isEligibleControl(one)).map((one) => one.getBoundingClientRect());
      let near = { far: 60, label: "" };
      for (const node of Array.from(document.querySelectorAll('label, [class*="label" i]'))) {
        if (!isVisibleNode(node) || node.querySelector('input, textarea, select, label, [class*="label" i]') || (node as HTMLLabelElement).control) continue;
        const at = node.getBoundingClientRect();
        const over = at.bottom <= box.top + 4 && at.left < box.right && at.right > box.left && at.left > box.left - 24;
        const middle = (at.top + at.bottom) / 2;
        const before = box.top < middle && middle < box.bottom && at.right <= box.left + 4;
        const between = boxes.some((one) => (over ? one.top >= at.bottom - 4 && one.bottom <= box.top + 4 && one.left < box.right && one.right > box.left : one.left >= at.right - 4 && one.right <= box.left + 4 && one.top < middle && middle < one.bottom));
        const far = over ? box.top - at.bottom : (box.left - at.right) / 4; // the words of a line can stand further off
        if ((over || before) && !between && far < near.far) near = { far, label: pure(node) };
      }
      return near.label;
    }
    /** One label over two boxes, "Country Code | Phone Number" (MyNextHire): the part that is meant for this one. */
    function codeOrPhone(el: Element): string {
      for (let i = 0, row = el.parentElement; i < 3 && row && row.tagName !== "FORM"; i++, row = row.parentElement) {
        const boxes = Array.from(row.querySelectorAll("input, select, textarea")).filter(isEligibleControl);
        const [, code, phone] = pure(row.querySelector("label")).match(/^((?:(?:country|isd|dial(?:l?ing)?) )?code)\s*(?:[|/&,+]|and\b)\s*((?:phone|mobile|contact)(?: (?:number|no\b))?)/i) ?? [];
        if (code && boxes.length === 2) return el === boxes[0] ? code : phone;
      }
      return "";
    }
    /** What a box says by itself that it is for. A heading over the first box of a part is the name of the part. */
    const SAYS = /^(?:your |enter (?:your )?|contact )?(?:(?:first|last|full|family|given|legal)?[ _-]?name|sur[ _-]?name|e[ _-]?mail(?:[ _-]?address)?|(?:phone|mobile|telephone)(?:[ _-]?number)?|city|country|location|(?:linked[ _-]?in|git[ _-]?hub)(?:[ _-]?(?:url|profile))?|website|portfolio)$/i;
    const ownWords = (el: Element) => [(el as HTMLInputElement).placeholder, readable((el as HTMLInputElement).name ?? "").replace(/([a-z])([A-Z])/g, "$1 $2"), readable(el.id).replace(/([a-z])([A-Z])/g, "$1 $2")].map((one) => normalize(one)).find((one) => SAYS.test(one)) ?? "";
    const ABOUT_THEM = /^(?:(?:your|you|yourself|me|my|the|basic|personal|contact|general|candidate|applicant|application|profile|about|details?|information|info|data|and|apply|for|this|job|role|now|here|step\d*|\d+|persönliche|kontakt(?:daten)?|angaben|daten|ihre|zu|zur|person|über|dich|sie|informations|personnelles|coordonnées|vos|mes|datos|personales|contacto|dados|pessoais|contato|persoonlijke|gegevens)(?:[\s:&.]+|$))+$/i;
    /** This title for a box, or the box's own word where the title is of the part: "Personal details" over "full_name". Never where it can be of somebody else. */
    const titleOr = (node: Element, el: Element) => (!node.matches('label, legend, [class*="label" i]') && ABOUT_THEM.test(pure(node)) && ownWords(el)) || pure(node);

    /** A list that the page draws itself, and that is opened with a click. */
    const isList = (el: Element) => el.matches('button[role="combobox"], button[aria-haspopup="listbox"], :is(a, div, span)[role="combobox"][aria-haspopup="listbox"]') && !el.querySelector("input");

    const labels = new Map<Element, string>();
    const labelFor = (el: Element, isFile = (el as HTMLInputElement).type === "file") => labels.get(el) ?? labels.set(el, readLabel(el, isFile)).get(el)!;
    function readLabel(el: Element, isFile: boolean): string {
      if (editors.has(el)) return editors.get(el)!.label;
      const ok = (s: string | null | undefined) => (isFile && onlyUpload(s || "") ? "" : named(s));
      const group = isFile && el.closest('[role="group"]');
      if (group && !hasOtherControl(group, el)) {
        const t = (group.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => pure(near(el).getElementById(id))).join(" ");
        if (ok(t)) return t;
      }
      const id = (el as HTMLElement).id;
      const its = id ? near(el).querySelector(`label[for="${CSS.escape(id)}"]`) : null;
      const aria = el.getAttribute("aria-label");
      // "Country Select One Required" is its label with what the list says now.
      if (its && ok(pure(its)) && isList(el) && normalize(aria).toLowerCase().startsWith(pure(its).toLowerCase().replace(/[\s*\u2731]+$/, ""))) return pure(its);
      // "Month" and "Year" are parts of a date, which has its name on the box around them.
      const date = /^(month|day|year)$/i.test(normalize(aria)) && el.closest("fieldset")?.querySelector("legend");
      if (date) return `${pure(date).replace(/\s*[*\u2731]$/, "")} ${normalize(aria).toLowerCase()}${starred(pure(date)) ? "*" : ""}`;
      // "Amount", "Currency" and "Payment period" are parts of one pay in the same way (Personio).
      const pay = /^(?:amount|currency|(?:pay(?:ment)? )?(?:period|frequency))$/i.test(normalize(aria)) && el.closest('[role="group"][aria-labelledby], fieldset');
      const ofPay = pay && ((pay.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => byId(el, id)).join(" ").trim() || pure(pay.querySelector("legend")));
      if (ofPay) return `${ofPay.replace(/\s*[*\u2731]$/, "")}: ${normalize(aria).toLowerCase()}${starred(ofPay) ? "*" : ""}`;
      if (ok(aria)) return aria!;
      const labelledby = el.getAttribute("aria-labelledby");
      if (labelledby) {
        // A list can name itself after its label, with what it says now behind it.
        const t = labelledby.split(/\s+/).map((id) => near(el).getElementById(id)).filter((node) => node && !el.contains(node)).map((node) => node!.textContent).join(" ");
        if (ok(t)) return t;
      }
      if (its && ok(pure(its))) return pure(its);
      const parentLabel = el.closest("label");
      if (parentLabel && ok(pure(parentLabel))) return pure(parentLabel);
      // the question title inside the field wrapper
      const grp = fieldGroup(el);
      if (grp && !hasOtherControl(grp, el)) {
        const lab = Array.from(grp.querySelectorAll(
          'label, legend, [class*="question-title" i], [class*="heading" i], [class*="label" i], [class*="title" i]',
        )).find((node) => isVisibleNode(node) && (!isFile || ok(pure(node))));
        if (lab && ok(pure(lab))) return titleOr(lab, el);
      }
      // The part that keeps a box to itself is a box around it too. There a file can have its name in a heading of the second rank.
      let c = el.parentNode as Element | null;
      for (let i = 0; i < 4 && c && c.nodeType !== Node.DOCUMENT_NODE; i++, c = c.parentNode as Element | null) {
        if (hasOtherControl(c, el)) break;
        const lab = Array.from(c.querySelectorAll(`label, legend, [class*="label" i], [class*="title" i], h3, h4, h5${isFile && hosts.length ? ", h2" : ""}`))
          .find((node) => isVisibleNode(node) && (!isFile || ok(pure(node))));
        if (lab && ok(pure(lab))) return titleOr(lab, el);
      }
      // The words can stand outside of the part that keeps this box to itself.
      const host = hostOf(el);
      if (host && !hasOtherControl(host, el)) {
        const outside = [host.getAttribute("label"), pure(host), labelFor(host, isFile)].find((text) => ok(text) && normalize(text).length <= 300);
        if (outside) return outside;
      }
      // One label over a box for the years and a list for the months, each with its unit beside it.
      let { part, unit } = unitBeside(el);
      for (let i = 0; i < 5 && unit && part && part.tagName !== "FORM"; i++, part = part.parentElement) {
        const lab = pure(Array.from(part.querySelectorAll("label")).reverse().find((node) => el.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING && isVisibleNode(node) && ok(pure(node))) ?? null);
        if (lab) return `${lab.replace(/\s*[*\u2731]$/, "").replace(/\s*\((?:in )?(?:years?|months?|weeks?|days?)\)$/i, "")} (${unit})${starred(lab) ? "*" : ""}`;
      }
      const amount = otherHalf(el, "amount");
      if (amount) return `${labelFor(amount).replace(/\s*[*\u2731]$/, "")}: currency`;
      const beside = isFile ? "" : codeOrPhone(el) || labelNear(el);
      if (ok(beside)) return beside;
      const ph = (el as HTMLInputElement).placeholder;
      if (ok(ph)) return ph;
      // The label of a row can stand further out, over a small list and this box.
      if (!isFile && el.matches("input:not([type=radio], [type=checkbox]), textarea")) {
        for (let i = 0, row = el.parentElement; i < 8 && row && row.tagName !== "FORM" && !hasOtherControl(row, el); i++, row = row.parentElement) {
          if (Array.from(row.querySelectorAll("*")).some((one) => isList(one) && isVisibleNode(one) && boxBehind(one) !== el)) break;
          const lab = Array.from(row.querySelectorAll("label")).find((node) => isVisibleNode(node) && !node.control && ok(pure(node)));
          if (lab) return pure(lab);
        }
      }
      const words = ["radio", "checkbox"].includes((el as HTMLInputElement).type) ? wordsAfter(el) : wordsBefore(el);
      // "This will fill in the fields below" does not say which file, and the page's own name for the box does (Keka).
      const own = `${id} ${(el as HTMLInputElement).name} ${el.getAttribute("data-field-identifier") ?? ""}`;
      if (isFile && !A_CV.test(words) && !OTHER_FILE.test(words)) {
        if (words && /(?<![a-z])(?:resume|cv)(?![a-z])/i.test(own) && !/letter|cover/i.test(own)) return "Resume";
        // Its button can name the file too: "Upload Resume" (Phenom).
        for (let i = 0, part = el.parentElement; i < 3 && part && !hasOtherControl(part, el); i++, part = part.parentElement) {
          const says = normalize(part.innerText);
          if (says.length < 40 && A_CV.test(says) && !OTHER_FILE.test(says)) return says;
        }
      }
      if (ok(words)) return words;
      return (el.matches("select") && ok((el as HTMLElement).title)) || ok(readable((el as HTMLInputElement).name)); // "": the page gives it no name
    }

    const UNITS = new Set("€ $ £ ₹ eur usd gbp inr chf pln sek nok dkk cad aud sgd aed euro euros dollars rupees pounds lpa lakh lakhs lac lacs day days week weeks month months year years annum annually yearly monthly per in gross net p a m pa pm".split(" "));
    /** "per month", "/ Monat", "hourly" and "in thousands", wherever they stand at a pay. */
    const BY_WHAT = /(?:(?<!\p{L})(?:per|a|an|pro|par|al|à l['’]|por|na|om)\s+|\/\s*)(?:hour|hr|h|day|week|month|mo|year|yr|annum|stunde|tag|woche|monat|jahr|heure|jour|semaine|mois|an|hora|d[ií]a|semana|mes|mês|año|ano|ora|giorno|settimana|mese|anno|uur|dag|maand|jaar|godzin\p{L}*|dzień|tydzień|miesiąc|rok)(?!\p{L})|(?<!\p{L})(?:hourly|daily|weekly|monthly|yearly|annual(?:ly)?|monatlich\p{L}*|jährlich\p{L}*|stündlich\p{L}*|mensuel\p{L}*|annuel\p{L}*|mensual\p{L}*|anual\p{L}*|mensal\p{L}*|mensile|annuo|maandelijks|jaarlijks|miesięczn\p{L}*|roczn\p{L}*|thousands?|(?<!\d)k)(?!\p{L})/giu;
    /** The question with the unit that stands beside its box: "weeks" behind it, or "€" in front. Only for a pay or a time, which mean nothing without one. For a pay, words that I do not know go in too: then nobody takes it for a year in euros. */
    function withUnit(el: Element, asked: string): string {
      const { unit } = unitBeside(el);
      const behindIt = (text: string) => asked.trim().replace(/(\s*[*\u2731])?$/, (star) => ` (${text})${star}`);
      const label = unit && !asked.toLowerCase().includes(unit.toLowerCase().replace(/s$/, "")) ? behindIt(unit) : asked;
      const isPay = /salar|\bpay\b|\bctc\b|compensation|remuneration|\bwages?\b|\bpackage\b/i.test(label);
      if ((!isPay && !/\bnotice\b|\bto (?:start|join)\b/i.test(label)) || /: amount\W*$/i.test(label)) return label; // the lists beside an amount are questions of their own
      const words = (text: string): string[] => normalize(text).toLowerCase().match(/[€$£₹]|\p{L}+/gu) ?? [];
      const known = (text: string) => words(text).length > 0 && words(text).every((word) => UNITS.has(word)) && !/\d/.test(text);
      const units: string[] = [];
      const add = (text: string) => { if (!words(text).every((word) => words([label, ...units].join(" ")).includes(word))) units.push(normalize(text)); };
      const box = el.getBoundingClientRect();
      const inLine = (text: Node) => { const range = document.createRange(); range.selectNode(text); const at = range.getBoundingClientRect(); return box.top < (at.top + at.bottom) / 2 && (at.top + at.bottom) / 2 < box.bottom; };
      for (let around = el.parentElement, out = 0; around && !units.length && out < 3 && around.tagName !== "FORM" && !deep("input:not([type=hidden], [type=radio], [type=checkbox]), textarea", around).some((one) => one !== el && isEligibleControl(one)); around = around.parentElement, out++) {
        const alone = !hasOtherControl(around, el);
        const texts = document.createTreeWalker(around, NodeFilter.SHOW_TEXT);
        for (let text = texts.nextNode(); text; text = texts.nextNode()) {
          const [said, at] = [normalize(text.textContent), text.parentElement!];
          if (!words(said).length || at.closest(`select, script, style, ${DRAWN}`) || !isVisibleNode(at)) continue;
          if (known(said) && !at.closest("label, legend, button")) add(said);
          else if (isPay && alone && inLine(text) && !/\d/.test(said) && words(said).length <= 3 && !/^\W*(?:optional|required|info|help|clear)\W*$/i.test(said)) add(said);
        }
        if (isPay && alone) for (const [said] of pure(around).matchAll(BY_WHAT)) add(said);
        // A list of units, or buttons for them: of a pay the one that is chosen counts. A time is left to the person, who may choose another one.
        for (const list of Array.from(around.querySelectorAll("select"))) if (choices(list).every(known)) (isPay ? [normalize(list.selectedOptions[0]?.textContent)].filter(known) : choices(list)).forEach(add);
        for (const one of Array.from(around.querySelectorAll(`${DRAWN}, input[type=radio]`))) {
          const said = labelsOf(one).map(pure)[0] || saysChoice(one);
          if (known(said) && (!isPay || [one.getAttribute("aria-checked"), one.getAttribute("aria-pressed"), String((one as HTMLInputElement).checked)].includes("true"))) add(said);
        }
      }
      const { placeholder } = el as HTMLInputElement;
      if (known(placeholder)) add(placeholder);
      if (isPay) for (const text of [placeholder, ...(el.getAttribute("aria-describedby") ?? "").split(/\s+/).map((id) => byId(el, id))]) for (const [said] of text.matchAll(BY_WHAT)) add(said);
      return units.length ? label.trim().replace(/(\s*[*\u2731])?$/, (star) => ` (${units.join(" ")})${star}`) : label;
    }

    // Whether radios without a name are one question. A fieldset can hold several: then a choice stands twice, there is
    // another control, or words that are no choice stand between the choices.
    function oneQuestion(radios: Element[], options: string[]): boolean {
      const box = radioBox(radios[0]);
      if (!box || new Set(options).size < radios.length) return false;
      if (box.getAttribute("role") === "radiogroup") return true;
      return !hasOtherControl(box, radios[0]) && !wordsBetween(radios, () => "");
    }

    const [askYes, ...agree] = [asksYes, ...consent].map(([source, flags]) => new RegExp(source, flags));
    const agrees = (text: string) => agree.some((way) => way.test(text));
    /** A question with the words over its choices in which somebody agrees to something. Without them nobody sees what a "Yes" is for. */
    function withAgreed(question: string, over: string): string {
      const bare = (text: string) => normalize(text.replace(/[*\u2731]/g, " ")), asked = bare(question);
      if (asked.includes(bare(over))) return question; // it is the question itself
      const all = normalize(over).match(/[^.!?]+[.!?]*/g) ?? [];
      const agreed = all.filter((one) => agrees(one) || (one.includes("?") && askYes.test(one.trim())));
      const said = agreed.length ? agreed.filter((one) => !asked.includes(bare(one))).join(" ").trim() : agrees(all.join("")) ? normalize(over) : "";
      return said ? withWords(question, said) : question;
    }
    const withWords = (question: string, more: string) => normalize(question).replace(/([?:.!])?(\s*[*\u2731])?$/, (_, end = ":", star = "") => `${end} ${more}${star}`);

    // The QUESTION of a radio group, NOT the first option's label: the group's own label or legend, else the first label
    // or heading near it that is not one of the options.
    const groupLabel = (first: Element, options: string[], title = titleOver(first, options)) => withAgreed(title, wordsBefore(labelsOf(first).find((one) => one.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING) ?? first, true, 3000));
    function titleOver(firstRadio: Element, options: string[]): string {
      const rg = firstRadio.closest("[role=radiogroup], fieldset");
      if (rg) {
        const al = rg.getAttribute("aria-label");
        if (al) return al;
        const lb = rg.getAttribute("aria-labelledby");
        if (lb) {
          const t = lb.split(/\s+/).map((id) => near(firstRadio).getElementById(id)?.textContent || "").join(" ");
          if (t.trim()) return t;
        }
        const legend = rg.querySelector("legend");
        if (legend?.textContent?.trim()) return legend.textContent;
      }
      const optSet = new Set(options.map((o) => o.toLowerCase()));
      // The nearest box can hold the choices alone, with the question one box further out (Lever).
      let container = fieldGroup(firstRadio) || firstRadio.parentElement?.parentElement || firstRadio.parentElement;
      for (let out = 0; out < 3 && container && container.tagName !== "FORM" && !hasOtherControl(container, firstRadio); out++, container = container.parentElement) {
        const cands = container.querySelectorAll(
          'label, legend, h1, h2, h3, h4, h5, h6, [class*="question-title" i], [class*="heading" i], [class*="label" i], [class*="title" i], [class*="question" i]',
        );
        for (const c of Array.from(cands)) {
          if (!isVisibleNode(c) || c.closest(DRAWN)) continue;
          const t = c.querySelectorAll("input[type=radio]").length > 1 ? textWithoutRadios(c) : pure(c);
          // Compared in full: cut at 160 characters, a real question could look like an option, or a long option like
          // the question.
          if (t && t.length > 2 && !optSet.has(t.toLowerCase()) && !isUuid(t) && !isGenericPh(t)) return t;
        }
      }
      // The name of a box that holds these choices and nothing else. With other words in there it is the name of a part of the page, and the words are the question.
      let name = "";
      for (let box = firstRadio.parentElement; !name && box && box.tagName !== "FORM" && !hasOtherControl(box, firstRadio); box = box.parentElement) {
        name = named(nameOf(box));
        const range = document.createRange();
        range.setStart(box, 0);
        range.setEndBefore(labelsOf(firstRadio)[0] ?? firstRadio);
        if (name && !named(normalize(range.toString()).replace(name, ""))) return name;
      }
      const words = normalize(wordsBefore(firstRadio, true));
      const [first] = options; // "Can you travel? Yes ( ) No ( )" asks "Can you travel?"
      return named(first && words.toLowerCase().endsWith(first.toLowerCase()) ? words.slice(0, -first.length) : words) || name;
    }

    /** Whether these choices can be one column of a question that has several: "India" and "Europe" under "Which city?". Then each heading looks like a question, and nobody can tell which choices go together. */
    function isColumn(box: Element, css: string, heading: string): boolean {
      const asks = /[?:*\u2731]\W*$/;
      if (box.matches(GROUP) || asks.test(heading)) return false;
      const held = deep(css, box).length;
      let out = box.parentElement!;
      while (out.parentElement && out.tagName !== "FORM" && deep(css, out).length === held) out = out.parentElement;
      const [first, ...more] = deep(css, out);
      if (more.length < held) return false;
      const range = document.createRange();
      range.setStart(out, 0);
      for (const one of deep("input:not([type=hidden]), textarea, select, button, [contenteditable]", out)) if (one !== first && one.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING) range.setStartAfter(one);
      range.setEndBefore(first);
      const [words, title] = [normalize(range.toString()), normalize(titleOver(first, deep(css, choiceBox(first) ?? first).map(saysChoice)))];
      return asks.test(words.endsWith(title) ? words.slice(0, -title.length || undefined) : words);
    }
    type Asked = { title: string; boxes: Element[] } | null;
    const asked = new Map<Element, { boxes: Element[]; found: Asked | undefined }>();
    /** Whether the boxes to tick in here are one question. Undefined: nothing in here says so, and it can stand further out. */
    function askedIn(box: Element, css: string, says: (one: Element) => string): { boxes: Element[]; found: Asked | undefined } {
      const boxes = deep(css, box);
      const all = new Set(boxes);
      const own = boxes.map(says);
      const judge = (): Asked | undefined => {
        if (boxes.length === 1 && !/^(yes|no)$/i.test(own[0])) return undefined;
        if (deep(`input, textarea, select, ${DRAWN}`, box).some((one) => !all.has(one) && isEligibleControl(one) && (!one.matches(DRAWN) || isChoice(one)))) return null;
        if (new Set(own).size < boxes.length || own.some((text) => !text || agrees(text)) || boxes.some((one) => groupOf(one) !== groupOf(boxes[0])) || wordsBetween(boxes, says)) return null;
        if (boxes.length > 1 && boxes.some((one) => (one as HTMLInputElement).required || one.getAttribute("aria-required") === "true")) return null;
        const over = Array.from(box.querySelectorAll('label, legend, h2, h3, h4, h5, h6, [class*="question" i], [class*="label" i], [class*="title" i]')).reverse().find((node) => isVisibleNode(node) && !!(node.compareDocumentPosition(boxes[0]) & Node.DOCUMENT_POSITION_FOLLOWING) && !node.contains(boxes[0])
          && !(node as HTMLLabelElement).control && pure(node).length > 2 && (node.matches("label, legend") || /[?:]\W*$|[*\u2731]$/.test(pure(node))));
        if (!over) {
          const words = normalize(wordsBefore(boxes[0], true));
          return /[?*\u2731]$/.test(words) ? { title: words, boxes } : undefined;
        }
        const range = document.createRange();
        range.setStartAfter(over);
        range.setEndBefore(labelsOf(boxes[0]).find((one) => one.compareDocumentPosition(over) & Node.DOCUMENT_POSITION_PRECEDING) ?? boxes[0]);
        const more = normalize(labelsOf(boxes[0]).length ? range.toString() : range.toString().replace(own[0], ""));
        const title = withAgreed(pure(over), more);
        // What stands between belongs to the question. Behind it one "Yes" can be for either, and nobody reads a page of terms in here.
        if (!/\p{L}/u.test(more) || title !== pure(over)) return { title, boxes };
        return boxes.length > 1 && more.length <= 300 ? { title: withWords(title, more), boxes } : null;
      };
      return { boxes, found: judge() };
    }
    /** The question over boxes to tick that have a name each (JazzHR, Keka), and those boxes. One that is needed by itself, or that agrees to something, is a question of its own. */
    function underQuestion(el: Element, css: string, says: (one: Element) => string): Asked {
      for (let box = el.parentElement, out = 0, held = 1; box && out < 8 && box !== document.body && box.tagName !== "FORM"; box = box.parentElement, out++) {
        const { boxes, found } = asked.get(box) ?? asked.set(box, askedIn(box, css, says)).get(box)!;
        if (boxes.length > held && held > 1) return null; // further out stand the boxes of other questions
        if (found !== undefined) return found;
        held = boxes.length;
      }
      return null;
    }

    const tagged = new Map(deep("[data-co-field]").map((el) => [el, el.getAttribute("data-co-field")!] as const));
    // Tags of an earlier pass point at controls this pass may not offer, and an old co0 would share its id with the new.
    for (const stale of deep("[data-co-field], [data-co-option], [data-co-consent], [data-co-trap]")) {
      stale.removeAttribute("data-co-field");
      stale.removeAttribute("data-co-option");
      stale.removeAttribute("data-co-consent");
      stale.removeAttribute("data-co-trap"); // a box that was hidden may be shown by now
    }
    // Claude may be asked to read this form too, and it must not see them either.
    for (const node of deep("input, textarea, select")) if (isTrap(node)) node.setAttribute("data-co-trap", "1");

    // Only a star at an end, or "(required)", is the required mark, read on the full label.
    const starred = (label: string) => NEEDED.test(normalize(label)) || /^[*\u2731](?!\s*(required|indicates|mandatory|=))|[*\u2731]$|\(required\)$/i.test(normalize(label));
    const choices = (el: Element) => Array.from((el as HTMLSelectElement).options ?? []).map((o) => clean(o.textContent)).filter((o) => o && !/^\W*((please )?(select|choose|make a selection)\b)|^--|^-\s?none\s?-$/i.test(o));
    const fields: Array<Record<string, unknown>> = [];
    const seenRadio = new Set<Element>();
    const seenCheckbox = new Set<Element>();
    // A list that is a button (Headless UI). Only with a name and in a form, because a page has other menus too, and not the flag at a phone box, which follows
    // the number. Radix keeps a real list beside it, which is read instead.
    const atPhone = (el: Element) => !!el.closest('.iti, [class*="phone" i]') || (!normalize(el.textContent).replace(/^\+\d+$/, "") && !!el.parentElement!.querySelector("input[type=tel]"));
    const listButton = (el: Element) => isList(el) && !!closest(el, "form") && !atPhone(el) && !el.parentElement!.querySelector("select") && !!listName(el);
    // A box for text with its own bold and lists is no textarea. One without a name can be a chat window, so it is passed over.
    const rich = (el: Element) => (el as HTMLElement).isContentEditable && !el.parentElement?.isContentEditable;
    // A form that is built of such parts can do without a <form>. Then it has a box for the CV, and a search or a filter has none.
    const apart = (el: Element) => !!hostOf(el) && !closest(el, "form");
    const loose = deep("input").some((el) => apart(el) && (el as HTMLInputElement).type === "file");
    // Outside of a form such choices are in the menus of the page and in its box for cookies. A page can also do without any form (Gem).
    const formless = !deep("form").some((form) => form.querySelector("input:not([type=hidden]), textarea"));
    const PAGE = 'nav, header, footer, aside, dialog, [role="dialog"], [class*="cookie" i], [id*="cookie" i], [class*="consent" i], [id*="consent" i]';
    // There its choices stand among its boxes to write in. With none of those, or with one to search in, the choices are the filters of a list.
    const written = formless ? deep("input:not([type=hidden], [type=radio], [type=checkbox]), textarea, select, [contenteditable]").filter((el) => !el.closest(PAGE) && isEligibleControl(el)) : [];
    let among: Element | null = written.length > 1 || (written[0] as HTMLInputElement)?.type === "file" ? written[0] : null;
    while (among && !written.every((el) => isIn(el, among!))) among = among.parentElement ?? hostOf(among) ?? null;
    const inForm = (el: Element) => !!closest(el, "form") || (!!among && isIn(el, among) && !el.closest(PAGE));
    const seenChoice = new Set<Element>();
    const els = deep(`input, textarea, select, [contenteditable], button, [role=combobox]:is(a, div, span), ${DRAWN}`).filter((el) => !apart(el) || loose).filter((el) => (el.matches(DRAWN) && !isList(el) ? isChoice(el) && inForm(el) : el.matches("button, a, div[role=combobox], span[role=combobox]") ? listButton(el) : !el.hasAttribute("contenteditable") || (rich(el) && labelFor(el))));
    let n = 0;

    for (const el of els) {
      const tag = el.tagName.toLowerCase();
      const itype = ((el as HTMLInputElement).type || "").toLowerCase();
      if (!isEligibleControl(el)) {
        // Listed without a mark on it: what is written behind the drawn one would not be seen, so this one is theirs to do.
        const hidden = el.matches("select, textarea") && ![...editors.values()].some(({ of }) => of === el) ? behind(el) : null;
        if (handsOn(el) && (el as HTMLInputElement).required && fields.at(-1)?.combobox) fields.at(-1)!.required = true; // it stands behind its list
        if (hidden) fields.push({ id: `co${n++}`, type: tag === "select" ? "select" : "textarea", label: title(hidden.label), required: (el as HTMLSelectElement).required || starred(hidden.label), options: choices(el) });
        continue;
      }

      // react-select renders an extra <input> next to the real role=combobox one, which carries the question's label.
      const inReactSelect = (el as Element).closest('[class*="select__"], .select-shell');
      const isCombobox = el.getAttribute("role") === "combobox" || tag === "button" || el.getAttribute("data-automation-id") === "searchBox"; // Workday
      if (inReactSelect && tag === "input" && !isCombobox) continue;

      const domRequired = (el as HTMLInputElement).required || el.getAttribute("aria-required") === "true" || !!hostOf(el)?.matches('[required]:not([required="false"])');
      // Ashby draws the mark with CSS, so there only a class on the question's label says it.
      const marked = [(el as HTMLInputElement).labels?.[0], fieldGroup(el)?.querySelector("label, legend")].some((mark) => !!mark && /(^|[_\s-])required([_\s-]|$)/i.test(mark.getAttribute("class") || "")
        && [null, el].includes(document.getElementById((mark as HTMLLabelElement).htmlFor || "")));
      // Or it stands right behind the label.
      const starBehind = /^[*\u2731]$/.test(normalize((el as HTMLInputElement).labels?.[0]?.nextElementSibling?.textContent));
      const requiredFor = (label: string) => domRequired || marked || starBehind || starred(label);
      const nativeId = (el as HTMLElement).id || undefined;
      const nativeName = (el as HTMLInputElement).name || undefined;
      const fid = `co${n++}`;

      if (el.matches(DRAWN) && !isList(el)) {
        if (seenChoice.has(el)) {
          n--;
          continue;
        }
        const kind = el.matches('[role="radio"]') ? '[role="radio"]' : el.matches(PRESSED) ? PRESSED : ':is([role="checkbox"], [role="switch"])';
        const css = `${kind}:not(input)`;
        const box = choiceBox(el);
        const own = saysChoice(el);
        const ticks = kind !== '[role="radio"]' && kind !== PRESSED;
        const group = ticks ? closest(el, '[role="group"]:is([aria-label], [aria-labelledby])') : null;
        const members = group ? deep(css, group) : [];
        // A group with other boxes in it is a part of the form, not a question.
        const alone = members.length > 0 && !members.some((one) => agrees(saysChoice(one))) && !deep(`input, textarea, select, ${DRAWN}`, group!).some((one) => !members.includes(one) && isEligibleControl(one) && (!one.matches(DRAWN) || isChoice(one)));
        const under = !ticks ? null : alone ? { title: groupLabel(el, [], nameOf(group!)), boxes: members } : underQuestion(el, css, saysChoice);
        const all = (box ? deep(css, box).filter((one) => choiceBox(one) === box) : under?.boxes ?? [el]).filter(isChoice);
        all.forEach((one) => seenChoice.add(one));
        const shown = all.filter(isEligibleControl);
        // A choice behind which the form would be sent is theirs to press, so it gets no handle.
        const sends = shown.some((one) => one.matches("button") && (one as HTMLButtonElement).type === "submit" && !!(one as HTMLButtonElement).form);
        const mark = (one: Element, option?: string) => {
          if (!sends) one.setAttribute("data-co-field", fid);
          if (!sends && option) one.setAttribute("data-co-option", option);
        };
        if (ticks && !under) {
          const raw = normalize(el.getAttribute("aria-label")) || (/^(on|off)$/i.test(own) ? labelFor(el) : own || labelFor(el));
          mark(el);
          fields.push({ id: fid, type: "checkbox", label: title(raw), required: requiredFor(raw), nativeId });
          continue;
        }
        const options = shown.map((one) => clean(saysChoice(one)));
        const raw = under?.title ?? groupLabel(el, options);
        const needed = requiredFor(raw) || box?.getAttribute("aria-required") === "true" || group?.getAttribute("aria-required") === "true";
        // As with the radios: what cannot be told apart is left to the person. Buttons without a question over them are none.
        const clear = options.every(Boolean) && new Set(options).size === options.length && (ticks || (options.length > 1 && !isColumn(box!, css, raw)));
        if (kind === PRESSED && (!clear || !title(raw))) {
          n--;
          continue;
        }
        if (!clear) {
          fields.push({ id: fid, type: "radio", label: "", required: needed, options: [] });
          continue;
        }
        shown.forEach((one, i) => mark(one, options[i]));
        const several = kind === PRESSED ? /\b(?:all that apply|one or more|more than one|multiple|as many)\b/i.test(raw) : ticks;
        fields.push({ id: fid, type: several ? "checkbox" : "radio", label: title(raw), required: needed, options });
        continue;
      }

      if (isCombobox) {
        el.setAttribute("data-co-field", fid);
        const labelRaw = isList(el) ? listName(el) : labelFor(el);
        const label = title(labelRaw);
        fields.push({ id: fid, type: "select", combobox: true, label, required: requiredFor(labelRaw), options: [], nativeId, nativeName, dial_list: isDialList(el), many: !!el.closest('[class*="is-multi" i], [aria-multiselectable="true"]') || undefined });
        continue;
      }

      if (itype === "radio") {
        const name = (el as HTMLInputElement).name;
        if (seenRadio.has(el)) {
          n--;
          continue;
        }
        const allRadios = deep("input[type=radio]").filter((r) => sameRadios(r, el));
        allRadios.forEach((r) => seenRadio.add(r));
        const allLabels = allRadios.map((r) => normalize(labelFor(r)));
        // A choice the person cannot see gets no handle.
        const group = allRadios.filter(isEligibleControl);
        const fullLabels = group.map((r) => allLabels[allRadios.indexOf(r)]);
        // The same text on every radio is the question, not a choice, so the values tell Yes from No. Judged on the
        // visible radios when there are several: a hidden one with its own text must not hide a shared label.
        const judged = fullLabels.length > 1 ? fullLabels : allLabels;
        const shared = judged.length > 1 && judged.every((text) => text && text === judged[0]);
        const options = group.map((r, i) => {
          const value = clean((r as HTMLInputElement).value);
          const full = fullLabels[i];
          const text = clean(full);
          const rawName = (r as HTMLInputElement).name || "";
          if (!full || full === rawName || (shared && value)) return value || text;
          return text || value;
        }).filter(Boolean);
        // Without a label or choices the question is left to the person: which choice answers what would be a guess.
        if (!name && !oneQuestion(group, options)) {
          fields.push({ id: fid, type: "radio", label: "", required: domRequired, options: [] });
          continue;
        }
        // The question is found by leaving out the choices, in full. When all radios repeat one label, that label can be
        // the question, so leave out the values instead.
        const matchTexts = shared
          ? options
          : fullLabels.map((full, i) => full || normalize((group[i] as HTMLInputElement).value)).filter(Boolean);
        group.forEach((r, i) => {
          r.setAttribute("data-co-field", fid);
          r.setAttribute("data-co-option", options[i] ?? String(i));
        });
        const radioRaw = groupLabel(el, matchTexts);
        const radioLabel = title(radioRaw) || readable(name);
        fields.push({ id: fid, type: "radio", label: radioLabel, required: requiredFor(clean(radioRaw) ? radioRaw : (name || "")), options });
        continue;
      }

      if (itype === "checkbox") {
        // A Yes/No question drawn as two buttons over a hidden box (Ashby). No other button is ever pressed.
        const yesNo = Array.from(el.parentElement?.querySelectorAll('button[type="button"][aria-pressed]') ?? [])
          .filter((button) => /^(yes|no)$/i.test(normalize(button.textContent)));
        if (yesNo.length === 2) {
          const options = yesNo.map((button) => normalize(button.textContent));
          yesNo.forEach((button, i) => {
            button.setAttribute("data-co-field", fid);
            button.setAttribute("data-co-option", options[i]);
          });
          const raw = labelFor(el);
          fields.push({ id: fid, type: "radio", label: title(raw), required: requiredFor(raw), options });
          continue;
        }
        const boxName = (el as HTMLInputElement).name;
        // Ashby names each box after its own choice, so the name does not group them. A titled fieldset of nothing but
        // such boxes is one question.
        const set = el.closest("fieldset");
        const inSet = Array.from(set?.querySelectorAll("input, textarea, select") ?? []) as HTMLInputElement[];
        const ownNames = inSet.every((box) => box.type === "checkbox") && new Set(inSet.map((box) => box.name)).size === inSet.length;
        const ofSet = ownNames ? pure(set?.querySelector('legend, [class*="question-title" i], [class*="heading" i]') ?? null) : "";
        // Decided on every box, so a group with one option hidden keeps its question.
        const named = ofSet ? inSet : boxName
          ? Array.from(near(el).querySelectorAll(`input[type=checkbox][name="${CSS.escape(boxName)}"]`)).filter((box) => sameForm(box, el))
          : [el];
        const under = ofSet || named.length > 1 ? null : underQuestion(el, "input[type=checkbox]", (box) => clean(labelFor(box)));
        const [setTitle, allBoxes] = under ? [under.title, under.boxes] : [ofSet, named];
        if (allBoxes.length > 1 || setTitle) {
          if (seenCheckbox.has(el)) {
            n--;
            continue;
          }
          allBoxes.forEach((box) => seenCheckbox.add(box));
          const allLabels = allBoxes.map((box) => normalize(labelFor(box)));
          // A choice the person cannot see gets no handle.
          const boxes = allBoxes.filter(isEligibleControl);
          const fullLabels = boxes.map((box) => allLabels[allBoxes.indexOf(box)]);
          // As with the radios: the same text on every box is the question, so the values are the choices.
          const judged = fullLabels.length > 1 ? fullLabels : allLabels;
          const shared = judged.length > 1 && judged.every((text) => text && text === judged[0]);
          const optionText = (box: Element, i: number) => {
            const value = clean((box as HTMLInputElement).value);
            const full = fullLabels[i] || "";
            const text = clean(full);
            const rawName = setTitle ? "" : (box as HTMLInputElement).name || "";
            if (!full || full === rawName || (shared && value)) return value || text;
            return text || value;
          };
          const options = boxes.map((box, i) => optionText(box, i)).filter(Boolean);
          boxes.forEach((box, i) => {
            box.setAttribute("data-co-field", fid);
            const shown = optionText(box, i) || String(i);
            box.setAttribute("data-co-option", shown);
            // A shared consent sentence was replaced by the value above, so mark the box from its own words.
            if (agrees(fullLabels[i] || "") || agrees(shown)) box.setAttribute("data-co-consent", "1");
          });
          const matchTexts = shared
            ? options
            : fullLabels.map((full, i) => full || normalize((boxes[i] as HTMLInputElement).value)).filter(Boolean);
          const boxRaw = setTitle || groupLabel(el, matchTexts.length ? matchTexts : options);
          const boxLabel = title(boxRaw) || readable(boxName);
          fields.push({ id: fid, type: "checkbox", label: boxLabel, required: requiredFor(clean(boxRaw) ? boxRaw : (boxName || "")), options });
          continue;
        }
      }

      el.setAttribute("data-co-field", fid);

      if (tag === "select") {
        // "Current Salary (INR)" says it already. The first of a list that nobody chose from is no answer.
        const chosen = (el as HTMLSelectElement).selectedOptions[0];
        if (otherHalf(el, "amount") && chosen?.value && (chosen.defaultSelected || (el as HTMLSelectElement).selectedIndex > 0)) {
          el.removeAttribute("data-co-field");
          n--;
          continue;
        }
        const options = choices(el);
        const selectRaw = labelFor(el);
        const selectLabel = title(selectRaw);
        // A list that takes more than one choice is asked as boxes to tick.
        fields.push({ id: fid, type: (el as HTMLSelectElement).multiple ? "checkbox" : "select", label: selectLabel, required: requiredFor(selectRaw), options, nativeId, nativeName, dial_list: isDialList(el) });
        continue;
      }
      // Nobody can type there. With words in it, it asks nothing. Without any, a calendar or a list opens.
      const fixed = tag === "input" && (el as HTMLInputElement).readOnly && !["checkbox", "file"].includes(itype);
      if (fixed && (el as HTMLInputElement).value.trim() && !tagged.has(el)) {
        el.removeAttribute("data-co-field");
        n--;
        continue;
      }
      // Where the unit has a box of its own, or "₹" stands in front, this one takes only digits.
      const bare = labelFor(el);
      const whole = withUnit(el, bare);
      const digits = itype === "text" && (unitBeside(el).unit || otherHalf(el, "currency") || (whole !== bare && /\([€$£₹]\)\W*$/.test(whole)));
      const type = digits ? "number" : tag === "textarea" || rich(el) ? "textarea" : ["email", "tel", "url", "number", "date", "checkbox", "file", "password"].includes(itype) ? itype : "text";
      // pattern="[0-9]{10}" says it too
      const ml = Math.max((el as HTMLInputElement).maxLength, 0) || Number((el as HTMLInputElement).pattern?.match(/^\^?(?:\[0-9\]|\\d)\{(?:\d+,)?(\d+)\}\$?$/)?.[1]);
      const labelRaw = type === "number" || type === "text" ? whole : bare;
      const label = title(labelRaw);
      fields.push({
        id: fid,
        type,
        label,
        required: requiredFor(labelRaw),
        maxLength: ml || undefined,
        value: (el as HTMLInputElement).value || undefined,
        nativeId,
        nativeName,
        ...(fixed && { picked: true }),
        ...(type === "text" && /^\d{1,2}[ ./-](?:\p{L}{3,}|\d{1,2})[ ,./-]+\d{4}$|^(?=.*d)(?=.*m)(?=.*y)[dmy]{1,4}(?:[ ./-]+[dmy]{1,4}){2}$/iu.test((el as HTMLInputElement).placeholder.trim()) && { whole_day: true }),
        ...(["text", "tel"].includes(type) && dialBeside(el)),
      });
    }
    // A needed question over a list or a drop area that is drawn from nothing I know. It is listed the same way, or nobody hears of it.
    const real = "input:not([type=hidden]), textarea, select";
    for (const node of Array.from(document.querySelectorAll('form label, form legend, form [class*="label" i]'))) {
      const label = pure(node);
      if (label.length > 200 || !/[*\u2731]$|\(required\)$/i.test(label) || !isVisibleNode(node) || node.querySelector('label, [class*="label" i]') || node.parentElement?.closest('[class*="label" i]')) continue;
      let box = node.parentElement!;
      while (box.tagName !== "FORM" && box.parentElement!.tagName !== "FORM" && pure(box) === label && !box.querySelector(real)) box = box.parentElement!;
      const bare = (text: unknown) => normalize(String(text).replace(/[*\u2731]|\(required\)/gi, ""));
      if (box.tagName === "FORM" || deep(`${real}, [data-co-field]`, box).length > 0 || fields.some((field) => bare(field.label) === bare(label))) continue;
      if (pure(box) === label && !box.querySelector("button, [role=button], [tabindex]")) continue; // nothing to answer in
      fields.push({ id: `co${n++}`, type: /\b(cv|resume|upload|file)\b/i.test(label) ? "file" : "text", label, required: true });
    }
    // What asks whether they are a person is theirs to do in the window, and no question of the form.
    const captcha = (field: Record<string, unknown>) => /captcha/i.test(`${field.label} ${field.nativeName ?? ""} ${field.nativeId ?? ""}`);
    for (const { id } of fields.filter(captcha)) deep(`[data-co-field="${id}"]`)[0]?.removeAttribute("data-co-field");
    fields.splice(0, fields.length, ...fields.filter((field) => !captcha(field)));
    if (known.length) {
      const plain = (label: unknown) => String(label).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
      const parts = fields.map((field) => deep(`[data-co-field="${field.id}"]`));
      const left = known.map(({ id, label, name }) => ({ id, label: plain(label), name }));
      const take = (is: (one: (typeof left)[number]) => boolean) => { const at = left.findIndex(is); return at < 0 ? null : left.splice(at, 1)[0].id; };
      const same = parts.map(([el]) => take(({ id }) => !!el && id === tagged.get(el)));
      // A new question can have the words of an old one, such as "Email" for a referee. So the one with the same name in the page goes first.
      const byName = same.map((id, i) => id ?? take(({ label, name }) => label === plain(fields[i].label) && name === (fields[i].nativeName ?? fields[i].nativeId)));
      const ids = byName.map((id, i) => id ?? take(({ label }) => label === plain(fields[i].label)));
      // With less than half of it here, this is another page, and an answer for "Email" is not for every box of that name.
      const again = left.length <= known.length / 2;
      fields.forEach((field, i) => {
        field.id = (again && ids[i]) || `new${i}`;
        parts[i].forEach((el) => (again ? el.setAttribute("data-co-field", String(field.id)) : el.removeAttribute("data-co-field"))); // a page without a mark is one that nobody read yet
      });
      // Claude can have marked a control that this reading passes over.
      if (again) for (const [el, id] of tagged) if (!el.hasAttribute("data-co-field") && left.some((one) => one.id === id)) el.setAttribute("data-co-field", id);
    }
    // A page can have a second form, for news or for a message to the company. What stands around each says which one is which.
    const groups = new Map<Element, { first: Element; ids: string[] }>();
    const firsts = new Map(deep("[data-co-field]").reverse().map((el) => [el.getAttribute("data-co-field")!, el]));
    for (const { id } of fields) {
      const first = firsts.get(String(id));
      const form = first && closest(first, "form");
      if (form) groups.set(form, { first: groups.get(form)?.first ?? first, ids: [...groups.get(form)?.ids ?? [], String(id)] });
    }
    const forms = Array.from(groups, ([form, { first, ids }]) => {
      const heads = (box: Element) => Array.from(box.querySelectorAll("h1, h2, h3, h4, legend")).filter((one) => isVisibleNode(one) && !!(one.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING));
      let above = heads(form);
      for (let box = form.parentElement, out = 0; !above.length && box && out < 3 && box !== document.body; box = box.parentElement, out++) above = heads(box);
      return {
        ids,
        buttons: Array.from(form.querySelectorAll("button:not([type=button], [type=reset]), input[type=submit]")).map((one) => normalize(one.tagName === "INPUT" ? (one as HTMLInputElement).value : one.textContent || one.getAttribute("aria-label"))).filter(Boolean),
        heading: normalize(above[above.length - 1]?.textContent),
        aside: !!form.closest('footer, aside, nav, [role="contentinfo"], [role="complementary"]'),
      };
    });
    return { title: document.title, fields, forms };
  }, { known: known.map(({ id, label, nativeName, nativeId }) => ({ id, label, name: nativeName ?? nativeId })), consent: CONSENT.map(({ source, flags }) => [source, flags]), asksYes: [ASKS_A_YES.source, ASKS_A_YES.flags] });

  const all = data.fields as ApplyField[];
  const asks = (ids: string[]) => all.filter(({ id }) => ids.includes(id));
  // One for something else goes, and only beside one that says it is for the job.
  const says = data.forms.map((form) => ({ ids: form.ids, what: whatFor(form, asks(form.ids)) }));
  const others = says.some(({ what }) => what === "job") ? says.filter(({ what }) => what === "other" || what === "news").flatMap(({ ids }) => ids) : [];
  const fields = all.filter(({ id }) => !others.includes(id));
  const around = data.forms.filter(({ ids }) => fields.some(({ id }) => ids.includes(id))).sort((a, b) => b.ids.length - a.ids.length)[0];
  return { title: data.title, url: ctx.url(), fields, around };
}
