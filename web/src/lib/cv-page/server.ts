import "server-only";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { callbackRoot } from "@/lib/callback";
import { resolveCodeRoot } from "@/lib/core/code-root.mjs";
import { agent, engine, habits, kits, questions, readApplications } from "@/lib/agent/server";
import { editHistory, inRoot, moreOnCvs, printAgain, readOwn, saveDetail, sponsor } from "@/lib/you/server";
import type { DetailKey } from "@/lib/you/types";
import { historyOf, inBold, namedIn } from "./left-out.mjs";
import { factsIn, getAt, linesOf as pageLines, opened, projectLines, strangerOn, tidy, withEdits } from "./edits.mjs";
import { plain } from "./paper.mjs";
import { flat, inWords, missingOn } from "./problems.mjs";
import { factPutRight, rightAt, saidBefore, swaps } from "./your-word.mjs";
import type { Cv, CvFile, History, LeftOut, LeftOutNote, Problem, Row, Stays, Way } from "./types";

type Files = { json: string; html: string; pdf: string };
type CvModule = {
  largerType(): CvFile["larger"];
  smallerType(html: string): { style: Record<string, string> } | null;
  buildCv(cv: Cv, files: Files, most?: number, vouched?: string, was?: string, history?: string | null): Promise<{ wrong: string; needs: string | null; facts?: Parameters<typeof inWords>[0] } | { polish: string | null; fill: number | null; unsure: string[]; links_out: string[] }>;
  publishCv(from: Files, to: Files): Promise<void>;
  withLinks(leftOut: LeftOutNote[] | undefined, links: string[]): LeftOutNote[];
  draftFiles(root: string): Files & { clear(): void };
};
type UntrueModule = { says(cv: Cv, line: string): boolean; markAgain(n: string, root: string): unknown };

const TEMPLATE = "templates/one-page/cv-template.one-page.html";
const APPROVED = "data/cv-approved.json";

const isNumber = (n: string) => /^\d{1,6}$/.test(n);

/** Where a CV's files are: the one made for application `n`, or the approved one when `n` is null. */
async function filesOf(n: string | null): Promise<Files | null> {
  if (n === null) return { json: inRoot(APPROVED), html: inRoot("output/approved-cv.html"), pdf: inRoot("output/approved-cv.pdf") };
  const cv = isNumber(n) ? (await kits()).loadKit(n, callbackRoot())?.cv : null;
  return cv ? { json: inRoot(cv.json), html: inRoot(cv.html), pdf: inRoot(cv.pdf) } : null;
}

export const pdfOf = async (n: string | null) => (await filesOf(n))?.pdf ?? null;

/** The PDF says what the page says. A line added since it was made is on the page only. */
const printed = ({ json, pdf }: Files) => fs.existsSync(pdf) && fs.statSync(pdf).mtimeMs >= fs.statSync(json).mtimeMs;

const contact = () => agent<{ withDetails(cv: Cv, approved: Cv, study: unknown, root: string): Cv; withoutDetails(cv: Cv): unknown }>("contact");
/** `version` says which words they opened. I print a CV again by myself when a detail of theirs changes, and that is no other CV. */
const readCv = async (file: string) => {
  const json = readOwn(file);
  const cv = json === null ? null : JSON.parse(json) as Cv | null;
  return json === null ? null : { cv, json, version: createHash("sha256").update(JSON.stringify(cv && (await contact()).withoutDetails(cv))).digest("hex").slice(0, 16) };
};

