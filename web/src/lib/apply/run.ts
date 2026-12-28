import path from "node:path";
import { existsSync } from "node:fs";
import { agent, givesAway, kits, readApplications } from "@/lib/agent/server";
import type { Kit } from "@/lib/agent/types";
import { callbackRoot } from "@/lib/callback";
import { getProfilePath } from "@/lib/core/profile-path.mjs";
import { mayLeave } from "@/lib/you/server";
import { readApplyProfile } from "./blank-unknown.mjs";
import { classifyEmpty } from "./diagnose";
import { driveSession } from "./drive";
import { armSubmitBlock, releaseSubmitBlock, SUBMIT_WORDING } from "./drive-action.mjs";
import { handoffAllowed } from "./handoff-gate.mjs";
import type { ApplyIssue } from "./issue";
import { answerIndex, copyList, fillValues, fitted, matchByMeaning, matchFields, stillAsked, unwritten, withWritten } from "./match-answers.mjs";
import { isLetterLabel, isResumeLabel } from "./resume-label.mjs";
import { saysSent } from "./sent-words.mjs";
import { closeSession, extractCurrent, fillSession, finalizeDrivenSession, getSession, handoffSession, looksLikeApplicationForm, openSession, refusedDestination } from "./session";
import type { ApplyQuestion, ApplyState, Ask } from "./types";
import { cvUploadName, letterUploadName } from "./upload-name.mjs";
import { isUnsafeApplyUrlError } from "./url-guard.mjs";

type Run = { state: ApplyState; sessionId?: string; cvPath?: string; leaving?: ReturnType<typeof setTimeout>; ended?: boolean };

declare global {
  // eslint-disable-next-line no-var
  var __applyRuns: Map<string, Run> | undefined;
}
// On globalThis like the browser sessions, so a reload of the page or of this module keeps the run.
const RUNS: Map<string, Run> = (globalThis.__applyRuns ??= new Map());

// A reload asks for the state again well within this; a closed page never does.
const LEAVE_MS = 20_000;
/** Often enough to see a thank-you page before the user closes it. */
const WATCH_MS = 2_000;
/** Their page can lead on to a test of theirs, so its window stays this long after the application went in. */
const SENT_MS = 2 * 60 * 60_000;
const NOTES = ["captcha-present", "multi-step", "ai-interpreted", "unlabeled-fields"];

const NOTHING_USED = "Claude gave me no answer that I could use.";

/** A sentence for the page, sent as it is. */
export class ApplyProblem extends Error {}

type Stop = { code: string; name?: string };
const refusal = (hit: { vendor: string; label: string }): Stop => ({ code: { handoff: "by-hand", refused: "refused" }[hit.vendor] ?? "own-account", name: hit.label });

async function stop(run: Run, n: string, why: Stop) {
  if (run.sessionId) await closeSession(run.sessionId);
  run.sessionId = undefined;
  Object.assign(run.state, { phase: "stopped", stop: why });
  try {
    const root = callbackRoot();
    run.state.copy = copyList({ kit: (await kits()).loadKit(n, root), profile: readApplyProfile(root) });
  } catch (err) {
    console.error(`apply ${n}:`, err); // a broken profile: the page still says what stopped
  }
}

type Away = { claudeIsAway(err: unknown): boolean; whyAway(err: unknown): string };
/** What kept Claude from its part of the form, in a sentence. Null: this was not about Claude being away. */
async function whyAway(err: unknown) {
  const claude = await agent<Away>("claude");
  return claude.claudeIsAway(err) ? claude.whyAway(err) : null;
}

function stopCode(err: unknown): string {
  if (isUnsafeApplyUrlError(err)) return "bad-link";
  const { code, message } = err as { code?: string; message?: string };
  if (/profile\.yml/.test(message ?? "")) return "profile";
  return code && /^[a-z-]+$/.test(code) ? code : /net::ERR|Timeout/i.test(message ?? "") ? "unreachable" : "failed";
}

