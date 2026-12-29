"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "@/lib/use-router";
import { ArrowLeft } from "lucide-react";
import { cn } from "@/lib/cn";
import { statusName } from "@/lib/statuses.mjs";
import { useAddress } from "@/lib/use-address";
import { useOnce } from "@/lib/use-once";
import { useTitle } from "@/lib/use-title";
import { dayAndPlace, isMissing, openTitle, pastWords, roundWords } from "@/lib/interviews/words.mjs";
import type { Application } from "@/lib/agent/types";
import { unnamed } from "@/lib/applications.mjs";
import type { Exercise, JobRow, PastRow, RoundSet, Start, Story, Tracks } from "@/lib/interviews/types";
import { callWords } from "@/components/applications/band";
import { PasteReply } from "@/components/applications/paste-reply";
import { ExercisePane } from "./exercise-pane";
import { JobPane } from "./job-pane";
import { Pane } from "./pane";
import { PastPane } from "./past-pane";
import { RealForm } from "./real-form";
import { RoundPane } from "./round-pane";
import { PlanFilePane, StoryPane } from "./story-pane";
import { startExercise, startPractice } from "./start";
import { Button } from "@/components/ui/button";
import { Filter } from "@/components/ui/field";
import { BACK } from "@/components/ui/back";
import { Tile } from "@/components/ui/tile";
import { backTo, escapes, readOn, TWO_PANES, walkRows } from "@/components/ui/pick-list";
import { Tabs } from "@/components/ui/tabs";

type Row = { key: string; tile?: string; title: string; sub: string; side?: string };
/** One with no rows and nothing to say about that is not shown. */
type Group = { title: string; rows: Row[]; empty?: string; tracks?: boolean };
type View = "practise" | "past" | "stories";

const viewOf = (key: string): View => (/^(past-|real$)/.test(key) ? "past" : /^(story-|plan$)/.test(key) ? "stories" : "practise");

/** `application` is the name other pages link with. */
const NAMES = { application: "job", round: "round", story: "story", past: "past" } as const;
const NOTHING = { application: null, round: null, story: null, past: null, open: null, job: null, view: null };

function keyIn(address: URLSearchParams) {
  for (const [name, kind] of Object.entries(NAMES)) {
    const value = address.get(name);
    if (value) return `${kind}-${name === "application" ? Number.parseInt(value, 10) : value}`;
  }
  return address.get("open");
}
function addressOf(key: string): Record<string, string> {
  const [, kind, value] = key.match(/^(job|round|story|past)-(.+)$/s) ?? [];
  return kind ? { [kind === "job" ? "application" : kind]: value } : { open: key };
}
const hrefOf = (key: string) => `/interviews?${new URLSearchParams(addressOf(key))}`;

type InterviewsData = { rounds: RoundSet; tracks: Tracks; jobs: JobRow[]; past: PastRow[]; stories: Story[]; plan: string; exercise: Exercise | null; /** Every one, for what a company wrote. */ applications: Pick<Application, "n" | "company" | "title" | "stage">[] };

function groupsOf(view: View, { rounds, jobs: all, past, stories, plan, exercise }: Omit<InterviewsData, "tracks" | "applications">): Group[] {
  const jobs = all.filter((job) => !job.closed);
  const stopped = (n: string | null) => past.filter((entry) => entry.kind === "practice" && !entry.ended && entry.n === n);
  const jobRow = (job: JobRow): Row => ({ key: `job-${job.n}`, tile: job.company, title: job.title, sub: unnamed(job.company), side: job.date ? callWords(job.date, job.time, job.there) : job.booked ? statusName(job.status) : stopped(job.n).length ? "Continue" : undefined });
  if (view === "past") {
    const row = (entry: PastRow): Row => ({
      key: `past-${entry.id}`, title: entry.title, sub: dayAndPlace(entry),
      side: entry.kind === "real" && entry.done ? undefined : pastWords(entry),
    });
    return [
      { title: "Real interviews", rows: [{ key: "real", title: "Go over what they asked", sub: "Tell me how it went. I will find the gaps." }, ...past.filter((p) => p.kind === "real").map(row)] },
      { title: "Practice", rows: past.filter((p) => p.kind === "practice" && (p.ended || p.answers > 0)).map(row), empty: "Rounds you practise show here, with what to work on." },
    ];
  }
  if (view === "stories") {
    return [
      { title: "Your stories", rows: stories.length
        ? stories.map((s) => ({ key: `story-${s.title}`, title: s.title, sub: s.theme || s.tags.join(", "), side: [s.situation, s.task, s.action, s.result, s.reflection].some(isMissing) ? "Unfinished" : undefined }))
        : [{ key: "round-behaviour", title: "Practise telling one", sub: "When it is a good one, I offer to keep it here." }] },
      ...(plan ? [{ title: "Your plan", rows: [{ key: "plan", title: "Practice plan", sub: "As you wrote it" }] }] : []),
    ];
  }
  return [
    { title: `If you have ${exercise?.minutes} minutes`, rows: exercise ? [{ key: "exercise", title: exercise.title, sub: exercise.spot ? "It went badly before" : "A short exercise", side: exercise.id ? "Continue" : "Start here" }] : [] },
    { title: "Coming up", rows: [...jobs.filter((job) => job.booked).map(jobRow), { key: "wrote", title: "Paste what a company wrote", sub: "I keep the day and plan your practice." }] },
    { title: "For any job", tracks: true, rows: rounds.likely.map((round) => {
      const last = past.find((entry) => entry.kind === "practice" && entry.round === round.id && entry.done);
      // An interview they have booked says itself which round to start with, and it can be another one.
      const first = round.id === rounds.start.id && !exercise && !jobs.some((job) => job.booked);
      return { key: `round-${round.id}`, title: round.name, sub: `About ${round.minutes} minutes`, side: stopped(null).some((entry) => entry.round === round.id) ? "Continue" : first ? "Start here" : last ? `Last time: ${roundWords(last).toLowerCase()}` : undefined };
    }) },
    { title: "Your applications", rows: jobs.filter((job) => !job.booked).map(jobRow) },
  ];
}