/** The template's own styles and the user's theme, with the fonts served by this app. */
async function paperStyles(cv: Cv): Promise<string> {
  const { readStyleTokens, injectThemeStyle } = await engine<{ readStyleTokens(): Record<string, string>; injectThemeStyle(html: string, tokens: Record<string, string>): string }>("theme-style");
  const template = injectThemeStyle(fs.readFileSync(path.join(/* turbopackIgnore: true */ resolveCodeRoot(process.cwd(), process.env), TEMPLATE), "utf8"), readStyleTokens());
  return [...template.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(([, css]) => css).join("\n")
    .replace(/\.\/fonts\/([\w.-]+)/g, "/api/cv-page/fonts/$1?2") // a browser keeps a font for a year, so this counts up when the files change
    .replaceAll("{{PAGE_WIDTH}}", cv.page_format === "letter" ? "8.5in" : "210mm");
}

const person = () => agent<{ approvedCv(root: string): Cv | null; pagesFor(made: { fill?: number | null } | null): number; pagesOf(): number; yearsOfExperience(): number | null; LONG_CAREER: number }>("person");
const approved = async () => (await person()).approvedCv(callbackRoot());

/** What their history says of their work and studies. A certificate has its link beside it here, which `firstCv` leaves in its words. */
async function theirHistory(): Promise<History> {
  const markdown = readOwn(inRoot("cv.md")) ?? "";
  const read = (await agent<{ firstCv(markdown: string): Cv | null }>("grow")).firstCv(markdown) ?? { experience: [] };
  const certifications = historyOf(markdown, { experience: [] } as unknown as Cv).filter(({ list }) => list === "certifications").map(({ entry }) => entry as { title: string; url?: string });
  return { ...inBold(markdown, read), certifications };
}

/** A CV with their contact details as they are now. One already sent stays as the employer has it. */
async function readNow(n: string | null, file: string) {
  const found = await readCv(file);
  const main = found?.cv ? await approved() : null;
  if (!found?.cv || !main) return found;
  if (n === null) return { ...found, cv: main };
  const stage = (await readApplications()).find((entry) => entry.n === String(Number(n)))?.stage;
  if (stage !== "ready" && stage !== "looked") return found;
  const { withDetails } = await contact();
  return { ...found, cv: withDetails(found.cv, main, (await kits()).loadKit(n, callbackRoot())?.evaluation, callbackRoot()) };
}

export async function openCv(n: string | null): Promise<CvFile | null> {
  const files = await filesOf(n);
  const found = files && await readNow(n, files.json);
  if (!files || !found?.cv) return null;
  const { pagesFor, pagesOf, yearsOfExperience, LONG_CAREER } = await person();
  // Their own CV says what fits on the pages of a job, so it is measured against those.
  const { largerType, smallerType } = await agent<CvModule>("cv");
  const pages = n === null ? pagesOf() : pagesFor((await kits()).loadKit(n, callbackRoot())?.cv ?? {});
  return { pages, mayChoose: (yearsOfExperience() ?? 0) > LONG_CAREER, cv: opened(found.cv), version: found.version, css: await paperStyles(found.cv), larger: largerType(), smaller: smallerType(files.html)?.style ?? null, hasPdf: printed(files), history: await theirHistory() };
}

/** Each "left out" note with the thing it names, so the page can put it back in one click. */
export async function withSources(notes: LeftOutNote[], cv: Cv): Promise<LeftOut[]> {
  const history = historyOf(readOwn(inRoot("cv.md")) ?? "", (await approved()) ?? cv);
  const { ownPermit } = await sponsor();
  return notes.flatMap((note) => {
    const extras = note.link ? [] : namedIn(note.what, history);
    return extras.length > 1 ? extras.map((extra) => ({ what: extra.text, why: note.why, extra })) : [{ ...note, extra: extras[0] ?? null }];
  }).filter(({ what }) => !ownPermit(what)); // what they said of their own permit is in no "Put it on the page"
}

/** The other ways to say a line that I gave. One press makes only their own words a fact, never mine. The routes each have their own copy of this file, so the list belongs to the process. */
const mine = ((globalThis as { callbackWays?: Set<string> }).callbackWays ??= new Set());
/** Which work a line is about, for what they tell of it. The line of a project does not say which one that is. */
function workOf(cv: Cv, line: string) {
  const project = cv.projects?.find((one) => projectLines(one).includes(line));
  return { line: `${project ? `${plain(project.name)}: ` : ""}${tidy(line)}`, of: plain(project?.name ?? cv.experience.find((job) => job.bullets.includes(line))?.company ?? "") };
}

export const HOW = ["stronger", "shorter", "other"] as const;
export type How = (typeof HOW)[number];
/** Other ways to say one line of the page on their screen. `told`: what they add about that work. It goes into their history first. */
export async function sayLine(n: string | null, sent: Cv, typed: string, how: How, row: Row, told: string): Promise<Way[] | null> {
  const files = await filesOf(n);
  const stored = files && await readNow(n, files.json);
  if (!stored?.cv) return null;
  const line = tidy(typed); // as it stands on the page that is checked
  const work = workOf(sent, typed);
  if (told) await (await questions()).tellOfLine({ ...work, of: work.of || line, words: told }, callbackRoot());
  const base = await approved();
  const page = withEdits(stored.cv, sent, [await theirHistory(), stored.cv, ...(base ? [base] : [])]);
  const job = n === null ? null : (await kits()).loadKit(n, callbackRoot());
  const { loadPost } = await agent<{ loadPost(id: string, root: string): string | null }>("job-reads");
  const { waysToSay } = await agent<{ waysToSay(input: { page: Cv; line: string; how: How; row: Row; post: string }): Promise<Way[]> }>("say-line");
  const ways = await waysToSay({ page, line, how, row, post: (job && loadPost(job.job_id, callbackRoot())) || "" });
  for (const { text } of ways) mine.add(plain(text));
  return ways;
}

/** The lines a person rewrites on a CV: its summary, its bullets and what each project was. */
const linesOf = (cv: Cv) => [cv.summary, ...cv.experience.flatMap((job) => job.bullets), ...(cv.projects ?? []).flatMap(projectLines)].filter(Boolean).join("\n");

type Saved = { version: string; fill: number | null; stays?: Stays } | { status: number; error: string; stale?: boolean; problems?: Problem[] };

/** Check the edited CV, and only when it passes put it and its PDF in place of the old ones. `vouch`: what they say is true, each as its `Problem` gave it. */
export async function saveCv(n: string | null, version: string, sent: Cv, vouch: string[] = []): Promise<Saved> {
  const files = await filesOf(n);
  const stored = files && await readNow(n, files.json);
  if (!files || !stored?.cv) return { status: 404, error: "This CV is not here any more. Make it again from the application." };
  if (stored.version !== version) return { status: 409, stale: true, error: "This CV changed after you opened it, so I did not save over it. Show the new version, and I keep your edits for you to bring back." };
  const missing = missingOn(stored.cv, sent);
  if (missing) return { status: 422, error: "One thing is not right yet, so I did not save it.", problems: [missing] };
  const base = await approved();
  const history = readOwn(inRoot("cv.md")) ?? "";
  const known = [await theirHistory(), stored.cv, ...(base ? [base] : [])];
  const stranger = strangerOn(stored.cv, sent, known);
  if (stranger) return { status: 422, error: "Something on this page is not in Your work, so I did not save it.", problems: [{ path: stranger.path, title: `I do not find “${stranger.name}” there.`, why: "Add it under You, Your work, or take it off the page." }] };
  const cv = withEdits(stored.cv, sent, known);
  const [old, lines] = [pageLines(stored.cv), pageLines(cv)];
  const lineOf = (words: string) => lines.find(({ text }) => text === words)?.path;
  /** Whether these are words that they typed: no line that I wrote, on the CV of a job or beside it. */
  const typed = (words: string) => Boolean(lineOf(words)) && !mine.has(plain(words)) && (n === null || !old.some(({ text }) => text === words));
  /** The line of their history that a line of theirs changes. */
  const right = (words: string) => { const at = (n === null || typed(words)) && lineOf(words); return at ? rightAt(stored.cv!, cv, at, history) : null; };
  const vouched = vouch.flatMap((words) => right(words) ?? []);
  const before = (words: string) => { const at = lineOf(words); return (at && saidBefore(stored.cv!, cv, at)) || ""; };
  /** The rest of what they say is true goes in beside what their history says, so it may only add to it. */
  const adds = (words: string) => typed(words) && !right(words) && !swaps(before(words), words);
  const told = vouch.filter(adds);
  const { contact, entries } = factsIn(sent);
  const facts = entries.map(({ path, was, now }) => { const [fact] = Object.keys(now); return { path, was, now, key: JSON.stringify([was, now]), before: was[fact] ?? "", after: now[fact] }; });
  /** Their history with the facts they put right on the page, or null when it does not say the old ones. */
  const factsRight = (text: string) => facts.reduce<string | null>((so, { was, now }) => so && factPutRight(so, was, now), text);
  const next = facts.length ? factsRight(history) : null;
  if (facts.length && next === null) return { status: 422, error: "I could not find that in Your work, so I did not save it.", problems: facts.map(({ path, before, after }) => ({ path, title: `You changed “${before}” to “${after}”.`, why: "Change it under You, Your work, and this page follows." })) };
  const asked = facts.filter(({ key }) => !vouch.includes(key));
  if (next !== history && asked.length) return { status: 422, error: "You changed what Your work says about you.", problems: asked.map(({ path, before, after, key }) => ({ path, title: after ? `“${after}” in place of “${before}”. Is it true?` : `“${before}” is gone. Is that right?`, why: n === null ? "" : "Your main CV changes with it.", before, vouch: key })) };
  if (n !== null && Object.keys(contact).length) cv.candidate.own = { ...stored.cv.candidate.own, ...contact }; // on their main CV it goes everywhere, and here it stays here
  const { buildCv, publishCv, draftFiles, withLinks } = await agent<CvModule>("cv");
  fs.mkdirSync(inRoot("output"), { recursive: true });
  const draft = draftFiles(callbackRoot());
  try {
    const built = await buildCv(cv, draft, (await person()).pagesFor(n === null ? null : (await kits()).loadKit(n, callbackRoot())?.cv ?? {}), [...vouched.map(({ start, now }) => start + now), ...told, ...facts.flatMap(({ now }) => Object.values(now))].join("\n"), files.html, next);
    if ("wrong" in built) {
      if (/pages; the allowed maximum/.test(built.wrong)) return { status: 422, error: "It is too long for the page. Take a line out, then save again." };
      const problems = (built.facts && !built.needs ? inWords(built.facts, sent) : []).map(({ claim, ...problem }) => {
        const words = problem.path && claim ? tidy(getAt(sent, problem.path)) : "";
        const theirs = right(words) || (adds(words) && ![...mine].some((way) => flat(way).includes(flat(claim!))));
        const more = words && typed(words) && !adds(words) ? "Your work says it in other words. Change it there first: You, Your work." : "I wrote these words, so I need more than a yes. Tell me more about this work, or take it out.";
        return { ...problem, ...(claim && !theirs && { title: problem.title.replace(" Is it true?", ""), why: `${problem.why} ${more}`.trim() }), before: before(words).replaceAll("**", "") || undefined, ...(theirs && { vouch: words }) };
      });
      return { status: 422, error: problems.length ? "Your work does not say this yet, so it is not saved." : built.needs ?? `The CV did not pass its checks. ${built.wrong}`, problems };
    }
    if ((await readCv(files.json))?.json !== stored.json) return await saveCv(n, version, sent, vouch); // it changed while I was checking theirs: with new details of theirs I check it again, and with other words it is not theirs to save over
    if (facts.length) await editHistory(factsRight, n === null);
    for (const line of vouched) await (await questions()).putRight(line, callbackRoot());
    for (const words of told) { const { line, of } = workOf(cv, words); await (await questions()).tellOfLine({ line, of: of || "On my CV", words: plain(words).replace(/[^.!?]$/, "$&.") }, callbackRoot()); }
    await publishCv(draft, files);
    if (n === null) for (const [field, value] of Object.entries(contact)) await saveDetail(field as DetailKey, typeof value === "string" ? value : value.url);
    const saved = (await readCv(files.json))!.version;
    const wrong = vouched.length || facts.length ? (await moreOnCvs()).stillOld(history, readOwn(inRoot("cv.md")) ?? "", callbackRoot()) : [];
    if (vouched.length || facts.length) await printAgain();
    if (n === null && JSON.stringify(old.map(({ text }) => text)) !== JSON.stringify(lines.map(({ text }) => text))) {
      const still = lines.flatMap(({ text }) => right(text) ?? []).filter(({ path }) => !vouched.some((line) => line.path === path));
      const unsent = (await readApplications()).filter(({ stage, has_cv }) => has_cv && (stage === "ready" || stage === "looked")).length;
      return { version: saved, fill: built.fill, stays: { still: still.map(({ start, was, now }) => ({ was: start + was, text: start + now })), old: wrong, unsent } };
    }
    if (n !== null) {
      const { loadKit, saveKit } = await kits();
      const kit = loadKit(n, callbackRoot());
      if (kit) (await habits()).keepEdit({ key: `${kit.n}:cv`, what: "the lines of a CV", company: kit.company, before: linesOf(stored.cv), after: linesOf(cv) }, callbackRoot());
      const { says, markAgain } = await agent<UntrueModule>("untrue");
      // The review was of the old page, and a line they took out themselves needs no answer.
      if (kit?.cv) saveKit(n, { cv: { ...kit.cv, fill: built.fill, polish: built.polish, left_out: withLinks(kit.cv.left_out, built.links_out), review: undefined, new_wording: kit.cv.new_wording?.filter((line) => says(cv, line)) } }, callbackRoot());
      if (kit?.cv) markAgain(n, callbackRoot());
    }
    return { version: saved, fill: built.fill };
  } finally {
    draft.clear();
  }
}