/** What the page shows. Asking keeps the browser open; `null` means the form was never opened, or the app restarted. */
export function readApply(n: string): ApplyState | null {
  const run = RUNS.get(n);
  if (!run) return null;
  clearTimeout(run.leaving);
  if (!run.sessionId) return run.state;
  const session = getSession(run.sessionId);
  if (session) session.createdAt = Date.now(); // the engine closes sessions nobody has looked at for 15 minutes
  if (!session || session.page.isClosed()) {
    if (run.state.phase === "filled") run.state.closed = true;
    else if (run.state.phase === "ready") void stop(run, n, { code: "closed" });
  }
  return run.state;
}

export function openApply(n: string): ApplyState {
  const old = RUNS.get(n);
  if (old && old.state.phase !== "stopped" && !old.state.closed) return old.state;
  if (old) void end(old);
  const run: Run = { state: { phase: "opening", site: "", questions: [], cv: { name: "", state: "waiting" }, notes: [], unanswered: null, shown: false, sent: null, closed: false, stop: null, copy: [] } };
  RUNS.set(n, run);
  void read(run, n).catch(async (err) => {
    console.error(`apply ${n}:`, err);
    const away = await whyAway(err);
    const code = stopCode(err);
    await stop(run, n, away ? { code: "claude", name: away } : { code, ...(code === "profile" && { name: getProfilePath(callbackRoot()) }) });
  });
  return run.state;
}

async function read(run: Run, n: string) {
  const { state } = run;
  const root = callbackRoot();
  const application = (await readApplications()).find((entry) => entry.n === n);
  const right = await mayLeave(n);
  const kit = (await kits()).loadKit(n, root);
  const url = kit?.url || application?.url;
  if (!application || !url) return stop(run, n, { code: "no-link" });
  state.site = URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, "") : "";
  const profile = readApplyProfile(root) as { candidate?: { full_name?: string } };
  const cv = kit?.cv?.pdf && right ? path.resolve(/* turbopackIgnore: true */ root, kit.cv.pdf) : "";
  if (cv.startsWith(path.join(/* turbopackIgnore: true */ root, "output") + path.sep) && existsSync(cv)) run.cvPath = cv;
  state.cv = { name: run.cvPath ? cvUploadName({ fullName: profile.candidate?.full_name, role: application.title }) : "", state: run.cvPath ? "waiting" : "missing" };

  const opened = await openSession(url, () => { state.phase = "reading"; });
  if ("unsupported" in opened) return stop(run, n, refusal(opened.unsupported));
  run.sessionId = opened.id;
  if (run.ended) return closeSession(opened.id);
  let form: { fields: typeof opened.fields; issues: ApplyIssue[] } = opened;
  const { askClaude } = await agent<{ askClaude: Ask }>("claude");
  if (opened.needsDrive) {
    const found = await findForm(opened.id, askClaude);
    if ("code" in found) return stop(run, n, found);
    form = found;
  }

  state.phase = "matching";
  state.notes = form.issues.map((issue) => issue.code).filter((code) => NOTES.includes(code));
  if (run.cvPath && !form.fields.some((field) => field.type === "file" && isResumeLabel(field.label))) state.cv.state = "unasked";
  const { payToAsk } = await agent<{ payToAsk(kit: Kit | null, row: string, root: string): { words: string } | null }>("offer");
  state.questions = matchFields({ fields: form.fields, kit, profile, asks: payToAsk(kit, application.row, root)?.words });
  try {
    state.questions = await matchByMeaning({ questions: state.questions, kit, profile, ask: askClaude });
  } catch (err) {
    // The questions it would have matched are asked on the page instead.
    console.error(`apply ${n}: matching by meaning failed:`, err);
    state.unanswered = await whyAway(err) ?? NOTHING_USED;
  }
  await writeRest(run, n);
  await leaveOutUnasked(run, n);
  state.phase = "ready";
}

