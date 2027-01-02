"use client";

import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Press } from "@/components/ui/press";
import { cn } from "@/lib/cn";
import { useCommand } from "@/lib/use-command";
import { useDraft } from "@/lib/use-draft";
import { aboutGoal, leavesPayToMe, LOWEST_WHY, lowestPicks, namesPay, noFigure, payIn } from "@/lib/you/asked-pay.mjs";
import type { Act } from "./first-meeting";
import { notADay } from "./looking";
import { Foot, InView, once } from "./room";
import type { Question } from "./types";

/** `from`: when the answer they began from was given. */
export type Answer = { picked: string[]; said: string; /** The last day of their permit. */ ends?: string; skipped?: boolean; from?: string | null; /** Their answer to the second question on the page. */ lowest?: { picked: string[]; said: string; asked: string; from?: string | null } };

const picksIn = (draft: string): string[] | null => { try { const all: unknown = JSON.parse(draft); return Array.isArray(all) ? all.map(String) : null; } catch { return null; } };
export const hasDay = (q: Question, picked?: string) => Boolean(q.day && picked && picked !== "free");
/** The last day of a permit. Half a day reads as an empty box, and that would mean that it has no end, so `half` says it. */
export const LastDay = ({ q, box, value, half, onDay }: { q: Question; box: React.Ref<HTMLInputElement>; value: string; half: boolean; onDay: (day: string) => void }) => (
  <Field label="When does your current permit end?" hint={q.day!.hint} error={half ? "I need the whole day: day, month and year." : undefined} className="max-w-field"><Input ref={box} type="date" max="9999-12-31" value={value} onChange={(event) => onDay(event.target.value)} /></Field>
);

