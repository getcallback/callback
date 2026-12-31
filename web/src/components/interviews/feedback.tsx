"use client";

import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { Source } from "@/components/ui/source";
import { cn } from "@/lib/cn";
import { useDraft } from "@/lib/use-draft";
import { clock, gradeWords, lengthWords, noStop, scoreWords, testsWords } from "@/lib/interviews/words.mjs";
import type { CodeFeedback, Feedback, Problem, Reported, Turn } from "@/lib/interviews/types";
import { whenBack } from "@/lib/when-back.mjs";
import { CodeLines } from "./code-box";
import { FoldRow } from "./pane";
import { Tests } from "./run-code";
import { SwitchAccount } from "@/components/settings/claude";

export const Grade = ({ feedback }: { feedback: { score: number; works?: string } }) => <span className="whitespace-nowrap">{gradeWords(feedback)}</span>;

/** What the agent wrote, with anything between backticks set as code. */
export const Coded = ({ text }: { text: string }) => text.split("`").map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));

const CODE_VERDICTS = { yes: "Right in every case I followed.", no: "It breaks.", unfinished: "Not finished." } as const;
/** What the tests said, when it was run. Otherwise what I found by hand, and for words how good they were: a weak answer is called that first, so nobody has to read it out of the praise. */
function lead(turn: Turn, f: Feedback | CodeFeedback) {
  if (turn.ran) return testsWords(turn.ran);
  return "works" in f && f.works !== "no_code" && (f.works !== "yes" || f.traces.length > 0) ? CODE_VERDICTS[f.works] : `${scoreWords(f.score)}.`;
}
/** How good it was comes first. That code breaks is said right after what it did for them, and before anything to change. */
export const Verdict = ({ turn, feedback: f }: { turn: Turn; feedback: Feedback | CodeFeedback }) => {
  const [first, breaks] = [lead(turn, f), "works" in f && /^(?:no|unfinished)$/.test(f.works)];
  return <p className="text-lg leading-relaxed">{!breaks && <strong>{first} </strong>}<Coded text={f.verdict} />{breaks && <strong> {first}</strong>}</p>;
};

export const Words = ({ turn }: { turn: Turn }) => (
  <div className="space-y-4">
    {turn.answer && <p className="whitespace-pre-line break-words border-l-2 border-line pl-4">{turn.answer}</p>}
    {turn.code && <CodeLines label={`Your ${turn.code.language} code`} text={turn.code.text} from={1} mark={turn.feedback && "works" in turn.feedback ? turn.feedback.breaks_at : null} />}
  </div>
);

export const Length = ({ turn }: { turn: Turn }) => <>{turn.code ? turn.code.language : lengthWords(turn.answer)}{turn.seconds ? <>, said in {clock(turn.seconds)}</> : ""}</>;

const Said = ({ turn }: { turn: Turn }) => <div><Words turn={turn} /><p className="mt-1 pl-4 text-xs text-quiet"><Length turn={turn} /></p></div>;

/** Text the agent wrote, with the gaps only they can fill standing out. They type over a gap where it stands. */
export function WithGaps({ text }: { text: string }) {
  return text.split(/(\[[^\]]+\])/).map((part, i) => (i % 2 ? <Gap key={i} gap={part} name={`gap-${i}-${text}`} /> : part));
}

/** This computer keeps what they wrote there, under the sentence it is in. */
function Gap({ gap, name }: { gap: string; name: string }) {
  const [said, keep] = useDraft(name);
  const box = useRef<HTMLSpanElement>(null);
  // While they type, the words in it are the browser's.
  useEffect(() => { if (box.current && document.activeElement !== box.current) box.current.textContent = said || gap; }, [said, gap]);
  const over = () => { if (!said && box.current) getSelection()?.selectAllChildren(box.current); };
  return (
    <span
      ref={box} role="textbox" aria-label={gap.slice(1, -1)} tabIndex={0} contentEditable="plaintext-only" suppressContentEditableWarning
      onFocus={over} onClick={over}
      onInput={({ currentTarget: { textContent: words } }) => keep(words === gap ? "" : words?.trim() ?? "")}
      onKeyDown={(event) => { if (event.key === "Enter" || event.key === "Escape") { event.preventDefault(); event.currentTarget.blur(); } }}
      onBlur={({ currentTarget }) => { if (!currentTarget.textContent?.trim()) currentTarget.textContent = gap; }}
      className={cn("cursor-text rounded-paper px-1", said ? "bg-fill" : "bg-careful/12 font-medium text-careful")}
    >{gap}</span>
  );
}

