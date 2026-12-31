import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import type { Browser, BrowserContext, Page, Frame, Locator, Request, Response, Route } from "playwright-core";
import { extractForm, type ApplyField, type ExtractedForm } from "./extract";
import { parseGreenhouse, fetchGreenhouseSchema } from "./greenhouse";
import { awake, spoke, statusBlock, dismissConsent, applyControls, isSignIn, tryApplyTrigger, blockedAfterAction, waitForBlankPopup, dropNewTabs, giveNewTabsBack, classifyEmpty, captchaWarning, multiStepInfo, readAnswers, verifyFill, type ApplyIssue } from "./diagnose";
import { interpretForm } from "./agent-interpret";
import { asksOfWork, SAYS_APPLY, whatFor } from "./apply-link.mjs";
import { asksWho } from "./match-answers.mjs";
import type { Ask } from "./types";
import { armSubmitBlock, factsOf, handOver, releaseSubmitBlock, SUBMIT_WORDING } from "./drive-action.mjs";
import { asksConsent, asksToAgree } from "./sensitive-questions.mjs";
import { isSubmitControl } from "./submit-guard.mjs";
import { asksPlace, ONLY_A_START, pickOption, pickPlace, placeSearches } from "./option-match.mjs";
import { checkboxOptionWanted, checkboxSelections, confirmCheckbox } from "./checkbox-options.mjs";
import { isLetterLabel, isResumeLabel } from "./resume-label.mjs";
import { cvUploadFile } from "./upload-name.mjs";
import { assertSafeApplyUrl, installApplyEgressGuard, isUnsafeApplyUrlError, isBlockedNavigation, UnsafeApplyUrlError } from "./url-guard.mjs";
import { rootFile } from "../core/code-root.mjs";
import { isJobBoard, unsupportedInAppAts } from "./unsupported-ats.mjs";
import { readHandoffHosts } from "./handoff-hosts.mjs";
import { markSessionHandedOff, shouldPruneSession } from "./session-retention.mjs";

type ApplyLaunch = { headless?: boolean; channel?: string; args?: string[] };

async function applyLaunch(): Promise<{ HEADED_APPLY_LAUNCH: ApplyLaunch; BUNDLED_HEADED_LAUNCH: ApplyLaunch }> {
  const file = rootFile("engine/apply-scope");
  return import(/* webpackIgnore: true */ pathToFileURL(file).href) as Promise<{ HEADED_APPLY_LAUNCH: ApplyLaunch; BUNDLED_HEADED_LAUNCH: ApplyLaunch }>;
}

type EgressLaunch = ApplyLaunch & { proxy?: { server: string; bypass?: string } };

/** The launch options with the core egress filter as the browser's proxy. installApplyEgressGuard's route() sees only
 *  the first URL of a redirected request; the filter sees every connection and checks the address it dials. */
async function withEgressFilter(options: ApplyLaunch): Promise<EgressLaunch> {
  const file = rootFile("engine/lib/egress-proxy");
  const { egressLaunchOptions } = (await import(/* webpackIgnore: true */ pathToFileURL(file).href)) as {
    egressLaunchOptions: (o: ApplyLaunch) => Promise<EgressLaunch>;
  };
  return egressLaunchOptions(options);
}

/** The frame with the most controls: where the interpreter looks when extraction found nothing usable. */
async function richestControlFrame(page: Page): Promise<Frame> {
  let best = page.mainFrame();
  let bestN = -1;
  for (const fr of await awake(page)) {
    const n = await fr.evaluate(() => document.querySelectorAll('input, textarea, select, [role="combobox"], [contenteditable="true"]').length).catch(() => 0);
    if (n > bestN) {
      bestN = n;
      best = fr;
    }
  }
  return best;
}

/** Escape a value for a double-quoted CSS attribute selector. Backslash FIRST: a trailing one would escape the closing quote. */
function cssAttr(v: string): string {
  return v.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/** Navigate with up to 3 attempts, because a slow job board is not a failure. A blocked or private address is not retried. */
async function gotoResilient(page: Page, url: string): Promise<Response | null> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
      await assertSafeApplyUrl(page.url());
      // A chat or a captcha that never finishes loading holds up nothing: the form is waited for on its own.
      await page.waitForLoadState("load", { timeout: 3_000 }).catch(() => {});
      await assertSafeApplyUrl(page.url());
      return resp;
    } catch (e) {
      if (isUnsafeApplyUrlError(e)) throw e;
      if (isBlockedNavigation(e)) throw new UnsafeApplyUrlError();
      lastErr = e;
      await page.waitForTimeout(800 * (attempt + 1));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("could not open the page");
}

/** A password box is a sign-in or account page, even when it also asks for an email. */
function formHasPassword(form: ExtractedForm): boolean {
  return form.fields.some((f) => f.type === "password" || /\bpassword\b/i.test(f.label || ""));
}

// A sign-in dialog that opens after the extraction is missing from fieldsMeta, so look at the live page before the fill.
// Many sites keep one hidden in their header on every page, and that one asks nothing.
async function pageHasPassword(page: Page): Promise<boolean> {
  for (const frame of await awake(page)) {
    const count = await frame.locator('input[type="password"]:visible').count().catch(() => 0);
    if (count > 0) return true;
  }
  return false;
}

const aboutApplying = (f: ApplyField) => asksOfWork(f.label);
/** Who somebody is, which a form for a message asks too. */
const who = (f: ApplyField) => /^name\b|first name|last name|full name|phone/i.test(f.label || "") || asksWho(f.label || "");
const isFor = (form: ExtractedForm) => whatFor(form.around, form.fields);

/** A posting can have boxes of its own: an email address for new jobs, a CV for suggestions, a chat, a message to the company. The form is then behind Apply. */
function surelyApplicationForm(form: ExtractedForm): boolean {
  const file = form.fields.some((f) => f.type === "file"), email = form.fields.some((f) => f.type === "email" || /e-?mail/i.test(f.label || ""));
  return looksLikeApplicationForm(form) && ((file && email) || form.fields.some(aboutApplying) || (form.fields.some(who) && !["news", "other"].includes(isFor(form) ?? "")));
}

const FORM_CONTROLS = 'form input, form textarea, input[type=file], [role=combobox], [class*="application-form" i], #application_form';

/** Does any frame show it within so many seconds? Asked again each second, because a posting in a frame of its own comes late. */
async function inAnyFrame(page: Page, seconds: number, seen: (frame: Frame) => Promise<unknown>): Promise<boolean> {
  for (let i = 0; i < seconds; i++) {
    if (await Promise.any(page.frames().map(seen)).then(() => true, () => false)) return true;
  }
  return false;
}
const showsForm = (page: Page, seconds: number) => inAnyFrame(page, seconds, (frame) => frame.waitForSelector(FORM_CONTROLS, { timeout: 1000 }));

