"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { read } from "@/lib/ahead";
import { byQuestion, dayWords } from "@/lib/interviews/words.mjs";
import type { Practice, Real } from "@/lib/interviews/types";
import { unnamed } from "@/lib/applications.mjs";
import { useCommand } from "@/lib/use-command";
import { useRouter } from "@/lib/use-router";
import { showHere } from "@/lib/use-opener";
import { DeleteButton } from "./delete-button";
import { Coded, Grade } from "./feedback";
import { Pane, PaneLoading } from "./pane";
import { SessionReading } from "./session-reading";
import { DID_NOT_WORK, useSession } from "./use-session";

/** One past round or interview, opened from the list. `days`: when they meet each company, by the number of its application. */
export function PastPane({ id, name, days, onGone }: { id: string; name: string | null; days: Record<string, string | null>; onGone: () => void }) {
  const [session, setSession] = useState<Practice | Real | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    setProblem(null);
    read<{ session: Practice | Real }>(`/api/interviews/${id}`).then(({ session }) => { if (live) setSession(session); }, (err: Error) => { if (live) setProblem(err.message || DID_NOT_WORK); });
    return () => { live = false; };
  }, [id, tries]);
  if (problem) return <div className="page-edge page-top"><Note kind="problem" title={problem} action={<Button size="sm" variant="secondary" onClick={() => setTries((n) => n + 1)}>Try again</Button>} /></div>;
  if (!session) return <PaneLoading />;
  return session.kind === "practice" && !session.ended ? <Unfinished session={session} name={name ?? "Practice"} onGone={onGone} /> : <Finished session={session} name={name} day={days[session.job?.n ?? ""] ?? null} onGone={onGone} />;
}

function Finished({ session: initial, name, day, onGone }: { session: Practice | Real; name: string | null; day: string | null; onGone: () => void }) {
  const { session, error, gone, act } = useSession(initial);
  return <SessionReading session={session} day={day} roundName={name} act={act} error={error} gone={gone} inList onDeleted={onGone} />;
}

function Unfinished({ session, name, onGone }: { session: Practice; name: string; onGone: () => void }) {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const keys = useCommand({ id: "go-on", title: "Continue", main: true, run: () => router.push(`/interviews/${session.id}`) });
  const answered = session.turns.filter((turn) => turn.answer !== null);
  return (
    <Pane
      title={name} tile={session.job?.company}
      facts={<>{session.job && <span>{unnamed(`${session.job.company}, ${session.job.title}`)}</span>}<span>{dayWords(new Date(session.at).toLocaleDateString("en-CA"))}</span></>}
      actions={<Link href={`/interviews/${session.id}`} aria-keyshortcuts={keys} className={buttonVariants({ variant: "primary" })}>Continue</Link>}
    >
      {/* The button that brought it can be far below. */}
      {problem && <div ref={showHere}><Note kind="problem" title={problem} /></div>}
      <p className="text-lg">{answered.length ? "Your answers are saved. Continue to answer more, or to see how you did so far." : "The first question waits for your answer."}</p>
      {answered.length > 0 && (
        <ol role="list" className="rows">
          {byQuestion(answered).map((tries, i) => {
            const { question, feedback } = tries.at(-1)!;
            return <li key={i} className="flex items-baseline justify-between gap-6 text-sm"><span className="line-clamp-3 font-medium">{i + 1}. <Coded text={question} /></span>{feedback && <Grade feedback={feedback} />}</li>;
          })}
        </ol>
      )}
      <div className="-mx-4"><DeleteButton url={`/api/interviews/${session.id}`} onDeleted={onGone} onProblem={setProblem} /></div>
    </Pane>
  );
}
