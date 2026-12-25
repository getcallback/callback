"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "@/lib/use-router";
import { Button } from "@/components/ui/button";
import { Fold } from "@/components/ui/fold";
import { Head } from "@/components/ui/head";
import { Note } from "@/components/ui/note";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";
import { byQuestion, dayWords, roundWords } from "@/lib/interviews/words.mjs";
import type { NewStory, Practice, PracticeDebrief, Real, RealDebrief, Verdict } from "@/lib/interviews/types";
import { DeleteButton } from "./delete-button";
import { Coded, Question, Stopped, WithGaps } from "./feedback";
import { FoldRow } from "./pane";
import { startPractice } from "./start";
import { send } from "./use-session";

const MOVE_ON = { yes: "Yes, I would take you to the next round.", close: "Almost, but not yet.", no: "Not yet. Here is what would change that." } as const;
const WENT = { strong: "Strong", fair: "Fair", gap: "Weak" } as const;

/** A finished practice round or a real interview: the debrief first, then every question. */
export function SessionReading({ session, roundName, act, error, inList = false, onDeleted }: {
  session: Practice | Real; roundName: string | null; act: (body: Record<string, unknown>) => Promise<boolean>; error: string | null; inList?: boolean; onDeleted?: () => void;
}) {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const { working, problems, job } = session;
  const practice = session.kind === "practice";

  const again = async () => setProblem(await startPractice(router, { ...(practice ? { round: session.round } : { after: session.id }), n: job?.n ?? null, track: session.track }));

  return (
    <article className={inList ? "flex h-full min-h-0 flex-col" : undefined}>
      <Head
        {...(inList ? { level: "h2" as const } : { back: { href: "/interviews", label: "Interviews" } })}
        tile={job?.company} title={practice ? `${roundName}: how you did` : `Your interview at ${job?.company}`}
        facts={<>
          {practice && job && <span>{job.company}, {job.title}</span>}
          {!practice && roundName && <span>{roundName}</span>}
          <span>{dayWords(practice ? new Date(session.at).toLocaleDateString("en-CA") : session.date)}</span>
        </>}
      >
        {(session.round || job?.n) && <Button onClick={again}>{practice ? "Practise again" : "Practise for the next round"}</Button>}
        <DeleteButton url={`/api/interviews/${session.id}`} onDeleted={onDeleted ?? (() => router.push("/interviews"))} onProblem={setProblem} />
      </Head>
      <div className={cn("page-edge", inList ? "reading" : "pb-24 pt-6 md:pt-10")}>
        <div className="max-w-reading space-y-10">
          {(error ?? problem) && <Note kind="problem" title={(error ?? problem)!} />}
          {working.debrief && (
            <div role="status" data-wait>
              <p className="text-quiet">{practice ? "Writing down how you did. This takes about 20 seconds." : "Going through what happened. This takes about half a minute."} It continues if you leave.</p>
              <div className="mt-4 space-y-3"><Skeleton className="h-8 w-full" /><Skeleton className="h-8 w-4/5" /><Skeleton className="h-40 w-full" /></div>
            </div>
          )}
          {problems.debrief && !working.debrief && <Stopped problem={problems.debrief} what="I could not finish writing how you did." safe={practice ? "Your answers are saved." : "What you told me is saved."} onRetry={() => act({ do: "debrief" })} />}
          {session.debrief && !working.debrief && (session.kind === "practice"
            ? <PracticeDebriefBody debrief={session.debrief} before={typeof session.last_time === "string" ? session.last_time : null} />
            : <RealDebriefBody debrief={session.debrief} job={job} />)}
          {session.debrief?.new_story && !working.debrief && <KeepStory session={session.id} story={session.debrief.new_story} from={practice ? `Practice: ${roundName}` : `Interview at ${job?.company}`} kept={session.kept} />}
          {session.kind === "practice" ? (
            <section>
              <h3 className="text-lg font-semibold">Every question</h3>
              <ol className="divide-y divide-line">
                {byQuestion(session.turns.filter((turn) => turn.feedback)).map((tries, i) => <Question key={i} number={i + 1} tries={tries} />)}
              </ol>
            </section>
          ) : (
            <Fold title="What you told me"><p className="whitespace-pre-line break-words text-sm">{session.told}</p></Fold>
          )}
        </div>
      </div>
    </article>
  );
}