/** Wait until a form shows, or until an Apply control has been there for a moment without one. Says whether a form shows. */
async function formOrApply(page: Page): Promise<boolean> {
  const form = showsForm(page, 12);
  const apply = inAnyFrame(page, 12, (frame) => applyControls(frame).first().waitFor({ timeout: 1000 })).then((is) => is && page.waitForTimeout(1500).then(() => true, () => true));
  return Promise.race([form, apply.then((is) => (is ? false : form))]);
}

/** A closed posting can lead to the list of jobs, and the filters there are no application form. */
export function looksLikeApplicationForm(form: ExtractedForm): boolean {
  if (formHasPassword(form)) return false;
  const fs = form.fields;
  if (fs.length === 0) return false;
  const lab = (f: ApplyField) => (f.label || "").toLowerCase();
  const hasFile = fs.some((f) => f.type === "file");
  const hasEmail = fs.some((f) => f.type === "email" || /e-?mail/.test(lab(f)));
  if (hasFile || fs.some(aboutApplying)) return true; // clearly an application
  if (isFor(form) === "news") return false;
  if (hasEmail || fs.some(who)) return true;
  const allSearch = fs.every(
    (f) => /search|buscar|filtr|keyword|palabra|department|departa|office|oficina|location|ubicaci|remote|category|categor/.test(lab(f)) || /filter|search|keyword/.test((f.nativeId || "").toLowerCase()),
  );
  if (allSearch) return false; // a job-board search/filter form
  if (fs.length <= 3 && fs.every((f) => !f.required)) return false; // too sparse + all optional = not an app form
  return true;
}

/** Whose page this is, without the part in front: "www.example.com" and "forms.example.com" are of one company. A frame that the page writes itself is its own. */
function siteOf(url: string): string {
  const parts = URL.canParse(url) ? new URL(url).hostname.split(".") : [];
  // Everybody can have a name under "co.uk" and "com.au", so there the part before it counts too.
  return parts.slice(/^(?:com?|net|org|ac|edu|gov|gob)$/.test(parts.at(-2) ?? "") && parts.at(-1)!.length === 2 ? -3 : -2).join(".");
}
const isOwn = (url: string, page: string) => !siteOf(url) || siteOf(url) === siteOf(page);
/** The site a form is on, when it is neither the one of the post nor a job board I know: they decide whether it gets their details. */
export const otherSite = async (form: string, post: string) => (isOwn(form, post) || (await isJobBoard(form)) ? null : new URL(form).hostname.replace(/^www\./, ""));

/** Does its Apply lead to a job board? Then a name and an email on the post itself are for something else, such as "stay in touch" (G-Research). */
async function appliesElsewhere(page: Page, form: ExtractedForm): Promise<boolean> {
  if (isFor(form) === "job") return false;
  // By what can be seen: the name for a screen reader can be only "Link opens in new tab".
  const links = await page.locator("a[href]").filter({ hasText: SAYS_APPLY, visible: true }).evaluateAll((all) => all.map((el) => (el as HTMLAnchorElement).href)).catch(() => []);
  return (await Promise.all(links.map(async (href) => !isOwn(href, page.url()) && (await isJobBoard(href))))).some(Boolean);
}

/** How sure it is that this is the form for the job. One of the page itself or of a job board comes before one of a site I do not know, such as an advertisement.
 *  Boxes on the page that do not say what they are for can be a message to the company, so a form for the job in a frame comes before those. */
async function sureness(form: ExtractedForm, page: string): Promise<number> {
  if (!surelyApplicationForm(form)) return 0;
  const own = isOwn(form.url, page), job = isFor(form) === "job";
  if ((own && job) || (await isJobBoard(form.url))) return 3;
  return job ? 2 : own ? 1 : 0;
}

/** Career sites often embed the form in an <iframe>, and the main frame then has 0 fields. Extract from EVERY frame and
 *  keep the surest one, and the richest of those. */
async function pickFormFrame(page: Page, known?: ApplyField[]): Promise<{ frame: Frame; form: ExtractedForm }> {
  let best: { frame: Frame; form: ExtractedForm; sure: number } = {
    sure: 0,
    frame: page.mainFrame(),
    form: { title: "", url: page.url(), fields: [] },
  };
  for (const fr of await awake(page)) {
    try {
      const form = await extractForm(fr, known);
      const sure = await sureness({ ...form, url: fr.url() }, page.url());
      if (sure === best.sure ? form.fields.length > best.form.fields.length : sure > best.sure) best = { frame: fr, form, sure };
    } catch {
      /* detached frame, or closed to us: skip it */
    }
  }
  // The posting title is on the main frame when an iframe won the form.
  if (best.frame !== page.mainFrame() && !best.form.title) best.form.title = await page.title().catch(() => best.form.title);
  return best;
}

/** The form once it has stopped growing: many sites draw it in steps, and the box for a CV comes before the name. */
async function wholeForm(page: Page): Promise<{ frame: Frame; form: ExtractedForm }> {
  let best = await pickFormFrame(page);
  for (let i = 0; i < 12; i++) {
    await page.waitForTimeout(400);
    const next = await pickFormFrame(page);
    const same = next.form.fields.length === best.form.fields.length;
    best = next;
    if (same && (i > 4 || (i > 1 && best.form.fields.some((f) => f.type !== "file")))) break;
  }
  return best;
}

/** Take labels, types and options from the job board's published schema: Greenhouse renders react-select widgets whose
 *  options are not in the DOM. Matched by native id or name, then by label. */
async function enrichFromAts(url: string, fields: ApplyField[]): Promise<void> {
  const gh = parseGreenhouse(url);
  if (!gh) return;
  const schema = await fetchGreenhouseSchema(gh.token, gh.jobId);
  if (!schema) return;
  for (const f of fields) {
    const hit =
      (f.nativeName && schema.get(f.nativeName)) ||
      (f.nativeId && schema.get(f.nativeId)) ||
      (f.label && schema.get(`label:${f.label.toLowerCase()}`));
    if (!hit) continue;
    if (hit.label) f.label = hit.label;
    if (hit.type) f.type = hit.type as ApplyField["type"];
    if (hit.options.length) f.options = hit.options;
    if (f.many && f.options?.length) f.type = "checkbox"; // so that they can tick more than one
    if (hit.required) f.required = true;
    // Only the reader sets the menu flag: a native select or a yes/no must not be typed into.
  }
}

// handoffHosts: apply.handoff_hosts as read when the session opened, so the drive refuses those hosts with the same list.
// readAt: where the form was when I read it. Its frame can have moved to another site since.
type Session = { readAt?: string; id: string; url: string; title: string; fields: ApplyField[]; context: BrowserContext; page: Page; frame: Frame; createdAt: number; handedOff?: boolean; written?: Map<string, string>; handoffHosts?: string[]; wall?: (route: Route) => Promise<void>; held?: number };

declare global {
  // eslint-disable-next-line no-var
  var __coApplySessions: Map<string, Session> | undefined;
  // eslint-disable-next-line no-var
  var __coHeadedBrowser: Browser | undefined;
  // eslint-disable-next-line no-var
  var __coIdleTimer: ReturnType<typeof setTimeout> | undefined;
}
const SESSIONS: Map<string, Session> = (globalThis.__coApplySessions ??= new Map());

