"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Volume2 } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Head } from "@/components/ui/head";
import { Note } from "@/components/ui/note";
import { Skeleton } from "@/components/ui/skeleton";
import { Takes } from "@/components/ui/takes";
import { useDictation } from "@/components/ui/use-dictation";
import { byQuestion, noStop, starterOf, stillOpen, testsWords, timeWords } from "@/lib/interviews/words.mjs";
import type { Practice, Round, Turn } from "@/lib/interviews/types";
import { useDraft } from "@/lib/use-draft";
import { say } from "@/lib/keep-focus";
import { focusHere, showHere } from "@/lib/use-opener";
import { unnamed } from "@/lib/applications.mjs";
import { AnswerBox } from "./answer-box";
import { CodeBox, CodeLines } from "./code-box";
import { Coded, FeedbackBody, Length, Question, Stopped, Verdict, WhereFrom, Words } from "./feedback";
import { FoldRow } from "./pane";
import { RunCode, Tests } from "./run-code";
import { SessionReading } from "./session-reading";
import { STOP } from "./round-pane";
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

function Asking({ session, round, languages, error, deleted, act, unsent }: { session: Practice; round: Round; languages: Record<string, string>; error: string | null; deleted: boolean; act: Act; unsent: React.RefObject<boolean> }) {
  const { turns, problems } = session;
  const current = turns.at(-1) ?? null;
  const past = turns.slice(0, -1);
  const asked = byQuestion(turns).length;
  const last = asked >= round.questions;
  const waiting = session.wants_next; // they asked for a question that is still being thought of
  const [spent, clearSpent] = useSpent(`spent-${session.id}-${turns.length}`, !waiting && current?.answer === null);
  const straight = Boolean(session.straight);
  const answered = turns.some((turn) => turn.answer !== null);
  const finish = (straight ? answered : turns.some((turn) => turn.feedback)) && <Button variant="ghost" onClick={() => act({ do: "debrief" })}>Finish and see how I did</Button>;
  // Code is read, so only a round of talking is asked out loud.
  const voice = useVoice();
  const aloud = !round.code && voice.on;
  const gone = turns.reduce((sum, turn) => sum + (turn.spent ?? 0), 0) + (current?.answer === null ? spent : 0);

  // Bring a new question to the top, with the box ready to type in.
  const here = useRef<HTMLDivElement>(null);
  const seen = useRef(turns.length);
  useEffect(() => {
    if (turns.length === seen.current) return;
    seen.current = turns.length;
    here.current?.scrollIntoView({ block: "start" });
    // Somebody who is choosing with the keyboard stays there, and hears the question.
    if (here.current?.querySelector("input:focus-visible")) { if (!aloud) say(turns.at(-1)!.question.replaceAll("`", "")); }
    else here.current?.querySelector("textarea")?.focus({ preventScroll: true });
  }, [turns, aloud]);

  return (
    <article>
      <Head
        back={{ href: placeOf(session), label: "Interviews" }} tile={session.job?.company} title={round.name}
        facts={<>
          {session.job && <span>{unnamed(`${session.job.company}, ${session.job.title}`)}</span>}
          {session.story && <span>Your story: {session.story}</span>}
          {session.spot && <span>To practise: {session.spot}</span>}
          <span>{asked === 0 ? round.questions === 1 ? "One question" : `About ${round.questions} questions` : `Question ${asked}${last ? ", the last one" : ` of about ${round.questions}`}`}</span>
          <span className="tabular-nums">{timeWords(gone, round.minutes)}</span>
          {straight && answered && <span>Feedback at the end</span>}
        </>}
      />
      <div className="page-edge pb-24"><div className="max-w-reading">
        {past.length > 0 && <>
          <h2 className="sr-only">Questions so far</h2>
          <ol className="mt-3 border-b border-line">
            {byQuestion(past).map((tries, i) => <Question key={i} number={i + 1} tries={tries} />)}
          </ol>
        </>}
        <div ref={here} className="pt-6 md:pt-10">
          {/* The button they pressed can be far below it. */}
          {error && <div ref={showHere} className="mb-6"><Note kind="problem" title={error} action={deleted && <Link href={placeOf(session)} className={buttonVariants({ variant: "secondary", size: "sm" })}>Back to Interviews</Link>} /></div>}
          {!answered && !deleted && <Pace straight={straight} onPick={(next) => act({ do: "pace", straight: next })} />}
          {/* Nothing more comes to a deleted one. Only words they have not sent yet stay in reach. */}
          {deleted && (waiting || current?.answer !== null) ? null : waiting || !current ? <>
            {!round.code && <Aloud voice={voice} />}
            {problems.question
              ? <Stopped problem={problems.question} what="I could not think of a question." safe="Everything so far is saved." onRetry={() => act({ do: "next" })} />
              : <Thinking>{turns.length ? "Thinking of the next question." : round.code ? "Writing a problem for you." : session.job ? session.job.company === "?" ? "Reading the post and your CV." : `Reading the ${session.job.company} post and your CV.` : "Reading your CV."} <Takes seconds={!turns.length && round.code ? 60 : 10} />{!answered && <span className="sr-only"> Until your first answer you can choose when you get feedback, just before this.</span>}</Thinking>}
            {finish && <div className="-mx-4 mt-6">{finish}</div>}
          </> : <Current key={turns.length} turn={current} past={past} round={round} languages={languages} spent={spent} onSent={clearSpent} session={session} act={act} last={last} finish={finish} unsent={unsent} voice={voice} />}
        </div>
      </div></div>
    </article>
  );
}

