import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Browser, BrowserContext, Page, Frame, Response } from "playwright-core";
import { extractForm, type ApplyField, type ExtractedForm } from "./extract";
import { parseGreenhouse, fetchGreenhouseSchema } from "./greenhouse";
import { statusBlock, dismissConsent, tryApplyTrigger, blockedAfterAction, waitForBlankPopup, dropNewTabs, classifyEmpty, captchaWarning, multiStepInfo, verifyFill, LOGIN_WALL_MESSAGE, type ApplyIssue } from "./diagnose";
import { interpretForm } from "./agent-interpret";
import type { Ask } from "./types";
import { handOver } from "./drive-action.mjs";
import { pickComboboxOption } from "./option-match.mjs";
import { checkboxOptionWanted, checkboxSelections, confirmCheckbox } from "./checkbox-options.mjs";
import { isResumeLabel } from "./resume-label.mjs";
import { cvUploadFile } from "./upload-name.mjs";
import { assertSafeApplyUrl, installApplyEgressGuard, isUnsafeApplyUrlError, isBlockedNavigation, UnsafeApplyUrlError } from "./url-guard.mjs";
import { rootFile, unsupportedAtsMessage, unsupportedInAppAts } from "./unsupported-ats.mjs";
import { readHandoffHosts } from "./handoff-hosts.mjs";
import { markSessionHandedOff, shouldPruneSession } from "./session-retention.mjs";

type ApplyLaunch = { headless?: boolean; channel?: string; args?: string[] };

async function applyLaunch(): Promise<{ HEADED_APPLY_LAUNCH: ApplyLaunch; BUNDLED_HEADED_LAUNCH: ApplyLaunch }> {
  const file = rootFile("engine/apply-scope");
  return import(/* webpackIgnore: true */ pathToFileURL(file).href) as Promise<{ HEADED_APPLY_LAUNCH: ApplyLaunch; BUNDLED_HEADED_LAUNCH: ApplyLaunch }>;
}

type EgressLaunch = ApplyLaunch & { proxy?: { server: string; bypass?: string } };

/** The launch options with the core egress filter (engine/lib/egress-proxy.mjs) as the
 *  browser's proxy. installApplyEgressGuard's route() sees only the first URL of
 *  a redirected request, so a page that redirected into private space was
 *  loaded (GHSA-wwfx); the filter sees every connection, redirect hops included,
 *  and checks the address it dials. */
async function withEgressFilter(options: ApplyLaunch): Promise<EgressLaunch> {
  const file = rootFile("engine/lib/egress-proxy");
  const { egressLaunchOptions } = (await import(/* webpackIgnore: true */ pathToFileURL(file).href)) as {
    egressLaunchOptions: (o: ApplyLaunch) => Promise<EgressLaunch>;
  };
  return egressLaunchOptions(options);
}

/** The frame with the most interactive controls — where the agentic interpreter
 *  should look when deterministic extraction found nothing usable. */
async function richestControlFrame(page: Page): Promise<Frame> {
  let best = page.mainFrame();
  let bestN = -1;
  for (const fr of page.frames()) {
    const n = await fr.evaluate(() => document.querySelectorAll('input, textarea, select, [role="combobox"], [contenteditable="true"]').length).catch(() => 0);
    if (n > bestN) {
      bestN = n;
      best = fr;
    }
  }
  return best;
}

/** Escape a value for use inside a double-quoted CSS attribute selector.
 *  Backslash FIRST, then quote — escaping only the quote would let a trailing
 *  backslash neutralize the closing quote (CodeQL js/incomplete-sanitization). */