async function headedBrowser(): Promise<Browser> {
  const b = globalThis.__coHeadedBrowser;
  if (b && b.isConnected()) return b;
  const { HEADED_APPLY_LAUNCH, BUNDLED_HEADED_LAUNCH } = await applyLaunch();
  // The copy in the root folder: setup downloads the Chromium that goes with it.
  const { chromium } = await import(/* turbopackIgnore: true */ "playwright-core");
  let nb: Browser;
  try {
    nb = await chromium.launch(await withEgressFilter(HEADED_APPLY_LAUNCH));
  } catch {
    // No Google Chrome on this computer: use Playwright's own Chromium when it is there.
    try {
      nb = await chromium.launch(await withEgressFilter(BUNDLED_HEADED_LAUNCH));
    } catch {
      throw openError("no-browser");
    }
  }
  globalThis.__coHeadedBrowser = nb;
  return nb;
}

/** A browser without a window, to read a form before they ask for it: a new window of Chrome can take the keyboard from whatever they type in. Whoever asks for it closes it. */
export async function hiddenBrowser(): Promise<Browser> {
  const { chromium } = await import(/* turbopackIgnore: true */ "playwright-core");
  return chromium.launch(await withEgressFilter({ headless: true }));
}

/** Close the browser once no session has been active for a while. */
function scheduleIdleClose() {
  if (globalThis.__coIdleTimer) clearTimeout(globalThis.__coIdleTimer);
  globalThis.__coIdleTimer = setTimeout(() => {
    if (SESSIONS.size === 0) {
      const b = globalThis.__coHeadedBrowser;
      globalThis.__coHeadedBrowser = undefined;
      void b?.close().catch(() => {});
    }
  }, 5 * 60_000).unref(); // a test that opened a form does not wait for it
}

function prune() {
  const now = Date.now();
  for (const [id, s] of SESSIONS) if (s.page.isClosed() || shouldPruneSession(s, now)) void closeSession(id); // a window they closed themselves leaves its browser behind
}

/** Some forms render their fields only once scrolled into view. Scroll down in steps, then back to the top. */
async function nudgeScroll(page: Page): Promise<void> {
  for (let i = 1; i <= 3; i++) {
    await page.evaluate((y) => window.scrollTo(0, y), i * 1200).catch(() => {});
    await page.waitForTimeout(250);
  }
  await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
}

type OpenedApplySession = { id: string; title: string; fields: ApplyField[]; issues: ApplyIssue[]; needsDrive?: boolean };
type UnsupportedApplySession = { unsupported: { vendor: string; label: string; postingUrl: string } };

/** Why a form could not be opened, with diagnose.ts's code so a page can say it in its own words. */
const openError = (code: string) => Object.assign(new Error(code), { code });

/** Without this Playwright closes every dialog with "no", also the "Send it now?" they asked for themselves, here or in a window that their form opened. */
export const leaveDialogs = (context: BrowserContext, page: Page) => context.on("dialog", (dialog) => {
  const theirs = [...SESSIONS.values()].some((s) => s.page === page && s.handedOff && !s.wall);
  if (!theirs) void (dialog.type() === "beforeunload" ? dialog.accept() : dialog.dismiss()).catch(() => {});
});

/** A page, or an advertisement in it, whose own script never ends answers nothing, and many of my steps would wait for it for ever. So it is closed when it said
 *  nothing for so many looks, and each step hears of that. A window that is theirs stays: they can close it themselves. */
export function closeWhenSilent(context: BrowserContext, page: Page, every = 5_000, looks = 12): void {
  let owed = 0;
  const look = setInterval(() => {
    if (page.isClosed() || [...SESSIONS.values()].some((s) => s.page === page && s.handedOff)) return clearInterval(look);
    if (owed++) return void (owed > looks && context.close().catch(() => {}));
    void Promise.all(spoke(page).map((frame) => frame.evaluate("1").catch(() => {}))).then(() => { owed = 0; });
  }, every);
  look.unref();
}

