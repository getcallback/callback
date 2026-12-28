"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { StoryWords } from "@/components/interviews/story-words";
import { SwitchAccount } from "@/components/settings/claude";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/page";
import { useRouter } from "@/lib/use-router";
import { whenBack } from "@/lib/when-back.mjs";
import type { Found } from "@/lib/you/types";
import { Add } from "./add";
import { Finder } from "./finder";
import { AddedNote, Lines, type Added } from "./lines";
import { send } from "./post";

/** As many lines as they can weigh at once. The next ones come when these are settled. */
const AT_A_TIME = 8;
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const names = (all: string[]) => (all.length < 2 ? all.join() : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`);

/** The ways to add to their work: they tell me, I look myself, or I ask them. What I found waits above that. */
export function YourWork({ initial, hasGithub, folders, open }: { initial: Found; hasGithub: boolean; folders: string[]; open: number }) {
  const router = useRouter();
  const [view, setView] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<Added | null>(null);
  /** What I say once, about their last press. */
  const [said, setSaid] = useState<React.ReactNode>(null);
  const [place, setPlace] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const toTop = () => requestAnimationFrame(() => { top.current?.focus({ preventScroll: true }); top.current?.scrollIntoView({ block: "start" }); });
  /** What waits for them now, and the list below it. */
  const show = useCallback((next: Found) => { setView(next); router.refresh(); }, [router]);
  const look = useCallback(async () => { const next = await fetch("/api/you/work", { cache: "no-store" }).then((res) => (res.ok ? (res.json() as Promise<Found>) : null)).catch(() => null); if (next) show(next); }, [show]);
  const act = async <T,>(body: { do: string; [more: string]: unknown }) => {
    const { data, error: wrong } = await send<Found & T>("/api/you/work", body);
    setError(wrong);
    setSaid(null);
    setAdded(null);
    if (data) show(data);
    return data;
  };

  const every = view.reading ? 2_000 : view.problem?.limit ? 15_000 : null;
  useEffect(() => {
    if (!every) return;
    const timer = setInterval(async () => {
      const next = await fetch("/api/you/work", { cache: "no-store" }).then((res) => (res.ok ? (res.json() as Promise<Found>) : null)).catch(() => null);
      if (!next) return;
      if (next.reading || next.problem) { setView(next); return; }
      show(next);
      if (!next.entries.length && !next.stories.length) setSaid(<Note className="mb-6" title="I read it, and found no new line for your CV.">{next.asked > 0 && <>What you know about it can still make one. <Link href="/you/talk" className="link">Answer {many(next.asked, "question")}</Link></>}</Note>);
    }, every);
    return () => clearInterval(timer);
  }, [every, show]);

  const lines = view.entries.slice(0, AT_A_TIME);
  const found = view.reading || view.problem || lines.length || view.stories.length || view.left.length;
  return (
    <>
      <div ref={top} tabIndex={-1} className="max-w-reading scroll-mt-6 focus-visible:outline-none!">
        <div role="status">{said}{added && <AddedNote added={view.cvs.length ? { ...added, cvs: null } : added} />}</div>
        {error && <Note kind="problem" title={error} className="mb-6" />}
        {view.cvs.length > 0 && <Update cvs={view.cvs} act={act} onSaid={setSaid} />}
      </div>
      {found ? (
        <Section id="found" title={view.reading ? "I am looking through your work" : lines.length ? `I found ${many(view.entries.length, "line")} for your CV` : view.problem ? "I have not finished looking" : view.stories.length ? `I found ${many(view.stories.length, "story", "stories")} for your interviews` : "What I could not read"}>
          <div className="max-w-reading">
            {view.reading && <p data-said data-wait className="text-quiet"><span className="animate-breathe">{view.step ?? "I start in a moment"}.</span> This takes a minute or two. You can close this page: what I find waits here, and Today says so.</p>}
            {view.problem && <Note kind={view.problem.limit ? "plain" : "problem"} title={view.problem.message} action={view.problem.limit ? <SwitchAccount /> : <Button size="sm" variant="secondary" onClick={() => act({ do: "again" })}>Try again</Button>}>{view.problem.limit && `I go on by myself ${whenBack(view.problem.message)}. `}What I have read stays read.</Note>}
            {!view.reading && lines.length > 0 && (
              <>
                {view.entries.length > lines.length && <p className="mb-3 text-quiet">The strongest {lines.length} come first. The others follow when you have settled these.</p>}
                <Lines key={lines.map(({ entry }) => entry).join()} entries={lines} found onNone={() => act({ do: "drop", entries: lines.map(({ entry }) => entry) })} onAdded={(now) => { setAdded(now); setSaid(null); void look(); toTop(); }} />
              </>
            )}
            {!view.reading && view.stories.length > 0 && (
              <div className={lines.length ? "mt-10" : undefined}>
                {lines.length > 0 && <h3 className="font-semibold">{view.stories.length === 1 ? "A story" : "Stories"} for your interviews</h3>}
                <p className="text-sm text-quiet">Keep the ones that are true. You can change every word later, and fill in what is yours to add.</p>
                <ul className="rows mt-1">
                  {view.stories.map((story) => (
                    <li key={story.title}>
                      <details>
                        <summary className="font-medium wrap-anywhere">{story.title}<span className="sr-only">, </span> <span className="font-normal text-quiet">{story.theme}</span></summary>
                        <StoryWords story={story} />
                      </details>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <Button size="sm" variant="secondary" aria-label={`Keep the story: ${story.title}`} onClick={async () => { const kept = (await act<{ kept: string }>({ do: "keep", title: story.title }))?.kept; if (kept) setSaid(<Note kind="good" className="mb-6" title="Kept in your stories." action={<Link href={`/interviews?story=${encodeURIComponent(kept)}`} className="min-h-8 link text-sm">Open it</Link>} />); }}>Keep it</Button>
                        <Button size="sm" variant="ghost" aria-label={`Leave out the story: ${story.title}`} onClick={() => act({ do: "drop", title: story.title })}>Leave it out</Button>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {!view.reading && view.left.length > 0 && (
              <details open={!lines.length && !view.stories.length} className="mt-6 text-sm">
                <summary className="font-medium">{many(view.left.length, "thing")} I could not read</summary>
                <ul className="space-y-2">{view.left.map(({ id, name, why }) => <li key={id}><span className="font-medium">{name}</span> <span className="text-quiet">{why}</span></li>)}</ul>
                <Button size="sm" variant="ghost" className="mt-2" onClick={() => act({ do: "seen" })}>Clear this</Button>
              </details>
            )}
          </div>
        </Section>
      ) : null}
      <Section id="add" title="Add something you did">
        <Add quiet={!view.reading && lines.length > 0} onPlace={(where) => { setPlace(where); requestAnimationFrame(() => document.getElementById("look")?.scrollIntoView({ block: "start" })); }} onChange={look} />
      </Section>
      <Section id="look" title="Or let me find it" intro="It is easy to forget what you have done. I look at what is there, you say what I may read, and I tell you the exact lines to add.">
        <Finder key={place} place={place} hasGithub={hasGithub} folders={folders} open={open} reading={view.reading} act={act} onRead={toTop} />
      </Section>
    </>
  );
}

/** CVs that are written and not sent, for jobs that ask for what they have just added, or with much white on the page. */
function Update({ cvs, act, onSaid }: { cvs: Found["cvs"]; act: <T>(body: { do: string; numbers: string[] }) => Promise<(Found & T) | null>; onSaid: (said: React.ReactNode) => void }) {
  const [busy, setBusy] = useState(false);
  const one = cvs.length === 1;
  const update = async (numbers: string[]) => {
    setBusy(true);
    const data = await act<{ busy: string[] }>({ do: "update", numbers });
    setBusy(false);
    if (!data || !numbers.length) return;
    onSaid(data.busy.length ? <Note className="mb-6" title={`I am still at work on your CV for ${names(data.busy)}.`}>Press the button again when that one is ready.</Note>
      : <Note kind="good" className="mb-6" title={one ? `I am writing your CV for ${cvs[0].company} again.` : `I am writing ${cvs.length} CVs again.`}>Today says when {one ? "it is" : "each one is"} ready.</Note>);
  };
  return (
    <Note inText className="mb-10" title={`What you added would help ${one ? "a CV" : `${cvs.length} CVs`} you have not sent yet`} action={<span className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" disabled={busy} onClick={() => update(cvs.map(({ n }) => n))}>Write {one ? "it" : "them"} again</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => update([])}>Leave {one ? "it" : "them"}</Button></span>}>
      {one ? "It is the one" : "They are the ones"} for {names(cvs.map(({ company }) => company))}. I start from {one ? "the page" : "each page"} as it is now. A CV you have sent never changes.
    </Note>
  );
}
