"use client";

import { useMemo, useState } from "react";
import { useRouter } from "@/lib/use-router";
import { readAhead } from "@/lib/ahead";
import { statusName } from "@/lib/statuses.mjs";
import { useAddress } from "@/lib/use-address";
import { useOnce } from "@/lib/use-once";
import { useTitle } from "@/lib/use-title";
import { dayAndPlace, dayWords, isMissing, isUntold, openTitle, pastWords, roundWords, talkNow } from "@/lib/interviews/words.mjs";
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
import { Button, buttonVariants } from "@/components/ui/button";
import { Filter } from "@/components/ui/field";
import { Tile } from "@/components/ui/tile";
import { backTo, ListHead, ListLine, ListLines, PickList } from "@/components/ui/pick-list";
import { Tabs } from "@/components/ui/tabs";

type Row = { id: string; company?: string; title: string; sub: string; side?: string };
type Part = { id: string; name?: string; rows: Row[] };
type View = "practise" | "applications" | "past" | "stories";

const viewOf = (key: string, jobs: JobRow[]): View => (/^(past-|real$)/.test(key) ? "past" : /^(story-|plan$)/.test(key) ? "stories" : jobs.some((job) => `job-${job.n}` === key) ? "applications" : "practise");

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

/** A talk of today is over some hours before its day is. */
const untoldOf = (jobs: JobRow[], past: PastRow[]) => jobs.filter((job) => talkNow({ day: job.date, starts: `${job.date}T${job.time}`, met: job.met }) === "over" && isUntold(job, past));
/** The ones with no interview yet. They can be very many, so they are a list behind the first one. */
const notYet = (jobs: JobRow[], past: PastRow[]) => { const untold = untoldOf(jobs, past); return jobs.filter((job) => !job.closed && !job.booked && !untold.includes(job)); };

function partsOf(view: View, { rounds, jobs: all, past, stories, plan, exercise }: Omit<InterviewsData, "tracks" | "applications">): Part[] {
  const jobs = all.filter((job) => !job.closed);
  const stopped = (n: string | null) => past.filter((entry) => entry.kind === "practice" && !entry.ended && entry.n === n);
  // Once they have applied, they know it by its company.
  const jobRow = (job: JobRow, side?: string): Row => ({ id: `job-${job.n}`, company: job.company, title: job.company === "?" ? job.title : job.company, sub: job.clash ? unnamed(job.clash) : job.company === "?" ? unnamed(job.company) : job.title, side: side ?? (job.date ? callWords(job.date, job.time, job.there) : job.booked ? statusName(job.status) : stopped(job.n).length ? "Continue" : undefined) });
  if (view === "past") {
    const row = (entry: PastRow): Row => ({
      id: `past-${entry.id}`, title: entry.title, sub: dayAndPlace(entry),
      side: entry.kind === "real" && entry.done ? undefined : pastWords(entry),
    });
    return [
      { id: "real", name: "Real interviews", rows: past.filter((p) => p.kind === "real").map(row) },
      { id: "practice", name: "Practice", rows: past.filter((p) => p.kind === "practice" && (p.ended || p.answers > 0)).map(row) },
    ];
  }
  if (view === "stories") {
    return [
      { id: "stories", name: "Your stories", rows: stories.map((s) => ({ id: `story-${s.title}`, title: s.title, sub: s.theme || s.tags.join(", "), side: [s.situation, s.task, s.action, s.result, s.reflection].some(isMissing) ? "Unfinished" : undefined })) },
      { id: "plan", name: "Your plan", rows: plan ? [{ id: "plan", title: "Practice plan", sub: "As you wrote it" }] : [] },
    ];
  }
  if (view === "applications") return [{ id: "applications", rows: notYet(all, past).map((job) => jobRow(job)) }];
  const untold = untoldOf(jobs, past);
  return [
    { id: "untold", name: "How did it go?", rows: untold.map((job) => jobRow(job, dayWords(job.met!))) },
    { id: "exercise", name: `If you have ${exercise?.minutes} minutes`, rows: exercise ? [{ id: "exercise", title: exercise.title, sub: exercise.spot ? "It went badly before" : "A short exercise", side: exercise.id ? "Continue" : "Start here" }] : [] },
    { id: "coming", name: "Coming up", rows: jobs.filter((job) => job.booked && !untold.includes(job)).map((job) => jobRow(job)) },
    { id: "rounds", name: "For any job", rows: rounds.likely.map((round) => {
      const last = past.find((entry) => entry.kind === "practice" && entry.round === round.id && entry.done);
      // An interview they have booked says itself which round to start with, and it can be another one.
      const first = round.id === rounds.start.id && !exercise && !jobs.some((job) => job.booked);
      return { id: `round-${round.id}`, title: round.name, sub: `About ${round.minutes} minutes`, side: stopped(null).some((entry) => entry.round === round.id) ? "Continue" : first ? "Start here" : last ? `Last time: ${roundWords(last).toLowerCase()}` : undefined };
    }) },
  ];
}