/** `hidden`: read it there and not in a window. */
export async function openSession(url: string, onPageOpen?: () => void, hidden?: Browser): Promise<OpenedApplySession | UnsupportedApplySession> {
  // Read apply.handoff_hosts once, before any window opens: a broken profile throws here with nothing to clean up,
  // and every later check in this session uses the same list.
  const handoffHosts = readHandoffHosts();
  const blockedAts = await unsupportedInAppAts(url, { handoffHosts });
  if (blockedAts) return { unsupported: blockedAts };
  // Before any navigation, so an internal address never reaches Playwright.
  await assertSafeApplyUrl(url);
  prune();
  if (globalThis.__coIdleTimer) clearTimeout(globalThis.__coIdleTimer); // someone is active
  const browser = hidden ?? (await headedBrowser());
  // Not a size of our own: the page has to follow its window, or the end of the form, with Submit, is cut off on a small screen.
  const context = await browser.newContext({ viewport: null });
  await installApplyEgressGuard(context);
  context.setDefaultTimeout(8000); // no single action hangs the whole open/fill
  // They close the window of a form that is theirs, and without this the browser behind it stays open until the next form, or for weeks.
  context.on("page", (tab) => tab.on("close", () => {
    if (!context.pages().length) for (const [id, s] of SESSIONS) if (s.context === context && s.handedOff) void closeSession(id);
  }));
  const page = await context.newPage();
  leaveDialogs(context, page);
  closeWhenSilent(context, page);
  const abort = async (code: string): Promise<never> => {
    await context.close().catch(() => {});
    if (SESSIONS.size === 0) scheduleIdleClose();
    throw openError(code);
  };
  // The first of these URLs that is a refused host (Workday, iCIMS, UKG or apply.handoff_hosts) closes this window and
  // becomes the refusal panel. For when the page or a frame of it may have moved.
  const refuseAt = async (...hrefs: string[]): Promise<UnsupportedApplySession | null> => {
    for (const href of hrefs) {
      const hit = await unsupportedInAppAts(href, { handoffHosts });
      if (!hit) continue;
      await context.close().catch(() => {});
      if (SESSIONS.size === 0) scheduleIdleClose();
      return { unsupported: hit };
    }
    return null;
  };
  // 1) Navigate, then the cheapest check for a block: the status of the response.
  let resp: Response | null;
  try {
    resp = await gotoResilient(page, url);
  } catch (e) {
    await context.close().catch(() => {});
    if (SESSIONS.size === 0) scheduleIdleClose();
    throw e;
  }
  // A career page can redirect onto a refused portal. Close before the Apply click that opens a second window.
  const landedAts = await refuseAt(page.url());
  if (landedAts) return landedAts;
  const sBlock = statusBlock(resp?.status(), resp ? resp.headers() : {});
  if (sBlock) return abort(sBlock.code);
  onPageOpen?.();

  // 2) Clear a cookie or consent overlay that hides the form (never a hard block).
  await dismissConsent(page);

  // 3) Wait for form controls to render in ANY frame, then settle. A posting whose form is behind Apply has none to wait for.
  const shows = await formOrApply(page);
  await dropNewTabs(page); // an Apply link has to open in OUR tab
  const settledAts = await refuseAt(page.url());
  if (settledAts) return settledAts;

  // 4) Extract from the richest frame. Nothing yet: (a) scroll, for fields that render late, then (b) click an "Apply"
  //    button (never a submit), and extract again after each.
  let { frame, form } = await (shows ? wholeForm(page) : pickFormFrame(page));
  // Checked before the password: a refused host gets its own panel, not the login-wall message.
  const embeddedAts = await refuseAt(frame.url());
  if (embeddedAts) return embeddedAts;
  // A password box is a login wall. Stop here, so nothing is typed into it.
  if (formHasPassword(form)) return abort("login-wall");
  // A search box on a job page is no application form either, so this is not only for 0 fields.
  if (!surelyApplicationForm(form)) {
    await nudgeScroll(page);
    await page.waitForTimeout(400);
    ({ frame, form } = await pickFormFrame(page));
    // The scroll can move the page.
    const moved = await refuseAt(page.url(), frame.url());
    if (moved) return moved;
    if (formHasPassword(form)) return abort("login-wall");
  }
  if (!surelyApplicationForm(form) || (await appliesElsewhere(page, form))) {
    const trigger = await tryApplyTrigger(page, handoffHosts);
    // The Apply control points at a refused host. Close this window instead of following it.
    if (trigger && typeof trigger === "object" && "blocked" in trigger) {
      const hit = await unsupportedInAppAts(trigger.blocked, { handoffHosts });
      await context.close().catch(() => {});
      if (SESSIONS.size === 0) scheduleIdleClose();
      if (hit) return { unsupported: hit };
    } else if (trigger && typeof trigger === "object" && "followed" in trigger) {
      const arrive = async (before: typeof trigger.followed) => {
        await showsForm(page, 6);
        await page.waitForTimeout(800);
        await dropNewTabs(page);
        await waitForBlankPopup(page, before);
        const lateUrl = await blockedAfterAction(page, before, false, handoffHosts);
        const lateAts = lateUrl ? await refuseAt(lateUrl) : null;
        if (lateAts) return lateAts;
        ({ frame, form } = await wholeForm(page));
        // MyNextHire puts its form into a frame of a page that shows a cookie box long before.
        for (let i = 0; i < 12 && !surelyApplicationForm(form) && !isSignIn(page.url()); i++) {
          await page.waitForTimeout(500);
          ({ frame, form } = await pickFormFrame(page));
        }
        return refuseAt(page.url(), frame.url());
      };
      let elsewhere = await arrive(trigger.followed);
      // A click can also do nothing, on a page that is still putting itself together. The link leads there all the same.
      if (!elsewhere && trigger.link && trigger.followed.get(page) === page.url() && !surelyApplicationForm(form) && (await gotoResilient(page, trigger.link).catch(() => null))) elsewhere = await arrive(new Map([[page, page.url()]]));
      if (elsewhere) return elsewhere;
      // A form of theirs asks for a name or a file. A sign-in asks for the email first, and for the password on its next page.
      if (formHasPassword(form) || (isSignIn(page.url()) && !form.fields.some((f) => f.type === "file" || /name/i.test(f.label || "")))) return abort("login-wall");
    }
  }
  // The page can move on its own while the form is recovered, so check where it is now, before the form is used. The
  // form's own frame too: an unlisted page can embed a listed host's form.
  const finalAts = await refuseAt(page.url(), frame.url());
  if (finalAts) return finalAts;
  await enrichFromAts(url, form.fields);

  // 5) No usable application form. When the page has controls but no form we recognise, keep it open: run.ts lets Claude
  //    click through to it. A challenge, login, listing or expired page has no form to reach.
  if (!looksLikeApplicationForm(form)) {
    const why = await classifyEmpty(page, url, handoffHosts);
    if (why.code === "no-form") {
      const id = `apply-${crypto.randomUUID()}`;
      const title = form.title || (await page.title().catch(() => "")) || "Application";
      SESSIONS.set(id, { id, url, title, fields: [], context, page, frame, readAt: frame.url(), createdAt: Date.now(), handoffHosts });
      return { id, title, fields: [], issues: [], needsDrive: true };
    }
    return abort(why.code);
  }

  // 6) What the person should know about.
  const [cap, multi] = await Promise.all([captchaWarning(page), multiStepInfo(page)]);
  const issues: ApplyIssue[] = [];
  if (cap) issues.push(cap);
  if (multi) issues.push(multi);
  if (form.fields.some((f) => !(f.label || "").trim())) issues.push({ level: "warn", code: "unlabeled-fields" });

  const id = `apply-${crypto.randomUUID()}`;
  SESSIONS.set(id, { id, url, title: form.title, fields: form.fields, context, page, frame, readAt: frame.url(), createdAt: Date.now(), handoffHosts });
  return { id, title: form.title, fields: form.fields, issues };
}

export function getSession(id: string): Session | undefined {
  return SESSIONS.get(id);
}

/** Extract the page as it is now, after the drive loop reached a form. */
export async function extractCurrent(page: Page, url: string): Promise<{ frame: Frame; form: ExtractedForm }> {
  const r = await pickFormFrame(page);
  await enrichFromAts(url, r.form.fields);
  return r;
}

/** Whether an open session's page, or the frame its form would be read from, has moved onto a refused host. A hit closes
 *  the session's window. The drive asks before its first step and between steps, so a listed site is never driven. */
export async function refusedDestination(id: string): Promise<UnsupportedApplySession["unsupported"] | null> {
  const s = SESSIONS.get(id);
  if (!s) return null;
  // A form that is already read is not read again: that hands out new field ids, and answers could be typed into other fields.
  const frame = s.fields.length ? s.frame : (await pickFormFrame(s.page)).frame;
  return refuseSessionAt(id, s, [s.page.url(), frame.url()]);
}

// The first of these URLs that is a refused host closes the session's window and is returned; otherwise null.
async function refuseSessionAt(id: string, s: Session, hrefs: string[]): Promise<UnsupportedApplySession["unsupported"] | null> {
  for (const href of hrefs) {
    const hit = await unsupportedInAppAts(href, { handoffHosts: s.handoffHosts });
    if (!hit) continue;
    await closeSession(id);
    return hit;
  }
  return null;
}

