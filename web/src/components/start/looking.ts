import { talkNow } from "../../lib/interviews/words.mjs";
import { moneyIn } from "../../lib/money.mjs";
import type { Door, Look, Question, Stopped, View } from "./types";

export const some = (n: number, one: string, more: string) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : more}`;

/** What stays of the work that stopped. Nothing, when the reason I stopped says it already. */
export const kept = (what: string, { message, final }: Stopped) => (/ is saved\b/.test(message) ? null : `${what} is saved${final ? "" : ", and I continue from there"}.`);

/** When nothing has moved for a while, that is said too, and it is all I can say. */
const waiting = ({ quiet }: Look) => {
  const [minutes, seconds] = [Math.floor(quiet / 60), Math.floor((quiet % 60) / 20) * 20];
  return quiet < 20 ? "" : `This one takes longer: ${[minutes && some(minutes, "minute", "minutes"), seconds && `${seconds} seconds`].filter(Boolean).join(" and ")} so far.`;
};

/** What I am on at this moment, in numbers and names from the search itself. Empty when there is nothing to add. */
export function doing(look: Look): string {
  const { stage, boards, now } = look;
  const at = now && `${now.title} at ${now.company}`;
  const words = stage === "search" ? boards && [boards.done > 0 && `I have checked ${boards.done.toLocaleString("en-IN")} of ${some(boards.all, "job board", "job boards")}${boards.seen ? `, with ${some(boards.seen, "job", "jobs")} of every kind on them` : ""}.`,
      boards.done === boards.all && "Now I am picking out the ones that fit by title and place.", boards.mb > 0 && boards.done < boards.all && `The biggest is a download, and ${boards.mb} MB of it is here.`].filter(Boolean).join(" ")
    : stage === "research" ? now && `I am reading what the web says about ${now.company}.`
    : at && `I am reading ${at} now.`;
  return [words, stage === "found" || stage === "ready" ? "" : waiting(look)].filter(Boolean).join(" ");
}

/** One calm line about the search that goes on while they talk, or null before it starts. They are answering me, so it holds no more than that. */
export function progress(look: Look): string | null {
  const { stage, found, read, good, stopped } = look;
  if (!stage) return null;
  if (stopped) return stopped.limit ? stopped.message : "My first search stopped early. I look again when you are done here.";
  const so_far = stage === "search" ? "I am going through employers’ own job boards."
    : !found ? "I found no job yet that fits by title and place. I look further when you are done here."
    : stage === "choose" ? `I found ${some(found, "job", "jobs")} that fit by title and place, and I am choosing which to read.`
    : !read ? `I found ${some(found, "job", "jobs")} that fit by title and place, and I am reading the best of them.`
    : `I have read ${some(read, "post", "posts")} so far${good ? `, and ${some(good, "looks", "look")} worth your time` : ""}.`;
  return `I have started looking. ${so_far}`;
}

type Asked = Pick<Question, "id"> & Partial<Pick<Question, "known" | "within" | "follows" | "page" | "answered">>;
/** The page a question is asked on: its own, or one with others. */
export const stepOf = (q: Asked) => q.page?.id ?? q.id;
/** The first question of each page. One I know the answer to is on the last page, unless they have it open, and the lowest pay stands on the page of the pay when I ask for that. */
export const asked = <Q extends Asked>(questions: Q[], open: string) => questions.filter((q) => (!q.known && !(q.within && questions.some(({ id, known }) => id === q.within && !known))) || stepOf(q) === open).filter((q, i, all) => all.findIndex((one) => stepOf(one) === stepOf(q)) === i);

/** "3 of 7", or null for one that asks more about the answer before it. So the first number goes up by one each time. */
export function count(questions: Asked[], open: string): string | null {
  const own = asked(questions, open).filter((q) => !q.follows);
  const at = own.findIndex((q) => q.id === open);
  return at < 0 ? null : `${at + 1} of ${own.length}`;
}

/** The pages that lie behind this one, the last of them where Back leads. For one that is still open that is every page they answered: what I read elsewhere can come late, and its page is the first on the list. */
export function behind(questions: Asked[], open: string): string[] {
  const pages = asked(questions, open).map(stepOf);
  const left = new Set(questions.filter((q) => !q.answered && !q.known).map(stepOf));
  const at = pages.includes(open) && !left.has(open) ? pages.indexOf(open) : Infinity;
  return pages.filter((page, i) => page !== open && !left.has(page) && i < at);
}

/** Which page of the first meeting this is, of how many: how I introduce them, each page of questions, and whether all of it is right. The first number goes up by one with each answer. Only the second one changes: what they ticked or said in passing takes pages away, and a question I did not see coming adds one. `waiting`: the pages that are not on the list yet. "" on the last page while one of them can still come. */
export function place(questions: Asked[], open: string, waiting: number): string {
  const [at, all] = [open === "introduction" ? 1 : behind(questions, open).length + 2, asked(questions, open).length + waiting + 2];
  return open === "plan" && at < all ? "" : `${at} of ${all}`;
}

/** What has arrived while they were at a question. One with something of theirs in it (`busy`) stays as they see it, so nothing takes away a box with words in it, or the focus. */
export function holdOpen(before: View, next: View, busy: string[]): View {
  if (!("questions" in before) || !("questions" in next) || next.moment === "job") return next;
  const questions = [...next.questions];
  before.questions.forEach((q, i) => {
    const at = questions.findIndex(({ id }) => id === q.id);
    if (!busy.includes(q.id) || (at >= 0 && questions[at].ask === q.ask && (q.known || !questions[at].known))) return;
    if (at >= 0) questions[at] = q;
    else questions.splice(questions.findLastIndex(({ id }) => before.questions.slice(0, i).some((one) => one.id === id)) + 1, 0, q);
  });
  return { ...next, questions };
}

/** What to say to pay where I asked for a day, or "". */
export const notADay = (said: string): string => (moneyIn(said).some(({ sign, unit }) => sign || unit) ? "That reads like pay. Write when you can start, such as “in 2 months” or “June 2027”." : "");

/** The ways to give me a CV. */
export type Way = "file" | "paste" | "tell";
const WAYS = ["file", "paste", "tell"];
export const isWay = (step: string): step is Way => WAYS.includes(step);
/** What they can come with in place of a CV: these are asked before it. */
export type DoorKind = "interview" | "job";
export const isDoor = (step: string): step is DoorKind => step === "interview" || step === "job";
/** Is their interview still to come, by its day and its hour? */
export const isAhead = ({ on, time }: Pick<Door, "on" | "time">, now = new Date()) => on !== null && on >= now.toLocaleDateString("en-CA") && talkNow({ day: on, starts: time && `${on}T${time}` }, now) !== "over";
/** They have an interview set up, and the rest of the meeting has not begun. */
const atDoor = (view: View) => "questions" in view && view.moment === "introduction" && view.door?.kind === "interview" && Boolean(view.door.n || view.door.problem);
/** Where the meeting is by itself: a way to give the CV, the next question, or the page of the moment. */
export const here = (view: View): string => (!("questions" in view) ? "file" : atDoor(view) ? "door" : view.moment === "talk" ? stepOf(view.questions.find((q) => !q.answered)!) : view.moment);
/** The step they see: the one they went to, for as long as the meeting has it. What they fill in on the last page can lead to one more question, and that waits until they are done there. */
export function stepAt(view: View, at: string): string {
  if (!("questions" in view)) return isWay(at) || isDoor(at) ? at : here(view);
  const open = view.moment === "talk" || view.moment === "plan";
  return (view.moment !== "job" && (isWay(at) || (isDoor(at) && !view.door?.n))) || (at === "introduction" && atDoor(view)) || (open && (at === "introduction" || at === "plan" || view.questions.some((q) => q.id === at || stepOf(q) === at))) ? at : here(view);
}