function cssAttr(v: string): string {
  return v.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/** Navigate resiliently: a transient nav error / slow ATS should not fail the
 *  whole apply. Up to 3 attempts with backoff; returns the navigation Response
 *  (status/headers feed the cheap status-block check). A blocked/private hop
 *  is not retried — it is the same SSRF miss as a first-hop-only check. */
async function gotoResilient(page: Page, url: string): Promise<Response | null> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
      await assertSafeApplyUrl(page.url());
      await page.waitForLoadState("load", { timeout: 8_000 }).catch(() => {});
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

/** Distinguish a real APPLICATION form from a careers-listing / job-search form
 *  (a closed Greenhouse posting redirects to the board, whose keyword/department
 *  filters would otherwise look like a fillable form). */
/** A password box is a sign-in or account page, even when it also asks for an email. */
function formHasPassword(form: ExtractedForm): boolean {
  return form.fields.some((f) => f.type === "password" || /\bpassword\b/i.test(f.label || ""));
}

// fieldsMeta is the extract snapshot. A sign-in dialog that opens later is on
// the live page and missing from that snapshot, so the fill would still upload
// and type. Count password inputs in every frame before either of those.
async function pageHasPassword(page: Page): Promise<boolean> {
  for (const frame of page.frames()) {
    const count = await frame.locator('input[type="password"]').count().catch(() => 0);
    if (count > 0) return true;
  }
  return false;
}

function looksLikeApplicationForm(form: ExtractedForm): boolean {
  if (formHasPassword(form)) return false;
  const fs = form.fields;
  if (fs.length === 0) return false;
  const lab = (f: ApplyField) => (f.label || "").toLowerCase();
  const hasFile = fs.some((f) => f.type === "file");
  const hasEmail = fs.some((f) => f.type === "email" || /e-?mail/.test(lab(f)));
  const hasAppish = fs.some((f) => /first name|last name|full name|resume|résumé|\bcv\b|cover letter|phone|linkedin|github|why |portfolio|sponsorship|relocat/.test(lab(f)));
  if (hasFile || hasEmail || hasAppish) return true; // clearly an application
  const allSearch = fs.every(
    (f) => /search|buscar|filtr|keyword|palabra|department|departa|office|oficina|location|ubicaci|remote|category|categor/.test(lab(f)) || /filter|search|keyword/.test((f.nativeId || "").toLowerCase()),
  );
  if (allSearch) return false; // a job-board search/filter form
  if (fs.length <= 3 && fs.every((f) => !f.required)) return false; // too sparse + all optional = not an app form
  return true;
}

/** ATS forms are often embedded in an <iframe> on a company career site
 *  (greenhouse/lever/smartrecruiters embeds), sometimes cross-origin — the main
 *  frame then has 0 fields. Extract from EVERY frame and keep the richest one. */
async function pickFormFrame(page: Page): Promise<{ frame: Frame; form: ExtractedForm }> {
  let best: { frame: Frame; form: ExtractedForm } = {
    frame: page.mainFrame(),
    form: { title: "", url: page.url(), fields: [] },
  };
  for (const fr of page.frames()) {
    try {
      const form = await extractForm(fr);
      if (form.fields.length > best.form.fields.length) best = { frame: fr, form };
    } catch {
      /* detached / cross-origin restriction → skip */
    }
  }
  // Prefer the main frame's title (the posting title) when an iframe won the form.
  if (best.frame !== page.mainFrame() && !best.form.title) best.form.title = await page.title().catch(() => best.form.title);
  return best;
}

/** Enrich generically-extracted fields with an ATS's published schema (clean
 *  labels, correct types, real options) — Greenhouse renders react-select
 *  widgets whose options are not in the DOM. Matched by native id/name, then label. */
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
    if (hit.required) f.required = true;
    // Do not mark a native select or a yes/no as a menu. A combobox keeps the
    // flag the reader already set. Typing into a menu is only for that flag.
  }
}

// handoffHosts: the apply.handoff_hosts list read when the session opened, kept
// so the streamed drive refuses those hosts with the same list (refusedDestination).
type Session = { id: string; url: string; title: string; fields: ApplyField[]; context: BrowserContext; page: Page; frame: Frame; createdAt: number; handedOff?: boolean; written?: Map<string, string>; handoffHosts?: string[] };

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
    // No system Google Chrome → fall back to Playwright's bundled Chromium if
    // present; otherwise a clear, actionable error.
    try {
      nb = await chromium.launch(await withEgressFilter(BUNDLED_HEADED_LAUNCH));
    } catch {
      throw openError({ code: "no-browser", message: "The apply feature needs Google Chrome. Install Chrome (or run: npx playwright install chromium) and try again." });
    }
  }
  globalThis.__coHeadedBrowser = nb;
  return nb;
}

