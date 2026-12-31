import "server-only";
import fs from "node:fs";
import path from "node:path";
import { readDesk } from "@/app/api/companies/load";
import { agent, engine, readJobs, theirFiles, work } from "@/lib/agent/server";
import type { CompanyRecord } from "@/components/companies/company-row";
import type { AgentJob, Evaluation, Person } from "@/lib/agent/types";
import { asMeant } from "@/lib/as-meant.mjs";
import { callbackRoot } from "@/lib/callback";
import { getProfilePath } from "@/lib/core/profile-path.mjs";
import { loadYaml } from "@/lib/core/yaml-document.mjs";
import { atomicWriteWithBackup, resolveUserFileWriteTarget } from "@/lib/core/safe-write";
import { howToMend, loadPortalsDocument, portalsConfigPath, PortalsConfigError } from "@/lib/portals-config.mjs";
import type { NewStory } from "@/lib/interviews/types";
import { typeset } from "@/lib/typeset.mjs";
import { UNREADABLE, unreadable } from "./history.mjs";
import { changeNote, readNotes, setField } from "./notes.mjs";
import { addBoard, changeSearch, readSearch, switchEntry } from "./search.mjs";
import type { Circle, Copy, DetailKey, FormChanged, Found, Friend, Gaps, Known, LearningPlan, Listing, Network, NoteKey, Notes, Old, Outcomes, Proposal, Search, Searched, SearchWas, Sponsor, TalkView, Visa, VisaAnswer } from "./types";

type GrowModule = {
  readGaps(root: string, most: undefined, jobs: AgentJob[]): Gaps; stillMissing(missing: string[], root: string): string[]; tooManyYears(post: string, missing: string[], root: string): { says: string[]; missing: string[] }; skillNamed(line: string): string | null; loadPlan(root: string): LearningPlan | null; whatWorked(root: string): Promise<Outcomes | null>;
  placeEntry(cv: string, entry: { section: string; role: string | null; title: string; entry: string; instead?: string | null }): string | null;
  onPage(page: object, was: string, now: string): object;
  afterEdit(page: object, was: string, now: string): { page: object; still: string[] };
  proposeEntries(input: { given: string; from: string; did?: string }, root: string): Promise<Omit<Proposal, "stories"> & { stories?: NewStory[] }>;
  suggestTitles(searched: string[]): Promise<{ title: string; why: string }[]>;
  findMissing(github: string | undefined, root: string): Promise<Omit<Proposal, "stories">>;
  importCv(source: string): Promise<{ markdown: string; check: string[] }>;
  approveFirstCv(root: string): Promise<void>;
};
export const grow = () => agent<GrowModule>("grow");

type TalkModule = {
  viewTalk(root: string): TalkView; startTalk(root: string, options?: { again?: boolean }): void;
  answerTalk(id: string, answer: { words?: string }, root: string): Promise<void>;
  askInTalk(questions: { ask: string; line: string | null; kind: "changed" }[], root: string, options: { next: boolean }): void;
  startLines(root: string): void; finishTalk(root: string): void; settleLines(root: string): void;
};
export const talk = () => agent<TalkModule>("talk");

type FindModule = {
  onGithub(root: string): Promise<(Listing & { login: string }) | null>; inFolder(given: string, root: string): Promise<Listing>; usualFolders(): string[];
  withLinks(typed: string, root: string): Promise<{ words: string; shut: string[] }>;
  startFinding(picks: string[], root: string): void; findAgain(root: string): void; viewFound(root: string): Omit<Found, "cvs">;
};
export const finder = () => agent<FindModule>("find-work");
/** What waits for their yes under Your work. */
export const waiting = () => agent<{
  loadFound(root: string): { entries: { entry: string }[]; stories: NewStory[] }; addFound(more: { entries?: object[]; stories?: NewStory[] }, root: string): void;
  settleFound(settled: { entries?: string[]; stories?: string[]; left?: boolean }, root: string): void;
}>("found");
export const moreOnCvs = () => agent<{ noteAdded(lines: string[], root: string): void; cvsToUpdate(root: string): Found["cvs"]; updateCvs(numbers: string[], root: string): string[]; stillOld(before: string, after: string, root: string): Old[]; markThese(old: Pick<Old, "n" | "line" | "now">[], root: string): void; writeMarked(root: string, only: string[]): void }>("more-on-cvs");
export async function readFound(): Promise<Found> {
  const [{ viewFound }, { cvsToUpdate }] = await Promise.all([finder(), moreOnCvs()]);
  return { ...viewFound(callbackRoot()), cvs: cvsToUpdate(callbackRoot()) };
}
/** Where the talk about their work is, as the screens show it. What they said and the lines stay as they are: both are sent back. */
export async function readTalk(): Promise<TalkView> {
  const { viewTalk } = await talk();
  const view = viewTalk(callbackRoot());
  return { ...view, questions: view.questions.map((q) => ({ ...q, ask: typeset(q.ask), quote: typeset(q.quote) })) };
}