export const FeedbackBody = ({ turn }: { turn: Turn }) => turn.feedback && ("works" in turn.feedback ? <CodeReading feedback={turn.feedback} turn={turn} /> : <SpokenReading feedback={turn.feedback} />);

/** Where a question comes from: what is said of interviews at this company, or a question that somebody was asked, and the page that says so. */
export function WhereFrom({ real: { question, company, source, url, built } }: { real: Reported }) {
  if (!source) return <p className="break-words text-sm text-quiet">I ask this because of what is said about interviews there: &ldquo;{noStop(question)}&rdquo;. <Source href={url} /></p>;
  const says = <a href={url} target="_blank" rel="noreferrer" className="link">{source}</a>;
  return (
    <p className="break-words text-sm text-quiet">
      {company ? <>{built ? "Built on one asked" : "Asked"} at {company}, says {says}</> : <>{built ? "Built on one from" : "From"} a list of questions for this round, by {says}</>}
      {built ? <>: &ldquo;{noStop(question)}&rdquo;.</> : "."}
    </p>
  );
}

const TRIES = ["First try", "Second try", "Third try"];
/** One question of a round, under its number: what was asked, once, then each try at it. How it went is how the last try went. `over`: no feedback is still to come. */
export function Question({ number, tries, over = false }: { number: number; tries: Turn[]; over?: boolean }) {
  const [{ question, shown, real }] = tries;
  const { feedback } = tries.at(-1)!;
  return (
    <li>
      <FoldRow title={<>{number}. <Coded text={question} /></>} side={feedback && <Grade feedback={feedback} />} className="max-w-reading space-y-6">
        {real && <WhereFrom real={real} />}
        {shown && <CodeLines label="On the screen" text={shown} />}
        {tries.map((turn, i) => (
          <div key={i} className={i ? "space-y-6 border-t border-line pt-6" : "space-y-6"}>
            {tries.length > 1 && <h3 className="text-lg font-semibold">{TRIES[i] ?? `Try ${i + 1}`}</h3>}
            <Said turn={turn} />
            {turn.feedback ? <><Verdict turn={turn} feedback={turn.feedback} /><FeedbackBody turn={turn} /></> : over && <p className="text-sm text-quiet">I could not finish reading this answer, so it has no feedback.</p>}
          </div>
        ))}
      </FoldRow>
    </li>
  );
}

const Part = ({ title, children }: { title: string; children: React.ReactNode }) => <section><h3 className="text-lg font-semibold">{title}</h3><div className="mt-3">{children}</div></section>;