/** Close the headed Chrome once no sessions have been active for a while, so we
 *  do not leak a browser process. Re-armed on every prune/close; cancelled on open. */
function scheduleIdleClose() {
  if (globalThis.__coIdleTimer) clearTimeout(globalThis.__coIdleTimer);
  globalThis.__coIdleTimer = setTimeout(() => {
    if (SESSIONS.size === 0) {
      const b = globalThis.__coHeadedBrowser;
      globalThis.__coHeadedBrowser = undefined;
      void b?.close().catch(() => {});
    }
  }, 5 * 60_000);
}

function prune() {
  const now = Date.now();
  for (const [id, s] of SESSIONS) if (shouldPruneSession(s, now)) void closeSession(id);
}

/** Bounded scroll pass to trigger lazy/virtualized forms that only render their
 *  fields once scrolled into view, then return to the top. */
async function nudgeScroll(page: Page): Promise<void> {
  for (let i = 1; i <= 3; i++) {
    await page.evaluate((y) => window.scrollTo(0, y), i * 1200).catch(() => {});
    await page.waitForTimeout(250);
  }
  await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
}

type OpenedApplySession = { id: string; title: string; fields: ApplyField[]; issues: ApplyIssue[]; needsDrive?: boolean };
type UnsupportedApplySession = { unsupported: { vendor: string; label: string; postingUrl: string }; message: string };

/** Why a form could not be opened, with diagnose.ts's code so a page can say it in its own words. */
const openError = ({ code, message }: { code: string; message: string }) => Object.assign(new Error(message), { code });