/** Reads the form that the drive reached into the open session, with the AI only when the page does not say enough. Null when there is no application form. */
export async function finalizeDrivenSession(id: string, ask: Ask): Promise<{ title: string; fields: ApplyField[]; issues: ApplyIssue[] } | { unsupported: UnsupportedApplySession["unsupported"] } | null> {
  const s = SESSIONS.get(id);
  if (!s) return null;
  let { frame, form } = await pickFormFrame(s.page);
  // Check the frame this form was read from, so nothing loaded after the check can supply the form.
  const refused = await refuseSessionAt(id, s, [s.page.url(), frame.url()]);
  if (refused) return { unsupported: refused };
  await enrichFromAts(s.url, form.fields);
  if (formHasPassword(form)) return null;
  let aiInterpreted = false;
  if (!looksLikeApplicationForm(form)) {
    const aiFrame = await richestControlFrame(s.page);
    const aiHit = await refuseSessionAt(id, s, [aiFrame.url()]);
    if (aiHit) return { unsupported: aiHit };
    const aiFields = await interpretForm(aiFrame, form.title || s.title, ask);
    if (aiFields.length && looksLikeApplicationForm({ title: form.title, url: form.url, fields: aiFields })) {
      frame = aiFrame;
      form = { ...form, fields: aiFields };
      aiInterpreted = true;
    }
  }
  if (!looksLikeApplicationForm(form)) return null;
  Object.assign(s, { frame, readAt: frame.url(), fields: form.fields });
  if (form.title) s.title = form.title;
  const issues: ApplyIssue[] = [];
  if (aiInterpreted) issues.push({ level: "info", code: "ai-interpreted" });
  const cap = await captchaWarning(s.page);
  if (cap) issues.push(cap);
  return { title: s.title, fields: s.fields, issues };
}

export async function closeSession(id: string): Promise<void> {
  const s = SESSIONS.get(id);
  SESSIONS.delete(id);
  await s?.context.close().catch(() => {});
  if (SESSIONS.size === 0) scheduleIdleClose();
}

/** Whether an address is one that submits. "submit.example.test" is only a name, and "/submit/upload-cv" takes the file. */
function saysSubmit(url: string): boolean {
  const { pathname, search } = new URL(url);
  const last = pathname.split("/").filter(Boolean).at(-1) ?? "";
  return /submit/i.test(search) || (/submit/i.test(pathname) && (/submit/i.test(last) || !/upload|attach|parse|draft|autosave|autofill/i.test(last)));
}

/** Whether a request takes the page, or what is on it, to their server: a new page where the form stands, anything posted to a new page or window, or a call that says it submits. */
function sends(request: Request, form: Set<Frame>): boolean {
  if (!request.isNavigationRequest()) return request.method() !== "GET" && saysSubmit(request.url());
  if (request.method() !== "GET") return true;
  try {
    return form.has(request.frame());
  } catch {
    return true; // a new window
  }
}

/**
 * From here on nothing on the form's page can send it, whatever its own scripts do with what I type, attach or press. Every page
 * of a form is filled in behind this, the first and the later ones alike. It throws when the form's own page cannot be held.
 *
 * shortcut: a page that saves with a call of its own while someone types is not stopped, because many sites take the CV that
 * way and lose it otherwise. The page says so before the first form opens. Stop those too once a site is seen to send with one.
 */
export async function blockSending(id: string): Promise<void> {
  const s = SESSIONS.get(id);
  if (!s) throw new Error("apply session not found (it may have expired)");
  if (!s.wall) {
    s.wall = (route) => {
      const form = new Set<Frame>();
      for (let at: Frame | null = s.frame; at; at = at.parentFrame()) form.add(at);
      if (!sends(route.request(), form)) return route.fallback();
      if (route.request().method() !== "GET") s.held = (s.held ?? 0) + 1;
      return route.abort("aborted");
    };
    await s.context.route("**/*", s.wall);
  }
  // A page around the form can submit it too. A frame that cannot be held is one I do not type in.
  await Promise.all(s.page.frames().map((frame) => frame.locator(":root").evaluate(armSubmitBlock, SUBMIT_WORDING).catch((err) => { if (frame === s.frame) throw err; })));
}

/** Submit is the person's to press again. Opening the form can have blocked its page too. */
export async function allowSending(id: string): Promise<void> {
  const s = SESSIONS.get(id);
  if (!s || (s.handedOff && !s.wall)) return; // theirs already. It can be asking them "Send it now?", and says nothing to me until they answer
  await Promise.all([giveNewTabsBack(s.page), ...(await awake(s.page)).map((frame) => releaseSubmitBlock(frame))]);
  if (s.wall) await s.context.unroute("**/*", s.wall).catch(() => {});
  s.wall = undefined;
}

type OpenPage = { fields: ApplyField[]; there: Record<string, string>; url: string; notes: string[] };

/** The page of the form that is open now. They went on to it themselves, and its window is theirs, so this never closes it. `code`: why there is nothing here for me. */
export async function readOpenPage(id: string): Promise<OpenPage | { code: "nothing" | "sign-in" | "refused"; name?: string }> {
  const s = SESSIONS.get(id);
  if (!s) throw new Error("apply session not found (it may have expired)");
  const refusedAt = async (href: string) => { const hit = await unsupportedInAppAts(href, { handoffHosts: s.handoffHosts }); return hit && { code: "refused" as const, name: hit.label }; };
  const landed = await refusedAt(s.page.url());
  if (landed) return landed;
  if (await pageHasPassword(s.page)) return { code: "sign-in" };
  const { frame, form } = await extractCurrent(s.page, s.url);
  const embedded = await refusedAt(frame.url());
  if (embedded) return embedded;
  if (formHasPassword(form)) return { code: "sign-in" };
  if (!form.fields.length) return { code: "nothing" };
  // What I typed on the page before says nothing about the fields of this one.
  Object.assign(s, { frame, readAt: frame.url(), fields: form.fields, written: undefined });
  const issues = await Promise.all([captchaWarning(s.page), multiStepInfo(s.page)]);
  return { fields: form.fields, there: await readAnswers(frame), url: frame.url(), notes: [...issues.flatMap((issue) => issue?.code ?? []), ...(form.fields.some((f) => !(f.label || "").trim()) ? ["unlabeled-fields"] : [])] };
}

/** The choices of the list I just opened: react-select, and any other that says what they are. One that was on the page before is of another question. */
const CHOICES = ".select__menu .select__option:visible:not([data-co-seen]), [role=option]:visible:not([data-co-seen])";
const markSeen = (frame: Frame, all = ".select__option, [role=option]") => frame.locator(all).evaluateAll((there) => { for (const one of there) one.toggleAttribute("data-co-seen", one.getClientRects().length > 0); });

/** What a list that takes several choices has by now. */
const manyShown = (loc: Locator) => loc.evaluate((el) => Array.from(el.closest('[class*="is-multi" i]')?.querySelectorAll('[class*="multi-value" i]') ?? []).filter((one) => !one.querySelector('[class*="multi-value" i]') && one.textContent?.trim()).map((one) => one.textContent!.trim())).catch(() => [] as string[]);

/** Anything a page can draw a suggestion with, under a box that says nothing about it: Google's map, Lever and their like. */
const SUGGESTED = ':is(li, .pac-item, [role=option], [class*="location" i], [class*="result" i], [class*="suggest" i], [class*="option" i], [class*="item" i]):visible:not([data-co-seen], a[href], [type=submit]):not(:has(input, textarea, select))';
/**
 * Type a place, and choose the suggestion that fits: a box for a place can take only what is chosen from under it, and a site is
 * then left without one. What was typed stays when nothing fits. Says what stands in the box.
 */
