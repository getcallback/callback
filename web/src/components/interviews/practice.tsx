"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Volume2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { fits } from "@/lib/room";
import { Button, buttonVariants } from "@/components/ui/button";
import { Back } from "@/components/ui/back";
import { Note } from "@/components/ui/note";
import { Skeleton } from "@/components/ui/skeleton";
import { Takes } from "@/components/ui/takes";
import { useDictation } from "@/components/ui/use-dictation";
import { byQuestion, noStop, starterOf, stillOpen, testsWords, timeWords } from "@/lib/interviews/words.mjs";
import type { Practice, Round, Turn } from "@/lib/interviews/types";
import { letterOn } from "@/lib/commands.mjs";
import { useDraft } from "@/lib/use-draft";
import { say } from "@/lib/keep-focus";
import { useCommand } from "@/lib/use-command";
import { focusHere, showHere } from "@/lib/use-opener";
import { AnswerBox, Speak } from "./answer-box";
import { CodeBox, CodeLines } from "./code-box";
import { Coded, FeedbackBody, Length, Question, Stopped, Verdict, WhereFrom, Words } from "./feedback";
import { FoldRow } from "./pane";
import { RunCode, Tests } from "./run-code";
import { SessionReading } from "./session-reading";
import { placeOf } from "./start";
import { useSession } from "./use-session";
import { useVoice } from "./use-voice";

/** `languages` maps each language they can write in to its step of indent. `day`: when they meet this company, if it is still ahead. */
export function PracticeScreen({ initial, round, languages, day }: { initial: Practice; round: Round; languages: Record<string, string>; day: string | null }) {
  // Another window can answer this question or end the practice. Words not sent yet would go with it, so the question stays until they are sent or taken out.
  const unsent = useRef(false);
  const { session, error, gone, act } = useSession(initial, (next, now) => unsent.current && !stillOpen(now, next));
  // How they did starts at the top, and a browser that keeps its place would show the end of it. The button they pressed is gone, so the keyboard goes there too.
  const ended = Boolean(session.ended);
  const was = useRef(ended);
  useEffect(() => {
    if (ended && !was.current) { window.scrollTo(0, 0); focusHere(document.querySelector("h1")); }
    was.current = ended;
  }, [ended]);
  if (session.ended) return <SessionReading session={session} day={day} roundName={round.name} act={act} error={error} gone={gone} />;
  return <Asking session={session} round={round} languages={languages} error={error} deleted={gone} act={act} unsent={unsent} />;
}

type Voice = ReturnType<typeof useVoice>;
type Act = (body: Record<string, unknown>) => Promise<boolean>;

/** Seconds this question has been open and in front of them. Reading feedback, or another window, does not count. */
function useSpent(name: string, counting: boolean) {
  const [spent, write] = useDraft(name);
  const latest = useRef(0);
  latest.current = Number(spent) || 0;
  useEffect(() => {
    if (!counting) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible") write(String(latest.current + 1)); }, 1_000);
    return () => clearInterval(timer);
  }, [counting, write]);
  return [latest.current, () => write("")] as const;
}

/** The room: what they are in the middle of stands small at the top, the question is the one large thing, and the buttons stay at the foot. `finish`: the way out, at the far end from the green button. */
function Room({ session, round, facts, finish, children }: { session: Practice; round: Round; facts: string[]; finish: React.ReactNode; children: React.ReactNode }) {
  const { job, story, spot } = session;
  return (
    <article className="flex flex-col" style={{ minHeight: "calc(100dvh - var(--floor))" }}>
      <header className="page-edge page-top">
        <div className="flex min-h-11 items-start justify-between gap-4"><Back href={placeOf(session)} label="Interviews" />{finish}</div>
        <div className={cn("mx-auto max-w-reading text-sm text-quiet", round.code && "@beside/page:max-w-none")}>
          <div className="flex flex-wrap items-baseline justify-between gap-x-6">
            <h1 tabIndex={-1} className="text-sm font-semibold text-ink">{round.name}{job && job.company !== "?" && ` at ${job.company}`}</h1>
            <p className="tabular-nums">{facts.join(", ")}</p>
          </div>
          {story && <p>Your story: {story}</p>}
          {spot && <p>To practise: {spot}</p>}
        </div>
      </header>
      {children}
    </article>
  );
}