/** An open question I expected, and that this form does not ask, is no question for them any more. With more pages to come it may still be. */
async function leaveOutUnasked({ state }: Run, n: string) {
  const { loadKit, saveKit } = await kits();
  const kit = loadKit(n, callbackRoot());
  if (state.notes.includes("multi-step")) return;
  if (kit?.letter) saveKit(n, { letter_unasked: !state.questions.some((q) => isLetterLabel(q.label) || q.from === "letter") }, callbackRoot());
  if (kit?.answers && !kit.real_questions) saveKit(n, ({ answers = [] }) => ({ form_read: true, answers: stillAsked(answers, state.questions) }), callbackRoot());
}

/** Write what the form asks beyond what was prepared, and keep it with the application. Without it, those questions are the user's. */
async function writeRest({ state }: Run, n: string) {
  const root = callbackRoot();
  const { loadKit, saveKit } = await kits();
  const kit = loadKit(n, root);
  const asked: ApplyQuestion[] = unwritten(state.questions);
  if (!asked.length || !kit?.evaluation) return;
  state.phase = "writing";
  try {
    const { writeAnswers } = await agent<{ writeAnswers(input: object): Promise<NonNullable<Kit["answers"]>> }>("application");
    const { loadPost } = await agent<{ loadPost(id: string, root: string): string | null }>("job-reads");
    const written = await writeAnswers({ kit, post: loadPost(kit.job_id, root) ?? "", questions: asked.map(({ label, options, maxLength }) => ({ question: label, options, maxLength })) });
    state.questions = withWritten(state.questions, asked, written);
    saveKit(n, ({ answers = [] }) => ({ answers: [...answers, ...written] }), root);
  } catch (err) {
    console.error(`apply ${n}: writing the rest failed:`, err);
    state.unanswered = await whyAway(err) ?? NOTHING_USED;
  }
}

/** The post is open but its form is not: Claude clicks through to it. It never submits (submit-guard.mjs). */
async function findForm(id: string, ask: Ask): Promise<{ fields: NonNullable<ReturnType<typeof getSession>>["fields"]; issues: ApplyIssue[] } | Stop> {
  const session = getSession(id)!;
  const isReady = async () => {
    try {
      return looksLikeApplicationForm((await extractCurrent(session.page, session.url)).form);
    } catch {
      return false;
    }
  };
  const drive = await driveSession(session.page, ask, isReady, 7, () => refusedDestination(id));
  if (drive.unsupported) return refusal(drive.unsupported);
  const form = drive.reached ? await finalizeDrivenSession(id, ask) : null;
  if (form) return "unsupported" in form ? refusal(form.unsupported) : form;
  return { code: (await classifyEmpty(session.page, session.url, session.handoffHosts)).code };
}

function ready(n: string): Run & { sessionId: string } {
  const run = RUNS.get(n);
  if (!run?.sessionId || run.state.phase !== "ready") throw new ApplyProblem("The form is not open any more. Reload this page to open it again.");
  return run as Run & { sessionId: string };
}

/** Save what the user typed, on the page and in the kit, so no form asks for it again. */
export async function answerApply(n: string, id: string, answer: string) {
  const { state } = ready(n);
  const question = state.questions.find((q) => q.id === id && !q.by_hand);
  if (!question) throw new ApplyProblem("That question is not on the form any more. Reload this page.");
  const value = answer.trim() ? fitted(question, answer) : "";
  if (value === null) throw new ApplyProblem(question.maxLength && answer.trim().length > question.maxLength ? `The form takes ${question.maxLength} letters at most. This has ${answer.trim().length}.` : "The form will not take that here. Check how it is written.");
  const caution = await givesAway(question.label, value);
  Object.assign(question, { value, from: "you", matched: undefined, doubts: undefined, caution });
  const { loadKit, saveKit, shareAnswer } = await kits();
  if (!loadKit(n, callbackRoot())) return;
  const mine = { answer: value, from_you: true, from_last: undefined, doubts: undefined, caution };
  const { answers = [] } = saveKit(n, ({ answers: now = [] }) => {
    const at = answerIndex(now, state.questions, question);
    return { answers: at >= 0 ? now.with(at, { ...now[at], ...mine }) : [...now, { question: question.label, needs_you: false, options: question.options, ...mine }] };
  }, callbackRoot());
  const kept = answers[answerIndex(answers, state.questions, question)];
  if (value && kept?.needs_you) shareAnswer(n, kept.question, value, callbackRoot());
}