async function typePlace(s: Session, box: Locator, answer: string): Promise<string> {
  await markSeen(s.frame, "body *");
  const lists = await box.evaluate((el) => el.matches('[autocomplete="off"], [aria-autocomplete], [list], [class*="location" i], [class*="autocomplete" i], [class*="pac-" i]'));
  for (const typed of lists ? placeSearches(answer) : [answer]) {
    await box.fill("");
    await box.pressSequentially(typed, { delay: 15 }); // some of them wait for a key
    for (const end = Date.now() + 1_500; Date.now() < end;) {
      await sleep(250);
      const all = s.frame.locator(SUGGESTED);
      // A list and its lines, or a line and its parts, are all found. Only the lines have a text here, and Google writes theirs without a comma.
      const texts = await all.evaluateAll((found) => {
        const says = (one: Element) => (one.matches(".pac-item") ? Array.from(one.children, (part) => part.textContent?.trim()).filter(Boolean).join(", ") : (one as HTMLElement).innerText.trim());
        return found.map((one) => {
          const text = says(one);
          const part = found.some((other) => other !== one && other.contains(one) && (other.matches(".pac-item") || says(other) === text));
          return part || (!one.matches(".pac-item") && found.some((other) => other !== one && one.contains(other) && says(other) !== text)) ? "" : text;
        });
      });
      const pick = pickPlace(texts, answer);
      if (pick < 0) continue;
      await all.nth(pick).click();
      return (await box.inputValue()).trim();
    }
  }
  if ((await box.inputValue()).trim() !== answer) await box.fill(answer);
  return answer;
}

type FillStep = { fieldId: string; ok: boolean };

/** A page can load or draw its form again, and what I marked goes away with the old one. Finds it again, and holds it as the one before. */
async function findAgain(s: Session, fields: ApplyField[]): Promise<void> {
  const there = await s.frame.locator("[data-co-field]").evaluateAll((all) => all.map((el) => el.getAttribute("data-co-field"))).catch((): (string | null)[] => []);
  if (fields.every(({ id }) => there.includes(id))) return;
  const { frame } = await pickFormFrame(s.page, fields);
  // They have seen these answers for the site I read, and for no other.
  if (!isOwn(frame.url(), s.readAt!) || await unsupportedInAppAts(frame.url(), { handoffHosts: s.handoffHosts })) return;
  s.frame = frame;
  if (s.wall) await blockSending(s.id);
}

/** What the form asks only since my answers went in, such as the notice period of somebody who has a job, and what nothing stands in yet. */
async function sinceAsked(s: Session, fields: ApplyField[]): Promise<ApplyField[]> {
  const { fields: now } = await extractForm(s.frame, fields);
  if (!now.some(({ id }) => fields.some((field) => field.id === id))) return []; // another page
  const there = await readAnswers(s.frame);
  return now.filter(({ id }) => id.startsWith("new") && !there[id]);
}

/** What a page loads to look like something, or sends to count its visits. None of it brings what a site read in a CV. */
const NO_READING = /^(?:image|media|font|stylesheet|ping|manifest|texttrack|cspviolationreport)$/;

/** Do this with a file, and wait until the page is done with it: many sites send the CV off, read it, and write into the form what they found.
 *  Some keep a line to their server open for ever, or call it every second. So once the site wrote into the form and then left it alone for three seconds, it is done.
 *  `read`: what the form says now. `before`: what it said without the file.
 *
 *  shortcut: a site that asks for the result less than once in a second is not waited for. The form is read back at the end, so that is told. */
async function whenRead(page: Page, attach: () => Promise<void>, read: () => Promise<Record<string, string>>, before: Record<string, string>): Promise<void> {
  const open = new Set<Request>();
  let last = 0;
  const began = (request: Request) => { if (!NO_READING.test(request.resourceType())) open.add(request); };
  const over = (request: Request) => { if (open.delete(request)) last = Date.now(); };
  page.on("request", began).on("requestfinished", over).on("requestfailed", over);
  try {
    await attach();
    last = Date.now();
    let [said, wrote] = [before, Infinity];
    for (const end = last + 20_000; Date.now() < end && (open.size || Date.now() - last < 1_000) && Date.now() - wrote < 3_000;) {
      await sleep(100);
      const now = await read();
      // A form that is emptied or taken away while the site reads is not written yet.
      if (Object.entries(now).some(([id, text]) => text !== said[id])) wrote = Date.now();
      said = now;
    }
  } finally {
    page.off("request", began).off("requestfinished", over).off("requestfailed", over);
  }
}

/** How much of what the page wanted to send off was stopped by now. The form itself, stopped on its way to a new page, is not counted: a file stays in it. */
async function heldBack(s: Session): Promise<number> {
  const framed = await Promise.all((await awake(s.page)).map((frame) => frame.evaluate(() => (window as unknown as { __coSubmitBlock?: { framed: number } }).__coSubmitBlock?.framed ?? 0).catch(() => 0)));
  return framed.reduce((all, one) => all + one, s.held ?? 0);
}

/** Leave the last field, and keep the block on for a moment after that: a page hears of a change only when its field is left, and can
 *  check it first and submit then. Left as it was, the first click of the person anywhere on the page would set that off. */
async function settle(page: Page): Promise<void> {
  await Promise.all((await awake(page)).map((frame) => frame.evaluate(() => {
    let at = document.activeElement as HTMLElement | null;
    while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement as HTMLElement;
    at?.blur?.();
    const block = (window as unknown as { __coSubmitBlock?: { actedAt: number } }).__coSubmitBlock;
    if (block) block.actedAt = Date.now();
  }).catch(() => {})));
}

/** Chooses in what the page draws itself, or takes the choice back. Pressed once and then waited for: a second press would undo the first. Null for a real box, which has ways of its own. */
async function press(box: Locator, want: boolean): Promise<boolean | null> {
  const is = async () => box.evaluate((el) => (el.tagName === "INPUT" ? null : (el.getAttribute("aria-checked") ?? el.getAttribute("aria-pressed")) === "true"), undefined, { timeout: 3000 });
  const now = await is().catch(() => null);
  if (now === null || now === want) return now === null ? null : true;
  const facts = await box.evaluate(factsOf, null);
  // By its words too, whatever it says it is: "Send my application now" can be drawn as a choice.
  const said = [facts.aria, facts.text, await box.getAttribute("data-co-option")].filter(Boolean).join(" ");
  if (isSubmitControl(facts) || (said && isSubmitControl({ tag: "button", type: "button", inForm: true, text: said }))) return false;
  await box.click({ timeout: 3000 });
  for (let i = 0; i < 10; i++) {
    if (await is() === want) return true;
    await sleep(100);
  }
  return false;
}

/** Fill the real form with verified answers, and attach the CV (cvPath) and the letter to their own file fields. `tell` hears of each field that has its answer.
 *  NEVER clicks a submit or apply control. `more`: what the form asks beside `fieldsMeta` by the end. */
