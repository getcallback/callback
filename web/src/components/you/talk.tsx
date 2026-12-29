"use client";

import { useState } from "react";
import Link from "next/link";
import { SwitchAccount } from "@/components/settings/claude";
import { count } from "@/components/start/looking";
import { Steps } from "@/components/start/steps";
import { Title } from "@/components/start/title";
import { Button, buttonVariants } from "@/components/ui/button";
import { Back } from "@/components/ui/back";
import { Note } from "@/components/ui/note";
import { Press } from "@/components/ui/press";
import { Takes } from "@/components/ui/takes";
import { useRouter } from "@/lib/use-router";
import { whenBack } from "@/lib/when-back.mjs";
import type { TalkView } from "@/lib/you/types";
import { AddedNote, Lines, type Added } from "./lines";
import { OneQuestion } from "./one-question";
import { useTalk } from "./use-talk";

const left = (n: number) => (n === 1 ? "One question is" : `${n} questions are`);

/** The talk about their work: one question at a time, and at the end the lines that come of it. */
export function TalkScreen({ initial }: { initial: TalkView }) {
  const { view: now, setView, busy, error, act } = useTalk(initial);
  const view = now!;
  /** One they went back to. */
  const [at, setAt] = useState<string | null>(null);
  const [moved, setMoved] = useState(false);
  const router = useRouter();
  /** What they see while questions are left: those, or the lines from what they said so far. */
  const [resting, setResting] = useState(Boolean(initial.lines));
  const [added, setAdded] = useState<Added | null>(null);
  const open = view.questions.filter((q) => q.state === "open");
  const q = view.questions.find(({ id }) => id === at) ?? open[0];

  if (q && !resting) {
    const place = view.questions.indexOf(q);
    const nth = count(view.questions, q.id);
    const where = !nth ? "One more thing about that" : open.length ? `${nth}, about ${open.length === 1 ? "a minute" : `${open.length} minutes`} left` : nth;
    const go = (id: string | null) => { setMoved(true); setAt(id); };
    return (
      <div className="page-edge page-top pb-24"><div className="max-w-sentence">
        <OneQuestion key={q.id} q={q} place={where} first={place === 0} moved={moved} busy={busy} error={error} act={act} onBack={() => (place > 0 ? go(view.questions[place - 1].id) : router.push("/you"))} onward={() => go(null)} />
        <p className="mt-10 border-t border-line pt-4 text-sm text-quiet">Everything you say is saved. <Press type="button" disabled={busy} onClick={async () => { if (await act({ do: "stop" })) setResting(true); }} className="min-h-11 link">Stop for today</Press></p>
      </div></div>
    );
  }
  const tale = view.stories > 0 && <p className="mt-4">{view.stories === 1 ? "A story for your interviews waits" : `${view.stories} stories for your interviews wait`} for your yes. <Link href="/you/work" className="link">Read {view.stories === 1 ? "it" : "them"}</Link></p>;
  const goOn = open.length > 0 && <Button variant={added ? "primary" : "secondary"} onClick={() => { setResting(false); setAdded(null); }}>Continue with the questions</Button>;
  if (view.lines?.length) {
    const done = async (put: Added) => { setAdded(put); setView(await fetch("/api/you/talk").then((res) => res.json() as Promise<TalkView>).catch(() => ({ ...view, lines: null }))); };
    return (
      <Room>
        <Title className="mb-3">{view.lines.length === 1 ? "One new line for your CV" : "New lines for your CV"}</Title>
        <Lines entries={view.lines} talk onAdded={done} onNone={() => act({ do: "none" })} />
        {tale}
        {error && <Note kind="problem" title={error} className="mt-4" />}
      </Room>
    );
  }
  if (view.problem && !view.writing && !view.planning) {
    return (
      <Room>
        <Title>{view.problem.limit ? "I am waiting for Claude" : "I had to stop"}</Title>
        <Note kind={view.problem.limit ? "plain" : "problem"} title={view.problem.message} className="mt-6" action={view.problem.limit ? <SwitchAccount /> : !view.problem.final && <Button size="sm" disabled={busy} onClick={() => act({ do: "retry" })}>Try again</Button>}>{view.problem.limit ? view.problem.plan ? `I choose what to ask you ${whenBack(view.problem.message)}. You can close this page, and find my questions later on the You page.` : `What you told me is saved. I write new lines for your CV from it ${whenBack(view.problem.message)}, and they will be on Today. You can close this page.` : !view.problem.plan && "What you told me is saved."}</Note>
      </Room>
    );
  }
  if (view.planning) {
    return (
      <Room>
        <Title>I am choosing what to ask you</Title>
        <Steps steps={[{ words: "I am reading your CV and everything you told me, so that I ask only what they do not say. This takes less than a minute, and my questions wait here if you leave.", done: false }]} stopped={false} className="letters" />
      </Room>
    );
  }
  if (view.writing) {
    return (
      <Room>
        <Title>{open.length ? "Good. We go on whenever you like." : "Thank you. That is all I wanted to ask."}</Title>
        {added && <div className="mt-6"><AddedNote added={added} /></div>}
        <p data-said data-wait className="at-work mt-3 text-pretty text-quiet">I am writing lines for your CV from what you told me. <Takes seconds={60} /> They will be on Today too.</p>
        {goOn && <div className="mt-6">{goOn}</div>}
      </Room>
    );
  }
  const talked = view.questions.length > 0;
  return (
    <Room>
      <Title>{open.length ? "We go on whenever you like" : talked ? "That is all I wanted to ask" : "I have nothing to ask you"}</Title>
      {added && <div className="mt-6"><AddedNote added={added} /></div>}
      <p className="mt-3 text-pretty text-quiet">{open.length ? `${left(open.length)} left. What you told me so far is saved.` : talked ? "What you told me is saved. I use it whenever I write for you, and you can change it on the You page." : "Your CV already says what came of your work."}</p>
      {tale}
      <div className="mt-6 flex flex-wrap gap-2">
        {goOn || (!added && <Link href="/you/cv" className={buttonVariants()}>Open your CV</Link>)}
        {!open.length && talked && <Button variant={added ? "secondary" : "ghost"} disabled={busy} onClick={() => { setResting(false); return act({ do: "again" }); }}>Ask me more</Button>}
      </div>
      {error && <Note kind="problem" title={error} className="mt-6" />}
    </Room>
  );
}

const Room = ({ children }: { children: React.ReactNode }) => <div className="page-edge page-top pb-24"><Back href="/you" label="You" /><div className="max-w-reading">{children}</div></div>;
