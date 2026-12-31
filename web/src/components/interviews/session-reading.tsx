"use client";

import { createContext, useContext, useState } from "react";
import Link from "next/link";
import { useRouter } from "@/lib/use-router";
import { showHere } from "@/lib/use-opener";
import { Button, buttonVariants } from "@/components/ui/button";
import { Fold } from "@/components/ui/fold";
import { Head } from "@/components/ui/head";
import { Note } from "@/components/ui/note";
import { Skeleton } from "@/components/ui/skeleton";
import { Takes } from "@/components/ui/takes";
import { byQuestion, dayWords, restWords, roundWords } from "@/lib/interviews/words.mjs";
import type { NewStory, Practice, PracticeDebrief, Real, RealDebrief, Thanks, Verdict } from "@/lib/interviews/types";
import { useCommand } from "@/lib/use-command";
import { DeleteButton } from "./delete-button";
import { today } from "@/components/applications/band";
import { unnamed } from "@/lib/applications.mjs";
import { StoryWords } from "./story-words";
import { Coded, Question, Stopped, WithGaps } from "./feedback";
import { Beside, FoldRow } from "./pane";
import { placeOf, startPractice } from "./start";
import { send } from "./use-session";

const MOVE_ON = { yes: "Yes, I would take you to the next round.", close: "Almost, but not yet.", no: "Not yet." } as const;
const WENT = { strong: "Strong", fair: "Fair", gap: "Weak" } as const;

/** One level under the title above it: the name of the round beside the list, or the heading of its own page. */
const Level = createContext<"h2" | "h3">("h2");
function Title({ children }: { children: string }) {
  const Heading = useContext(Level);
  return <Heading className="text-lg font-semibold">{children}</Heading>;
}

/** A finished practice round or a real interview: the debrief first, then every question. `day`: when they meet this company, if it is still ahead. */
export function SessionReading({ session, day = null, roundName, thanks = null, act, error, gone, inList = false, onDeleted }: {
  session: Practice | Real; day?: string | null; roundName: string | null; thanks?: Thanks | null; act: (body: Record<string, unknown>) => Promise<boolean>; error: string | null; /** It was deleted somewhere else. */ gone: boolean; inList?: boolean; onDeleted?: () => void;
}) {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const leave = onDeleted ?? (() => router.push("/interviews"));
  const { working, problems, job } = session;
  const practice = session.kind === "practice";
  // After a practice without stops, the last answers are read now.
  const [all, unread] = practice ? [session.turns.length, session.turns.filter((turn) => !turn.feedback).length] : [0, 0];

  // A round that went well is behind them. The place it came from names the next one.
  const over = practice && session.debrief?.move_on === "yes";
  // The evening before, one more round does harm, so nothing green asks for it, and no next round is named.
  const rest = practice && session.ended && new Date(session.ended).toLocaleDateString("en-CA") === today() ? restWords(day, true) : null;
  const again = async () => setProblem(await startPractice(router, { ...(practice ? { round: session.round, story: session.story ?? undefined, short: session.short, spot: session.spot } : { after: session.id }), n: job?.n ?? null, track: session.track }));

  const next = (session.round || job?.n) && (practice ? "Practise again" : "Practise for the next round");
  // A thank-you counts within a day, and practice can wait. I write it as soon as I have gone through the talk, with what is worth saying in it.
  const thank = !practice && thanks?.due === session.date;
  const thanked = !practice && Boolean(thanks?.sent && thanks.sent >= session.date);
  const onward = thank && job?.n ? !working.debrief && { href: `/applications/${job.n}#next`, title: session.debrief ? "Read your thank-you" : "Write your thank-you" } : over && !rest && (practice && session.short ? { href: "/", title: "Back to Today" } : { href: job?.n ? placeOf(session) : "/interviews", title: "Go to the next round" });
  const keys = useCommand(onward ? { id: "go-on", title: onward.title, main: true, run: () => router.push(onward.href) } : next && !rest && !thank && { id: "practise", title: next, main: true, run: again });

  const title = practice ? `${roundName}: how you did` : unnamed(`Your interview at ${job?.company ?? "?"}`);
  const head = (
    <Head
      {...(inList ? { level: "h2" as const } : { back: { href: placeOf(session), label: "Interviews" } })}
      tile={job?.company} title={title}
      facts={<>
        {practice && job && <span>{unnamed(`${job.company}, ${job.title}`)}</span>}
        {practice && session.spot && session.spot !== roundName && <span>To practise: {session.spot}</span>}
        {!practice && roundName && <span>{roundName}</span>}
        <span>{dayWords(practice ? new Date(session.at).toLocaleDateString("en-CA") : session.date)}</span>
      </>}
    >
      {onward && <Link href={onward.href} aria-keyshortcuts={keys} className={buttonVariants({ variant: "primary" })}>{onward.title}</Link>}
      {next && <Button variant={onward || over || rest || thank ? "secondary" : "primary"} aria-keyshortcuts={onward || over || rest || thank ? undefined : keys} onClick={again}>{next}</Button>}
    </Head>
  );
  const body = (
    <>
      {/* The button that brought it can be far below. */}
      {(error ?? problem) && <div ref={showHere}><Note kind="problem" title={(error ?? problem)!} action={gone && <Button size="sm" variant="secondary" onClick={leave}>Back to Interviews</Button>} /></div>}
      {rest && <Note title={rest} />}
      {/* It is there before the wait and after it, so a screen reader hears that the wait is over. */}
      <p role="status" className="sr-only">{session.debrief && !working.debrief ? "How you did is on this page now." : ""}</p>
      {working.debrief && !gone && (
        <div data-said data-wait>
          <p className="at-work text-quiet">{unread ? `Reading your answers, ${all - unread} of ${all} done. This takes about half a minute for each.` : practice ? <>Writing down how you did. <Takes seconds={30} /></> : <>Going through what happened. <Takes seconds={60} /></>} It continues if you leave.</p>
          <div className="mt-4 space-y-3"><Skeleton className="h-8 w-full" /><Skeleton className="h-8 w-4/5" /><Skeleton className="h-40 w-full" /></div>
        </div>
      )}
      {problems.debrief && !working.debrief && <Stopped problem={problems.debrief} what="I could not finish writing how you did." safe={practice ? "Your answers are saved." : "What you told me is saved."} onRetry={() => act({ do: "debrief" })} />}
      {session.debrief && !working.debrief && (session.kind === "practice"
        ? <PracticeDebriefBody debrief={session.debrief} before={typeof session.last_time === "string" ? session.last_time : null} back={session.back} />
        : <RealDebriefBody debrief={session.debrief} job={job} hints={!thank && !thanked} />)}
      {session.debrief?.new_story && !working.debrief && <KeepStory session={session.id} story={session.debrief.new_story} from={practice ? `Practice: ${roundName}` : unnamed(`Interview at ${job?.company ?? "?"}`)} kept={session.kept} />}
      {session.kind === "practice" ? (
        <section>
          <Title>Every question</Title>
          <ol role="list" className="divide-y divide-line">
            {byQuestion(session.turns).map((tries, i) => <Question key={i} number={i + 1} tries={tries} over={Boolean(session.debrief)} />)}
          </ol>
        </section>
      ) : (
        <Fold title="What you told me"><p className="whitespace-pre-line break-words text-sm">{session.told}</p></Fold>
      )}
      <div className="-mx-4"><DeleteButton url={`/api/interviews/${session.id}`} onDeleted={leave} onProblem={setProblem} /></div>
    </>
  );
  return (
    <Level value={inList ? "h3" : "h2"}>
      {inList ? <Beside name={title} head={head}>{body}</Beside> : <article>{head}<div className="page-edge pb-24 pt-6 @reading:pt-10"><div className="max-w-reading space-y-10">{body}</div></div></article>}
    </Level>
  );
}