export async function openSession(url: string, onPageOpen?: () => void): Promise<OpenedApplySession | UnsupportedApplySession> {
  // Workday, iCIMS, and UKG have no in-app fill. Refuse before Chrome starts.
  // apply.handoff_hosts is read once, before any window opens: a broken profile
  // throws here with nothing to clean up, and every later check in this session
  // (landed URL, Apply trigger, empty-page diagnosis) reuses the same list
  // instead of re-reading a file that could fail after the context exists.
  const handoffHosts = readHandoffHosts();
  const blockedAts = await unsupportedInAppAts(url, { handoffHosts });
  if (blockedAts) return { unsupported: blockedAts, message: unsupportedAtsMessage(blockedAts) };
  // Refuse before launching any navigation, so an obviously-internal target
  // never reaches Playwright at all.
  await assertSafeApplyUrl(url);
  prune();
  if (globalThis.__coIdleTimer) clearTimeout(globalThis.__coIdleTimer); // someone is active
  const browser = await headedBrowser();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await installApplyEgressGuard(context);
  context.setDefaultTimeout(8000); // no single action hangs the whole open/fill
  const page = await context.newPage();
  const abort = async (issue: { code: string; message: string }): Promise<never> => {
    await context.close().catch(() => {});
    if (SESSIONS.size === 0) scheduleIdleClose();
    throw openError(issue);
  };
  // The first of these URLs that is a refused host (Workday, iCIMS, UKG or
  // apply.handoff_hosts) closes this window and becomes the refusal panel.
  // Used once the page or a frame of it may have moved since navigation.
  const refuseAt = async (...hrefs: string[]): Promise<UnsupportedApplySession | null> => {
    for (const href of hrefs) {
      const hit = await unsupportedInAppAts(href, { handoffHosts });
      if (!hit) continue;
      await context.close().catch(() => {});
      if (SESSIONS.size === 0) scheduleIdleClose();
      return { unsupported: hit, message: unsupportedAtsMessage(hit, true) };
    }
    return null;
  };
  // 1) Navigate (resilient) → cheapest hard-block check on the Response status.
  let resp: Response | null;
  try {
    resp = await gotoResilient(page, url);
  } catch (e) {
    await context.close().catch(() => {});
    if (SESSIONS.size === 0) scheduleIdleClose();
    throw e;
  }
  // A career page can redirect onto a blocked portal. Close before scroll,
  // screenshots, or the Apply click that opens a second window.
  const landedAts = await unsupportedInAppAts(page.url(), { handoffHosts });
  if (landedAts) {
    await context.close().catch(() => {});
    if (SESSIONS.size === 0) scheduleIdleClose();
    return { unsupported: landedAts, message: unsupportedAtsMessage(landedAts, true) };
  }
  const sBlock = statusBlock(resp?.status(), resp ? resp.headers() : {});
  if (sBlock) return abort(sBlock);
  onPageOpen?.();

  // 2) Clear any cookie/consent overlay that hides the form (never a hard block).
  const consentIssues = await dismissConsent(page);

  // 3) Wait for real form controls to render (SPA hydrate) in ANY frame (embedded
  //    forms), then settle. More reliable than a fixed sleep.
  const formSel = 'form input, form textarea, input[type=file], [role=combobox], [class*="application-form" i], #application_form';
  await Promise.race(page.frames().map((f) => f.waitForSelector(formSel, { timeout: 12_000 }).catch(() => null))).catch(() => {});
  await page.waitForTimeout(1200);
  await dropNewTabs(page); // make any "Apply" link/popup navigate in OUR tab
  const settledAts = await unsupportedInAppAts(page.url(), { handoffHosts });
  if (settledAts) {
    await context.close().catch(() => {});
    if (SESSIONS.size === 0) scheduleIdleClose();
    return { unsupported: settledAts, message: unsupportedAtsMessage(settledAts, true) };
  }

  // 4) Extract from the richest frame; if nothing yet, try (a) a scroll pass to
  //    trigger lazy/virtualized fields, then (b) clicking an "Apply" button (SPA;
  //    never a submit) — re-settling and re-extracting after each.
  let { frame, form } = await pickFormFrame(page);
  // A form embedded from a refused host gets the refusal panel, even when it
  // is a sign-in form (checked first, so it is not reported as a login wall).
  const embeddedAts = await refuseAt(frame.url());
  if (embeddedAts) return embeddedAts;
  // A password box is a login wall. Stop before scroll, Apply clicks, or the
  // agent, so nothing is typed into the password field.
  if (formHasPassword(form)) return abort({ code: "login-wall", message: LOGIN_WALL_MESSAGE });
  // "no usable form yet" = 0 fields OR only non-application fields (e.g. a search
  // box on a job-description page) — both should trigger the recovery, not just 0.
  if (!looksLikeApplicationForm(form)) {
    await nudgeScroll(page);
    await page.waitForTimeout(400);
    ({ frame, form } = await pickFormFrame(page));
    // The scroll can move the page. A refused host gets its own panel, not
    // the login-wall message its password field would otherwise trigger.
    const moved = await refuseAt(page.url(), frame.url());
    if (moved) return moved;
    if (formHasPassword(form)) return abort({ code: "login-wall", message: LOGIN_WALL_MESSAGE });
  }
  if (!looksLikeApplicationForm(form)) {
    const trigger = await tryApplyTrigger(page, handoffHosts);
    // The Apply control points at Workday, iCIMS, or UKG. Close this window
    // instead of following it or handing the page to the drive agent.
    if (trigger && typeof trigger === "object" && "blocked" in trigger) {
      const hit = await unsupportedInAppAts(trigger.blocked, { handoffHosts });
      await context.close().catch(() => {});
      if (SESSIONS.size === 0) scheduleIdleClose();
      if (hit) return { unsupported: hit, message: unsupportedAtsMessage(hit, true) };
    } else if (trigger && typeof trigger === "object" && "followed" in trigger) {
      await Promise.race(page.frames().map((f) => f.waitForSelector(formSel, { timeout: 6_000 }).catch(() => null))).catch(() => {});
      await page.waitForTimeout(800);
      await dropNewTabs(page);
      await waitForBlankPopup(page, trigger.followed);
      const lateUrl = await blockedAfterAction(page, trigger.followed, false, handoffHosts);
      const lateAts = lateUrl ? await unsupportedInAppAts(lateUrl, { handoffHosts }) : null;
      if (lateAts) {
        await context.close().catch(() => {});
        if (SESSIONS.size === 0) scheduleIdleClose();
        return { unsupported: lateAts, message: unsupportedAtsMessage(lateAts, true) };
      }
      ({ frame, form } = await pickFormFrame(page));
      const followedAts = await refuseAt(page.url(), frame.url());
      if (followedAts) return followedAts;
      if (formHasPassword(form)) return abort({ code: "login-wall", message: LOGIN_WALL_MESSAGE });
    }
  }
  // Recovering the form above (scroll, a second pickFormFrame) gives the page
  // time to move on its own. Check where it is now, with the same list, before
  // a usable form there is enriched, interpreted or registered: a refused host
  // must not slip through just because it showed a form. The form's own frame
  // is checked too: an unlisted page can embed a listed host's form, while an
  // embedded form on an unlisted host stays supported.
  const finalAts = await refuseAt(page.url(), frame.url());
  if (finalAts) return finalAts;
  await enrichFromAts(url, form.fields); // clean labels + real options for known ATS (Greenhouse)

  // 5) No usable application form was found. Say why. When the page has controls
  //    but no form we recognise, keep it open: run.ts lets Claude click through to
  //    it. A challenge, login, listing or expired page has no form to reach.
  if (!looksLikeApplicationForm(form)) {
    const why = await classifyEmpty(page, url, handoffHosts);
    if (why.code === "no-form") {
      const id = `apply-${crypto.randomUUID()}`;
      const title = form.title || (await page.title().catch(() => "")) || "Application";
      SESSIONS.set(id, { id, url, title, fields: [], context, page, frame, createdAt: Date.now(), handoffHosts });
      return { id, title, fields: [], issues: [], needsDrive: true };
    }
    return abort(why);
  }

  // 6) Soft issues the user should know about — surfaced, never silent.
  const [cap, multi] = await Promise.all([captchaWarning(page), multiStepInfo(page)]);
  const unlabeled = form.fields.filter((f) => !(f.label || "").trim()).length;
  const issues: ApplyIssue[] = [...consentIssues];
  if (cap) issues.push(cap);
  if (multi) issues.push(multi);
  if (unlabeled > 0) issues.push({ level: "warn", code: "unlabeled-fields", message: `${unlabeled} field${unlabeled > 1 ? "s" : ""} could not be labelled cleanly — double-check ${unlabeled > 1 ? "them" : "it"} before submitting.` });

  const id = `apply-${crypto.randomUUID()}`;
  SESSIONS.set(id, { id, url, title: form.title, fields: form.fields, context, page, frame, createdAt: Date.now(), handoffHosts });
  return { id, title: form.title, fields: form.fields, issues };
}

