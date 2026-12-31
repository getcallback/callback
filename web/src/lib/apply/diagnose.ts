import { setTimeout as sleep } from "node:timers/promises";
import type { Page, Frame, Locator } from "playwright-core";
import type { ApplyField } from "./extract";
import type { ApplyIssue } from "./issue";
import { asksPlace, ONLY_A_START, pickOption, pickPlace, sameAnswer, sameChoices, showsFile } from "./option-match.mjs";
import { phoneParts } from "./phone.mjs";
import { checkboxSelections } from "./checkbox-options.mjs";
import { unsupportedInAppAts } from "./unsupported-ats.mjs";
import { FORM_TAB, pickApplicationHref, pickApplyControl, SAYS_APPLY } from "./apply-link.mjs";
import { armSubmitBlock, factsOf, SUBMIT_WORDING } from "./drive-action.mjs";
import { isSubmitControl } from "./submit-guard.mjs";

export type { ApplyIssue };

// What stands between the person and the form. Abort ONLY when there is no form to fill in once the page has settled:
// a captcha or cookie badge over a form is no block. A challenge is never solved here, the person is told about it.

/** The first and cheapest check, before any DOM work: the status and headers of the navigation. */
export function statusBlock(status: number | null | undefined, headers: Record<string, string>): ApplyIssue | null {
  if (!status) return null;
  const cf = headers["cf-ray"] || headers["cf-mitigated"] || headers["cf-request-id"];
  if (status === 401 || status === 407) return { level: "block", code: "auth-required" };
  if (status === 451) return { level: "block", code: "geo-block" };
  if (status === 403) return { level: "block", code: cf ? "bot-block" : "forbidden" };
  if (status === 429) return { level: "block", code: "rate-limited" };
  if (status >= 500) return { level: "block", code: "server-error" };
  if (status === 404 || status === 410) return { level: "block", code: "not-found" };
  return null;
}

const CONSENT_ROOTS =
  '#onetrust-banner-sdk, #CybotCookiebotDialog, #truste-consent-track, .qc-cmp2-container, #usercentrics-root, [id*="cookie" i][class*="banner" i], [class*="cookie-consent" i], [class*="cookiePolicy" i], [aria-label*="cookie" i]';
/** In this order, so that no "Accept" is pressed where a "Required only" stands beside it (TrustArc). */
const REFUSE = ["#onetrust-reject-all-handler", "#CybotCookiebotDialogBodyButtonDecline", "#truste-consent-required"];
const REFUSE_NAME = /^(?:reject|decline|deny|refuse|continue without|(?:(?:accept|allow|use) )?(?:only )?(?:strictly )?(?:necessary|essential|required))\b/i;
const ACCEPT = [
  "#onetrust-accept-btn-handler",
  "#onetrust-button-accept-all",
  "#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll",
  "#CybotCookiebotDialogBodyButtonAccept",
  '.qc-cmp2-button[mode="primary"]',
  "#truste-consent-button",
];
const ACCEPT_NAME = /^(accept|allow|agree|got it|i agree)/i;

/** Click a control on a page that is only being opened. The page refuses to submit from here until showApply() hands it
 *  over. A control that cannot be read, or a page that cannot be blocked, is not clicked. null: something covers it. */
async function clickToOpen(control: Locator, timeout: number): Promise<boolean | null> {
  const armed = await control.evaluate(armSubmitBlock, SUBMIT_WORDING).then(() => true, () => false);
  const facts = armed && (await control.evaluate(factsOf, null).catch(() => null));
  if (!facts || isSubmitControl(facts)) return false;
  return control.click({ timeout }).then(() => true, () => null);
}

/** Take away a box about cookies that lies over a control: one that came late, or one that I do not know. Nothing is pressed in it, so what they allow stays theirs.
 *  One that asks for a sign-in or a person stays, although it can name its cookies too: there the site says no to software. */
function uncover(control: Element): boolean {
  control.scrollIntoView({ block: "center" });
  const { x, y, width, height } = control.getBoundingClientRect();
  let over = document.elementFromPoint(x + width / 2, y + height / 2) as HTMLElement | null, floats = false;
  if (!over || control.contains(over) || over.contains(control)) return false;
  for (; ; over = over.parentElement) {
    floats ||= getComputedStyle(over).position === "fixed";
    if (!over.parentElement || over.parentElement.contains(control)) break;
  }
  const says = over.innerText;
  if (!floats || !/cookie/i.test(says) || /\b(?:sign|log)[- ]?(?:in|up)\b|\bregister\b|captcha|\b(?:human|robot)\b/i.test(says) || over.querySelector("input[type=password], input[type=email]")) return false;
  over.style.setProperty("display", "none", "important");
  return true;
}

