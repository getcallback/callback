import type { Page, Frame } from "playwright-core";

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
  nativeId?: string; // the live element's id or name, to match a job board's schema (Greenhouse)
  nativeName?: string;
};

export type ExtractedForm = { title: string; url: string; fields: ApplyField[] };

// Read the form's STRUCTURE and TAG each control with a `data-co-field` id on the LIVE page, which the session keeps
// open, so the fill can find each field again. Runs in the page, so it cannot import anything.
// `known`: what I read here before. Such a field keeps its id, also when the page drew it anew, and the id of any other one starts with "new".
export async function extractForm(ctx: Page | Frame, known: ApplyField[] = []): Promise<ExtractedForm> {
  const data = await ctx.evaluate((known) => {
    const normalize = (s: string | null | undefined) => (s || "").replace(/\s+/g, " ").trim();
    // Only for what is shown. A trailing star is read on the full text, before this cut.
    const clean = (s: string | null | undefined) => normalize(s).slice(0, 160);
    // A question is shown whole: its last words are often the instruction ("in 2-3 sentences").
    const title = (s: string | null | undefined) => normalize(s).slice(0, 600);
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
    const onlyUpload = (s: string) => !normalize(s).toLowerCase().replace(/\([^)]*\)/g, " ").replace(/\b(attach|upload|browse|choose|select|add|drop|drag|click|tap|or|and|to|from|here|a|an|the|your|files?|documents?|attachments?|computer|device|no|chosen|selected|max|manually|enter)\b/g, " ").replace(/[^\p{L}]+/gu, "");
    // A wrapping <label>Gender<select>…</select></label> would swallow all option text (Lever), so controls go first.
    const pure = (node: Element | null): string => {
      if (!node) return "";
      const c = node.cloneNode(true) as Element;
      c.querySelectorAll?.("input, select, textarea, option, button, a[class*='btn' i], [role=option], [class*='menu' i], [class*='select2' i]").forEach((n) => n.remove());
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
    const hosts = Array.from(document.querySelectorAll("*")).some((one) => one.shadowRoot);
    /** Everything in here that fits, in the order of the page, such parts included. */
    const deep = (css: string, root: Document | Element | ShadowRoot = document): Element[] => {
      if (!hosts) return Array.from(root.querySelectorAll(css));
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
    /** A box that only says "Years" or "Months", beside the one it is about. */
    const isUnit = (node: Element) => node.matches("input[readonly]") && /^(?:years?|months?|weeks?|days?)$/i.test((node as HTMLInputElement).value.trim());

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
      // What a list that is drawn by the page (Material UI) hands on to the form. The list itself is the question.
      if (tag === "input" && node.getAttribute("aria-hidden") === "true" && node.getAttribute("tabindex") === "-1" && Array.from(node.parentElement?.children ?? []).some(isList)) return false;
      return !isTrap(node);
    }

    // Radios and checkboxes group by name within one form only: a newsletter's "consent" box is not ours.
    const sameForm = (a: Element, b: Element) => (a as HTMLInputElement).form === (b as HTMLInputElement).form;
    // Radios without a name (none, or name="") belong together only by the box around them.
    const radioBox = (radio: Element) => radio.closest('[role="radiogroup"], fieldset');
    const sameRadios = (a: Element, b: Element) => near(a) === near(b) && sameForm(a, b) && (a as HTMLInputElement).name === (b as HTMLInputElement).name
      && (!!(a as HTMLInputElement).name || radioBox(a) === radioBox(b));

    // Another control in this box means that its first label belongs to someone else.
    function hasOtherControl(container: Element, el: Element): boolean {
      const ownName = (el as HTMLInputElement).name;
      for (const node of deep("input, textarea, select", container)) {
        if (isIn(node, el) || !isEligibleControl(node)) continue;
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

    /** Whether these words stand beside this control or above it. Behind the control before it, or over the next column, they are for another one. */
    function standsBy(words: Node, el: Element): boolean {
      const range = document.createRange();
      range.selectNode(words);
      const [at, box] = [range.getBoundingClientRect(), el.getBoundingClientRect()];
      const middle = (at.top + at.bottom) / 2;
      const inLine = (one: DOMRect) => one.top < middle && middle < one.bottom;
      if (box.width < 2 || inLine(box)) return true; // a file box is often hidden under its button
      if (at.left >= box.right) return false;
      const all = Array.from(document.querySelectorAll("input:not([type=hidden]), textarea, select"));
      const before = all[all.indexOf(el) - 1]?.getBoundingClientRect();
      if (!before || before.width < 2) return true;
      return inLine(before) ? at.left < before.left : box.top - at.bottom <= at.top - before.bottom + 8;
    }

    /** The words just before a control, on a plain page that has no labels. Not past another control, a label (it can be of either) or a heading of the page. */
    function wordsBefore(el: Element): string {
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT); // a page can have comments in between
      walk.currentNode = el;
      let words = "";
      for (let node = walk.previousNode(); node; node = walk.previousNode()) {
        const at = node.nodeType === Node.TEXT_NODE ? node.parentElement! : node as Element;
        if ((el as HTMLInputElement).type === "file" && at.closest("label, button") && onlyUpload(at.closest("label, button")!.textContent || "")) continue; // its own button
        if (at.closest("label, h1, h2, button, select, textarea, script, style, [contenteditable]") || (node === at && at.matches("input, form, table"))) break;
        if (node !== at && isVisibleNode(at)) words = (standsBy(node, el) ? node.textContent : "") + words;
        else if (/[\p{L}\p{N}]/u.test(words) && getComputedStyle(at).display !== "inline") break;
      }
      return normalize(words).length <= 300 ? words : "";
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
    /** What a box says by itself that it is for. A heading over the first box of a part is the name of the part. */
    const SAYS = /^(?:your |enter (?:your )?|contact )?(?:(?:first|last|full|family|given|legal)?[ _-]?name|sur[ _-]?name|e[ _-]?mail(?:[ _-]?address)?|(?:phone|mobile|telephone)(?:[ _-]?number)?|city|country|location|(?:linked[ _-]?in|git[ _-]?hub)(?:[ _-]?(?:url|profile))?|website|portfolio)$/i;
    const ownWords = (el: Element) => [(el as HTMLInputElement).placeholder, readable((el as HTMLInputElement).name ?? "").replace(/([a-z])([A-Z])/g, "$1 $2"), readable(el.id).replace(/([a-z])([A-Z])/g, "$1 $2")].map((one) => normalize(one)).find((one) => SAYS.test(one)) ?? "";
    const ABOUT_THEM = /^(?:(?:your|you|yourself|me|my|the|basic|personal|contact|general|candidate|applicant|application|profile|about|details?|information|info|data|and|apply|for|this|job|role|now|here|step\d*|\d+|persönliche|kontakt(?:daten)?|angaben|daten|ihre|zu|zur|person|über|dich|sie|informations|personnelles|coordonnées|vos|mes|datos|personales|contacto|dados|pessoais|contato|persoonlijke|gegevens)(?:[\s:&.]+|$))+$/i;
    /** This title for a box, or the box's own word where the title is of the part: "Personal details" over "full_name". Never where it can be of somebody else. */
    const titleOr = (node: Element, el: Element) => (!node.matches('label, legend, [class*="label" i]') && ABOUT_THEM.test(pure(node)) && ownWords(el)) || pure(node);

    /** A list that the page draws itself, and that is opened with a click. */
    const isList = (el: Element) => el.matches('button[role="combobox"], button[aria-haspopup="listbox"], :is(a, div, span)[role="combobox"][aria-haspopup="listbox"]') && !el.querySelector("input");

    function labelFor(el: Element, isFile = (el as HTMLInputElement).type === "file"): string {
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
        const lab = Array.from(c.querySelectorAll(`label, legend, [class*="label" i], [class*="title" i], h3, h4, h5${isFile && hosts ? ", h2" : ""}`))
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
      let part = el.parentElement;
      for (let i = 0; i < 3 && part && !hasOtherControl(part, el) && !Array.from(part.querySelectorAll("input")).some(isUnit); i++) part = part.parentElement;
      const unit = part && !hasOtherControl(part, el) && (Array.from(part.querySelectorAll("input")).find(isUnit) as HTMLInputElement | undefined)?.value.trim().toLowerCase();
      for (let i = 0; i < 5 && unit && part && part.tagName !== "FORM"; i++, part = part.parentElement) {
        const lab = pure(Array.from(part.querySelectorAll("label")).reverse().find((node) => el.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING && isVisibleNode(node) && ok(pure(node))) ?? null);
        if (lab) return `${lab.replace(/\s*[*\u2731]$/, "").replace(/\s*\((?:in )?(?:years?|months?|weeks?|days?)\)$/i, "")} (${unit})${starred(lab) ? "*" : ""}`;
      }
      const beside = isFile ? "" : labelNear(el);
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
      if (ok(words)) return words;
      return (el.matches("select") && ok((el as HTMLElement).title)) || ok(readable((el as HTMLInputElement).name)); // "": the page gives it no name
    }

    // Whether radios without a name are one question. A fieldset can hold several: then a choice stands twice, there is
    // another control, or words that are no choice stand between the choices.
    function oneQuestion(radios: Element[], options: string[]): boolean {
      const box = radioBox(radios[0]);
      if (!box || new Set(options).size < radios.length) return false;
      if (box.getAttribute("role") === "radiogroup") return true;
      const range = document.createRange();
      range.setStartBefore(radios[0]);
      range.setEndAfter(radios[radios.length - 1]);
      const between = range.cloneContents();
      between.querySelectorAll("label[for], label:has(input)").forEach((label) => label.remove());
      return !hasOtherControl(box, radios[0]) && !normalize(between.textContent);
    }

    // The QUESTION of a radio group, NOT the first option's label: the group's own label or legend, else the first label
    // or heading near it that is not one of the options.
    function groupLabel(firstRadio: Element, options: string[]): string {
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
          if (!isVisibleNode(c)) continue;
          const t = c.querySelectorAll("input[type=radio]").length > 1 ? textWithoutRadios(c) : pure(c);
          // Compared in full: cut at 160 characters, a real question could look like an option, or a long option like
          // the question.
          if (t && t.length > 2 && !optSet.has(t.toLowerCase()) && !isUuid(t) && !isGenericPh(t)) return t;
        }
      }
      const words = normalize(wordsBefore(firstRadio));
      const [first] = options; // "Can you travel? Yes ( ) No ( )" asks "Can you travel?"
      return named(first && words.toLowerCase().endsWith(first.toLowerCase()) ? words.slice(0, -first.length) : words);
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
    const starred = (label: string) => /^[*\u2731](?!\s*(required|indicates|mandatory|=))|[*\u2731]$|\(required\)$/i.test(normalize(label));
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
    const els = deep("input, textarea, select, [contenteditable], button, [role=combobox]:is(a, div, span)").filter((el) => !apart(el) || loose).filter((el) => (el.matches("button, a, div[role=combobox], span[role=combobox]") ? listButton(el) : !el.hasAttribute("contenteditable") || (rich(el) && labelFor(el))));
    let n = 0;

    for (const el of els) {
      const tag = el.tagName.toLowerCase();
      const itype = ((el as HTMLInputElement).type || "").toLowerCase();
      if (!isEligibleControl(el)) {
        // Listed without a mark on it: what is written behind the drawn one would not be seen, so this one is theirs to do.
        const hidden = el.matches("select, textarea") && ![...editors.values()].some(({ of }) => of === el) ? behind(el) : null;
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
        const setTitle = ownNames ? pure(set?.querySelector('legend, [class*="question-title" i], [class*="heading" i]') ?? null) : "";
        // Decided on every box, so a group with one option hidden keeps its question.
        const allBoxes = setTitle ? inSet : boxName
          ? Array.from(near(el).querySelectorAll(`input[type=checkbox][name="${CSS.escape(boxName)}"]`)).filter((box) => sameForm(box, el))
          : [el];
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
          // The same words as the fill step in session.ts.
          const consentLabel = (text: string) => /\b(i (have )?read|i agree|i consent|i accept|consent to|privacy notice|terms|gdpr|data protection)\b/i.test(text);
          boxes.forEach((box, i) => {
            box.setAttribute("data-co-field", fid);
            const shown = optionText(box, i) || String(i);
            box.setAttribute("data-co-option", shown);
            // A shared consent sentence was replaced by the value above, so mark the box from its own words.
            if (consentLabel(fullLabels[i] || "") || consentLabel(shown)) box.setAttribute("data-co-consent", "1");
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
        const options = choices(el);
        const selectRaw = labelFor(el);
        const selectLabel = title(selectRaw);
        // A list that takes more than one choice is asked as boxes to tick.
        fields.push({ id: fid, type: (el as HTMLSelectElement).multiple ? "checkbox" : "select", label: selectLabel, required: requiredFor(selectRaw), options, nativeId, nativeName, dial_list: isDialList(el) });
        continue;
      }
      const type = tag === "textarea" || rich(el) ? "textarea" : ["email", "tel", "url", "number", "date", "checkbox", "file", "password"].includes(itype) ? itype : "text";
      // pattern="[0-9]{10}" says it too
      const ml = Math.max((el as HTMLInputElement).maxLength, 0) || Number((el as HTMLInputElement).pattern?.match(/^\^?(?:\[0-9\]|\\d)\{(?:\d+,)?(\d+)\}\$?$/)?.[1]);
      const labelRaw = labelFor(el);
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
    return { title: document.title, fields };
  }, known.map(({ id, label, nativeName, nativeId }) => ({ id, label, name: nativeName ?? nativeId })));

  return { title: data.title, url: ctx.url(), fields: data.fields as ApplyField[] };
}