/** Code: where it breaks and on what, the fix, then what to learn from it. */
function CodeReading({ feedback: f, turn: { code, ran, cannot } }: { feedback: CodeFeedback; turn: Turn }) {
  return (
    <div className="space-y-6 break-words">
      {f.breaks && (
        <Part title="Where it breaks">
          {f.breaks_at !== null && <div className="my-3"><CodeLines label={`Line ${f.breaks_at}`} text={code!.text.split("\n")[f.breaks_at - 1].trim()} from={f.breaks_at} mark={f.breaks_at} /></div>}
          <p><Coded text={f.breaks} /></p>
        </Part>
      )}
      {f.wrong && <Note inText kind="problem" title="This part is wrong."><Coded text={f.wrong} /></Note>}
      <Part title={f.breaks ? "Fix this first" : "What would help most"}><p><Coded text={f.fix} /></p></Part>
      {ran && <Part title="What I ran"><Tests ran={ran} /></Part>}
      {f.traces.length > 0 && (
        <Part title="What I followed">
          <ul role="list" className="rows">
            {f.traces.map((trace) => (
              <li key={trace.input}>
                <p className="whitespace-pre-wrap break-words code">{trace.input}</p>
                {trace.ok
                  ? <p className="mt-1 text-sm">Gives <code>{trace.gives}</code>, as it should.</p>
                  : <p className="mt-1 text-sm"><span className="font-semibold text-problem">Gives</span> <code>{trace.gives}</code>. It should give <code>{trace.should}</code>.</p>}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-quiet">{cannot ? `I tried to run it and could not: ${noStop(cannot)}. So I followed it by hand.` : "I followed your code by hand and did not run it."} I can miss something that way, so run it yourself to be sure.</p>
        </Part>
      )}
      <FoldRow title="What a strong answer adds" className="space-y-3">
        <p><Coded text={f.adds} /></p>
        {f.cost && <p><strong>What yours costs.</strong> <Coded text={f.cost} /></p>}
        <p><strong>To get better at this.</strong> <Coded text={f.practise} />{f.pattern && <> To look it up, search for: {noStop(f.pattern)}.</>}</p>
      </FoldRow>
      {f.solution && (
        <FoldRow title="See one way to write it">
          <CodeLines label="One way to write it" text={f.solution} from={1} />
          <p className="mt-2 text-sm text-quiet">{ran ? "It passes the same tests." : "I have not run this one."} You will learn more if you fix yours first.</p>
        </FoldRow>
      )}
    </div>
  );
}

/** After what the answer did for them: their own words that worked, then what is wrong, the one fix, and a better version. */
function SpokenReading({ feedback: f }: { feedback: Feedback }) {
  return (
    <div className="space-y-6">
      {f.quote && f.quote_helped && (
        <section>
          <h3 className="text-lg font-semibold">The words that worked</h3>
          <blockquote className="mt-3 border-l-2 border-line pl-4 text-lg leading-relaxed">&ldquo;{f.quote}&rdquo;</blockquote>
          {f.quote_why && <p className="mt-3">{f.quote_why}</p>}
        </section>
      )}
      {f.wrong && <Note inText kind="problem" title="This part is wrong.">{f.wrong}</Note>}
      <section>
        <h3 className="text-lg font-semibold">{f.stronger ? "Fix this first" : "You have not done this yet"}</h3>
        <p className="mt-3">{f.fix}</p>
      </section>
      {f.stronger && <section>
        <h3 className="text-lg font-semibold">A stronger answer</h3>
        <div className="mt-3 whitespace-pre-line rounded-2xl bg-soft px-5 py-4"><WithGaps text={f.stronger} /></div>
        <p className="mt-2 text-sm text-quiet">I wrote it from what you have told me. Change anything that is not true before you say it.{/\[[^\]]+\]/.test(f.stronger) && " The parts in brackets are yours to fill in."}</p>
      </section>}
      {f.unbacked && (
        <section>
          <h3 className="text-lg font-semibold">Be ready to prove it</h3>
          <p className="mt-3">{f.unbacked}</p>
        </section>
      )}
    </div>
  );
}

/** Why a step stopped, what is safe, and how to go on. */
export function Stopped({ problem: { limit, error, message: why, final }, what, safe, onRetry }: { problem: Problem; what: string; safe: string; onRetry: () => void }) {
  const press = (say: string) => <Button size="sm" variant="secondary" onClick={onRetry}>{say}</Button>;
  if (!limit) {
    return (
      <Note kind="problem" title={what} action={!final && press("Try again")}>
        {why?.includes("saved") ? why : [why, safe].filter(Boolean).join(" ")}
      </Note>
    );
  }
  return (
    <Note title={error ?? "Your Claude plan was used up."} action={<span className="flex flex-wrap gap-2">{press("Try now")}<SwitchAccount /></span>}>
      {safe} I continue by myself {whenBack(error)}.
    </Note>
  );
}