/** One column in the middle. With code, the task and their words stand beside it where there is room. On a small screen the three come one after the other. */
const Columns = ({ code, task, work, rest }: { code: boolean | undefined; task: React.ReactNode; work: React.ReactNode; rest: React.ReactNode }) => (
  <div className="page-edge flex-1 pb-10 pt-6">
    <div className={cn("mx-auto max-w-reading space-y-6", code && "@beside/page:grid @beside/page:max-w-none @beside/page:grid-cols-2 @beside/page:gap-x-12 @beside/page:gap-y-6 @beside/page:space-y-0")} style={{ gridTemplateRows: "auto 1fr" }}>
      <div className="min-w-0 space-y-6">{task}</div>
      <div className={cn("min-w-0", code && "@beside/page:row-span-2")}>{work}</div>
      <div className="min-w-0 space-y-6">{rest}</div>
    </div>
  </div>
);

/** The green button is the first one here from the first question to the last, so it never moves. */
const Foot = ({ code, children }: { code: boolean | undefined; children: React.ReactNode }) => (
  <div className="foot page-edge"><div className={cn("mx-auto flex max-w-reading flex-wrap items-center gap-2", code && "@beside/page:max-w-none")}>{children}</div></div>
);

/** Its press is ⌘Return as well. */
function Main({ id, title, off = false, run }: { id: string; title: string; off?: boolean; run?: () => unknown }) {
  const keys = useCommand(!off && run && { id, title, main: true, run });
  return <Button disabled={off} aria-keyshortcuts={keys} onClick={run}>{title}</Button>;
}

function Asking({ session, round, languages, error, deleted, act, unsent }: { session: Practice; round: Round; languages: Record<string, string>; error: string | null; deleted: boolean; act: Act; unsent: React.RefObject<boolean> }) {
  const { turns, problems } = session;
  const current = turns.at(-1) ?? null;
  const past = turns.slice(0, -1);
  const asked = byQuestion(turns).length;
  const last = asked >= round.questions;
  const waiting = session.wants_next; // they asked for a question that is still being thought of
  const [spent, clearSpent] = useSpent(`spent-${session.id}-${turns.length}`, !waiting && current?.answer === null);
  const straight = Boolean(session.straight);
  // It ends the round without the words in the box, so with words there the one way on is to send them.
  const [writing, setWriting] = useState(false);
  const canFinish = (straight ? turns.some((turn) => turn.answer !== null) : turns.some((turn) => turn.feedback)) && !deleted;
  const finish = canFinish && !writing && !(last && current?.feedback && !waiting) && <Button size="sm" variant="ghost" className="-mr-3" onClick={() => act({ do: "debrief" })}>Finish and see how I did</Button>;
  // Code is read, so only a round of talking is asked out loud.
  const voice = useVoice();
  const gone = turns.reduce((sum, turn) => sum + (turn.spent ?? 0), 0) + (current?.answer === null ? spent : 0);

  // Each new question stands where the one before it stood, with the box ready to type in.
  const seen = useRef(turns.length);
  useEffect(() => {
    if (turns.length !== seen.current) window.scrollTo(0, 0);
    seen.current = turns.length;
  }, [turns.length]);
  const facts = [asked === 0 ? round.questions === 1 ? "One question" : `About ${round.questions} questions` : `Question ${asked}${last ? ", the last one" : ` of about ${round.questions}`}`, timeWords(gone, round.minutes).replace("Usually", "usually"), ...(straight ? ["feedback at the end"] : [])];
  const before = past.length > 0 && (
    <section>
      <h2 className="text-sm font-semibold">Questions so far</h2>
      <ol role="list" className="mt-1 divide-y divide-line">{byQuestion(waiting ? turns : past).map((tries, i) => <Question key={i} number={i + 1} tries={tries} />)}</ol>
    </section>
  );
  // The button they pressed can be far below it.
  const wrong = error && <div ref={showHere}><Note kind="problem" title={error} action={deleted && <Link href={placeOf(session)} className={buttonVariants({ variant: "secondary", size: "sm" })}>Back to Interviews</Link>}>{writing && !deleted && !error.includes("What you wrote") && "What you wrote is kept, and is here when you come back."}</Note></div>;
  return (
    <Room session={session} round={round} facts={facts} finish={finish}>
      {/* Nothing more comes to a deleted one. Only words they have not sent yet stay in reach. */}
      {deleted && (waiting || current?.answer !== null) ? <Columns code={round.code} task={wrong} work={null} rest={before} /> : waiting || !current ? <>
        <Columns
          code={round.code} work={null} rest={before}
          task={<>
            {wrong}
            {problems.question
              ? <Stopped problem={problems.question} what="I could not think of a question." safe="Everything so far is saved." onRetry={() => act({ do: "next" })} />
              : <Thinking>{turns.length ? "Thinking of the next question." : round.code ? "Writing a problem for you." : session.job ? session.job.company === "?" ? "Reading the post and your CV." : `Reading the ${session.job.company} post and your CV.` : "Reading your CV."} <Takes seconds={!turns.length && round.code ? 60 : 10} /></Thinking>}
            {!round.code && <Aloud voice={voice} />}
          </>}
        />
        <Foot code={round.code}><Main id="send" title="Send answer" off /></Foot>
      </> : <Current key={turns.length} turn={current} past={past} round={round} languages={languages} spent={spent} onSent={clearSpent} session={session} act={act} last={last} wrong={wrong} before={before} unsent={unsent} onWriting={setWriting} voice={voice} />}
    </Room>
  );
}