type NetworkModule = {
  knownAt(company: CompanyRecord, root: string): Known[];
  othersAt(company: CompanyRecord, root: string): Person[];
  whereTheyKnowSomeone(companies: CompanyRecord[], root: string): Omit<Network, "more"> | null;
  saveConnections(csv: string, root: string): number;
  forgetConnections(root: string): void;
  oneOf(names: string[]): (name: string) => boolean;
};
export const network = () => agent<NetworkModule>("network");
export const asks = () => agent<{ markSent(who: { company: string; name: string }, root: string): Promise<string> }>("ask");

type CircleModule = {
  circle(root: string): Omit<Circle, "at" | "people"> & { people: Omit<Friend, "job">[] };
  savePerson(person: Record<"was" | "name" | "how" | "company", string>, root: string): unknown;
  removePerson(name: string, root: string): unknown;
  markNoteSent(name: string, root: string): void;
  leaveNote(name: string, root: string): void;
};
export const friends = () => agent<CircleModule>("circle");

/** The people who have seen their work, with the note to each. */
export async function readCircle(): Promise<Circle> {
  const at = new Date().toISOString();
  const [{ circle }, { oneOf }, jobs] = await Promise.all([friends(), network(), readJobs()]);
  const hires = oneOf(jobs.filter((job) => job.view === "best").map((job) => job.company));
  const { first, people } = circle(callbackRoot());
  return { at, first, people: people.map((person) => ({ ...person, job: Boolean(person.company) && !person.colleague && hires(person.company) })) };
}

/** Null when they have not added their connections, which is optional. Only companies with a good open job, or one they applied to, best first. */
export async function readNetwork(): Promise<Network | null> {
  const [{ whereTheyKnowSomeone }, { knownCompanies }, { companies, jobs }] = await Promise.all([network(), agent<{ knownCompanies(root: string): Promise<unknown[]> }>("watching"), readDesk()]);
  const best = new Map<string, number>();
  for (const job of jobs) if (["best", "stretch", "applied"].includes(job.view)) best.set(job.id, job.score ?? 0);
  const bestOf = (company: { jobs: string[] }) => Math.max(...company.jobs.map((id) => best.get(id) ?? -1));
  const known = whereTheyKnowSomeone(companies.filter((company) => !company.avoid && bestOf(company) >= 0).sort((a, b) => bestOf(b) - bestOf(a)), callbackRoot());
  return known && { ...known, more: (await knownCompanies(callbackRoot())).length };
}

export const inRoot = (file: string) => path.join(/* turbopackIgnore: true */ callbackRoot(), file);

