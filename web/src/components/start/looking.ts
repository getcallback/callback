import { moneyIn } from "../../lib/money.mjs";
import type { Look, Question, Stopped, View } from "./types";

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

/** The questions I really ask. One I know the answer to is on the last page, unless they have it open. */
export const asked = <Q extends Pick<Question, "id" | "known">>(questions: Q[], open: string) => questions.filter((q) => !q.known || q.id === open);

/** "3 of 7", or null for one that asks more about the answer before it. So the first number goes up by one each time. */
export function count(questions: Pick<Question, "id" | "known" | "follows">[], open: string): string | null {
  const own = asked(questions, open).filter((q) => !q.follows);
  const at = own.findIndex((q) => q.id === open);
  return at < 0 ? null : `${at + 1} of ${own.length}`;
}

/** The same for all of the first meeting that is theirs to do: how I introduce them, each question, and whether all of it is right. After the last number there is nothing more to answer. */
export function place(questions: Pick<Question, "id" | "known">[], open: string): string {
  const steps = ["introduction", ...asked(questions, open).map(({ id }) => id), "plan"];
  return `${steps.indexOf(open) + 1} of ${steps.length}`;
}

/** What to say to pay where I asked for a day, or "". */
export const notADay = (said: string): string => (moneyIn(said).some(({ sign, unit }) => sign || unit) ? "That reads like pay. Write when you can start, such as “in 2 months” or “June 2027”." : "");

/** The ways to give me a CV. */
export type Way = "file" | "paste" | "tell";
const WAYS = ["file", "paste", "tell"];
export const isWay = (step: string): step is Way => WAYS.includes(step);
/** Where the meeting is by itself: a way to give the CV, the next question, or the page of the moment. */
export const here = (view: View): string => (!("questions" in view) ? "file" : view.moment === "talk" ? view.questions.find((q) => !q.answered)!.id : view.moment);
/** The step they see: the one they went to, for as long as the meeting has it. What they fill in on the last page can lead to one more question, and that waits until they are done there. */
export function stepAt(view: View, at: string): string {
  if (!("questions" in view)) return isWay(at) ? at : here(view);
  const open = view.moment === "talk" || view.moment === "plan";
  return (view.moment !== "job" && isWay(at)) || (open && (at === "introduction" || at === "plan" || view.questions.some((q) => q.id === at))) ? at : here(view);
}