/** Close a cookie overlay that covers the form. Looks inside the banner only, and refuses the cookies when it can. */
export async function dismissConsent(page: Page): Promise<void> {
  try {
    const root = page.locator(CONSENT_ROOTS).first();
    if (!(await root.count().catch(() => 0))) return;
    if (!(await root.isVisible().catch(() => false))) return;
    for (const button of [...REFUSE.map((sel) => root.locator(sel)), root.getByRole("button", { name: REFUSE_NAME }), ...ACCEPT.map((sel) => root.locator(sel)), root.getByRole("button", { name: ACCEPT_NAME })]) {
      const b = button.first();
      if ((await b.count().catch(() => 0)) && (await b.isVisible().catch(() => false)) && (await clickToOpen(b, 2000))) return;
    }
  } catch {
    /* never let consent handling break the open */
  }
}

/** The frames that said something once, and what I still wait to hear from the others. */
const SPOKE = new WeakSet<Frame>(), ASKED = new WeakMap<Frame, Promise<boolean>>();
/** The page itself, and each frame that spoke before: one that is silent now is busy with a script of its own. */
export const spoke = (page: Page) => page.frames().filter((frame) => frame === page.mainFrame() || SPOKE.has(frame));

/** The frames I can ask something. A video far down the page is not loaded until somebody scrolls to it, and a counter can wait for a server that is gone:
 *  neither answers, so each of them gets two seconds, once. It counts as soon as it speaks. */
export async function awake(page: Page): Promise<Frame[]> {
  await Promise.all(page.frames().filter((frame) => !spoke(page).includes(frame)).map((frame) => {
    const before = ASKED.get(frame);
    const says = before ?? frame.evaluate("1").then(() => Boolean(SPOKE.add(frame)), () => false).finally(() => ASKED.delete(frame));
    ASKED.set(frame, says);
    return Promise.race([says, sleep(before ? 0 : 2_000)]);
  }));
  return spoke(page);
}

/** Keep every click in OUR page: many "Apply" links are <a target="_blank">, and a new tab is not followed. What it takes away, giveNewTabsBack brings back. */
export async function dropNewTabs(page: Page): Promise<void> {
  for (const fr of await awake(page)) {
    await fr
      .evaluate(() => {
        document.querySelectorAll('a[target="_blank"], a[target="_new"], form[target]').forEach((el) => {
          el.setAttribute("data-co-target", el.getAttribute("target")!);
          el.removeAttribute("target");
        });
        // a script's "apply" handler opens a window itself
        try {
          const own = window as unknown as { open: unknown; __coOpen?: unknown };
          own.__coOpen ??= own.open;
          // A new window has the whole of it, and in a small frame the page can stay empty (MyNextHire).
          own.open = (u?: string) => {
            if (!u) return null;
            const to = new URL(u, document.baseURI).href;
            try { window.top!.location.href = to; } catch { location.href = to; }
            return null;
          };
        } catch {
          /* ignore */
        }
      })
      .catch(() => {});
  }
}

/** The page is theirs now. Its privacy notice opens beside the filled form again, and not in place of it. */
export async function giveNewTabsBack(page: Page): Promise<void> {
  await Promise.all((await awake(page)).map((frame) => frame.evaluate(() => {
    for (const el of document.querySelectorAll("[data-co-target]")) {
      el.setAttribute("target", el.getAttribute("data-co-target")!);
      el.removeAttribute("data-co-target");
    }
    const own = window as unknown as { open: unknown; __coOpen?: unknown };
    if (own.__coOpen) own.open = own.__coOpen;
    delete own.__coOpen;
  }).catch(() => {})));
}

/** The posting URL when this href is a refused host: Workday, iCIMS, UKG or one in apply.handoff_hosts. Without
 *  `handoffHosts` the profile is read here. */
async function blockedTriggerHref(page: Page, href: string | null, handoffHosts?: string[]): Promise<string | null> {
  if (!href) return null;
  let abs = href;
  try {
    abs = new URL(href, page.url()).href;
  } catch {
    return null;
  }
  const hit = await unsupportedInAppAts(abs, { handoffHosts });
  return hit ? hit.postingUrl : null;
}

type OpenPage = { url: () => string };

function pageUrl(candidate: OpenPage): string {
  try {
    return candidate.url() || "";
  } catch {
    return "";
  }
}