function Points({ title, items, none }: { title: string; items: string[]; none: string }) {
  return (
    <div>
      <h3 className="font-semibold">{title}</h3>
      {items.length ? <ul className="rows text-sm">{items.map((item) => <li key={item}><Coded text={item} /></li>)}</ul> : <p className="mt-1 text-sm text-quiet">{none}</p>}
    </div>
  );
}

/** Words to say, made from their own facts. */
const Better = ({ title, children }: { title: string; children: string }) => <div className="mt-3 rounded-2xl bg-soft px-5 py-4 text-sm"><p className="font-semibold">{title}</p><p className="mt-1"><WithGaps text={children} /></p></div>;

const KINDS = { told_badly: "You have done this, and the answer did not show it.", never_done: "You have not done this yet, so build or measure it first." } as const;

/** `before` is what the debrief of the same round said the last time. */
function PracticeDebriefBody({ debrief: d, before }: { debrief: PracticeDebrief; before: Verdict | null }) {
  const words = (verdict: Verdict) => roundWords({ score: null, verdict }).toLowerCase();
  return (
    <>
      <div>
        <p className="text-lg leading-relaxed"><strong>{MOVE_ON[d.move_on]}</strong> <Coded text={d.headline} /></p>
        {before && <p className="mt-3 text-sm">Last time this round was {words(before)}. This time it was {words(d.move_on)}.</p>}
      </div>
      {d.say_better && d.say_better.length > 0 && (
        <section>
          <h3 className="text-lg font-semibold">What to say better</h3>
          <ul className="rows">
            {d.say_better.map(({ said, better }) => <li key={said} className="space-y-1"><p className="text-sm text-quiet">You said: “{said}”</p><p><span className="font-semibold">Say:</span> <WithGaps text={better} /></p></li>)}
          </ul>
        </section>
      )}
      {d.improved && d.improved.length > 0 && <Points title="Better than before" items={d.improved} none="" />}
      <section>
        <h3 className="text-lg font-semibold">{d.work_on.length === 1 ? "Work on this" : "Work on these"}</h3>
        <ol className="rows">
          {d.work_on.map(({ what, how, kind, better }, i) => (
            <li key={what} className="flex items-baseline gap-3">
              <span className="text-sm tabular-nums">{i + 1}</span>
              <div><p className="font-semibold"><Coded text={what} /></p>{kind && kind !== "habit" && <p className="text-sm text-quiet">{KINDS[kind]}</p>}<p><Coded text={how} /></p>{better && <Better title="Say it like this">{better}</Better>}</div>
            </li>
          ))}
        </ol>
      </section>
      <div className="grid gap-x-10 gap-y-6 sm:grid-cols-2">
        <Points title="Ready" items={d.ready} none="Nothing here is good enough for the real one yet." />
        <Points title="Not ready" items={d.not_ready} none="Nothing here would lose you the job." />
      </div>
      {d.stories.length > 0 && (
        <section>
          <h3 className="text-lg font-semibold">Stories to prepare</h3>
          <ul className="rows">
            {d.stories.map(({ story, use_for, add }) => (
              <li key={story}>
                <Link href={`/interviews?story=${encodeURIComponent(story)}`} className="link">{story}</Link>
                <p className="text-sm">{use_for}</p>
                {add && <p className="text-sm text-quiet">Still needs: {add}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function RealDebriefBody({ debrief: d, job }: { debrief: RealDebrief; job: Real["job"] }) {
  return (
    <>
      <p className="text-lg leading-relaxed">{d.headline}</p>
      <section>
        <h3 className="text-lg font-semibold">Do this next</h3>
        <ol className="rows">
          {d.do_next.map((item, i) => <li key={item} className="flex items-baseline gap-3"><span className="text-sm tabular-nums">{i + 1}</span><span>{item}</span></li>)}
        </ol>
        {d.hear_by && <p className="mt-3 text-sm">They said they would write by {dayWords(d.hear_by)}.</p>}
      </section>
      {d.thank_you && d.thank_you.length > 0 && (
        <div>
          <Points title="For your thank-you" items={d.thank_you} none="" />
          {job?.n && <p className="mt-3 text-sm"><Link href={`/applications/${job.n}#next`} className="link">Go to your application at {job.company}</Link></p>}
        </div>
      )}
      <section>
        <h3 className="text-lg font-semibold">What they asked</h3>
        <ul className="divide-y divide-line">
          {d.questions.map((q, i) => (
            <li key={i}>
              <FoldRow open={q.went === "gap"} title={q.question} side={<span className={{ strong: "text-good", fair: "", gap: "font-semibold text-problem" }[q.went]}>{WENT[q.went]}</span>} className="space-y-3 text-sm">
                {q.said && <p><strong>You said:</strong> {q.said}</p>}
                {q.missing && <p><strong>Missing:</strong> {q.missing}</p>}
                {q.build && <p><strong>You have not done this yet, so build it before next time:</strong> {q.build}</p>}
                {q.better && <Better title="Next time">{q.better}</Better>}
              </FoldRow>
            </li>
          ))}
        </ul>
      </section>
      {d.they_care_about.length > 0 && (
        <section>
          <h3 className="text-lg font-semibold">What they care about</h3>
          <ul className="mt-3 space-y-4">
            {d.they_care_about.map((x) => <li key={x.what}><p className="font-semibold">{x.what}</p>{x.quote && <p className="my-1 border-l-2 border-link pl-3 text-sm">&ldquo;{x.quote}&rdquo;</p>}<p className="text-sm">Talk about: {x.use}</p></li>)}
          </ul>
        </section>
      )}
      {d.about_them.length > 0 && (
        <section>
          <h3 className="text-lg font-semibold">What it says about them</h3>
          <ul className="mt-3 space-y-4">
            {d.about_them.map((x) => <li key={x.sign}><p>{x.sign}</p><p className="my-1 border-l-2 border-link pl-3 text-sm">&ldquo;{x.quote}&rdquo;</p><p className="text-sm text-quiet">Ask next time: {x.ask}</p></li>)}
          </ul>
        </section>
      )}
      {d.next_round.length > 0 && <Points title="Expect these next" items={d.next_round} none="" />}
    </>
  );
}

const STORY_PARTS = [["situation", "The situation"], ["task", "Your job"], ["action", "What you did"], ["result", "What changed"], ["reflection", "What you learned"]] as const;

/** A story they told for the first time. It goes into their stories only when they press the button. `kept`: what their stories call it since. */
function KeepStory({ session, story, from, kept }: { session: string; story: NewStory; from: string; kept: string | null }) {
  const [title, setTitle] = useState(kept);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const keep = async () => {
    setSaving(true);
    const { data, error } = await send<{ title: string }>("/api/interviews/stories", { story, from, session });
    setProblem(error);
    setTitle(data?.title ?? null);
    setSaving(false);
  };
  return (
    <section>
      <h3 className="text-lg font-semibold">{title ? "The story you told" : "You told a story you have not saved"}</h3>
      <div className="mt-3 rounded-2xl bg-soft px-5 py-4">
        <p className="font-semibold">{story.title}</p>
        <dl className="mt-3 space-y-2 text-sm">{STORY_PARTS.map(([part, name]) => <div key={part}><dt className="inline font-semibold">{name}: </dt><dd className="inline">{story[part]}</dd></div>)}</dl>
      </div>
      {problem && <p role="alert" className="mt-2 text-sm font-medium text-problem">{problem}</p>}
      <div className="mt-4" role="status">{title ? <p className="text-sm"><span className="font-semibold text-good">Kept in your stories.</span> <Link href={`/interviews?story=${encodeURIComponent(title)}`} className="link">Open it</Link></p> : <Button variant="secondary" onClick={keep} disabled={saving}>Keep this story</Button>}</div>
    </section>
  );
}