/** An answer that is one tap away. A box in front means more than one can be picked. */
export function Choice({ on, many, className, children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { on: boolean; many?: boolean }) {
  return (
    <Press type="button" aria-pressed={on} onClickCapture={once} className={cn("press inline-flex min-h-11 max-w-full items-center gap-3 rounded-xl px-4 py-2 text-left font-medium not-aria-disabled:active:translate-y-px aria-disabled:opacity-60", on ? "bg-wash text-link shadow-[inset_0_0_0_1.5px_var(--accent)]" : "bg-key shadow-key hover:bg-key-hover not-aria-disabled:active:shadow-down", className)} {...props}>
      {many && <span aria-hidden className={cn("grid size-5 shrink-0 place-items-center rounded-sm", on ? "bg-action text-action-ink" : "shadow-[inset_0_0_0_1.5px_var(--edge)]")}>{on && <Check strokeWidth={3} className="size-3" />}</span>}
      <span className="min-w-0 text-pretty">{children}</span>
    </Press>
  );
}

/** Many words of one or two syllables, such as the tools they use: a phone shows them side by side, so nobody scrolls through one long column. */
const areShort = (options: { name: string }[]) => options.length > 5 && options.every(({ name }) => name.length <= 24 && !/\S{12}/.test(name));

/** A box two lines high until it has more in it. Enter sends, because most answers here are one line. While that saves it is `readOnly` and not off, so the cursor is still in it when it did not save. */
export const Line = ({ onSend, ...props }: Omit<React.ComponentProps<typeof Textarea>, "onKeyDown" | "className"> & { onSend: () => void }) => (
  <Textarea {...props} onKeyDown={(event) => { if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return; event.preventDefault(); onSend(); }} className="field-sizing-content max-h-64 min-h-14 resize-none pr-12" />
);

/** When a tap last went on by itself. Many press "Next" right after it: that press is for the page they have just answered, and would skip the one after it unseen. */
let tappedAt = 0;
export const isEcho = () => Date.now() - tappedAt < 1_000;

/** The ways to answer one question: tap, type or speak. `alone`: it is all there is on the page, so its buttons stand at the foot. `notes`: what I have to say about the answers, above those. `lowest`: asked under the pay as soon as there is one, so both figures take one page. */
export function Ask({ q, lowest, busy, button, alone, notes, onAnswer, onSkip, children }: { q: Question; lowest?: Question; busy: boolean; button: string; alone?: boolean; notes?: React.ReactNode; onAnswer: (answer: Answer) => ReturnType<Act>; /** The way past it, when there is one. */ onSkip?: () => void; children?: React.ReactNode }) {
  // Kept in this browser like their words. On the last page Cancel puts it back, so there it is not.
  const [taps, setTaps] = useDraft(`first-${q.id}-taps`);
  const [here, setHere] = useState<string[] | null>(null);
  const tapped = alone ? picksIn(taps) : here;
  const setPicked = (next: string[] | null) => (alone ? setTaps(next ? JSON.stringify(next) : "") : setHere(next));
  const picked = tapped ?? (q.answered ? q.picked : q.suggested);
  // Kept in this browser until it is saved, so a reload in the middle of a sentence loses nothing.
  const [said, setSaid] = useDraft(`first-${q.id}`, undefined, q.said);
  const [ends, setEnds] = useState(q.day?.value ?? "");
  const dayBox = useRef<HTMLInputElement>(null);
  const [half, setHalf] = useState(false);
  const [from, setFrom] = useState<string | null | undefined>(q.at);
  // I understood it from an earlier answer while this one was open. What they have started here stays.
  const [answered, setAnswered] = useState(q.answered);
  if (q.answered !== answered) {
    setAnswered(q.answered);
    if (!said.trim() && !tapped) setFrom(q.at);
  }
  // What I understood while they type does not move the box under their hands.
  const [options, setOptions] = useState(q.options);
  if (options !== q.options && !said.trim()) setOptions(q.options);
  const [leastTaps, setLeastTaps] = useDraft("first-lowest-taps");
  const least = picksIn(leastTaps) ?? lowest?.picked ?? [];
  const setLeast = (next: string[]) => setLeastTaps(JSON.stringify(next));
  const [leastFrom, setLeastFrom] = useState<string | null | undefined>(lowest?.at);
  const [leastSaid, setLeastSaid] = useDraft("first-lowest", undefined, lowest?.said);
  const leastBox = useRef<HTMLTextAreaElement>(null);
  /** The pay as they typed it, once they rest: "4" on the way to "45 LPA" is no pay to remark on. */
  const [heard, setHeard] = useState(said);
  useEffect(() => { const timer = setTimeout(() => setHeard(said), 500); return () => clearTimeout(timer); }, [said]);
  /** One figure is the answer: a tap takes the place of what they typed, and typing the place of a tap. */
  const isPay = q.id === "pay" || q.id === "lowest";
  const goal = picked[0] ?? heard;
  // Once something is in it, it stays, also while they change the pay above it.
  const under = lowest && (namesPay(picked, said) || lowest.answered || least.length || leastSaid.trim()) ? lowestPicks(payIn(goal, q.base ?? ""), least[0]) : null;
  const leastPicked = least.filter((value) => under?.some((option) => option.value === value)); // one of another pay is no answer to this one
  const remark = lowest ? aboutGoal(goal, q.guessed ?? [], q.base ?? "") : "";
  const [empty, setEmpty] = useState(false);
  /** They gave a pay where I asked for a day. */
  const [mixed, setMixed] = useState("");
  // Nothing ticked is an answer to what I should never bring.
  const given = picked.length > 0 || said.trim() !== "" || Boolean(q.optional);
  /** They wrote something else than a figure, and going on would lose that without a word. */
  const [vague, setVague] = useState(false);
  const send = async (answer: Answer) => {
    const saved = await onAnswer({ ...answer, from });
    if (saved) { setSaid(q.said); setPicked(null); }
    if (saved && lowest) { setLeastSaid(lowest.said); setLeastTaps(""); }
    if (saved === undefined) { setFrom(undefined); setLeastFrom(undefined); } // they have seen the other answer now, so the next press is meant
  };
  const give = (tapped = leastPicked, typed = leastSaid) => {
    if (busy) return;
    const cut = hasDay(q, picked[0]) && Boolean(dayBox.current?.validity.badInput);
    setHalf(cut);
    const pay = q.id === "start" ? notADay(said) : "";
    setMixed(pay);
    const loose = isPay && !picked.length && noFigure(said) && !(q.id === "pay" && leavesPayToMe(said));
    setVague(loose);
    if (cut || pay || loose) return;
    if (given) void send({ picked, said, ...(hasDay(q, picked[0]) && { ends }), ...(lowest && { lowest: { picked: tapped, said: typed, asked: lowest.ask, from: leastFrom } }) });
    else setEmpty(true);
  };
  const tap = (value: string) => {
    // One answer is enough here, so the tap gives it. Unless they typed something too, or a day or a second question goes with it: then they are still at it.
    if (isPay) setSaid("");
    if (q.many || lowest || (said.trim() && !isPay) || hasDay(q, value)) setPicked(picked.includes(value) ? picked.filter((entry) => entry !== value) : q.many ? [...picked, value].slice(-(q.most ?? Infinity)) : [value]);
    else { tappedAt = Date.now(); setPicked([value]); void send({ picked: [value], said: "" }); }
  };
  const tapLeast = (value: string) => {
    const on = !leastPicked.includes(value);
    setLeast(on ? [value] : []);
    setLeastSaid("");
    if (on && !said.trim() && !leastSaid.trim()) { tappedAt = Date.now(); give([value]); }
  };
  const press = () => { if (!isEcho()) give(); };
  const keys = useCommand(!busy && { id: "open", title: button, main: true, run: press });
  // With a pay above it, the second question is the one they skip. The pay stays.
  const skip = onSkip && (() => (under && namesPay(picked, said) ? give(leastPicked, lowest!.said) : onSkip()));
  const buttons = <><Button disabled={busy} aria-keyshortcuts={keys} onClick={press}>{button}</Button>{skip && <Button variant="ghost" disabled={busy} onClick={skip}>Skip</Button>}{children}</>;
  return (
    <div data-asks={q.id} className="contents">
      {options.length > 0 && (
        <div role="group" aria-label={q.ask} className={cn("mb-4 grid gap-2 @sentence:grid-cols-2", areShort(options) && "min-[22rem]:grid-cols-2")}>
          {options.map((option) => <Choice key={option.value} on={picked.includes(option.value)} many={q.many} disabled={busy} className="w-full" onClick={() => tap(option.value)}>{option.name}</Choice>)}
        </div>
      )}
      {/* A country alone on its page has said this under its question. */}
      {q.hint && !q.why?.includes(q.hint) && <p className="-mt-2 mb-4 text-sm text-quiet">{q.hint}</p>}
      {hasDay(q, picked[0]) && <div className="mb-6"><LastDay q={q} box={dayBox} value={ends} half={half} onDay={(day) => { setEnds(day); setHalf(false); }} /></div>}
      {q.box && <Line aria-label={options.length ? `${q.ask} In your own words` : q.ask} placeholder={q.box} value={said} readOnly={busy} aria-invalid={Boolean(mixed) || vague} onChange={(event) => { setSaid(event.target.value); setMixed(""); setVague(false); if (isPay && event.target.value.trim()) setPicked([]); }} onSend={() => { setHeard(said); if (under && said.trim() && !(isPay && noFigure(said)) && !leastSaid.trim() && !leastPicked.length) leastBox.current?.focus(); else give(); }} />}
      {mixed ? <InView className="mt-3"><p role="alert" className="text-sm font-medium text-problem">{mixed}</p></InView>
        : vague ? <InView className="mt-3"><p role="alert" className="text-sm font-medium text-problem">I need a figure here{options[0] ? `, such as ${options[0].name}` : ""}. {alone ? "Or skip it." : "Or leave it as it is."}</p></InView>
        : empty && !given && <InView className="mt-3"><p role="alert" className="text-sm font-medium text-problem">{!options.length ? "Write a few words first." : `Pick ${q.many ? "at least one" : "one"}${q.box ? ", or write your own" : ""}.`}</p></InView>}
      {remark && <p data-said className="mt-3 text-pretty text-sm text-quiet">{remark}</p>}
      <p role="status" className="sr-only">{lowest && under ? `One more question on this page: ${lowest.ask}` : ""}</p>
      {under && (
        <section data-asks="lowest" aria-labelledby="lowest" className="mt-10 animate-settle">
          <h2 id="lowest" className="text-lg font-semibold">{lowest!.ask}</h2>
          <p className="mb-4 mt-1 text-pretty text-sm text-quiet">{LOWEST_WHY}</p>
          {under.length > 0 && <div role="group" aria-labelledby="lowest" className="mb-4 grid gap-2 @sentence:grid-cols-2">{under.map((option) => <Choice key={option.value} on={leastPicked.includes(option.value)} disabled={busy} className="w-full" onClick={() => tapLeast(option.value)}>{option.name}</Choice>)}</div>}
          {least.length > 0 && !leastPicked.length && goal && <p data-said className="mb-4 text-pretty text-sm text-quiet">You gave {least[0]} before, which is more than this pay.</p>}
          <Line ref={leastBox} aria-label={under.length ? `${lowest!.ask} In your own words` : lowest!.ask} placeholder={under.length ? "Another number" : "The number"} value={leastSaid} readOnly={busy} onChange={(event) => { setLeastSaid(event.target.value); if (event.target.value.trim()) setLeast([]); }} onSend={() => give()} />
        </section>
      )}
      {notes}
      {alone ? <Foot>{buttons}</Foot> : <div className="mt-3 flex flex-wrap items-center gap-2">{buttons}</div>}
    </div>
  );
}