export function getSession(id: string): Session | undefined {
  return SESSIONS.get(id);
}

/** Extract+enrich the current page (used after the drive loop reaches a form). */
export async function extractCurrent(page: Page, url: string): Promise<{ frame: Frame; form: ExtractedForm }> {
  const r = await pickFormFrame(page);
  await enrichFromAts(url, r.form.fields);
  return r;
}

export function isApplicationFormFn(form: ExtractedForm): boolean {
  return looksLikeApplicationForm(form);
}

/** After the streamed drive loop reaches a form, extract+enrich it (Tier-3
 *  interpret as a last resort), UPDATE the open session, and return the fields +
 *  issues. Returns null if no real application form materialised. */
/** Whether an open session's page has moved onto a refused host (Workday,
 *  iCIMS, UKG or the apply.handoff_hosts read when it opened): the page itself,
 *  or the frame its form would be read from. A hit closes the session's window,
 *  as the checks in openSession do. The streamed drive calls this before its
 *  first step and between steps, so a listed site is never driven. */
export async function refusedDestination(id: string): Promise<UnsupportedApplySession["unsupported"] | null> {
  const s = SESSIONS.get(id);
  if (!s) return null;
  // A form that is already read is not read again: that hands out new field ids, and on a form that
  // changed since, answers would be typed into other fields.
  const frame = s.fields.length ? s.frame : (await pickFormFrame(s.page)).frame;
  return refuseSessionAt(id, s, [s.page.url(), frame.url()]);
}