/** Fill the form in the background. The page follows along through readApply. */
export function fillApply(n: string) {
  const run = ready(n);
  if (run.state.questions.some((q) => q.must && !q.value)) throw new ApplyProblem("Answer the questions marked as needed first.");
  run.state.phase = "filling";
  void fill(run, n).catch(async (err) => {
    console.error(`apply ${n}:`, err);
    await stop(run, n, { code: "failed" });
  });
}

/** The letter as a file, when the form takes it as one. Without it the person attaches it, as they do when the form refuses it. */
async function letterFile({ state }: Run, n: string) {
  if (!state.questions.some((q) => q.letter)) return null;
  try {
    const root = callbackRoot();
    const { letterPdf } = await agent<{ letterPdf(n: string, root: string): Promise<string | null> }>("letter");
    const file = await letterPdf(n, root);
    const { candidate } = readApplyProfile(root) as { candidate?: { full_name?: string } };
    return file ? { path: path.resolve(/* turbopackIgnore: true */ root, file), name: letterUploadName({ fullName: candidate?.full_name, company: (await kits()).loadKit(n, root)?.company }) } : null;
  } catch (err) {
    console.error(`apply ${n}: the letter did not print:`, err);
    return null;
  }
}

async function fill(run: Run & { sessionId: string }, n: string) {
  const { state, sessionId, cvPath } = run;
  const fields = getSession(sessionId)?.fields ?? [];
  const values = fillValues({ questions: state.questions, profile: readApplyProfile(callbackRoot()) });
  const letter = await letterFile(run, n);
  // They can have put something right in their history while the form was open.
  if (!(await mayLeave(n))) return stop(run, n, { code: "untrue" });
  // The page itself refuses to submit until the window is handed over, whatever its own scripts do with a click or a change.
  await getSession(sessionId)!.frame.locator("body").evaluate(armSubmitBlock, SUBMIT_WORDING);
  // Checked last, so nothing waited for in between can move the page past it.
  const refused = await refusedDestination(sessionId);
  if (refused) return stop(run, n, refusal(refused));
  const { steps, issues, navigated } = await fillSession(sessionId, values, fields, cvPath, cvPath && state.cv.name, letter);
  if (issues.some((issue) => issue.level === "block")) return stop(run, n, { code: "login-wall" });

  const labels = (...codes: string[]) => new Set(issues.filter((issue) => codes.includes(issue.code)).flatMap((issue) => issue.labels ?? []));
  const [empty, wrong] = [labels("required-empty"), labels("fill-mismatch", "fill-unverified")];
  const name = new Map(fields.map((field) => [field.id, field.label]));
  const failed = new Set(steps.filter((step) => !step.ok).map((step) => step.fieldId));
  for (const q of state.questions as ApplyQuestion[]) q.missed = Boolean(q.value) && !q.by_hand && (failed.has(q.id) || !values[q.id] || wrong.has(name.get(q.id)!) || empty.has(name.get(q.id)!));
  const cvFields = fields.filter((field) => field.type === "file" && isResumeLabel(field.label));
  if (cvPath && cvFields.length) state.cv.state = cvFields.some((field) => failed.has(field.id) || empty.has(field.label) || wrong.has(field.label)) ? "refused" : "attached";
  for (const q of state.questions) if (q.letter) q.letter = letter && !failed.has(q.id) && !empty.has(name.get(q.id)!) && !wrong.has(name.get(q.id)!) ? "attached" : "refused";
  if (navigated) state.notes.push("moved");
  if (issues.some((issue) => issue.code === "validation")) state.notes.push("validation");

  await leaveOutUnasked(run, n); // before the window is theirs: if this fails, the form is closed
  if (handoffAllowed({ fields, answers: values, cvAttached: Boolean(cvPath), steps, unmetLabels: [...empty] })) await handOver(run);
  state.phase = "filled";
}

