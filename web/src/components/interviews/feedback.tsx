import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { clock, gradeWords, noStop, scoreWords, testsWords } from "@/lib/interviews/words.mjs";
import type { CodeFeedback, Feedback, Problem, Reported, Turn } from "@/lib/interviews/types";
import { CodeLines } from "./code-box";
import { FoldRow } from "./pane";
import { Tests } from "./run-code";
import { SwitchAccount } from "@/components/settings/claude";

const PARTS: Record<string, string> = { answered: "Answered it", proof: "Proof", structure: "Structure", length: "Length", solution: "The answer", cost: "Speed", edges: "Unusual cases", explained: "Explained" };

/** How each part went, as a length. There is no figure on it: it is one reader's judgment, not a measurement. */
export function ScoreBars({ scores }: { scores: (Feedback | CodeFeedback)["scores"] }) {
  return (
    <dl className="space-y-2">
      {Object.entries(scores).map(([key, score]) => (
        <div key={key} className="grid max-w-field grid-cols-dates items-center gap-3 text-sm">
          <dt>{PARTS[key]}</dt>
          <dd className="flex items-center gap-3"><span aria-hidden className="h-1 flex-1 overflow-hidden rounded-full bg-fill-strong"><span className="block h-full rounded-full bg-quiet" style={{ width: `${(score / 5) * 100}%` }} /></span><span className="w-12 shrink-0 whitespace-nowrap text-quiet">{scoreWords(score)}</span></dd>
        </div>
      ))}
    </dl>
  );
}

export const Grade = ({ feedback }: { feedback: { score: number; works?: string } }) => <span className="whitespace-nowrap">{gradeWords(feedback)}</span>;

/** What the agent wrote, with anything between backticks set as code. */
export const Coded = ({ text }: { text: string }) => text.split("`").map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));

const CODE_VERDICTS = { yes: "Right in every case I followed.", no: "It breaks.", unfinished: "Not finished." } as const;
/** What the tests said, when it was run. Otherwise what I found by hand, and for words how good they were. A low grade is no way to open: the verdict itself says what the answer did and what is missing. */
function lead(turn: Turn, f: Feedback | CodeFeedback) {
  if (turn.ran) return testsWords(turn.ran);
  return "works" in f && f.works !== "no_code" && (f.works !== "yes" || f.traces.length > 0) ? CODE_VERDICTS[f.works] : f.score >= 3 ? `${scoreWords(f.score)}.` : null;
}
export const Verdict = ({ turn, feedback: f }: { turn: Turn; feedback: Feedback | CodeFeedback }) => (
  <p className="text-lg leading-relaxed">{lead(turn, f) && <><strong>{lead(turn, f)}</strong> </>}<Coded text={f.verdict} /></p>
);

export const Words = ({ turn }: { turn: Turn }) => (
  <div className="space-y-4">
    {turn.answer && <p className="whitespace-pre-line break-words border-l-2 border-line pl-4">{turn.answer}</p>}
    {turn.code && <CodeLines label={`Your ${turn.code.language} code`} text={turn.code.text} from={1} mark={turn.feedback && "works" in turn.feedback ? turn.feedback.breaks_at : null} />}
  </div>
);

export function Length({ turn }: { turn: Turn }) {
  const words = turn.answer?.match(/\S+/g)?.length ?? 0;
  return <>{turn.code ? turn.code.language : `${words} words`}{turn.seconds ? <>, said in {clock(turn.seconds)}</> : ""}</>;
}

export const Said = ({ turn }: { turn: Turn }) => <div><Words turn={turn} /><p className="mt-1 pl-4 text-xs text-quiet"><Length turn={turn} /></p></div>;

/** Text the agent wrote, with the gaps only they can fill standing out. */
export function WithGaps({ text }: { text: string }) {
  return text.split(/(\[[^\]]+\])/).map((part, i) => (i % 2 ? <mark key={i} className="rounded-paper bg-careful/12 px-1 font-medium text-careful">{part}</mark> : part));
}

