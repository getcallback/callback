import path from "node:path";
import type { Browser } from "playwright-core";
import { existsSync } from "node:fs";
import { agent, givesAway, kits, readApplications, theirFiles } from "@/lib/agent/server";
import type { Kit } from "@/lib/agent/types";
import { callbackRoot } from "@/lib/callback";
import { getProfilePath } from "@/lib/core/profile-path.mjs";
import { inRoot, mayLeave, readOwn } from "@/lib/you/server";
import { readApplyProfile } from "./blank-unknown.mjs";
import { awake, classifyEmpty } from "./diagnose";
import { driveSession } from "./drive";
import { handoffAllowed } from "./handoff-gate.mjs";
import type { ApplyIssue } from "./issue";
import { answerIndex, copyList, fillValues, fitted, hasTheirName, isOwnPage, matchByMeaning, matchFields, renewed, stillAsked, unwritten, withTheirs, withWritten } from "./match-answers.mjs";
import { type Past, pastAnswers, type Used } from "./past-fields.mjs";
import { isLetterLabel, isResumeLabel } from "./resume-label.mjs";
import { saysSent } from "./sent-words.mjs";
import { allowSending, blockSending, closeSession, extractCurrent, fillSession, finalizeDrivenSession, getSession, handoffSession, hiddenBrowser, looksLikeApplicationForm, openSession, otherSite, readOpenPage, refusedDestination } from "./session";
import type { ApplyQuestion, ApplyState, Ask } from "./types";
import { cvUploadName, letterUploadName } from "./upload-name.mjs";
import { isUnsafeApplyUrlError } from "./url-guard.mjs";

type Run = {
  /** The number of the application. */ n: string; state: ApplyState; sessionId?: string; cvPath?: string; leaving?: ReturnType<typeof setTimeout>; ended?: boolean; /** I saved it as sent by myself. */ saved?: boolean;
  /** The page I filled in last, and how many of their jobs and schools the form had before it and with it. A later page goes on from there. */
  last?: { print: string; before?: Used; used: Used };
  /** The first page of the form that had their name. A name on any other one is somebody else's. */
  named?: string;
  /** All fields of the form, as I read them ahead. */
  asked?: string;
  /** What I knew of them when I answered the questions. */
  told?: { profile: object; answers: string };
};

/** A form that I read before they asked for it, so that opening it does not take minutes. `basis`: what my answers were made from. */
type Ahead = { n: string; run: Run; basis: string; reading: Promise<void> };