function contextPages(page: Page): OpenPage[] {
  try {
    const opened = page.context().pages();
    return Array.isArray(opened) ? opened : [];
  } catch {
    return [];
  }
}

function urlSnapshot(page: Page): Map<OpenPage, string> {
  const snap = new Map<OpenPage, string>();
  snap.set(page, pageUrl(page));
  for (const opened of contextPages(page)) snap.set(opened, pageUrl(opened));
  return snap;
}

async function blockedAmong(page: Page, candidates: OpenPage[], handoffHosts?: string[]): Promise<string | null> {
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const landed = pageUrl(candidate);
    if (!landed || seen.has(landed)) continue;
    seen.add(landed);
    const blocked = await blockedTriggerHref(page, landed, handoffHosts);
    if (blocked) return blocked;
  }
  return null;
}

// The cookie banner can leave another tab open, so only the main page, a new tab, or a tab whose URL changed during
// this action counts. A click can open its popup after click() returns, so that path looks a second time.
export async function blockedAfterAction(page: Page, before: Map<OpenPage, string>, retry: boolean, handoffHosts?: string[]): Promise<string | null> {
  const read = () => {
    const now = [page, ...contextPages(page)];
    const seen = new Set<OpenPage>();
    const changed: OpenPage[] = [];
    for (const candidate of now) {
      if (seen.has(candidate)) continue;
      seen.add(candidate);
      if (candidate === page || !before.has(candidate) || before.get(candidate) !== pageUrl(candidate)) changed.push(candidate);
    }
    return blockedAmong(page, changed, handoffHosts);
  };
  const first = await read();
  if (first || !retry) return first;
  await page.waitForTimeout(400).catch(() => {});
  return read();
}

export async function waitForBlankPopup(page: Page, before: Map<OpenPage, string>): Promise<void> {
  const pending = () => {
    const seen = new Set<OpenPage>();
    for (const candidate of contextPages(page)) {
      if (seen.has(candidate) || candidate === page || before.has(candidate)) continue;
      seen.add(candidate);
      const landed = pageUrl(candidate);
      if (!landed || landed === "about:blank") return true;
    }
    return false;
  };
  if (!pending()) return;
  await page.waitForTimeout(1000).catch(() => {});
}

/** The buttons and links in a frame that may open the form, visible ones only. pickApplyControl says which one does. */
export const applyControls = (frame: Page | Frame): Locator => frame.getByRole("button", { name: SAYS_APPLY }).or(frame.getByRole("link", { name: SAYS_APPLY })).or(frame.getByRole("tab", { name: FORM_TAB })).filter({ visible: true });

/** No form yet: go to the application link, or click the Apply control (NEVER a submit). A link to a refused host is
 *  returned as `{ blocked }` and is not opened. */