/** Who asks: a voice, or the page. Its place is there before the browser has found a voice, so nothing moves. `question`: the one that is open, with what they can do about it. */
function Aloud({ voice, question }: { voice: Voice; question?: { words: string; asked: boolean; seen: boolean; onShow: () => void } }) {
  const { can, on, speaking, say: ask, stop, turn } = voice;
  const hidden = on && question && !question.seen;
  return (
    <div className="flex min-h-8 flex-wrap items-center gap-2 finger:min-h-11">
      {on && question && <Button size="sm" variant="secondary" onClick={() => (speaking ? stop() : ask(question.words))}>{speaking ? "Stop" : question.asked ? "Hear it again" : "Hear the question"}</Button>}
      {/* One button with three names, so the keyboard stays where it is when they press it. */}
      {can && <Button size="sm" variant="ghost" className={on && question ? "" : "-ml-3"} onClick={hidden ? question!.onShow : () => { turn(!on); if (!on && !question) ask("I will ask you out loud."); }}>{hidden ? "Show the question" : on ? "Ask me in writing" : <><Volume2 aria-hidden className="size-4" /> Ask me out loud</>}</Button>}
    </div>
  );
}

function Thinking({ children }: { children: React.ReactNode }) {
  return (
    <div role="status">
      <p ref={focusHere} tabIndex={-1} className="text-quiet focus-visible:outline-none!">{children}</p>
      <div className="mt-4 space-y-3"><Skeleton className="h-8 w-full" /><Skeleton className="h-8 w-3/4" /></div>
    </div>
  );
}