declare global {
  // eslint-disable-next-line no-var
  var __applyRuns: Map<string, Run> | undefined;
  // eslint-disable-next-line no-var
  var __applyAhead: Ahead | undefined;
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

/** While I am at one of these, the window is not to be touched. */
const STEPS_OF_FILLING = ["reading", "matching", "writing", "filling"];

type Fields = NonNullable<ReturnType<typeof getSession>>["fields"];
/** All that my answers to a form hang on. The name of a box in the page itself can be another one each time. */
const askedBy = (fields: Fields) => JSON.stringify(fields.map(({ id, label, type, required, options }) => [id, label, type, required, options]));
/** What a page asks, to tell it from another one. */
const printOf = (url: string, fields: Fields) => JSON.stringify([url, fields.map(({ label, type, options }) => [label, type, options])]);

const NOTHING_USED = "Claude gave me no answer that I could use.";

/** A sentence for the page, sent as it is. */
export class ApplyProblem extends Error {}

type Stop = { code: string; name?: string };
const refusal = (hit: { vendor: string; label: string }): Stop => ({ code: { handoff: "by-hand", refused: "refused" }[hit.vendor] ?? "own-account", name: hit.label });

async function stop(run: Run, n: string, why: Stop) {
  if (run.sessionId) await closeSession(run.sessionId);
  run.sessionId = undefined;
  Object.assign(run.state, { phase: "stopped", stop: why });
  await toCopy(run, n, run.state.questions);
}

/** Everything they may have to fill in by hand. */
async function toCopy({ state }: Run, n: string, questions: ApplyQuestion[] = []) {
  try {
    const root = callbackRoot();
    const kit = (await kits()).loadKit(n, root);
    state.copy = copyList({ kit, profile: readApplyProfile(root), past: await pastOn(kit), questions });
  } catch (err) {
    console.error(`apply ${n}:`, err); // a broken profile: the page still says what stopped
  }
}

/** Their jobs and schools, as the CV of this job tells them, so the form and the CV say the same. Null when there is no CV, or none I can read. */
async function pastOn(kit: Kit | null): Promise<Past | null> {
  const cv = kit?.cv?.json ? readOwn(inRoot(kit.cv.json)) : null;
  if (cv === null) return null;
  try {
    return (await agent<{ pastOf(cv: object, profile: object): Past }>("form")).pastOf(JSON.parse(cv), readApplyProfile(callbackRoot()));
  } catch (err) {
    console.error(`apply ${kit!.n}: I cannot read ${kit!.cv!.json}:`, err);
    return null;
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

/** Whether a form is open in a window of mine, or about to be. It goes when the app stops. */
export const openForms = () => [...RUNS.values()].some(({ ended, state }) => !ended && state.phase !== "stopped" && !state.closed && !state.sent);

const newRun = (n: string): Run => ({ n, state: { phase: "opening", site: "", questions: [], done: [], cv: { name: "", state: "waiting" }, notes: [], unanswered: null, shown: false, sent: null, closed: false, stop: null, copy: [], next: false, later: null } });

/** What my answers are made from, beside their profile and the answers of the kit: those two are looked at again while a form is open (`renewApply`). */
async function basisOf(n: string) {
  const kit = (await kits()).loadKit(n, callbackRoot());
  return JSON.stringify([kit?.letter, kit?.cv, kit?.cv?.json && readOwn(inRoot(kit.cv.json)), (await readApplications()).find((entry) => entry.n === n)?.row]);
}

function dropAhead() {
  const ahead = globalThis.__applyAhead;
  globalThis.__applyAhead = undefined;
  if (ahead) void end(ahead.run);
}

/** They look at an application that is ready, so its form is probably next. I read it without a window, write what it asks beyond what I have, and close it. Nothing is typed there, and nothing is said when it does not work: then opening it takes as long as ever. */
export async function readAhead(n: string) {
  if (RUNS.has(n) || [...RUNS.values()].some((run) => getSession(run.sessionId ?? ""))) return;
  const basis = await basisOf(n);
  const last = globalThis.__applyAhead;
  if (RUNS.has(n) || (last?.n === n && last.basis === basis)) return;
  dropAhead();
  const run = newRun(n);
  const reading = async () => {
    const browser = await hiddenBrowser();
    try {
      await read(run, n, browser);
    } finally {
      if (run.sessionId) await closeSession(run.sessionId);
      await browser.close();
    }
  };
  globalThis.__applyAhead = { n, run, basis, reading: reading().catch((err) => { if (!run.ended) console.error(`apply ${n}, ahead:`, err); }) };
}

/** The questions and answers of that reading, when the form still asks the same and I would still say the same. */
async function fromAhead(n: string, fields: Fields): Promise<Run | null> {
  const ahead = globalThis.__applyAhead;
  if (ahead?.n !== n) return null;
  await ahead.reading;
  globalThis.__applyAhead = undefined;
  const { state, asked } = ahead.run;
  return state.phase === "ready" && !state.unanswered && asked === askedBy(fields) && ahead.basis === (await basisOf(n)) ? ahead.run : null;
}

export function openApply(n: string): ApplyState {
  const old = RUNS.get(n);
  if (old && old.state.phase !== "stopped" && !old.state.closed) return old.state;
  if (old) void end(old);
  const run = newRun(n);
  RUNS.set(n, run);
  // One form at a time. This one is waited for only when I have its questions already (`fromAhead`).
  const ahead = globalThis.__applyAhead;
  if (ahead && (ahead.n !== n || ["opening", "reading"].includes(ahead.run.state.phase))) dropAhead();
  void read(run, n).catch(async (err) => {
    console.error(`apply ${n}:`, err);
    const away = await whyAway(err);
    const code = stopCode(err);
    await stop(run, n, away ? { code: "claude", name: away } : { code, ...(code === "profile" && { name: getProfilePath(callbackRoot()) }) });
  });
  return run.state;
}

/** `hidden`: ahead of them, in that browser. */
async function read(run: Run, n: string, hidden?: Browser) {
  const { state } = run;
  const root = callbackRoot();
  const application = (await readApplications()).find((entry) => entry.n === n);
  const right = await mayLeave(n);
  (await theirFiles()).followByHand(root);
  const kit = (await kits()).loadKit(n, root);
  const url = kit?.url || application?.url;
  if (!application || !url) return stop(run, n, { code: "no-link" });
  state.site = URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, "") : "";
  const profile = readApplyProfile(root) as { candidate?: { full_name?: string } };
  const cv = kit?.cv?.pdf && right ? path.resolve(/* turbopackIgnore: true */ root, kit.cv.pdf) : "";
  if (cv.startsWith(path.join(/* turbopackIgnore: true */ root, "output") + path.sep) && existsSync(cv)) run.cvPath = cv;
  state.cv = { name: run.cvPath ? cvUploadName({ fullName: profile.candidate?.full_name, role: application.title }) : "", state: run.cvPath ? "waiting" : "missing" };

  const opened = await openSession(url, () => { state.phase = "reading"; }, hidden);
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

  state.notes = form.issues.map((issue) => issue.code).filter((code) => NOTES.includes(code));
  if (run.cvPath && !form.fields.some((field) => field.type === "file" && isResumeLabel(field.label))) state.cv.state = "unasked";
  const at = getSession(opened.id)?.frame.url() ?? "";
  state.elsewhere = await otherSite(at, url);
  const print = printOf(at, form.fields);
  const ahead = hidden ? null : await fromAhead(n, form.fields);
  if (ahead) {
    state.questions = ahead.state.questions;
    Object.assign(run, { told: ahead.told, named: ahead.named && print, last: { print, used: ahead.last!.used } });
  } else {
    run.asked = askedBy(form.fields);
    run.last = { print, used: await answer(run, n, form.fields, print, askClaude) };
  }
  if (!hidden) await leaveOutUnasked(run, n);
  state.phase = "ready";
}

/** The answers that need no Claude. `named`: their own name stands elsewhere in this form, so a name asked for here is somebody else's. */
async function known(n: string, fields: Fields, named: boolean, before?: Used) {
  const root = callbackRoot();
  const profile = readApplyProfile(root);
  const kit = (await kits()).loadKit(n, root);
  const row = (await readApplications()).find((entry) => entry.n === n)!.row;
  const { payToAsk } = await agent<{ payToAsk(kit: Kit | null, row: string, root: string): { words: string } | null }>("offer");
  const { answers: history, used } = pastAnswers(fields, await pastOn(kit), before);
  const questions: ApplyQuestion[] = matchFields({ fields, kit, profile, asks: payToAsk(kit, row, root)?.words, history, named });
  return { questions, used, kit, profile };
}

/** Their notice, their pay or their phone can change under You while a form is open. What came from there follows, until I fill the form in. */
export async function renewApply(n: string) {
  const run = RUNS.get(n);
  // Saved as sent, and taken back since. What their page said then must not save it once more, so the next look starts from a new form.
  if (run?.saved && (await readApplications()).some((entry) => entry.n === n && /^evaluated$/i.test(entry.status))) return void RUNS.delete(n);
  if (run?.state.phase !== "ready" || !run.told) return;
  try {
    const root = callbackRoot();
    const told = { profile: readApplyProfile(root), answers: JSON.stringify((await kits()).loadKit(n, root)?.answers) };
    if (JSON.stringify(told) === JSON.stringify(run.told)) return;
    const { questions } = await known(n, getSession(run.sessionId!)?.fields ?? [], Boolean(run.named) && run.named !== run.last?.print);
    if (run.state.phase !== "ready") return;
    run.state.questions = renewed(run.state.questions, questions, run.told.profile, told.profile);
    run.told = told;
  } catch (err) {
    console.error(`apply ${n}: I could not look again at what they told me:`, err); // half written, so the next look finds it
  }
}

/** What I know for these fields of the form. What is missing is written, and the rest is theirs. `print`: what printOf() says of the page. `before`: the jobs and schools the form has by now. */
async function answer(run: Run, n: string, fields: Fields, print: string, ask: Ask, before?: Used): Promise<Used> {
  const { state } = run;
  state.phase = "matching";
  state.unanswered = null;
  const { questions, used, kit, profile } = await known(n, fields, Boolean(run.named) && run.named !== print, before);
  state.questions = questions;
  run.told = { profile, answers: JSON.stringify(kit?.answers) };
  if (hasTheirName(state.questions)) run.named ??= print;
  try {
    state.questions = await matchByMeaning({ questions: state.questions, kit, profile, ask });
  } catch (err) {
    // The questions it would have matched are asked on the page instead.
    console.error(`apply ${n}: matching by meaning failed:`, err);
    state.unanswered = await whyAway(err) ?? NOTHING_USED;
  }
  await writeRest(run, n);
  return used;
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
    // An empty box for a page of theirs, which nobody must fill in, is no question for them.
    const optional = new Set(asked.filter((q) => !q.required && isOwnPage(q.label)).map((q) => q.label));
    saveKit(n, ({ answers = [] }) => ({ answers: [...answers, ...written.filter((a) => a.answer || !optional.has(a.question))] }), root);
  } catch (err) {
    console.error(`apply ${n}: writing the rest failed:`, err);
    state.unanswered = await whyAway(err) ?? NOTHING_USED;
  }
}

/** The post is open but its form is not: Claude clicks through to it. It never submits (submit-guard.mjs). */
async function findForm(id: string, ask: Ask): Promise<{ fields: Fields; issues: ApplyIssue[] } | Stop> {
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
  if (value === null) throw new ApplyProblem(question.maxLength && answer.trim().length > question.maxLength ? `${question.maxLength} characters at most. This has ${answer.trim().length}.` : "The form will not take that here. Check how it is written.");
  const caution = await givesAway(question.label, value);
  Object.assign(question, { value, from: "you", matched: undefined, doubts: undefined, caution });
  const { loadKit, saveKit, shareAnswer } = await kits();
  // The next time, "Email" would find the address of the referee.
  if (question.another || !loadKit(n, callbackRoot())) return;
  const mine = { answer: value, from_you: true, from_last: undefined, doubts: undefined, caution };
  const { answers = [] } = saveKit(n, ({ answers: now = [] }) => {
    const at = answerIndex(now, state.questions, question);
    return { answers: at >= 0 ? now.with(at, { ...now[at], ...mine }) : [...now, { question: question.label, needs_you: false, options: question.options, ...mine }] };
  }, callbackRoot());
  const kept = answers[answerIndex(answers, state.questions, question)];
  if (value && kept?.needs_you) shareAnswer(n, kept.question, value, callbackRoot());
}

/** Fill the form in the background. The page follows along through readApply. */
export async function fillApply(n: string) {
  await renewApply(n);
  const run = ready(n);
  if (run.state.questions.some((q) => q.must && !q.value)) throw new ApplyProblem("Answer the questions marked as needed first.");
  Object.assign(run.state, { phase: "filling", done: [] });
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
  await blockSending(sessionId); // until the window is handed over
  // Checked last, so nothing waited for in between can move the page past it.
  const refused = await refusedDestination(sessionId);
  if (refused) return stop(run, n, refusal(refused));
  const filled = await fillSession(sessionId, values, fields, cvPath, cvPath && state.cv.name, letter, (id) => state.done.push(id));
  const { steps, issues, more } = filled;
  if (issues.some((issue) => issue.level === "block")) return stop(run, n, { code: "login-wall" });

  const { unmet } = landed(run, fields, values, filled, Boolean(letter));
  await addAsked(run, n, more);
  await leaveOutUnasked(run, n); // before the window is theirs: if this fails, the form is closed
  if (handoffAllowed({ fields: [...fields, ...more], answers: values, cvAttached: Boolean(cvPath), steps, unmetLabels: unmet })) await handOver(run);
  if (state.notes.includes("multi-step")) await toCopy(run, n);
  state.phase = "filled";
}

/** The form asks these only since the answers before them went in, so nobody has seen them. They are left in the form, with my words when I have them. */
async function addAsked(run: Run, n: string, more: Fields) {
  if (!more.length) return;
  const { questions } = await known(n, more, Boolean(run.named));
  run.state.questions.push(...questions.map((q) => ({ ...q, missed: Boolean(q.value) })));
}

/** Says of each answer, the CV and the letter whether it is in the form now. */
function landed({ state, cvPath }: Run, fields: Fields, values: Record<string, string>, { steps, issues, navigated }: Awaited<ReturnType<typeof fillSession>>, letter: boolean) {
  const about = (...codes: string[]) => issues.filter((issue) => codes.includes(issue.code));
  const [empty, wrong] = [about("required-empty"), about("fill-mismatch", "fill-unverified")].map((all) => new Set(all.flatMap((issue) => issue.ids ?? [])));
  const failed = new Set(steps.filter((step) => !step.ok).map((step) => step.fieldId));
  for (const q of state.questions) q.missed = Boolean(q.value) && !q.by_hand && !q.there && (failed.has(q.id) || !values[q.id] || wrong.has(q.id) || empty.has(q.id));
  const cvFields = fields.filter((field) => field.type === "file" && isResumeLabel(field.label));
  if (cvPath && cvFields.length) state.cv.state = cvFields.some((field) => [failed, empty, wrong].some((some) => some.has(field.id))) ? "refused" : "attached";
  for (const q of state.questions) if (q.letter) q.letter = q.there ? "attached" : letter && ![failed, empty, wrong].some((some) => some.has(q.id)) ? "attached" : "refused";
  if (navigated) state.notes.push("moved");
  if (issues.some((issue) => issue.code === "validation")) state.notes.push("validation");

  return { unmet: about("required-empty").flatMap((issue) => issue.labels ?? []) };
}

/**
 * Fill in the page of the form that is open now, in the background. They pressed Next themselves, and I press nothing that leads on
 * or sends. The window is theirs by now, so whatever goes wrong it stays open, and its buttons work again.
 */
export function nextApply(n: string) {
  const run = RUNS.get(n);
  if (!run?.sessionId || run.state.phase !== "filled" || !run.state.shown || readApply(n)?.closed) throw new ApplyProblem("The form is not open any more. Reload this page to open it again.");
  const { state, sessionId } = run;
  Object.assign(state, { phase: "reading", later: null });
  void later(run as Run & { sessionId: string }, n).catch(async (err): Promise<ApplyState["later"]> => {
    console.error(`apply ${n}: a later page:`, err);
    return { code: "failed" };
  }).then(async (end) => {
    await allowSending(sessionId);
    if (end?.code) await toCopy(run, n);
    // What I meant to type is on no page of theirs then.
    if (end?.code) state.questions = [];
    else await handOver(run as Run & { sessionId: string });
    Object.assign(state, { phase: "filled", later: end, next: false });
  }).catch((err) => {
    console.error(`apply ${n}: a later page:`, err);
    Object.assign(state, { phase: "filled", later: { code: "failed" } });
  });
}

async function later(run: Run & { sessionId: string }, n: string): Promise<ApplyState["later"]> {
  const { state, sessionId, cvPath } = run;
  const page = await readOpenPage(sessionId);
  if ("code" in page) return page;
  const print = printOf(page.url, page.fields);
  // The same questions with something in them are the page I was at before. Empty, they ask for the next job or school.
  const again = print === run.last?.print && Object.keys(page.there).length > 0;
  const before = again ? run.last?.before : run.last?.used;
  const { askClaude } = await agent<{ askClaude: Ask }>("claude");
  const used = await answer(run, n, page.fields, print, askClaude, before);
  const letter = await letterFile(run, n);
  // They can have put something right in their history while the form was open.
  if (!(await mayLeave(n))) return { code: "untrue" };
  Object.assign(state, { phase: "filling", done: [] });
  await blockSending(sessionId);
  // They can have typed or gone on while I looked, so what goes in is decided on the page as it is behind the block.
  const now = await readOpenPage(sessionId);
  if ("code" in now) return now;
  if (printOf(now.url, now.fields) !== print) return { code: "moved" };
  state.questions = withTheirs(state.questions, now.there);
  const fields = now.fields.filter((field) => field.type !== "file" || !now.there[field.id]);
  const values = fillValues({ questions: state.questions.filter((q) => !q.there), profile: readApplyProfile(callbackRoot()) });
  const files = fields.filter((field) => field.type === "file" && ((cvPath && isResumeLabel(field.label)) || (letter && isLetterLabel(field.label))));
  if (!Object.keys(values).length && !files.length && (again || !state.questions.some((q) => !q.there))) return { code: "nothing" };
  const filled = await fillSession(sessionId, values, fields, cvPath, cvPath && state.cv.name, letter, (id) => state.done.push(id));
  if (filled.issues.some((issue) => issue.level === "block")) return { code: "sign-in" };
  run.last = { print, before, used };
  state.notes = now.notes;
  landed(run, fields, values, filled, Boolean(letter));
  await addAsked(run, n, filled.more);
  if (now.fields.some((field) => field.type === "file" && isResumeLabel(field.label) && now.there[field.id])) state.cv.state = "attached";
  return {};
}

export async function showApply(n: string) {
  const run = RUNS.get(n);
  if (!run?.sessionId) throw new ApplyProblem("The form is not open any more. Reload this page to open it again.");
  if (STEPS_OF_FILLING.includes(run.state.phase)) throw new ApplyProblem("I am still filling in the form. Give me a moment.");
  await handOver(run as Run & { sessionId: string });
}

async function handOver(run: Run & { sessionId: string }) {
  clearTimeout(run.leaving); // they left this page while I filled in the form, and the form is theirs now
  await allowSending(run.sessionId); // from here on Submit is the user's to press
  await handoffSession(run.sessionId);
  if (!run.state.shown) {
    watch(run);
    await noteForm(run.n, () => ({ at: new Date().toISOString() }));
  }
  run.state.shown = true;
}

/** When their form was in front of them, for the one question I ask when no page said that it went in. A question less is better than a form that does not open. */
async function noteForm(n: string, form: (was: Kit["form"]) => Kit["form"]) {
  try {
    (await kits()).saveKit(n, (kit) => ({ form: form(kit.form) }), callbackRoot(), { quiet: true });
  } catch (err) {
    console.error(`apply ${n}: I could not note that the form was open:`, err);
  }
}

/** Anything a person could still fill in, so the next page of a form counts as the form. A search box does not. */
const TO_FILL_IN = "[data-co-field], textarea, input:not([type=hidden], [type=search], [type=submit], [type=button], [type=image], [type=reset])";

/** Their page says that it went in, so it is saved here: nobody has to keep Callback's page open for that, or come back to it. One that has moved on since stays where it is. */
async function saveSent(n: string) {
  const { setStatus } = await agent<{ setStatus(root: string, ...args: string[]): Promise<void> }>("status");
  return setStatus(callbackRoot(), "--report", n, "Applied", "--expect-status", "Evaluated", "--source", "web").then(() => true, (err) => { console.error(`Application ${n} went in, and I could not save that`, err); return false; });
}

/** Look, without touching anything, for the page that says the application went in: the form is gone, and they thank the user for it. */
function watch(run: Run & { sessionId: string }) {
  const page = getSession(run.sessionId)?.page;
  if (!page) return;
  const look = async () => {
    if (run.ended || run.state.sent) return;
    if (page.isClosed()) return noteForm(run.n, (was) => was && { ...was, closed: new Date().toISOString() });
    try {
      const frames = await Promise.all((await awake(page)).map((frame) => frame.locator(TO_FILL_IN).evaluateAll((fields) => {
        const open = fields.filter((field) => field.getClientRects().length > 0);
        return { form: open.length > 0, read: open.some((field) => field.hasAttribute("data-co-field")), text: document.body?.innerText ?? "" };
      }).catch(() => null)));
      // A frame that did not answer is one that is loading, so this look says nothing.
      if (!frames.includes(null) && run.state.phase === "filled") {
        const form = frames.some((frame) => frame!.form);
        const sent = form ? null : saysSent(frames.map((frame) => frame!.text).join("\n"));
        if (sent) run.saved = await saveSent(run.n);
        run.state.sent = sent;
        run.state.next = form && !frames.some((frame) => frame!.read); // none of its fields is one I have read
      }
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

/** The page went away. A reload comes back before the browser is closed. I say that they can leave while I fill in, so what I filled in then waits for them, as long as any form that nobody looks at. */
export function leaveApply(n: string) {
  const run = RUNS.get(n);
  if (!run || run.state.shown) return; // the form is in the user's hands now
  clearTimeout(run.leaving);
  const filling = run.state.phase === "filling";
  const close = () => {
    if (run.state.phase === "filling") run.leaving = setTimeout(close, LEAVE_MS); // a site can take longer than that to read a CV
    else if (!filling || run.state.phase !== "filled") void closeApply(n);
  };
  run.leaving = setTimeout(close, LEAVE_MS);
}