function Points({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <Title>{title}</Title>
      <ul role="list" className="rows">{items.map((item) => <li key={item}><Coded text={item} /></li>)}</ul>
    </div>
  );
}

/** Words to say, made from their own facts. */
const Better = ({ title, children }: { title: string; children: string }) => <div className="mt-3 rounded-2xl bg-soft px-5 py-4 text-sm"><p className="font-semibold">{title}</p><p className="mt-1"><WithGaps text={children} /></p></div>;

/** `before` is what the debrief of the same round said the last time. `back`: when what a short exercise was about comes back, null once it is over. */
function PracticeDebriefBody({ debrief: d, before, back }: { debrief: PracticeDebrief; before: Verdict | null; back?: string | null }) {
  const good = [...(d.improved ?? []), ...d.ready];
  const words = (verdict: Verdict) => roundWords({ score: null, verdict }).toLowerCase();
  return (
    <>
      <div>
        <p className="text-lg leading-relaxed"><strong>{MOVE_ON[d.move_on]}</strong> <Coded text={d.headline} /></p>
        {before && <p className="mt-3 text-sm">This round last time: {words(before)}. This time: {words(d.move_on)}.</p>}
        {back !== undefined && <p className="mt-3 text-sm">{!back ? "This has gone well often enough. I will not bring it back." : back <= today() ? "It is time to practise this again." : `I bring this back from ${dayWords(back)}, on a day when nothing is urgent.`}</p>}
      </div>
      {d.say_better && d.say_better.length > 0 && (
        <section>
          <Title>What to say better</Title>
          <ul role="list" className="rows">
            {d.say_better.map(({ said, better }) => <li key={said} className="space-y-1"><p className="text-sm text-quiet">You said: “{said}”</p><p><span className="font-semibold">Say:</span> <WithGaps text={better} /></p></li>)}
          </ul>
        </section>
      )}
      {good.length > 0 && <Points title="What already works" items={good} />}
      {d.move_on !== "yes" && d.not_ready.length > 0 && <Points title="What is not ready yet" items={d.not_ready.slice(0, 3)} />}
      <section>
        <Title>{d.work_on.length === 1 ? "Work on this" : "Work on these"}</Title>
        <ol role="list" className="rows">
          {d.work_on.map(({ what, how, kind, better }, i) => (
            <li key={what} className="flex items-baseline gap-3">
              <span className="text-sm tabular-nums">{i + 1}</span>
              <div className="min-w-0 flex-1"><p className="font-semibold"><Coded text={what} /></p>{kind === "never_done" && <p className="text-sm text-quiet">If you have not done this yet, do it once first.</p>}<p><Coded text={how} /></p>{better && <Better title="Say it like this">{better}</Better>}</div>
            </li>
          ))}
        </ol>
      </section>
      {d.stories.length > 0 && (
        <section>
          <Title>Stories to prepare</Title>
          <ul role="list" className="rows">
            {d.stories.map(({ story, use_for, add }) => (
              <li key={story}>
                <Link href={`/interviews?story=${encodeURIComponent(story)}`} className="link @max-reading:link-alone">{story}</Link>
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

/** `hints`: what to say in a thank-you that I do not write, such as for a company that is not on their list. */
function RealDebriefBody({ debrief: d, job, hints }: { debrief: RealDebrief; job: Real["job"]; hints: boolean }) {
  return (
    <>
      <p className="text-lg leading-relaxed">{d.headline}</p>
      <section>
        <Title>Do this next</Title>
        <ol role="list" className="rows">
          {d.do_next.map((item, i) => <li key={item} className="flex items-baseline gap-3"><span className="text-sm tabular-nums">{i + 1}</span><span>{item}</span></li>)}
        </ol>
        {d.hear_by && <p className="mt-3 text-sm">They said they would write by {dayWords(d.hear_by)}.</p>}
      </section>
      {hints && d.thank_you && d.thank_you.length > 0 && (
        <div>
          <Points title="For your thank-you" items={d.thank_you} />
          {job?.n && <p className="mt-1 text-sm"><Link href={`/applications/${job.n}#next`} className="link-alone">Go to your application</Link></p>}
        </div>
      )}
      <section>
        <Title>What they asked</Title>
        <ul role="list" className="divide-y divide-line">
          {d.questions.map((q, i) => (
            <li key={i}>
              <FoldRow open={q.went === "gap"} title={q.question} side={WENT[q.went]} className="space-y-3 text-sm">
                {q.said && <p><strong>You said:</strong> {q.said}</p>}
                {q.missing && <p><strong>Missing:</strong> {q.missing}</p>}
                {q.build && <p><strong>You have not done this yet, so build it before next time:</strong> {q.build}</p>}
                {q.better && <Better title="Next time">{q.better}</Better>}
              </FoldRow>
            </li>
          ))}
        </ul>
      </section>
      {d.next_round.length > 0 && <Points title="Expect these next" items={d.next_round} />}
      <div>
        {d.they_care_about.length > 0 && (
          <FoldRow title="What they care about">
            <ul role="list" className="space-y-4">
              {d.they_care_about.map((x) => <li key={x.what}><p className="font-semibold">{x.what}</p>{x.quote && <p className="my-1 border-l-2 border-line pl-4 text-sm">&ldquo;{x.quote}&rdquo;</p>}<p className="text-sm">Talk about: {x.use}</p></li>)}
            </ul>
          </FoldRow>
        )}
        {d.about_them.length > 0 && (
          <FoldRow title="What it says about them">
            <ul role="list" className="space-y-4">
              {d.about_them.map((x) => <li key={x.sign}><p>{x.sign}</p><p className="my-1 border-l-2 border-line pl-4 text-sm">&ldquo;{x.quote}&rdquo;</p><p className="text-sm">Ask next time: {x.ask}</p></li>)}
            </ul>
          </FoldRow>
        )}
      </div>
    </>
  );
}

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
      <Title>{title ? "The story you told" : "You told a story you have not saved"}</Title>
      <div className="mt-3 rounded-2xl bg-soft px-5 py-4">
        <p className="font-semibold">{story.title}</p>
        <StoryWords story={story} />
      </div>
      {problem && <p role="alert" className="mt-2 text-sm font-medium text-problem">{problem}</p>}
      <div className="mt-4" role="status">{title ? <p className="text-sm"><span className="font-semibold text-good">Kept in your stories.</span> <Link href={`/interviews?story=${encodeURIComponent(title)}`} className="link">Open it</Link>. If your CV does not say it yet, <Link href="/you/work" className="link">look for what is missing</Link>.</p> : <Button variant="secondary" onClick={keep} disabled={saving}>Keep this story</Button>}</div>
    </section>
  );
}