const PACES = [[false, "Feedback after each answer"], [true, "Straight through, feedback at the end"]] as const;
/** When they get feedback. It goes away with their first answer. */
function Pace({ straight, onPick }: { straight: boolean; onPick: (straight: boolean) => void }) {
  return (
    <fieldset className="mb-6">
      <legend className="text-sm font-medium">When do you want feedback?</legend>
      <div className="mt-1 flex flex-wrap gap-x-6 text-sm">
        {PACES.map(([value, name]) => <label key={name} className="flex min-h-11 cursor-pointer items-center gap-3"><input type="radio" name="pace" checked={straight === value} onChange={() => onPick(value)} />{name}</label>)}
      </div>
      <p className="text-sm text-quiet">{STOP}</p>
    </fieldset>
  );
}

/** Who asks: a voice, or the page. Its place is there before the browser has found a voice, so nothing moves. `question`: the one that is open, with what they can do about it. */
function Aloud({ voice, question }: { voice: Voice; question?: { words: string; asked: boolean; seen: boolean; onShow: () => void } }) {
  const { can, on, speaking, say: ask, stop, turn } = voice;
  const hidden = on && question && !question.seen;
  return (
    <div className="mb-4 flex min-h-8 flex-wrap items-center gap-2 finger:min-h-11">
      {on && question && <Button size="sm" variant="secondary" onClick={() => (speaking ? stop() : ask(question.words))}>{speaking ? "Stop" : question.asked ? "Hear it again" : "Hear the question"}</Button>}
      {/* One button with three names, so the keyboard stays where it is when they press it. */}
      {can && <Button size="sm" variant="secondary" onClick={hidden ? question!.onShow : () => { turn(!on); if (!on && !question) ask("I will ask you out loud."); }}>{hidden ? "Show the question" : on ? "Ask me in writing" : <><Volume2 aria-hidden className="size-4" /> Ask me out loud</>}</Button>}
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

function Current({ turn, past, round, languages, spent, onSent, session, act, last, finish, unsent, voice }: {
  turn: Turn; past: Turn[]; round: Round; languages: Record<string, string>; spent: number; onSent: () => void; session: Practice; act: Act; last: boolean; finish: React.ReactNode; unsent: React.RefObject<boolean>; voice: Voice;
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
  // One green button: say something, then send it.
  const speakFirst = dictation.supported && !round.code && !text.trim();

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
      if (event.code !== "KeyQ" || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      if (aloud) ask();
      else say(turn.question.replaceAll("`", ""));
    };
    document.addEventListener("keydown", repeat);
    return () => document.removeEventListener("keydown", repeat);
  }, [turn.question, aloud, ask]);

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
  return (
    <div>
      {!round.code && open && <Aloud voice={{ ...voice, say: ask }} question={{ words: turn.question, asked, seen: !hidden, onShow: () => setSeen(true) }} />}
      <div className="space-y-6">
        {turn.again && <p className="text-sm text-quiet">Second try. Use what you just read, in your own words.</p>}
        <h2 id={question} className={turn.question.length > 200 && !hidden ? "whitespace-pre-line text-pretty text-lg leading-relaxed" : "text-xl font-semibold md:text-2xl"}>{hidden ? voice.speaking ? "Listen to the question." : asked ? "Your turn. Take your time." : "Your question is ready." : <Coded text={turn.question} />}</h2>
        <p id={again} className="sr-only">Press Alt and Q, or Option and Q on a Mac, to hear the question again.{aloud && " Escape stops the voice."}</p>
        {turn.real && !hidden && <WhereFrom real={turn.real} />}
        {problem && round.code && (
          <FoldRow title="The problem" className="space-y-4">
            <p className="whitespace-pre-line"><Coded text={problem.question} /></p>
            {problem.real && <WhereFrom real={problem.real} />}
            {problem.shown && <CodeLines label="The problem on the screen" text={problem.shown} />}
          </FoldRow>
        )}
        {screen && !(round.starts && !problem && turn.answer === null && code) && <CodeLines label="On the screen" text={screen} />}
        {turn.answer === null ? <>
          <AnswerBox
            label={round.code ? "What you say as you work" : "Your answer"} describedBy={hidden ? again : `${question} ${again}`} placeholder={round.code && !turn.follow_up ? "Say your approach and what it costs, as you would out loud." : "Answer as you would in the interview."} value={text} onChange={(words) => { if (!heard.writing.current) hush(); write(words); }} dictation={dictation} onSend={answer}
            note={past.length === 0} speakFirst={speakFirst} className={round.code ? "min-h-24" : undefined} below={round.code && <div className="mt-4"><CodeBox describedBy={question} value={code} onChange={writeCode} language={language} languages={languages} onLanguage={writeLanguage} onSend={answer} />{turn.runs && <RunCode id={id} code={{ language, text: code }} runs={turn.runs} />}</div>}
          >
            <Button variant={speakFirst ? "secondary" : "primary"} onClick={answer} disabled={!ready}>{sending ? "Sending" : session.straight && last ? "Send answer and finish" : "Send answer"}</Button>
          </AnswerBox>
          <FoldRow title="Why they ask this"><p className="text-sm">{noStop(turn.tests)}.</p></FoldRow>
          {/* It ends the round without the words in the box, so with words there the one way on is to send them. */}
          {finish && !typed && !dictation.listening && <div className="-mx-4">{finish}</div>}
        </> : <FoldRow title="Your answer" side={<span className="text-quiet"><Length turn={turn} /></span>}><Words turn={turn} /></FoldRow>}
        {turn.answer !== null && !feedback && (problems.feedback && !working.feedback
          ? <Stopped problem={problems.feedback} what="I could not finish reading your answer." safe="Your answer is saved." onRetry={() => act({ do: "feedback" })} onSkip={() => act({ do: last && past.some((entry) => entry.feedback) ? "debrief" : "next" })} />
          : <Thinking>{turn.ran && <span className="sr-only">{testsWords(turn.ran)} </span>}{turn.code ? `${turn.ran ? "Reading your code line by line" : turn.code.language === turn.runs ? "Running your code" : "Following your code line by line"}.` : "Reading your answer."} <Takes seconds={30} /></Thinking>)}
        {turn.ran && !feedback && <div><p className="font-semibold">{testsWords(turn.ran)}</p><Tests ran={turn.ran} /></div>}
        <div ref={verdict} tabIndex={-1} className="scroll-mt-24 focus-visible:outline-none!">{feedback && <Verdict turn={turn} feedback={feedback} />}</div>
      </div>
      {feedback && (
        <div className="mt-6">
          <FeedbackBody turn={turn} />
          <div className="mt-10 flex flex-wrap items-center gap-2 border-t border-line pt-6">
            {last
              ? <><Button onClick={() => act({ do: "debrief" })}>Finish and see how I did</Button><Button variant="secondary" onClick={() => act({ do: "next" })}>One more question</Button></>
              : <Button onClick={() => act({ do: "next" })}>Next question</Button>}
            <Button variant="secondary" onClick={() => act({ do: "again" })}>Answer it again</Button>
            {!last && finish}
          </div>
        </div>
      )}
    </div>
  );
}