/** The text of a file of the user's, or null when they do not have it yet. */
export function readOwn(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

export const saveOwn = (file: string, text: string) => atomicWriteWithBackup(resolveUserFileWriteTarget(file), text);

const FILES = { notes: "modes/_profile.md", brief: "modes/_brief.md" };

/** Null until the first run has written a profile. */
export function readUser(): Notes | null {
  const profile = readOwn(getProfilePath(callbackRoot()));
  return profile === null ? null : (readNotes(profile, readOwn(inRoot(FILES.notes)) ?? "") as Notes);
}

/** An interview came before the rest of the first meeting, so its pages open though I know no more of them than their CV (`openDoor` in agent/first-meeting.mjs). */
export const preparesFirst = () => readOwn(inRoot(path.join("data", "door", FILES.notes))) !== null;

/** The same with what they earn now, which they may have told me on a form. */
export async function readPerson(): Promise<Notes | null> {
  const notes = readUser();
  return notes && { ...notes, current: (await agent<{ earnsNow(root: string): string | null }>("person")).earnsNow(callbackRoot()) ?? "" };
}

/** What they are paid in, for a figure they type without a currency. */
export const payCurrency = () => ((loadYaml(readOwn(getProfilePath(callbackRoot())) ?? "") ?? {}) as { compensation?: { currency?: string } }).compensation?.currency || null;

/** What I put on a form from their profile says what the profile says now, until that form goes out. `before`: the text of the profile before the change. */
const formsFollow = async (before: string) => (await theirFiles()).formsFollow(before, callbackRoot());

export async function saveNote(key: NoteKey, value: string | number | string[]) {
  const profileFile = getProfilePath(callbackRoot());
  const before = { profile: readOwn(profileFile) ?? "", notes: readOwn(inRoot(FILES.notes)) ?? "", brief: readOwn(inRoot(FILES.brief)) ?? "" };
  const { files } = changeNote(before, key, value);
  if (files.profile !== before.profile) saveOwn(profileFile, files.profile);
  if (files.notes !== before.notes) saveOwn(inRoot(FILES.notes), files.notes);
  if (files.brief !== before.brief) saveOwn(inRoot(FILES.brief), files.brief);
  const forms = files.profile !== before.profile ? await formsFollow(before.profile) : [];
  return { notes: (await readPerson())!, forms };
}

type ContactModule = { inHistory(cv: string, field: string, value: string): string; onCv(cv: object, field: string, value: string): object; countOutdated(root: string): number; mayLeave(n: string, root: string): Promise<boolean>; whyKept(n: string, root: string): Promise<string | null> };
const contact = () => agent<ContactModule>("contact");
/** The last look before a CV leaves: its PDF is printed again when it shows an older detail. False when it still says something that is not true. */
export const mayLeave = async (n: string) => /^\d{1,6}$/.test(n) && (await contact()).mayLeave(n, callbackRoot());
/** The same, for a page that says why not. */
export const whyKept = async (n: string) => (await contact()).whyKept(n, callbackRoot());

/** Their history and the CV they approved (null: that one stays as it is), and with them every CV that has not gone out. Says how many are printed again. */
export async function saveHistory(history: string | null, approved: object | null) {
  if (history !== null && unreadable(history)) throw new Error(UNREADABLE);
  if (history !== null) saveOwn(inRoot("cv.md"), history);
  if (approved) saveOwn(inRoot("data/cv-approved.json"), JSON.stringify(approved, null, 1));
  return printAgain();
}

/** Their history, for the page that shows it. `unread`: it is there and I cannot read it, or not every letter of it, so nothing here may write to it. */
export function readWork(): { cv: string | null; unread: boolean } {
  try {
    const cv = readOwn(inRoot("cv.md"));
    return { cv, unread: cv !== null && unreadable(cv) };
  } catch (err) {
    console.error("cv.md:", err);
    return { cv: null, unread: true };
  }
}

/** Their history with something changed in it. The CV they approved follows, and `still` is what it says that their history does not say any more. So do the CVs that have not gone out: `cvs` are printed again, and `old` is what still says it the old way. Null when `edit` finds nothing to change. `keep`: the approved CV is saved by whoever asks. */
export async function editHistory(edit: (cv: string) => string | null, keep = false) {
  // Loaded first: two changes at once would both read the same history while they wait for this.
  const [{ afterEdit }, { stillOld }] = await Promise.all([grow(), moreOnCvs()]);
  const cv = readOwn(inRoot("cv.md")) ?? "";
  const next = edit(cv);
  if (next === null) return null;
  const approved = readOwn(inRoot("data/cv-approved.json"));
  const { page, still } = approved === null ? { page: null, still: [] } : afterEdit(JSON.parse(approved), cv, next);
  const old = stillOld(cv, next, callbackRoot());
  return { still, old, cvs: await saveHistory(next, page && !keep && JSON.stringify(page) !== JSON.stringify(JSON.parse(approved!)) ? page : null) };
}

/** Their country follows the place they live in now, when that names one. When it does not, the country stays, and they see which one I have. */
async function saveCountry(place: string): Promise<{ is: string; moved: boolean; forms?: FormChanged[] } | null> {
  const { countryNamed, movedTo, sameCountry } = await sponsor();
  const before = profileText();
  const profile = asMeant(loadYaml(before)) as { location?: Location };
  const [named, had] = [countryNamed(place), String(profile.location?.country ?? "").trim()];
  if (!named) return { is: had, moved: false };
  if (sameCountry(named, had)) return null;
  saveOwn(getProfilePath(callbackRoot()), movedTo(profile, named).reduce((text, [section, name, value]) => setField(text, section, name, value), before));
  return { is: named, moved: true, forms: await formsFollow(before) };
}

/** Change how employers reach the user, everywhere it is written. `cvs` is how many of theirs are being printed again. `country`: what the place they live in did to their country, when it is not the one it was for sure. */
export async function saveDetail(key: DetailKey, value: string) {
  const saved = await saveNote(key, value);
  const lives = key === "location" ? await saveCountry(value) : null;
  const { inHistory, onCv } = await contact();
  const [history, approved] = [readOwn(inRoot("cv.md")), readOwn(inRoot("data/cv-approved.json"))];
  // One form can follow both the place and its country.
  const forms = [...new Map([...saved.forms, ...(lives?.forms ?? [])].map((form) => [form.company, form])).values()];
  return { ...saved, forms, country: lives && { is: lives.is, moved: lives.moved }, cvs: await saveHistory(history === null || unreadable(history) ? null : inHistory(history, key, value), approved === null ? null : onCv(JSON.parse(approved), key, value)) };
}

/** Every CV that has not gone out and shows an older detail of theirs. Says how many. */
export async function printAgain() {
  const cvs = (await contact()).countOutdated(callbackRoot());
  if (cvs) {
    const { addWork, startWorker } = await work();
    addWork({ kind: "contact", subject: "cvs" }, callbackRoot());
    startWorker(callbackRoot());
  }
  return cvs;
}

type Location = Record<string, string | boolean | string[]>;
type SponsorModule = {
  countryNamed(place: string): string | null;
  countryTyped(said: string): string | null;
  movedTo(profile: { location?: Location }, country: string): [section: string, name: string, value: string | boolean | string[] | null][];
  sameCountry(a: string, b: string): boolean;
  visaAnswers(location?: Location): VisaAnswer[];
  answerVisa(location: Location | undefined, country: string, right: string): Location;
  permitEnds(location?: Location): string | null;
  visaFor(jobs: AgentJob[], location?: Location): Omit<Visa, "answer"> | null;
  legalNames(company: string, reads: AgentJob["read"][], root: string): string[];
  checkSponsor(company: string, country: string, names: string[], root: string): Promise<Sponsor>;
  workAuth(where: Evaluation["where"], location?: Location): NonNullable<Evaluation["work_auth"]>;
  permitWords(where: { countries?: string[]; permission?: string | null } | undefined, location?: Location): { line: string | null; note: string | null };
  ownPermit(line: string): string | null;
  sponsorOf(job: AgentJob, location: Location | undefined, root: string): Promise<Sponsor>;
};
export const sponsor = () => agent<SponsorModule>("sponsor");

type BackupModule = { shortPath(file: string): string; weeklyFolder(): string; weeklyCopies(root: string): { made: { at: string }[]; failed: { at: string; why: string } | null }; lastCopy(root: string): string | null; copies(): Copy[]; nextFolder(): string; compareCopy(folder: string): { missing: string[]; changed: string[] } };
export const backup = () => agent<BackupModule>("backup");

const profileText = () => readOwn(getProfilePath(callbackRoot())) ?? "";
export const readLocation = () => (asMeant(loadYaml(profileText())) as { location?: Location }).location;
/** What they told me about work permits, and the country they live in when they told me nothing about it. */
export async function readVisas(): Promise<VisaAnswer[]> {
  const { visaAnswers, permitEnds } = await sponsor();
  const said = visaAnswers(readLocation());
  const home = String(readLocation()?.country ?? "").trim();
  const [lives] = visaAnswers({ authorized_in: home ? [home] : [] });
  const all = !lives || said.some(({ where }) => where === lives.where) ? said : [{ ...lives, can: false }, ...said];
  return all.map((row) => (row.where === lives?.where ? { ...row, home: true, guessed: readLocation()?.permit_guessed === true, ends: permitEnds(readLocation()) ?? "" } : row));
}

export async function saveVisa(country: string, right: string) {
  return savePlace((await sponsor()).answerVisa(readLocation(), country, right));
}
/** The last day of their permit where they live, or "" when it has none. */
export const savePermitEnd = (day: string) => savePlace({ permit_ends: day });
async function savePlace(changed: Location) {
  const before = profileText();
  saveOwn(getProfilePath(callbackRoot()), Object.entries(changed).reduce((text, [name, value]) => setField(text, "location", name, value), before));
  const forms = await formsFollow(before);
  await printAgain();
  return { visas: await readVisas(), forms };
}

/** Make the places in their profile, which the posts are read by, follow what they say now. Gives them as they were, and with those in `back` they come back. */
export async function savePicked(before: string, after: string, back?: SearchWas): Promise<SearchWas> {
  const { placesPicked } = await agent<WishesModule>("wishes");
  const { city, work_in, taken_out } = readLocation() ?? {};
  await savePlace(back?.city ? { city: back.city[0] ?? "", work_in: back.work_in ?? [], taken_out: back.taken_out ?? [] } : placesPicked(before, after, callbackRoot()));
  return { city: [city ?? ""].flat().map(String), work_in: [work_in ?? []].flat().map(String), taken_out: [taken_out ?? []].flat().map(String) };
}

export async function readGrowth() {
  const { readGaps, loadPlan, whatWorked } = await grow();
  const [outcomes, jobs] = await Promise.all([whatWorked(callbackRoot()), readJobs()]);
  return { gaps: readGaps(callbackRoot(), undefined, jobs), plan: loadPlan(callbackRoot()), outcomes };
}

type Entry = Record<string, unknown> & { name: string };
type Portals = { tracked_companies?: Entry[]; job_boards?: Entry[] };
const sources = () => agent<{ everyPlace(doc: Portals): Portals; placesIRead(doc: Portals): Promise<Portals & Pick<Search, "closed">> }>("sources");

const portals = () => portalsConfigPath(callbackRoot());

/** What the search uses. Null when there is no portals.yml, an error sentence when it cannot be read. */
export async function readPortals(): Promise<Search | null | { error: string }> {
  if (!fs.existsSync(portals())) return null;
  try {
    const { placesIRead } = await sources();
    const places = await placesIRead(asMeant(loadPortalsDocument(portals()).doc));
    return { ...readSearch(places), closed: places.closed } as Search;
  } catch (err) {
    if (err instanceof PortalsConfigError) return { error: howToMend(err) };
    throw err;
  }
}

type Lock = { withPipelineLock<T>(file: string, work: () => T, options: { timeoutMs: number; retryMs: number }): Promise<T> };

/** Change portals.yml under the lock the scanner uses. False when `edit` finds nothing to change it in. */
async function changePortals(edit: (source: string, doc: Portals) => string | null): Promise<boolean> {
  const { withPipelineLock } = await engine<Lock>("pipeline-lock");
  return withPipelineLock(portals(), () => {
    const { source, doc } = loadPortalsDocument(portals()) as { source: string; doc: Portals };
    const text = edit(source, doc);
    if (text === null) return false;
    if (text !== source) saveOwn(portals(), text);
    return true;
  }, { timeoutMs: 5_000, retryMs: 50 });
}

/** What to say when a search held portals.yml for too long, or null for any other error. */
export const listBusy = (err: unknown) => ((err as Error).name === "LockTimeoutError" ? "A search is using this list right now. Try again in a minute." : null);

/** False when there is nothing by that name. */
export async function savePortals(change: { titles?: string[]; places?: string[] } | { list: "tracked_companies" | "job_boards"; name: string; on: boolean }): Promise<boolean> {
  const { everyPlace } = await sources();
  return changePortals((source, doc) => {
    // A feed I read by default is not in their file until they switch it off.
    const flip = (list: "tracked_companies" | "job_boards", name: string, on: boolean) => {
      const feed = list === "job_boards" && everyPlace(doc).job_boards?.find((board) => board.name === name);
      return switchEntry(source, list, name, on) ?? (feed ? addBoard(source, { name, enabled: on }) : null);
    };
    return "list" in change ? flip(change.list, change.name, change.on) : changeSearch(source, change);
  });
}

type WishesModule = { followRoles(source: string, before: string[], after: string[], location?: Location): string; followPlaces(source: string, before: string, after: string, home?: string): string; placesPicked(before: string, after: string, root: string): { city: string; work_in: string[]; taken_out?: string[] } };

/** Make the search follow the titles or the places they want now, before that is saved. Null when there is no search I can read. With `back`, the lists come back as they were. */
export async function followWish(now: Notes, change: { roles: string[] } | { places: string }, back?: SearchWas): Promise<Searched | null> {
  const search = await readPortals();
  if (!search || "error" in search) return null;
  const { followRoles, followPlaces } = await agent<WishesModule>("wishes");
  const was: SearchWas = {};
  await changePortals((source) => {
    const doc = loadYaml(source) as { title_filter?: { negative?: string[] } };
    Object.assign(was, "roles" in change ? { titles: readSearch(doc).titles, block: doc.title_filter?.negative ?? [] } : { places: readSearch(doc).places });
    return back ? changeSearch(source, back, { byHand: false }) : "roles" in change ? followRoles(source, now.roles, change.roles, readLocation()) : followPlaces(source, now.places, change.places, readLocation()?.country as string | undefined);
  });
  const next = (await readPortals()) as Search;
  const [before, looks] = "roles" in change ? [was.titles!, next.titles] : [was.places!, next.places];
  return { looks, stopped: before.filter((entry) => !looks.includes(entry)), was };
}