export async function tryApplyTrigger(page: Page, handoffHosts?: string[]): Promise<boolean | { blocked: string } | { followed: Map<OpenPage, string>; link?: string }> {
  const follow = async (href: string | null): Promise<{ blocked: string } | { followed: Map<OpenPage, string> } | null> => {
    if (!href) return null;
    const blocked = await blockedTriggerHref(page, href, handoffHosts);
    if (blocked) return { blocked };
    const before = urlSnapshot(page);
    // When the link fails to load, the posting can still be there with its Apply control. A mark on its window tells
    // that apart from Chrome's error page, which reports the same URL. It is read when goto resolved too: a 204
    // answer resolves it with no navigation.
    const mark = `co-${Date.now()}-${Math.random()}`;
    await page.evaluate((m) => { (window as unknown as { __coPosting?: string }).__coPosting = m; }, mark).catch(() => {});
    await page.goto(href, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => null);
    const stayed = (await page.evaluate(() => (window as unknown as { __coPosting?: string }).__coPosting).catch(() => null)) === mark;
    if (stayed) return null;
    const landed = await blockedAfterAction(page, before, false, handoffHosts);
    return landed ? { blocked: landed } : { followed: before };
  };
  try {
    // 1) An <a> straight to a known job board that says so, in words or in its address (openai.com links to
    //    jobs.ashbyhq.com/…/application). The hrefs are read in one pass, so a list that changes cannot skip a link.
    const links = await page.locator('a[href*="ashbyhq"], a[href*="greenhouse"], a[href*="lever.co"], a[href*="smartrecruiters"], a[href*="workable"], a[href*="recruitee"], a[href*="bamboohr"], a[href*="jobvite"], a[href*="teamtailor"], a[href*="myworkdayjobs"], a[href*="myworkdaysite"], a[href*="icims.com"], a[href*="ultipro.com"], a[href*="ultipro.ca"], a[href*="/apply"], a[href*="/application"]')
      .evaluateAll((all) => all.slice(0, 20).map((a) => ({ href: a.getAttribute("href"), says: `${(a as HTMLElement).innerText ?? ""} ${a.getAttribute("aria-label") ?? ""}` })))
      .catch(() => [] as { href: string | null; says: string }[]);
    const sure = links.filter(({ href, says }) => pickApplyControl([says]) === 0 || /\/(?:apply|application)\/?(?:[?#]|$)/i.test(href ?? ""));
    const there = await follow(pickApplicationHref(sure.map(({ href }) => href), page.url()));
    if (there) return there;
    // 2) A visible Apply control, also inside a frame: some boards put the whole posting in one. dropNewTabs() keeps it in this tab.
    for (const frame of await awake(page)) {
      const controls = applyControls(frame);
      const names = await controls.evaluateAll((all) => all.map((el) => (el as HTMLElement).innerText?.trim() || el.getAttribute("aria-label") || "")).catch(() => [] as string[]);
      const at = pickApplyControl(names);
      if (at < 0) continue;
      const control = controls.nth(at);
      const href = await control.getAttribute("href").catch(() => null);
      const blocked = await blockedTriggerHref(page, href, handoffHosts);
      if (blocked) return { blocked };
      const before = urlSnapshot(page);
      // The wording test misses a form's own <button type="submit">Apply</button>.
      let pressed = await clickToOpen(control, 3000);
      if (pressed === null && (await control.evaluate(uncover).catch(() => false))) pressed = await clickToOpen(control, 3000);
      if (pressed === false) return false;
      const link = href && /^(?:https?:|[/?.])/i.test(href) ? new URL(href, frame.url()).href : undefined;
      // Something else can lie over it. A link opens without a click.
      if (pressed === null) return (await follow(link ?? null)) ?? false;
      const landed = await blockedAfterAction(page, before, true, handoffHosts);
      return landed ? { blocked: landed } : { followed: before, link };
    }
    // 3) Any other link to a job board. One that fails isApplicationHref, like a "Powered by" logo, is skipped.
    return (await follow(pickApplicationHref(links.map(({ href }) => href), page.url()))) ?? false;
  } catch {
    /* ignore */
  }
  return false;
}

/** Does the title of a page say that the job is gone? In a sentence about it, or in a part that says nothing else, such as "404 | Mock Metals". "Closed" can also be in the name of an open job. */
const closedInTitle = (title: string) =>
  /\b(?:job|position|posting|role|vacancy|listing|page|applications?)(?: (?:posting|listing|is|are|was|has|have|been|now))* (?:closed|expired|filled|removed|not found)\b(?!-)|\bno longer (?:available|accepting|active|open)\b/.test(title)
  || title.split(/[|()[\]:]|\s[–—-]\s/).some((part) => /^(?:(?:error )?404(?: error)?|(?:404 )?not found|closed|expired|removed)[.!]?$/.test(part.trim()));

/** The first step of a sign-in often asks for the email only, so the password box is not there yet. */
export const isSignIn = (url: string) => /^https?:\/\/(?:accounts|login|signin|auth|sso)\.|\/(?:login|sign-?in|register|sign-?up|auth|account|mfa|2fa)(?:\/|$|\?)/i.test(url);

/** Say WHY the extraction found no form. */
export async function classifyEmpty(page: Page, url: string, handoffHosts?: string[]): Promise<ApplyIssue> {
  const sig = await page
    .evaluate(() => {
      const t = (document.title || "").toLowerCase();
      const body = (document.body?.innerText || "").toLowerCase().slice(0, 6000);
      const hasPassword = Array.from(document.querySelectorAll('input[type="password"]')).some((box) => box.checkVisibility({ visibilityProperty: true }));
      const challengeDom = !!document.querySelector(
        '#challenge-running, #challenge-form, .cf-browser-verification, iframe[src*="challenges.cloudflare.com"], .g-recaptcha, .h-captcha, #px-captcha, [class*="datadome" i], #cf-please-wait',
      );
      return { t, body, hasPassword, challengeDom };
    })
    .catch(() => ({ t: "", body: "", hasPassword: false, challengeDom: false }));

  const u = url.toLowerCase();
  const challTitle = /just a moment|checking your browser|one moment please|verifying you|attention required/.test(sig.t);
  const challUrl = /__cf_chl|challenges\.cloudflare\.com|\/cdn-cgi\/|datadome|px-captcha/.test(u);
  const challText = /(verify (you|that you)|are you human|not a robot|human verification|checking your browser|enable javascript and cookies)/.test(sig.body);
  if ([challTitle, challUrl, sig.challengeDom, challText].filter(Boolean).length >= 2) {
    return { level: "block", code: "bot-challenge" };
  }
  if (sig.hasPassword || isSignIn(page.url()) || isSignIn(url)) {
    return { level: "block", code: "login-wall" };
  }
  // "job not found" is how Ashby shows a closed posting: its page title stays the company name.
  if (/no longer accepting|(?:job|position|role)[^.]{0,40} may have (?:been )?(?:closed|filled|expired)|position has been filled|posting is closed|no longer available|job (listing )?not found|this (job|position|posting) (is |has )?(closed|expired|been filled)/.test(sig.body) || closedInTitle(sig.t)) {
    return { level: "block", code: "expired" };
  }
  let landedUrl = "";
  try {
    landedUrl = page.url();
  } catch {
    landedUrl = "";
  }
  const blockedAts = (await unsupportedInAppAts(landedUrl, { handoffHosts })) || (await unsupportedInAppAts(url, { handoffHosts }));
  if (blockedAts) {
    return { level: "block", code: blockedAts.vendor };
  }
  if (/^(jobs|careers|empleos|empregos|all jobs|open (positions|roles)|search jobs|current openings)/i.test(sig.t) || /\/(jobs|careers|search|positions)\/?(\?|$)/.test(u)) {
    return { level: "block", code: "listing-page" };
  }
  return { level: "block", code: "no-form" };
}

/** Warn about a captcha that the person has to click. Invisible reCAPTCHA v3 (.grecaptcha-badge) is on nearly every form
 *  and needs no action, so it does not count. */
export async function captchaWarning(page: Page): Promise<ApplyIssue | null> {
  const interactive = await page
    .evaluate(() => {
      const vis = (el: Element | null) => {
        if (!el) return false;
        const r = (el as HTMLElement).getBoundingClientRect();
        return (el as HTMLElement).offsetParent !== null && r.width > 40 && r.height > 20;
      };
      const some = (sel: string) => Array.from(document.querySelectorAll(sel)).some(vis);
      // The v2 checkbox, the hCaptcha checkbox and the Turnstile widget. Not the bare bframe.
      return (
        some('iframe[src*="recaptcha/api2/anchor"]') ||
        some('.g-recaptcha[data-size="normal"]') ||
        some('iframe[src*="hcaptcha.com"][src*="frame=checkbox"], .h-captcha iframe') ||
        some('.cf-turnstile') ||
        some('input[name*="captcha" i]:not([type="hidden"]), input[id*="captcha" i]:not([type="hidden"])')
      );
    })
    .catch(() => false);
  return interactive ? { level: "warn", code: "captcha-present" } : null;
}

/** A form in steps, with more pages after this one. Only on a "Step 1 of N", or a visible Next with NO Submit. */
export async function multiStepInfo(page: Page): Promise<ApplyIssue | null> {
  const ms = await page
    .evaluate(() => {
      const txt = (document.body?.innerText || "").toLowerCase();
      const stepText = /\b(step|page|stage)\s*\d+\s*(of|\/)\s*\d+/.test(txt);
      const vis = (el: Element) => (el as HTMLElement).offsetParent !== null;
      const btns = Array.from(document.querySelectorAll("button, a, [role=button]"));
      const label = (b: Element) => (b.textContent || "").replace(/\s+/g, " ").trim();
      const hasNext = btns.some((b) => vis(b) && /^(next|continue|save (and|&) continue|next step|continue to)\b/i.test(label(b)));
      const hasSubmit = btns.some((b) => vis(b) && /^(submit application|submit|send application|apply now)\b/i.test(label(b)));
      return (stepText || hasNext) && !hasSubmit;
    })
    .catch(() => false);
  return ms ? { level: "info", code: "multi-step" } : null;
}

/** True when the displayed combobox text is the option fill would click. */
export function comboboxDisplayMatches(actual: string, intended: string, label?: string): boolean {
  return pickOption(label, [actual], intended) === 0;
}

/** Whether a site took the code of a country out of the number and shows it in front of the box. */
async function codeIsBeside(frame: Frame, { id, actual }: { id: string; actual: string }, intended: string): Promise<boolean> {
  const { code, rest } = phoneParts(intended) ?? {};
  return Boolean(code) && sameAnswer(actual, rest!) && (await frame.locator(`[data-co-field="${id}"]`).evaluate((el, code) => {
    let box = el.parentElement;
    for (let out = 0; out < 3 && box && box.tagName !== "FORM"; out++, box = box.parentElement) {
      const texts = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      for (let text = texts.nextNode(); text; text = texts.nextNode()) {
        if (text.textContent?.trim().replace(/[()]/g, "") === code && text.parentElement!.tagName !== "OPTION" && text.parentElement!.checkVisibility()) return true;
      }
    }
    return false;
  }, code!).catch(() => false));
}

/** What each field says now, for a page the person had open before me: theirs, or filled in by the site. An empty one is left out. */
export async function readAnswers(frame: Frame): Promise<Record<string, string>> {
  const found = await frame.locator("[data-co-field]").evaluateAll((all) => {
    const flat = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();
    const found: Record<string, string> = {};
    for (const el of all as HTMLElement[]) {
      const id = el.getAttribute("data-co-field")!;
      const field = el as HTMLInputElement;
      const choice = flat(el.getAttribute("data-co-option")) || "yes";
      let says = "";
      const list = el.getAttribute("role") === "combobox" && el.tagName !== "INPUT"; // one that is opened with a click
      const drawn = el.tagName === "INPUT" ? null : el.getAttribute("aria-checked") ?? el.getAttribute("aria-pressed");
      if (drawn !== null || el.matches(":is([role=radio], [role=checkbox], [role=switch]):not(input)")) says = drawn === "true" ? choice : "";
      else if (list || el.tagName === "BUTTON") says = /^[^\p{L}\p{N}]*((please )?(select|choose|make a selection)\b|$)|^--/iu.test(flat(el.innerText)) ? "" : flat(el.innerText);
      else if (field.type === "radio" || field.type === "checkbox") says = field.checked ? choice : "";
      else if (field.type === "file") says = field.files?.[0]?.name ?? "";
      else if (el.tagName === "SELECT" && el.hasAttribute("multiple")) says = Array.from((el as unknown as HTMLSelectElement).selectedOptions, (option) => flat(option.textContent)).join(", ");
      else if (el.tagName === "SELECT") {
        // The browser itself picks the first choice of a list, so that one is nobody's answer.
        const list = el as HTMLSelectElement;
        const text = flat(list.selectedOptions[0]?.textContent);
        says = list.value && (list.selectedIndex > 0 || list.selectedOptions[0].defaultSelected) && !/^(select|choose|please|--)/i.test(text) ? text : "";
      } else if (el.getAttribute("role") === "combobox") {
        const chosen = Array.from(el.closest('[class*="select-shell" i], [class*="select__control" i]')?.querySelectorAll('[class*="single-value" i], [class*="singleValue" i], [class*="multi-value" i]') ?? []);
        says = chosen.filter((one) => !chosen.some((other) => other !== one && one.contains(other))).map((one) => flat(one.textContent)).filter(Boolean).join(", ") || field.value.trim();
      }
      else says = (el.isContentEditable ? el.innerText : field.value).trim();
      if (says) found[id] = found[id] ? `${found[id]}, ${says}` : says;
    }
    return found;
  });
  return Object.fromEntries(Object.entries(found).filter(([, says]) => !ONLY_A_START.test(says)));
}

/** Read the real form back after the fill: did every answer land, is a required field empty, does the page show an error?
 *  The person sees these warnings BEFORE they submit. */
export async function verifyFill(frame: Frame, fields: ApplyField[], answers: Record<string, string>): Promise<ApplyIssue[]> {
  const meta = fields.map((f) => ({ id: f.id, label: f.label || "this field", type: f.type, required: !!f.required, combobox: !!f.combobox, many: !!f.many, options: f.options ?? [] }));
  const normOption = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();
  const checkboxWanted = Object.fromEntries(
    meta
      .filter((f) => f.type === "checkbox" && f.options.length)
      .map((f) => [f.id, checkboxSelections(answers[f.id] || "", f.options).map(normOption)]),
  );
  type Shown = { id: string; intended: string; actual: string; required: boolean; many?: string[] };
  type R = { mismatches: string[]; requiredEmpty: string[]; unverified: string[]; flagged: boolean; comboboxes: Shown[]; texts: Shown[] };
  let readFailed = false;
  // The words in a part that keeps them to itself (shadow DOM) are not among those of the page.
  const text = await frame.locator("body, body *").evaluateAll((all) => [document.body, ...new Set(all.map((el) => el.getRootNode()).filter((root) => root !== document).flatMap((root) => Array.from((root as ShadowRoot).children)))].map((el) => (el as HTMLElement).innerText ?? "").join("\n")).catch(() => "");
  const shownFiles = meta.filter((f) => f.type === "file" && answers[f.id] && showsFile(text, answers[f.id])).map(({ id }) => id);
  const res = await frame.locator("[data-co-field]")
    .evaluateAll(
      (marked, { meta, answers, checkboxWanted, shownFiles }): R => {
        const parts = (id: string) => marked.filter((el) => el.getAttribute("data-co-field") === id);
        const norm = (s: string | null | undefined) => (s || "").replace(/\s+/g, " ").trim().toLowerCase();
        const checkedWord = (s: string | null | undefined) => /^(true|yes|1|on|checked)$/.test(norm(s));
        const isOn = (box: HTMLInputElement) => (box.tagName === "INPUT" ? box.checked : (box.getAttribute("aria-checked") ?? box.getAttribute("aria-pressed")) === "true"); // or a choice that the page draws itself
        const mismatches: string[] = [];
        const requiredEmpty: string[] = [];
        const unverified: string[] = [];
        const comboboxes: { id: string; intended: string; actual: string; required: boolean; many?: string[] }[] = [];
        const texts: typeof comboboxes = [];
        for (const f of meta) {
          const intended = answers[f.id];
          const el = (parts(f.id)[0] ?? null) as HTMLElement | null;
          // Attaching can fail silently on a custom dropzone. A page that takes the file and empties the input, or takes it away,
          // shows its name instead.
          const named = shownFiles.includes(f.id);
          if (!el) {
            if (named) continue;
            // A file field is filled from the CV path, not from the answers. Any other field we meant to fill, and every
            // required one, counts as unverified when it is gone.
            const answered = f.type !== "file" && typeof intended === "string" && intended.trim();
            if (f.required || answered) unverified.push(f.id);
            continue;
          }
          if (f.type === "file") {
            const filesEl = el as HTMLInputElement;
            const has = !!(filesEl.files && filesEl.files.length > 0) || named;
            if (f.required && !has) requiredEmpty.push(f.id);
            else if (intended && !has) mismatches.push(f.id);
            continue;
          }
          if (f.combobox) {
            // react-select keeps the choice in a sibling .select__single-value and leaves the tagged input empty, and others keep
            // it in the input. A visible placeholder means empty; neither of the two means we cannot see the choice. Compared in Node, with the same
            // matcher as the fill, so "Springfield" matches "Springfield, IL".
            const shell = el.closest('[class*="select-shell" i], [class*="select__container" i], [class*="select__control" i], [class*="value-container" i]') || el.parentElement?.parentElement || el.parentElement;
            const sv = shell?.querySelector('.select__single-value, [class*="single-value" i], [class*="singleValue" i], [class*="multi-value" i], [class*="value-label" i]');
            const ph = shell?.querySelector('.select__placeholder, [class*="placeholder" i]');
            const own = el.tagName === "INPUT" ? (el as HTMLInputElement).value : el.innerText.replace(/^[^\p{L}\p{N}]*((please )?(select|choose|make a selection)\b|$).*|^\s*--.*/iu, "");
            const many = Array.from(shell?.querySelectorAll('[class*="multi-value" i]') ?? []).filter((one) => !one.querySelector('[class*="multi-value" i]')).map((one) => one.textContent?.trim() ?? "").filter(Boolean);
            const svText = (sv?.textContent || own || "").trim();
            const intendedText = typeof intended === "string" ? intended : "";
            if (svText) comboboxes.push({ id: f.id, intended: intendedText, actual: svText, required: f.required, ...(f.many && { many }) });
            // A list that is opened with a click says itself that nothing is chosen.
            else if ((ph && (ph as HTMLElement).offsetParent !== null) || el.tagName !== "INPUT") comboboxes.push({ id: f.id, intended: intendedText, actual: "", required: f.required });
            else if (f.required || intendedText.trim()) unverified.push(f.id);
            continue;
          }
          if (f.type === "checkbox" && Array.isArray(f.options) && f.options.length) {
            const grp = parts(f.id) as HTMLInputElement[];
            const selected = el.tagName === "SELECT" ? Array.from((el as HTMLSelectElement).selectedOptions, (option) => norm(option.textContent))
              : grp.filter(isOn).map((box) => norm(box.getAttribute("data-co-option") || box.value || ""));
            const wanted = checkboxWanted[f.id] || [];
            const same = selected.length === wanted.length && wanted.every((part) => selected.includes(part));
            if (wanted.length && !same) mismatches.push(f.id);
            if (f.required && selected.length === 0) requiredEmpty.push(f.id);
            continue;
          }
          if (f.type === "checkbox") {
            const on = isOn(el as HTMLInputElement);
            if (intended && intended.trim() && checkedWord(intended) !== on) mismatches.push(f.id);
            // An intended "false" matches an unchecked box, but a required box still has to be checked.
            if (f.required && !on) requiredEmpty.push(f.id);
            continue;
          }
          if (f.type === "radio") {
            const grp = parts(f.id) as HTMLInputElement[];
            const chosen = grp.find(isOn);
            const actual = chosen ? (chosen.getAttribute("data-co-option") || chosen.value || "") : "";
            const matches = !!(intended && intended.trim() && chosen && (norm(actual) === norm(intended) || norm(chosen.value) === norm(intended)));
            if (intended && intended.trim()) {
              if (!matches) mismatches.push(f.id);
            } else if (chosen) {
              // A selected radio with no intended answer was not one we listed.
              mismatches.push(f.id);
            } else if (f.required && !chosen) requiredEmpty.push(f.id);
            continue;
          }
          if ((el as HTMLSelectElement).tagName === "SELECT") {
            const sel = el as HTMLSelectElement;
            const opt = sel.selectedOptions?.[0];
            // "Choose…" can end in one ellipsis or in three full stops.
            const blankish = (part: string) => !part || /^(?:please\s+select|select|choose)(?:\.{3}|…)?$|^--$/i.test(part);
            const value = (sel.value || "").replace(/\s+/g, " ").trim();
            const texts = [value, opt?.textContent, opt?.value]
              .map((part) => (part || "").replace(/\s+/g, " ").trim())
              .filter((part) => !blankish(part));
            if (intended && intended.trim()) {
              if (!texts.some((part) => norm(part) === norm(intended) || (intended.length >= 159 && norm(part).startsWith(norm(intended))))) mismatches.push(f.id);
            } else if (f.required && (blankish(value) || texts.length === 0)) requiredEmpty.push(f.id);
            continue;
          }
          texts.push({ id: f.id, intended: intended ?? "", actual: (el.isContentEditable ? el.innerText : (el as HTMLInputElement).value) || "", required: f.required });
        }
        const errSel = '[aria-invalid="true"], [role="alert"], [class*="error" i]:not([class*="clear" i]):not([class*="error-free" i])';
        const flagged = (Array.from(document.querySelectorAll(errSel)) as HTMLElement[]).some((e) => {
          const txt = (e.textContent || "").replace(/\s+/g, " ").trim();
          return txt.length > 2 && txt.length < 160 && e.offsetParent !== null;
        });
        return { mismatches, requiredEmpty, unverified, flagged, comboboxes, texts };
      },
      { meta, answers, checkboxWanted, shownFiles },
    )
    .catch(() => {
      readFailed = true;
      return { mismatches: [], requiredEmpty: [], unverified: meta.map((f) => f.id), flagged: false, comboboxes: [], texts: [] } as R;
    });

  const texts = (actual: string, intended: string, label: string) => sameAnswer(actual, intended) || (asksPlace(label) && pickPlace([actual], intended) === 0);
  for (const [shown, same] of [[res.comboboxes, comboboxDisplayMatches], [res.texts, texts]] as const) for (const box of shown ?? []) {
    const { label, options } = meta.find((f) => f.id === box.id)!;
    const intended = box.intended.trim();
    if (intended) {
      if (!(box.many ? sameChoices(box.many, intended, options, label) : same(box.actual, intended, label)) && !(await codeIsBeside(frame, box, intended))) res.mismatches.push(box.id);
    } else if (box.required && !box.actual.trim()) {
      res.requiredEmpty.push(box.id);
    }
  }

  const out: ApplyIssue[] = [];
  // Two fields can have the same words, so the id says which one it is.
  const about = (code: string, ids: string[]) => { if (ids.length) out.push({ level: "warn", code, ids, labels: ids.map((id) => meta.find((f) => f.id === id)!.label) }); };
  about("fill-mismatch", res.mismatches);
  about("required-empty", res.requiredEmpty);
  if (res.unverified.length) about("fill-unverified", res.unverified);
  else if (readFailed) out.push({ level: "warn", code: "fill-unverified" });
  if (res.flagged) out.push({ level: "warn", code: "validation" });
  return out;
}