export const FeedbackBody = ({ turn }: { turn: Turn }) => turn.feedback && ("works" in turn.feedback ? <CodeReading feedback={turn.feedback} turn={turn} /> : <SpokenReading feedback={turn.feedback} />);

/** Who asked this question before, and who says so. */
export function WhereFrom({ real: { question, company, source, url, built } }: { real: Reported }) {
  const says = <a href={url} target="_blank" rel="noreferrer" className="link">{source}</a>;
  return (
    <p className="text-sm text-quiet">
      {company ? <>{built ? "Built on one asked" : "Asked"} at {company}, says {says}</> : <>{built ? "Built on one from" : "From"} a list of questions for this round, by {says}</>}
      {built ? <>: &ldquo;{noStop(question)}&rdquo;.</> : "."}
    </p>
  );
}

const TRIES = ["First try", "Second try", "Third try"];
/** One question of a round, under its number: what was asked, once, then each try at it. How it went is how the last try went. */
export function Question({ number, tries }: { number: number; tries: Turn[] }) {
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
            {turn.feedback && <><Verdict turn={turn} feedback={turn.feedback} /><FeedbackBody turn={turn} /></>}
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
          <ul className="rows">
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
      {f.cost && <Part title="What it costs"><p><Coded text={f.cost} /></p></Part>}
      <Part title="What a strong answer adds"><p><Coded text={f.adds} /></p></Part>
      <Part title="Practise this next">
        <p><Coded text={f.practise} /></p>
        {f.pattern && <p className="mt-2 text-sm text-quiet">To look it up, search for: {noStop(f.pattern)}.</p>}
      </Part>
      {f.solution && (
        <FoldRow title="See one way to write it">
          <CodeLines label="One way to write it" text={f.solution} from={1} />
          <p className="mt-2 text-sm text-quiet">{ran ? "It passes the same tests." : "I have not run this one."} You will learn more if you fix yours first.</p>
        </FoldRow>
      )}
    </div>
  );
}

/** What to change, in the order that matters: what is wrong, the one fix, their own words, then a better version. */
function SpokenReading({ feedback: f }: { feedback: Feedback }) {
  return (
    <div className="space-y-6">
      {f.wrong && <Note inText kind="problem" title="This part is wrong.">{f.wrong}</Note>}
      <section>
        <h3 className="text-lg font-semibold">{f.stronger ? "Fix this first" : "You have not done this yet"}</h3>
        <p className="mt-3">{f.fix}</p>
      </section>
      {f.quote && (
        <section>
          <h3 className="text-lg font-semibold">{f.quote_helped ? "The words that worked" : "The words that did not help"}</h3>
          <blockquote className="mt-3 border-l-2 border-link pl-4 text-lg leading-relaxed">&ldquo;{f.quote}&rdquo;</blockquote>
          {f.quote_why && <p className="mt-3">{f.quote_why}</p>}
        </section>
      )}
      {f.stronger && <section>
        <h3 className="text-lg font-semibold">A stronger answer</h3>
        <div className="mt-3 whitespace-pre-line rounded-2xl bg-soft px-5 py-4"><WithGaps text={f.stronger} /></div>
        <p className="mt-2 text-sm text-quiet">I wrote it from your CV, your stories, your profile and what you said here. Change anything that is not true before you say it.{/\[[^\]]+\]/.test(f.stronger) && " The parts in brackets are yours to fill in."}</p>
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
export function Stopped({ problem, what, safe, onRetry }: { problem: Problem; what: string; safe: string; onRetry: () => void }) {
  const retry = <Button size="sm" variant="secondary" onClick={onRetry}>Try again</Button>;
  if (!problem.limit) {
    const { message: why } = problem;
    return (
      <Note kind="problem" title={what} action={retry}>
        {why?.includes("saved") ? why : [why, safe].filter(Boolean).join(" ")}
      </Note>
    );
  }
  return (
    <Note title={`Your Claude account is used up${problem.resets ? ` until ${problem.resets}` : ""}.`} action={<span className="flex flex-wrap gap-2">{retry}<SwitchAccount /></span>}>
      {safe} Try again when it is back.
    </Note>
  );
}