export async function showApply(n: string) {
  const run = RUNS.get(n);
  if (!run?.sessionId) throw new ApplyProblem("The form is not open any more. Reload this page to open it again.");
  if (run.state.phase === "filling") throw new ApplyProblem("I am still filling in the form. Give me a moment.");
  await handOver(run as Run & { sessionId: string });
}

async function handOver(run: Run & { sessionId: string }) {
  clearTimeout(run.leaving); // they left this page while I filled in the form, and the form is theirs now
  const session = getSession(run.sessionId);
  // From here on Submit is the user's to press. Opening the form can have blocked the page around the form's own frame.
  if (session) await Promise.all(session.page.frames().map((frame) => releaseSubmitBlock(frame)));
  await handoffSession(run.sessionId);
  if (!run.state.shown) watch(run);
  run.state.shown = true;
}

/** Anything a person could still fill in, so the next page of a form counts as the form. A search box does not. */
const TO_FILL_IN = "[data-co-field], textarea, input:not([type=hidden], [type=search], [type=submit], [type=button], [type=image], [type=reset])";

/** Look, without touching anything, for the page that says the application went in: the form is gone, and they thank the user for it. */
function watch(run: Run & { sessionId: string }) {
  const page = getSession(run.sessionId)?.page;
  if (!page) return;
  const look = async () => {
    if (run.ended || run.state.sent || page.isClosed()) return;
    try {
      const frames = await Promise.all(page.frames().map((frame) => frame.evaluate((fields) => ({ form: [...document.querySelectorAll(fields)].some((field) => field.getClientRects().length > 0), text: document.body?.innerText ?? "" }), TO_FILL_IN).catch(() => null)));
      // A frame that did not answer is one that is loading, so this look says nothing.
      if (!frames.includes(null) && !frames.some((frame) => frame!.form)) run.state.sent = saysSent(frames.map((frame) => frame!.text).join("\n"));
    } catch {
      // The page is on its way to the next one.
    }
    setTimeout(look, WATCH_MS).unref();
  };
  setTimeout(look, WATCH_MS).unref();
}

async function end(run: Run) {
  run.ended = true;
  clearTimeout(run.leaving);
  if (run.sessionId) await closeSession(run.sessionId);
}

export async function closeApply(n: string) {
  const run = RUNS.get(n);
  RUNS.delete(n);
  if (run) await end(run);
}

/** It is saved as sent. Their page stays open for a while, because it can still say what comes next, and because a press too early must lose nothing: Undo leads back to the same form. */
export function leaveSent(n: string) {
  const run = RUNS.get(n);
  if (!run) return;
  setTimeout(() => {
    const session = getSession(run.sessionId ?? "");
    // Looked at again since: they took it back, and are at it.
    if (session && Date.now() - session.createdAt > SENT_MS / 2) void end(run);
  }, SENT_MS).unref();
  const { shown, closed, sent } = run.state;
  if (shown && !closed && !sent) return;
  // Their page said so itself, or there is no window to come back to, so the next time starts from a new form.
  RUNS.delete(n);
  run.ended = true;
}

/** The page went away. A reload comes back before the browser is closed. */
export function leaveApply(n: string) {
  const run = RUNS.get(n);
  if (!run || run.state.shown) return; // the form is in the user's hands now
  clearTimeout(run.leaving);
  run.leaving = setTimeout(() => void closeApply(n), LEAVE_MS);
}