export async function fillSession(
  id: string,
  answers: Record<string, string>,
  fieldsMeta: ApplyField[],
  cvPath?: string,
  cvUploadName?: string,
  letter?: { path: string; name: string } | null,
  tell: (fieldId: string) => void = () => {},
): Promise<{ steps: FillStep[]; navigated: boolean; issues: ApplyIssue[]; more: ApplyField[] }> {
  const s = SESSIONS.get(id);
  if (!s) throw new Error("apply session not found (it may have expired)");
  if (formHasPassword({ title: s.title, url: s.url, fields: fieldsMeta }) || await pageHasPassword(s.page)) {
    return { steps: [], navigated: false, issues: [{ level: "block", code: "login-wall" }], more: [] };
  }
  const byId = new Map(fieldsMeta.map((f) => [f.id, f]));
  const steps: FillStep[] = [];
  // If filling ever navigates the page, something was submitted. We never submit, but the caller has to hear of it.
  const startPath = (() => {
    try {
      return new URL(s.frame.url()).pathname;
    } catch {
      return s.frame.url();
    }
  })();

  // They have seen their answers for the site I read. On any other, whatever it asks, nothing is typed.
  s.readAt ??= s.frame.url();
  const gone = () => !isOwn(s.frame.url(), s.readAt!);
  await findAgain(s, fieldsMeta);
  // 1) Attach the CV and the letter, each to its own file fields. setInputFiles works even when the job board hides the
  //    real <input type=file> behind a dropzone. Other file fields (portfolio) are left to the person.
  const attached: Record<string, string> = {};
  const uploads = fieldsMeta.flatMap((meta) => {
    const mine = meta.type !== "file" ? null : isResumeLabel(meta.label) ? cvPath && { path: cvPath, name: cvUploadName } : isLetterLabel(meta.label) ? letter : null;
    return mine && !gone() ? [{ id: meta.id, ...mine }] : [];
  });
  /** What the site wrote by itself from the CV, which is nobody's answer. In a window that is theirs already it can be theirs, so there it stays. */
  let siteWrote: Record<string, string> = {};
  let stopped = false;
  if (uploads.length) {
    const held = await heldBack(s);
    // In a window that is theirs already, what is new in the form can be theirs. The name of a file is no answer.
    const says = async () => (s.handedOff ? {} : Object.fromEntries(Object.entries(await readAnswers(s.frame).catch(() => ({}))).filter(([field]) => byId.get(field)?.type !== "file")));
    const before = await says();
    await whenRead(s.page, async () => {
      for (const { id: field, path: file, name } of uploads) {
        let ok = false;
        try {
          // The employer sees the name of the uploaded file, so it goes under the name given.
          await s.frame.locator(`[data-co-field="${cssAttr(field)}"]`).first().setInputFiles(cvUploadFile(file, name));
          ok = true;
          attached[field] = name || path.basename(file);
        } catch {
          // The control was replaced or is gone: leave it to the person rather than attach a file to an unrelated field.
        }
        steps.push({ fieldId: field, ok });
        if (ok) tell(field);
      }
    }, says, before);
    stopped = (await heldBack(s)) > held;
    await findAgain(s, fieldsMeta);
    siteWrote = Object.fromEntries(Object.entries(await says()).filter(([field, text]) => text !== before[field]));
  }

  for (const [fid, raw] of Object.entries(answers)) {
    const meta = byId.get(fid);
    const value = (raw ?? "").toString();
    if (!meta || value === "") continue;
    if (meta.type === "file") continue; // handled above
    if (gone()) {
      steps.push({ fieldId: fid, ok: false });
      continue;
    }
    // NEVER agree for the person, by a tick, a choice or a press. The planner flags these too, this is the guarantee.
    // Among boxes to tick, the ones that agree are left out one by one below, and the others stay possible.
    // A page can write other words at a box since I read it, so it is read once more.
    const agrees = (one: ApplyField) => asksToAgree(one.type === "checkbox" ? { ...one, options: one.options?.filter((option) => !asksConsent(option)) } : one);
    if (/^(?:checkbox|radio|select)$/.test(meta.type) && (agrees(meta) || (await extractForm(s.frame, fieldsMeta).catch(() => null))?.fields.some((now) => now.id === fid && agrees(now)))) {
      steps.push({ fieldId: fid, ok: false });
      continue;
    }
    // A page can turn into a sign-in while I type. Nothing more goes in then.
    if (await pageHasPassword(s.page)) {
      await settle(s.page);
      return { steps, navigated: false, issues: [{ level: "block", code: "login-wall" }], more: [] };
    }
    let ok = false;
    let gaveUp = false;
    try {
      const find = () => s.frame.locator(`[data-co-field="${cssAttr(fid)}"]`).first();
      if (!(await find().count())) await findAgain(s, fieldsMeta);
      const loc = find();
      if (!(await loc.count())) throw new Error("the page took this field away"); // waiting does not bring it back
      if (meta.combobox) {
        // react-select: type to filter, then CLICK the matching option. Never press Enter: in a form it can submit.
        await loc.scrollIntoViewIfNeeded().catch(() => {});
        const choose = async (one: string) => {
          await markSeen(s.frame);
          await loc.click();
          await s.page.waitForTimeout(150);
          const typing = await loc.isEditable().catch(() => false); // a list that can only be chosen from takes no letters. A space could choose in it.
          // No line breaks reach the keyboard: an Enter in a form can submit it. The code of a country is found by its name.
          const wanted = one.replace(/[\r\n]+/g, " ").replace(/ \(\+\d{1,3}\)$/, "");
          const searches = typing && asksPlace(meta.label) ? placeSearches(wanted) : [wanted];
          for (const typed of searches) {
            if (typing) {
              if (typed !== wanted) await loc.fill("");
              await loc.pressSequentially(typed, { delay: 15 }).catch(async () => {
                await s.page.keyboard.insertText(typed);
              });
            }
            // Suggestions can come from the site's server, so they get a moment.
            for (const end = Date.now() + (typed === searches.at(-1) ? 3_000 : 1_500); Date.now() < end;) {
              await s.page.waitForTimeout(300);
              const list = (await loc.getAttribute("aria-controls")) ?? (await loc.getAttribute("aria-owns"));
              const own = list && s.frame.locator(`[id="${cssAttr(list)}"] [role="option"]:visible`);
              const options = own && (await own.count()) ? own : s.frame.locator(CHOICES);
              const pick = pickOption(meta.label, await options.allInnerTexts(), one);
              if (pick >= 0) {
                await options.nth(pick).click();
                return true;
              }
            }
          }
          // No exact or single whole-word option: leave the field to the person. Not with Escape, which also closes the box a form can stand in.
          await loc.blur().catch(() => {});
          return false;
        };
        if (meta.many) {
          const there = await manyShown(loc);
          const wanted = checkboxSelections(value, meta.options ?? []);
          const whole = wanted.length > 1 && !meta.options?.length && asksPlace(meta.label) && await choose(value); // "Bengaluru, India" is one choice
          for (const one of whole ? [] : wanted) if (!there.some((text) => pickOption(meta.label, [text], one) === 0) && !(await choose(one))) gaveUp = true;
        } else gaveUp = !(await choose(value));
      } else if (meta.type === "select") {
        // extract.ts shows the first 160 letters of a choice, so a longer one is found by its start.
        const long = value.length < 159 ? -1 : (await loc.locator("option").allTextContents()).findIndex((text) => text.replace(/\s+/g, " ").trim().startsWith(value));
        if (long >= 0) await loc.selectOption({ index: long });
        else await loc.selectOption({ label: value }).catch(async () => {
          await loc.selectOption(value);
        });
      } else if (meta.type === "checkbox" && meta.options?.length && (await loc.getAttribute("multiple")) !== null) {
        await loc.selectOption(checkboxSelections(value, meta.options).map((label) => ({ label })));
      } else if (meta.type === "checkbox" && meta.options?.length) {
        const wanted = checkboxSelections(value, meta.options);
        const boxes = s.frame.locator(`[data-co-field="${cssAttr(fid)}"]`);
        const count = await boxes.count();
        let checked = 0;
        let missed = 0;
        for (let i = 0; i < count; i++) {
          const box = boxes.nth(i);
          const opt = (await box.getAttribute("data-co-option")) || "";
          // A consent option is left alone. data-co-consent marks one whose label was replaced by the control's value.
          if (asksConsent(opt) || (await box.getAttribute("data-co-consent")) === "1") continue;
          const want = checkboxOptionWanted(wanted, opt);
          const did = await press(box, want) ?? await confirmCheckbox(
            (state, opts) => box.setChecked(state, opts),
            (opts) => box.isChecked(opts),
            want,
          );
          if (!did) missed += 1;
          else if (want) checked += 1;
        }
        const actionable = wanted.filter((opt) => !asksConsent(opt));
        gaveUp = missed > 0 || checked !== actionable.length || actionable.length !== wanted.length;
      } else if (meta.type === "checkbox") {
        const want = ["true", "1", "yes", "on", "checked"].includes(value.toLowerCase());
        const drawn = await press(loc, want);
        let done = drawn === true;
        if (drawn === null) try {
          await loc.setChecked(want, { timeout: 3000 });
          done = true;
        } catch {
          // A styled checkbox hides its real <input>: click its label, or force it as a last resort.
          if ((await loc.isChecked().catch(() => false)) === want) {
            done = true;
          } else {
            const cid = await loc.getAttribute("id").catch(() => null);
            const lab = cid ? s.frame.locator(`label[for="${cssAttr(cid)}"]`).first() : null;
            if (lab && (await lab.count())) {
              await lab.click().catch(() => {});
              done = true;
            } else {
              try {
                await loc.check({ force: true });
                done = true;
              } catch {
                /* left to the person */
              }
            }
          }
        }
        gaveUp = !done;
      } else if (meta.type === "radio") {
        const r = s.frame.locator(`[data-co-field="${cssAttr(fid)}"][data-co-option="${cssAttr(value)}"]`).first();
        const unread = meta.options?.length === 0; // its choices could not be told apart, so none is pressed
        const drawn = unread ? false : await press(r, true);
        if (drawn !== null) gaveUp = !drawn;
        else await r.check({ timeout: 3000 }).catch(async () => {
          await r.check({ force: true }).catch(async () => {
            const rid = await r.getAttribute("id").catch(() => null);
            if (rid) await s.frame.locator(`label[for="${cssAttr(rid)}"]`).first().click().catch(() => { gaveUp = true; });
            else gaveUp = true;
          });
        });
      } else {
        const liveType = ((await loc.getAttribute("type").catch(() => "")) || "").toLowerCase();
        if (liveType === "password") continue;
        const current = (await loc.inputValue().catch(async () => ((await loc.getAttribute("contenteditable")) === null ? "" : loc.innerText()))).trim();
        // Replace only a value that this session or the site wrote. Another value on the form was typed there by the person, so it stays.
        // A country code is replaced only by a number with one.
        // Both sides are trimmed, so a padded answer still matches on the next run.
        const answer = value.trim();
        const remembered = s.written?.get(fid);
        if (answer && (!current || (ONLY_A_START.test(current) && answer[0] === current[0]) || current === remembered || current === siteWrote[fid]?.trim())) {
          const place = current !== answer && meta.type === "text" && asksPlace(meta.label);
          if (current !== answer && !place) await loc.fill(answer);
          (s.written ??= new Map()).set(fid, place ? await typePlace(s, loc, answer) : answer);
        }
      }
      ok = !gaveUp;
    } catch {
      ok = false;
    }
    steps.push({ fieldId: fid, ok });
    if (ok) tell(fid);
  }
  await settle(s.page);
  await sleep(1_000); // a page can check, change or empty a field a moment after it was left. The block stays on for longer than this
  const endPath = (() => {
    try {
      return new URL(s.frame.url()).pathname;
    } catch {
      return s.frame.url();
    }
  })();
  const more = await sinceAsked(s, fieldsMeta).catch(() => []);
  // Read the form back, so the person hears of an answer that did not land before they take over.
  const issues = await verifyFill(s.frame, fieldsMeta, { ...answers, ...attached }).catch(() => [
    { level: "warn" as const, code: "fill-unverified" },
  ] as ApplyIssue[]);
  // What I held back while the file went in can have been the file, so nobody is told that it is there.
  const files = stopped ? Object.keys(attached) : [];
  if (files.length) issues.push({ level: "warn", code: "fill-unverified", ids: files, labels: files.map((id) => byId.get(id)!.label) });
  return { steps, navigated: endPath !== startPath || gone(), issues, more };
}

/** Hand the filled form to the person, who reviews and submits it. The window was kept off the screen during the first fill,
 *  and bringToFront alone does not make it visible, so it is moved first. After that it stays where they put it. */
export async function handoffSession(id: string): Promise<void> {
  const s = SESSIONS.get(id);
  if (!s) throw new Error("apply session not found");
  // A drive that is still running would act on the person's page and stop their submit.
  await handOver(s.page, async () => {
    try {
      const cdp = await s.context.newCDPSession(s.page);
      const { windowId, bounds } = await cdp.send("Browser.getWindowForTarget");
      if (!s.handedOff) {
        const [wide, high] = await s.page.evaluate(() => [screen.availWidth, screen.availHeight]).catch(() => [0, 0]);
        await cdp.send("Browser.setWindowBounds", { windowId, bounds: { left: 80, top: 60, width: Math.min(1280, (wide || 1360) - 80), height: Math.min(920, (high || 980) - 60), windowState: "normal" } });
      } else if (bounds.windowState === "minimized") await cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
      void cdp.detach().catch(() => {}); // it waits while the page asks them something
    } catch {
      /* no CDP: bringToFront still raises it */
    }
    await s.page.bringToFront().catch(() => {});
  });
  markSessionHandedOff(s);
}