export function InterviewsScreen(data: InterviewsData) {
  const router = useRouter();
  const [address, change] = useAddress("/interviews");
  const picked = keyIn(address);
  const asked = address.get("view");
  const view: View = picked ? viewOf(picked) : asked === "past" || asked === "stories" ? asked : "practise";
  const [problem, setProblem] = useState<string | null>(null);
  useTitle(openTitle(address, data));
  const { rounds, tracks, jobs, past, stories, plan, exercise } = data;
  // A round that is not likely for this work is one press away, and shows by itself when a link opens it.
  const [open, setAll] = useState(false);
  const all = open || rounds.others.some((round) => `round-${round.id}` === picked);
  const groups = useMemo(() => groupsOf(view, { rounds: all ? { ...rounds, likely: [...rounds.likely, ...rounds.others.filter((round) => round.id !== "full")] as RoundSet["likely"] } : rounds, jobs, past, stories, plan, exercise }).filter((group) => group.rows.length > 0 || group.empty), [view, rounds, all, jobs, past, stories, plan, exercise]);
  const rows = groups.flatMap((group) => group.rows);
  // A closed application has no row here, and still opens from its own page.
  // With nothing picked, open the newest thing on a wide screen: a past round or an interview before a form.
  // A debrief can name a story they have renamed or deleted since, and Back can lead to a round they deleted. Another one in its place would mislead.
  const lost = /^(story|past)-/.test(picked ?? "") && !rows.some((row) => row.key === picked);
  const chosen = lost ? undefined : (rows.find((row) => row.key === picked) ?? (picked?.startsWith("job-") ? { key: picked } : null) ?? rows.find((row) => (row.key.startsWith("round-") ? row.key === `round-${rounds.start.id}` : !/^(real|wrote)$/.test(row.key))) ?? rows[0])?.key;
  const list = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  // A link can open a row far down its list.
  useLayoutEffect(() => {
    const row = list.current!.querySelector<HTMLElement>("[aria-current=true]");
    list.current!.scrollTop = row ? row.offsetTop - list.current!.clientHeight / 3 : 0;
  }, [view]);

  const pick = (key: string | null) => change({ ...NOTHING, ...(key ? addressOf(key) : { view }) });

  /** Read the lists again and show this, in one move. A refresh beside a change of address can bring back the old list. */
  const reopen = (at: Record<string, string>) => router.replace(`/interviews?${new URLSearchParams({ ...at, ...(address.has("track") && { track: rounds.track }) })}`);

  const views: [View, string][] = [["practise", "Practise"], ["past", "Past"], ["stories", "Stories"]];
  const once = useOnce();
  const start: Start = (round, n, more) => once(async () => setProblem(await startPractice(router, { round, n, track: rounds.track, ...more })));
  const [kind, value] = [chosen?.split("-")[0], chosen?.slice(chosen.indexOf("-") + 1) ?? ""];
  const every = [...rounds.likely, ...rounds.others];
  const round = kind === "round" ? every.find((r) => r.id === value) : undefined;
  const story = kind === "story" ? stories.find((s) => s.title === value) : undefined;
  return (
    <div className={TWO_PANES}>
      <div className={cn("flex min-h-0 flex-col lg:border-r lg:border-line", picked && "max-lg:hidden")}>
        <div className="page-top px-5 pb-3">
          <h1 className="text-2xl font-semibold">Interviews</h1>
          <Tabs label="Show" className="mt-3" value={view} options={views} onChange={(id) => change({ ...NOTHING, view: id })} />
        </div>
        <div ref={list} className="relative min-h-0 flex-1 overflow-y-auto px-2 pb-4" onKeyDown={(event) => { if ((event.target as HTMLElement).matches("[data-row]")) walkRows(event, list.current!, pane.current!, pick); }}>
          {groups.map((group) => (
            <section key={group.title} aria-label={group.title}>
              <div className="flex items-center px-3 pb-1 pt-6">
                <h2 className="text-sm font-semibold">{group.title}</h2>
                {group.tracks && <Filter aria-label="Kind of work" value={rounds.track} onChange={(event) => router.replace(`/interviews?track=${event.target.value}`)} className="-my-2">{Object.entries(tracks).map(([id, { name }]) => <option key={id} value={id}>{name}</option>)}</Filter>}
              </div>
              {group.rows.length === 0 && group.empty && <p className="px-3 py-1 text-sm text-quiet">{group.empty}</p>}
              <ul>
                {group.rows.map((row) => {
                  const on = row.key === chosen;
                  return (
                    <li key={row.key}>
                      <a
                        href={hrefOf(row.key)}
                        data-row={row.key}
                        aria-current={on ? "true" : undefined}
                        onClick={(event) => {
                          if (event.metaKey || event.ctrlKey || event.shiftKey) return;
                          event.preventDefault();
                          readOn(event, pane.current!);
                          pick(row.key);
                        }}
                        className={cn("row flex gap-3", on && "max-lg:not-hover:bg-transparent")}
                      >
                        {row.tile && <Tile name={row.tile} />}
                        <span className="min-w-0 flex-1">
                          <span className="line-clamp-2 text-sm font-medium">{row.title}</span>
                          <span className="flex flex-wrap justify-between gap-x-4 text-xs text-quiet">
                            <span className="min-w-0 truncate">{row.sub}</span>
                            <span>{row.side}</span>
                          </span>
                        </span>
                      </a>
                    </li>
                  );
                })}
              </ul>
              {group.tracks && !all && <Button variant="ghost" size="sm" className="mt-1" onClick={() => { setAll(true); backTo(list.current!, `round-${rounds.others.find((other) => other.id !== "full")!.id}`); }}>Show {rounds.others.length - 1} more rounds</Button>}
            </section>
          ))}
        </div>
      </div>
      {/* As in every list beside what it opens (pick-list.tsx): what they write about is what they picked. */}
      <div ref={pane} onInput={() => { if (!picked && chosen) pick(chosen); }} onKeyDown={(event) => escapes(event, list.current!, chosen, () => pick(null))} className={cn("relative min-h-0", !picked && "max-lg:hidden")}>
        {picked && (
          <div className="page-edge page-top lg:hidden"><h1 className="sr-only">Interviews</h1><button type="button" onClick={() => { pick(null); backTo(list.current!, picked); }} className={BACK}><ArrowLeft aria-hidden className="size-4" /> Interviews</button></div>
        )}
        {round && <RoundPane key={round.id} round={round} past={past} jobs={jobs} problem={problem} onStart={start} onPick={pick} />}
        {kind === "job" && <JobPane key={value} n={value} row={jobs.find((job) => job.n === value)} past={past.filter((entry) => entry.n === value)} tracks={tracks} problem={problem} onStart={start} onDebrief={() => change({ ...NOTHING, open: "real", job: value })} />}
        {kind === "past" && <PastPane key={value} id={value} name={past.find((entry) => entry.id === value)?.title ?? null} days={Object.fromEntries(jobs.map((job) => [job.n, job.date]))} onGone={() => reopen({ view: "past" })} />}
        {chosen === "wrote" && <Pane title="Paste what a company wrote" facts={<span>When they invite you to an interview, I keep the day and plan your practice.</span>}><PasteReply applications={data.applications} main asked /></Pane>}
        {chosen === "real" && <RealForm rounds={every} jobs={jobs} job={address.get("job")} />}
        {story && <StoryPane key={story.title} story={story} round={every.find((r) => r.id === "behaviour")!} problem={problem} onStart={() => start("behaviour", null, { story: story.title })} onMoved={(title) => reopen(title ? { story: title } : { view: "stories" })} />}
        {chosen === "plan" && <PlanFilePane plan={plan} />}
        {chosen === "exercise" && exercise && <ExercisePane exercise={exercise} problem={problem} onStart={() => once(async () => setProblem(await startExercise(router, exercise)))} />}
        {lost && <p className="grid h-full place-items-center px-5 text-sm text-quiet max-lg:py-10">{view === "past" ? "This one is not in your list any more. It has been deleted." : "This story is not in your list any more. It has been renamed or deleted."}</p>}
      </div>
    </div>
  );
}