// The first of these URLs that is a refused host closes the session's window
// and is returned; otherwise null.
async function refuseSessionAt(id: string, s: Session, hrefs: string[]): Promise<UnsupportedApplySession["unsupported"] | null> {
  for (const href of hrefs) {
    const hit = await unsupportedInAppAts(href, { handoffHosts: s.handoffHosts });
    if (!hit) continue;
    await closeSession(id);
    return hit;
  }
  return null;
}

export async function finalizeDrivenSession(id: string, ask: Ask): Promise<{ title: string; fields: ApplyField[]; issues: ApplyIssue[] } | { unsupported: UnsupportedApplySession["unsupported"] } | null> {
  const s = SESSIONS.get(id);
  if (!s) return null;
  let { frame, form } = await pickFormFrame(s.page);
  // A drive that ended on a refused host must not leave a form to fill there.
  // The frame checked is the one this form was read from, so nothing loaded
  // after the check can supply the form.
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
  s.frame = frame;
  s.fields = form.fields;
  if (form.title) s.title = form.title;
  const issues: ApplyIssue[] = [{ level: "info", code: "ai-navigated", message: "AI navigated to reach this application form on your machine — review the fields before submitting." }];
  if (aiInterpreted) issues.push({ level: "info", code: "ai-interpreted", message: "AI also read the fields live (uncommon layout) — give them an extra check." });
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

type FillStep = { fieldId: string; label: string; ok: boolean };

/** True for a file field that wants the candidate's résumé/CV (vs. cover letter,
 *  portfolio, or a generic attachment we leave for the user). */
function isResumeField(f: ApplyField): boolean {
  return f.type === "file" && isResumeLabel(f.label);
}

/** Fill the real form with verified answers.
 *  Attaches the tailored CV PDF to résumé/CV file fields (cvPath). NEVER clicks a
 *  submit/apply control — only fills/selects/checks/attaches. */
export async function fillSession(
  id: string,
  answers: Record<string, string>,
  fieldsMeta: ApplyField[],
  cvPath?: string,
  cvUploadName?: string,
  /** Answers to compare at read-back. Defaults to the map this call typed. */
  readbackAnswers?: Record<string, string>,
): Promise<{ steps: FillStep[]; navigated: boolean; issues: ApplyIssue[] }> {
  const s = SESSIONS.get(id);
  if (!s) throw new Error("apply session not found (it may have expired)");
  if (formHasPassword({ title: s.title, url: s.url, fields: fieldsMeta }) || await pageHasPassword(s.page)) {
    return { steps: [], navigated: false, issues: [{ level: "block", code: "login-wall", message: LOGIN_WALL_MESSAGE }] };
  }
  const byId = new Map(fieldsMeta.map((f) => [f.id, f]));
  const steps: FillStep[] = [];
  // Belt-and-suspenders: if filling ever navigates the page (i.e. something got
  // submitted), the URL path changes. We never submit by construction, but we
  // report it so the caller can flag it instead of silently "succeeding".
  const startPath = (() => {
    try {
      return new URL(s.frame.url()).pathname;
    } catch {
      return s.frame.url();
    }
  })();

  // 1) Attach the tailored CV to every résumé/CV file field (even with no text
  //    answer). The real <input type=file> was tagged data-co-field at extract
  //    time; setInputFiles works even when the ATS visually hides it behind a
  //    dropzone. Other file fields (cover letter, portfolio) are left to the user.
  if (cvPath) {
    // The employer sees the uploaded file's name, so send cvUploadName when
    // given; the file on disk keeps its own name.
    const cvFile = cvUploadFile(cvPath, cvUploadName);
    for (const meta of fieldsMeta) {
      if (!isResumeField(meta)) continue;
      let ok = false;
      try {
        await s.frame.locator(`[data-co-field="${cssAttr(meta.id)}"]`).first().setInputFiles(cvFile);
        ok = true;
      } catch {
        // A replaced/missing resume control does not identify another upload.
        // The first file input may be a cover letter or portfolio: leave it for
        // the user rather than attach the CV to an unrelated field.
        ok = false;
      }
      steps.push({ fieldId: meta.id, label: `${meta.label || "Resume"} (CV attached)`, ok });
    }
  }
  const attached = cvPath ? Object.fromEntries(steps.filter((step) => step.ok).map((step) => [step.fieldId, cvUploadName || path.basename(cvPath)])) : {};

  for (const [fid, raw] of Object.entries(answers)) {
    const meta = byId.get(fid);
    const value = (raw ?? "").toString();
    if (!meta || value === "") continue;
    if (meta.type === "file") continue; // handled above (CV) — never auto-fill other uploads
    // Defense-in-depth: NEVER auto-tick a legal consent/agreement checkbox — the
    // human must affirmatively accept. (The planner already flags these
    // needs_confirmation; this guarantees it even if it slips.)
    if (meta.type === "checkbox" && /\b(i (have )?read|i agree|i consent|i accept|consent to|privacy notice|terms|gdpr|data protection)\b/i.test(meta.label || "")) {
      steps.push({ fieldId: fid, label: `${meta.label} — you confirm`, ok: false });
      continue;
    }
    let ok = false;
    let gaveUp = false;
    try {
      const loc = s.frame.locator(`[data-co-field="${cssAttr(fid)}"]`).first();
      if (meta.combobox) {
        // react-select: open, type to filter, CLICK the matching option. We never
        // press Enter — in a form, Enter can submit. Clicking an option cannot.
        await loc.scrollIntoViewIfNeeded().catch(() => {});
        await loc.click();
        await s.page.waitForTimeout(150);
        // No line breaks reach the keyboard: an Enter in a form can submit it.
        const typed = String(value).replace(/[\r\n]+/g, " ");
        await loc.pressSequentially(typed, { delay: 15 }).catch(async () => {
          await s.page.keyboard.insertText(typed);
        });
        await s.page.waitForTimeout(300);
        const menu = '.select__menu .select__option, .select__menu-list [role="option"], [class*="menu" i] [role="option"]';
        const options = s.frame.locator(menu);
        const pick = pickComboboxOption(await options.allInnerTexts(), value);
        if (pick >= 0) {
          await options.nth(pick).click();
        } else {
          // No exact or single whole-word option: Escape closes the menu and the
          // field is left for the person. Never Enter, never submit.
          await s.page.keyboard.press("Escape").catch(() => {});
          gaveUp = true;
        }
      } else if (meta.type === "select") {
        await loc.selectOption({ label: value }).catch(async () => {
          await loc.selectOption(value);
        });
      } else if (meta.type === "checkbox" && meta.options?.length) {
        const wanted = checkboxSelections(value, meta.options);
        const consent = (label: string) => /\b(i (have )?read|i agree|i consent|i accept|consent to|privacy notice|terms|gdpr|data protection)\b/i.test(label);
        const boxes = s.frame.locator(`[data-co-field="${cssAttr(fid)}"]`);
        const count = await boxes.count();
        let checked = 0;
        let missed = 0;
        for (let i = 0; i < count; i++) {
          const box = boxes.nth(i);
          const opt = (await box.getAttribute("data-co-option")) || "";
          // A consent option keeps its own words, or the mark set when a shared
          // consent label was replaced by the control's value. The group title
          // does not make the whole group consent. Leave the box untouched.
          if (consent(opt) || (await box.getAttribute("data-co-consent")) === "1") continue;
          const want = checkboxOptionWanted(wanted, opt);
          const did = await confirmCheckbox(
            (state, opts) => box.setChecked(state, opts),
            (opts) => box.isChecked(opts),
            want,
          );
          if (!did) missed += 1;
          else if (want) checked += 1;
        }
        const actionable = wanted.filter((opt) => !consent(opt));
        gaveUp = missed > 0 || checked !== actionable.length || actionable.length !== wanted.length;
      } else if (meta.type === "checkbox") {
        const want = ["true", "1", "yes", "on", "checked"].includes(value.toLowerCase());
        let done = false;
        try {
          await loc.setChecked(want, { timeout: 3000 });
          done = true;
        } catch {
          // custom-styled checkbox with a hidden real <input> → click its label
          // (native toggle + React onChange) or force as a last resort.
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
                /* leave for the user */
              }
            }
          }
        }
        gaveUp = !done;
      } else if (meta.type === "radio") {
        const r = s.frame.locator(`[data-co-field="${cssAttr(fid)}"][data-co-option="${cssAttr(value)}"]`).first();
        const pressed = await r.getAttribute("aria-pressed").catch(() => null);
        if (pressed !== null) {
          if (pressed !== "true") await r.click({ timeout: 3000 });
        } else await r.check({ timeout: 3000 }).catch(async () => {
          await r.check({ force: true }).catch(async () => {
            const rid = await r.getAttribute("id").catch(() => null);
            if (rid) await s.frame.locator(`label[for="${cssAttr(rid)}"]`).first().click().catch(() => { gaveUp = true; });
            else gaveUp = true;
          });
        });
      } else {
        const liveType = ((await loc.getAttribute("type").catch(() => "")) || "").toLowerCase();
        if (liveType === "password") continue;
        const current = (await loc.inputValue().catch(() => "")).trim();
        // Remember only values this session wrote, without surrounding spaces.
        // The live value is trimmed too, so a padded answer still matches on
        // the next run and a dashboard correction can replace it. A different
        // value already on the form was typed there, so a later run leaves it.
        const answer = value.trim();
        const remembered = s.written?.get(fid);
        if (answer && (!current || current === remembered)) {
          if (current !== answer) await loc.fill(answer);
          (s.written ??= new Map()).set(fid, answer);
        }
      }
      ok = !gaveUp;
    } catch {
      ok = false;
    }
    steps.push({ fieldId: fid, label: meta.label, ok });
  }
  const endPath = (() => {
    try {
      return new URL(s.frame.url()).pathname;
    } catch {
      return s.frame.url();
    }
  })();
  // Read the real form back: did every answer actually land? any validation
  // error? — so we warn the user about silent divergence before the handoff.
  const issues = await verifyFill(s.frame, fieldsMeta, { ...(readbackAnswers ?? answers), ...attached }).catch(() => [
    { level: "warn" as const, code: "fill-unverified", message: "Could not read the form back, so it is not counted as pre-filled." },
  ] as ApplyIssue[]);
  return { steps, navigated: endPath !== startPath, issues };
}

/** Hand the real (now pre-filled) form to the HUMAN to review + submit. The
 *  window was kept OFF-SCREEN during fill, so bringToFront alone would not make it
 *  visible — we reposition it on-screen via CDP first. We never submit. */
export async function handoffSession(id: string): Promise<void> {
  const s = SESSIONS.get(id);
  if (!s) throw new Error("apply session not found");
  // A drive that is still running would act on the human's page and stop their
  // submit. A client that lost its stream can get here through a plain fill.
  await handOver(s.page, async () => {
    try {
      const cdp = await s.context.newCDPSession(s.page);
      const { windowId } = (await cdp.send("Browser.getWindowForTarget")) as { windowId: number };
      await cdp.send("Browser.setWindowBounds", {
        windowId,
        bounds: { left: 80, top: 60, width: 1280, height: 920, windowState: "normal" },
      });
      await cdp.detach().catch(() => {});
    } catch {
      /* CDP unavailable → bringToFront still raises it */
    }
    await s.page.bringToFront().catch(() => {});
  });
  markSessionHandedOff(s);
}