function Current({ turn, past, round, languages, spent, onSent, session, act, last, wrong, before, unsent, onWriting, voice }: {
  turn: Turn; past: Turn[]; round: Round; languages: Record<string, string>; spent: number; onSent: () => void; session: Practice; act: Act; last: boolean; /** What went wrong with their last press. */ wrong: React.ReactNode; /** The questions before this one. */ before: React.ReactNode; unsent: React.RefObject<boolean>; /** They speak, or have words here that are not sent. */ onWriting: (writing: boolean) => void; voice: Voice;
}) {
  const { id, working, problems } = session;
  const [text, write] = useDraft(`answer-${id}`);
  const [sending, setSending] = useState(false);
  // The problem and its tables stay in reach, and a follow-up starts from the code they already have, as in a shared editor.
  const problem = turn.follow_up ? past.findLast((entry) => !entry.follow_up) : undefined;
  const screen = turn.shown ?? (problem ? null : past.findLast((entry) => entry.shown)?.shown) ?? null;
  const theirs = turn.follow_up || turn.again ? past.findLast((entry) => entry.code)?.code?.text : undefined;
  const [language, writeLanguage] = useDraft(`language-${id}`, undefined, session.language ?? "Python");
  const given = theirs ?? (round.starts ? screen ?? problem?.shown : null) ?? (turn.shown && language === turn.runs ? starterOf(turn.shown) : "");
  const [code, writeCode] = useDraft(`code-${id}-${past.length}`, undefined, given);
  // Code they were given and never touched is not their answer.
  const written = round.code && code.trim() && (theirs !== undefined || code !== given);
  const ready = Boolean(text.trim() || written) && !sending;
  /** Theirs, and nowhere but here. The code a follow-up starts from has been sent already. */
  const typed = turn.answer === null && Boolean(text.trim() || (round.code && code !== given));
  useEffect(() => { unsent.current = typed; return () => { unsent.current = false; }; });
  const heard = useDictation();
  // Only one of the two talks at a time: the microphone opens once the question is over, and closes when they want to hear it again. Its last words can come after that, and they are no reason to stop the question.
  const { say: speak, stop: hush, quietThen } = voice;
  const dictation = { ...heard, start: () => quietThen(() => void heard.start()) };
  const open = turn.answer === null;
  const aloud = voice.on && !round.code && open;
  const [seen, setSeen] = useState(false);
  const [asked, setAsked] = useState(false);
  const { stop: stopListening } = heard;
  const ask = useCallback(() => { stopListening(); setAsked(true); speak(turn.question); }, [stopListening, speak, turn.question]);
  // A page they have only just opened says nothing by itself: the browser would not let it, and it would startle them.
  useEffect(() => {
    if (aloud && navigator.userActivation?.hasBeenActive !== false) ask();
    return hush;
  }, [aloud, ask, hush]);
  const writing = typed || heard.listening;
  useEffect(() => { onWriting(writing); return () => onWriting(false); }, [writing, onWriting]);

  const answer = async () => {
    if (!ready) return;
    dictation.finish();
    setSending(true);
    const { seconds, heard } = dictation;
    if (await act({ do: "answer", at: past.length, text, seconds: (heard && seconds) || null, spent, code: written ? { language, text: code } : null })) {
      write("");
      writeCode(given);
      onSent();
    }
    setSending(false);
  };

  // Focus goes to the box, so the box is described by the question, and one key says it again from anywhere on the page.
  const [question, again] = [useId(), useId()];
  useEffect(() => {
    const repeat = (event: KeyboardEvent) => {
      if (letterOn(event) !== "q" || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      if (aloud) ask();
      else say(turn.question.replaceAll("`", ""));
    };
    document.addEventListener("keydown", repeat);
    return () => document.removeEventListener("keydown", repeat);
  }, [turn.question, aloud, ask]);

  // Without a voice only a screen reader would hear it, and the menu would have a line that seems to do nothing.
  useCommand(aloud && { id: "again", title: "Say the question again", key: "shift+mod+r", run: ask });

  const { feedback } = turn;
  // Sending folds the editor away and the page jumps, so bring them to the verdict when it comes.
  const verdict = useRef<HTMLDivElement>(null);
  const told = useRef(Boolean(feedback));
  useEffect(() => {
    if (feedback && !told.current) {
      verdict.current?.scrollIntoView({ block: "start" });
      focusHere(verdict.current);
    }
    told.current = Boolean(feedback);
  }, [feedback]);
  const hidden = aloud && !seen && !voice.failed;

  // The keyboard is in the box when the question comes: that of the code in a round of code, where the first thing typed is code. A finger presses the box itself.
  const box = heard.box;
  const [typesCode] = useState(() => round.code && open);
  useEffect(() => {
    if (!open || typesCode || aloud || window.matchMedia("(width < 40rem), (pointer: coarse)").matches) return;
    box.current?.focus({ preventScroll: true });
  }, [open, typesCode, aloud, box]);

  // Beside the feedback their code is open. Above it, it is one press away.
  const [beside, setBeside] = useState(false);
  useEffect(() => setBeside(fits("beside")), []);
  const skip = () => act({ do: last && past.some((entry) => entry.feedback) ? "debrief" : "next" });
  const task = <>
    {wrong}
    <h2 id={question} className={turn.question.length > (round.code ? 90 : 200) && !hidden ? "whitespace-pre-line text-pretty text-lg leading-relaxed" : "text-xl font-semibold @reading:text-2xl"}>{hidden ? voice.speaking ? "Listen to the question." : asked ? "Your turn. Take your time." : "Your question is ready." : <Coded text={turn.question} />}</h2>
    <p id={again} className="sr-only">Press Alt and Q, or Option and Q on a Mac, to hear the question again.{aloud && " Escape stops the voice."}</p>
    {turn.again && open && <p className="text-sm text-quiet">Second try. Use what you just read, in your own words.</p>}
    {turn.by && <p className="text-sm text-quiet">I ask this as: {turn.by}.</p>}
    {turn.real && !hidden && <WhereFrom real={turn.real} />}
    {problem && round.code && (
      <FoldRow title="The problem" className="space-y-4">
        <p className="whitespace-pre-line"><Coded text={problem.question} /></p>
        {problem.real && <WhereFrom real={problem.real} />}
        {problem.shown && <CodeLines label="The problem on the screen" text={problem.shown} />}
      </FoldRow>
    )}
    {screen && !(round.starts && !problem && open && code) && <CodeLines label="On the screen" text={screen} />}
    {!round.code && open && <Aloud voice={{ ...voice, say: ask }} question={{ words: turn.question, asked, seen: !hidden, onShow: () => setSeen(true) }} />}
    {open && <AnswerBox
      label={round.code ? "What you say as you work" : "Your answer"} describedBy={hidden ? again : `${question} ${again}`} placeholder={round.code && !turn.follow_up ? "Say your approach and what it costs, as you would out loud." : "Answer as you would in the interview."} value={text} onChange={(words) => { if (!heard.writing.current) hush(); write(words); }} dictation={dictation} onSend={answer}
      note={past.length === 0} className={round.code ? "min-h-24" : undefined}
    />}
  </>;
  const work = open
    ? round.code && <><CodeBox autoFocus={typesCode} describedBy={question} value={code} onChange={writeCode} language={language} languages={languages} onLanguage={writeLanguage} onSend={answer} />{turn.runs && <RunCode id={id} code={{ language, text: code }} runs={turn.runs} />}</>
    : <FoldRow open={Boolean(turn.code) && beside} title="Your answer" side={<span className="text-quiet"><Length turn={turn} /></span>}><Words turn={turn} /></FoldRow>;
  const rest = <>
    {open && <FoldRow title="Why they ask this"><p className="text-sm">{noStop(turn.tests)}.</p></FoldRow>}
    {!open && !feedback && (problems.feedback && !working.feedback
      ? <Stopped problem={problems.feedback} what="I could not finish reading your answer." safe="Your answer is saved." onRetry={() => act({ do: "feedback" })} />
      : <Thinking>{turn.ran && <span className="sr-only">{testsWords(turn.ran)} </span>}{turn.code ? `${turn.ran ? "Reading your code line by line" : turn.code.language === turn.runs ? "Running your code" : "Following your code line by line"}.` : "Reading your answer."} <Takes seconds={30} /></Thinking>)}
    {turn.ran && !feedback && <div><p className="font-semibold">{testsWords(turn.ran)}</p><Tests ran={turn.ran} /></div>}
    <div ref={verdict} tabIndex={-1} className="scroll-mt-24 focus-visible:outline-none!">{feedback && <Verdict turn={turn} feedback={feedback} />}</div>
    {feedback && <FeedbackBody turn={turn} />}
    {before}
  </>;
  return (
    <>
      <Columns code={round.code} task={task} work={work} rest={rest} />
      <Foot code={round.code}>
        {open ? <>
          <Main id="send" title={sending ? "Sending" : session.straight && last ? "Send answer and finish" : "Send answer"} off={!ready} run={answer} />
          <Speak dictation={dictation} more={Boolean(text.trim())} />
        </> : !feedback ? problems.feedback && !working.feedback ? <Main id="next" title="Go on without it" run={skip} /> : <Main id="next" title="Next question" off /> : <>
          {last ? <Main id="finish" title="Finish and see how I did" run={() => act({ do: "debrief" })} /> : <Main id="next" title="Next question" run={() => act({ do: "next" })} />}
          <Button variant="secondary" onClick={() => act({ do: "again" })}>Answer it again</Button>
          {last && <Button variant="ghost" onClick={() => act({ do: "next" })}>One more question</Button>}
        </>}
      </Foot>
    </>
  );
}