const VIEWS: [View, string][] = [["practise", "Practise"], ["past", "Past"], ["stories", "Stories"]];
const OTHERS = "Your applications";
/** What each view can be given, always in the same place. */
const ADD: Record<Exclude<View, "applications">, { id: string; title: string }> = {
  practise: { id: "wrote", title: "Paste what a company wrote" },
  past: { id: "real", title: "Tell me how it went" },
  stories: { id: "round-behaviour", title: "Practise telling a story" },
};
const NONE: Record<View, string> = {
  practise: "", // there are always rounds to practise
  applications: "The ones with no interview yet show here.",
  past: "Rounds you practise and interviews you had show here, with what to work on.",
  stories: "When you tell a good one in a practice, I offer to keep it here.",
};

const line = ({ company, title, sub, side }: Row) => (
  <>
    {company && <Tile name={company} />}
    <span className="min-w-0 flex-1">
      <span className="line-clamp-2 text-sm font-medium">{title}</span>
      <span className="flex flex-wrap justify-between gap-x-4 text-xs text-quiet"><span className="min-w-0 truncate">{sub}</span><span>{side}</span></span>
    </span>
  </>
);

export function InterviewsScreen(data: InterviewsData) {
  const router = useRouter();
  const [address, change] = useAddress("/interviews");
  const picked = keyIn(address);
  const asked = address.get("view");
  const others = useMemo(() => notYet(data.jobs, data.past), [data.jobs, data.past]);
  const view: View = picked ? viewOf(picked, others) : asked === "past" || asked === "stories" || asked === "applications" ? asked : "practise";
  const [problem, setProblem] = useState<string | null>(null);
  useTitle(openTitle(address, data));
  const { rounds, tracks, jobs, past, stories, plan, exercise } = data;
  // A round that is not likely for this work is one press away, and shows by itself when a link opens it.
  const [open, setAll] = useState(false);
  const all = open || rounds.others.some((round) => `round-${round.id}` === picked);
  const parts = useMemo(() => partsOf(view, { rounds: all ? { ...rounds, likely: [...rounds.likely, ...rounds.others.filter((round) => round.id !== "full")] as RoundSet["likely"] } : rounds, jobs, past, stories, plan, exercise }), [view, rounds, all, jobs, past, stories, plan, exercise]);
  const rows = parts.flatMap((part) => part.rows);
  // A closed application has no row here, and still opens from its own page.
  // With nothing picked, a wide screen opens the first row, and of the rounds the one to start with. A list with nothing in it opens the way to its first one.
  // A debrief can name a story they have renamed or deleted since, and Back can lead to a round they deleted. Another one in its place would mislead.
  const lost = /^(story|past)-/.test(picked ?? "") && !rows.some((row) => row.id === picked);
  const chosen = lost ? undefined : picked && (/^(job-|real$|wrote$)/.test(picked) || rows.some((row) => row.id === picked)) ? picked : rows.find((row) => !row.id.startsWith("round-") || row.id === `round-${rounds.start.id}`)?.id ?? (view === "past" || view === "stories" ? ADD[view].id : undefined);

  const pick = (key: string | null) => change({ ...NOTHING, ...(key ? addressOf(key) : { view }) });

  /** The kind of work they chose stays, wherever they go on this page. */
  const to = (at: Record<string, string>) => `/interviews?${new URLSearchParams({ ...at, ...(address.has("track") && { track: rounds.track }) })}`;
  /** Read the lists again and show this, in one move. A refresh beside a change of address can bring back the old list. */
  const reopen = (at: Record<string, string>) => router.replace(to(at));

  const once = useOnce();
  const start: Start = (round, n, more) => once(async () => setProblem(await startPractice(router, { round, n, track: rounds.track, ...more })));
  const [kind, value] = [chosen?.split("-")[0], chosen?.slice(chosen.indexOf("-") + 1) ?? ""];
  const every = [...rounds.likely, ...rounds.others];
  const round = kind === "round" ? every.find((r) => r.id === value) : undefined;
  const story = kind === "story" ? stories.find((s) => s.title === value) : undefined;
  /** The first of the rounds that were not there has the keyboard, because the button is gone. */
  const showAll = () => {
    setAll(true);
    backTo(document.body, `round-${rounds.others.find((other) => other.id !== "full")!.id}`);
  };
  const add = view !== "applications" && ADD[view];
  // What they tell me next is about the company they were at. The first row of what is ahead opens by itself, so it says nothing.
  const about = address.get("job") ?? (kind === "past" ? past.find((entry) => entry.id === value)?.n : picked?.startsWith("job-") && value) ?? null;
  const adding: Record<string, string> = add ? { ...addressOf(add.id), ...(add.id === "real" && about && { job: about }) } : {};
  return (
    <PickList
      label={VIEWS.find(([id]) => id === view)?.[1] ?? OTHERS} back={add ? "Interviews" : OTHERS} chosenId={chosen} open={picked !== null} hrefOf={(id) => (id ? hrefOf(id) : `/interviews?view=${view}`)} onPick={pick}
      onNear={(id) => { const [kind, value] = Object.entries(addressOf(id))[0]; if (kind === "application" || kind === "past") readAhead(kind === "past" ? `/api/interviews/${value}` : `/api/interviews?job=${value}`); }}
      parts={parts.map((part) => (part.id === "rounds" ? {
        ...part,
        beside: <Filter aria-label="Kind of work" value={rounds.track} onChange={(event) => router.replace(`/interviews?track=${event.target.value}`)} className="-my-2">{Object.entries(tracks).map(([id, { name }]) => <option key={id} value={id}>{name}</option>)}</Filter>,
        more: !all && <Button variant="ghost" size="sm" className="mt-1" onClick={showAll}>Show {rounds.others.length - 1} more rounds</Button>,
      } : part))}
      head={!add ? <ListHead title={OTHERS} about="Practise for one of these, with questions from its post and your CV." back={{ href: to({ view: "practise" }), label: "Interviews" }} /> : <>
        <h1 className="text-2xl font-semibold finger:min-h-11 finger:content-center in-data-[window=mac]:sr-only">Interviews</h1>
        <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2">
          <Tabs label="Show" value={view} options={VIEWS} onChange={(id) => change({ ...NOTHING, view: id, ...(id === "past" && about && { job: about }) })} />
          <a href={to(adding)} aria-current={chosen === add.id ? "true" : undefined} onClick={(event) => { if (event.metaKey || event.ctrlKey || event.shiftKey) return; event.preventDefault(); change({ ...NOTHING, ...adding }); }} className={buttonVariants({ variant: "secondary", size: "sm", className: "aria-current:bg-fill-strong" })}>{add.title}</a>
        </div>
      </>}
      empty={<p className="text-sm text-quiet">{NONE[view]}</p>}
      foot={view === "practise" && others.length > 0 && <ListLines><ListLine href={to({ view: "applications" })} label={OTHERS} count={others.length} /></ListLines>}
      renderRow={line}
    >
      {/* On a phone the list and its heading are away while something is open. */}
      {picked && <h1 className="sr-only @two/page:hidden">Interviews</h1>}
      {round && <RoundPane key={round.id} round={round} past={past} jobs={jobs} problem={problem} onStart={start} onPick={pick} />}
      {kind === "job" && <JobPane key={value} n={value} round={address.get("round")} jobs={jobs} past={past.filter((entry) => entry.n === value)} tracks={tracks} problem={problem} onStart={start} onDebrief={() => change({ ...NOTHING, open: "real", job: value })} />}
      {kind === "past" && <PastPane key={value} id={value} name={past.find((entry) => entry.id === value)?.title ?? null} jobs={jobs} onGone={() => reopen({ view: "past" })} />}
      {chosen === "wrote" && <Pane title="Paste what a company wrote" facts={<span className="letters">When they invite you to an interview, I keep the day and plan your practice.</span>}><PasteReply applications={data.applications} main asked /></Pane>}
      {chosen === "real" && <RealForm rounds={every} jobs={jobs} job={address.get("job")} />}
      {story && <StoryPane key={story.title} story={story} round={every.find((r) => r.id === "behaviour")!} problem={problem} onStart={() => start("behaviour", null, { story: story.title })} onMoved={(title) => reopen(title ? { story: title } : { view: "stories" })} />}
      {chosen === "plan" && <PlanFilePane plan={plan} />}
      {chosen === "exercise" && exercise && <ExercisePane exercise={exercise} problem={problem} onStart={() => once(async () => setProblem(await startExercise(router, exercise)))} />}
      {lost && <p className="grid h-full max-w-none place-items-center px-5 text-sm text-quiet @max-two/page:py-10">{view === "past" ? "This one is not in your list any more. It has been deleted." : "This story is not in your list any more. It has been renamed or deleted."}</p>}
    </PickList>
  );
}
