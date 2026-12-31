"use client";

import { useState } from "react";
import { useRouter } from "@/lib/use-router";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { useDictation } from "@/components/ui/use-dictation";
import { today } from "@/components/applications/band";
import { dayWords, midSentence, onDay } from "@/lib/interviews/words.mjs";
import type { JobRow, Round } from "@/lib/interviews/types";
import { useCommand } from "@/lib/use-command";
import { useDraft } from "@/lib/use-draft";
import { useOnce } from "@/lib/use-once";
import { showHere } from "@/lib/use-opener";
import { unnamed } from "@/lib/applications.mjs";
import { AnswerBox } from "./answer-box";
import { Pane } from "./pane";
import { send } from "./use-session";

type Props = { rounds: Round[]; jobs: JobRow[]; job: string | null; /** The page says already which job it is. */ titled?: boolean };
type About = { n: string; company: string; round: string; date: string; link: string | null };

function useTold(name: string) {
  const [told, write] = useDraft(name);
  const [saved, save] = useDraft(`${name}-about`);
  return { told, write, save, kept: saved ? (JSON.parse(saved) as About) : null };
}

/** Tell the agent about a real interview, on a page of its own. */
export const RealForm = (props: Props) => <Pane title="Tell me how it went" facts={<span className="letters">I will find the gaps, write stronger answers and tell you what comes next.</span>}><HowItWent {...props} /></Pane>;

const ASK = "How did it go, and what did they say?";
/** The one question after an interview: by voice, from memory or as a pasted transcript. */
export function HowItWent({ rounds, jobs, job, titled = false }: Props) {
  const router = useRouter();
  const known = (row: JobRow | undefined) => ({ n: row?.n ?? "", round: row?.round ?? "", date: row?.met ?? today() });
  // A company that only sent a test has not asked them anything yet.
  const talks = jobs.filter((row) => row.booked && /^interview$/i.test(row.status));
  const first: About = { ...known(jobs.find((row) => row.n === job) ?? talks.find((row) => row.met) ?? talks.find((row) => !row.date) ?? talks[0]), company: "", link: job };
  // The page of each interview asks, and so does the one for any of them. What they began in one place is there in the other.
  const [general, own] = [useTold("real-interview"), useTold(`real-interview-${job ?? first.n}`)];
  const belongs = !job || [general.kept?.n, general.kept?.link].includes(job);
  const { told, write, save, kept } = (belongs && general.told.trim()) || (!job && !own.told.trim()) ? general : own;
  // What they wrote belongs to the job they wrote it for. With no words yet, a link to another job goes first.
  const about = kept && (told.trim() || kept.link === job) && (!kept.n || jobs.some((row) => row.n === kept.n)) ? kept : first;
  const { n, company, round, date } = about;
  const change = (part: Partial<About>) => save(JSON.stringify({ ...about, ...part, link: job }));
  const tell = (text: string) => { write(text); change({}); };
  // An interview I know took place needs no form about it, only a way to put it right.
  const row = jobs.find((one) => one.n === n);
  const named = rounds.find((r) => r.id === round)?.name;
  const sure = Boolean(row && (row.met || row.n === job));
  const [changing, setChanging] = useState(!sure);
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const dictation = useDictation();
  const once = useOnce();
  // A talk I have for a later day may be this one, held early or with the wrong day here. Only they know, so I ask once, when they are done telling.
  const [asking, setAsking] = useState(false);
  const early = Boolean(row?.date && row.date > date && date !== row.met);
  const debrief = (same?: boolean) => once(async () => {
    dictation.finish();
    if (early && same === undefined) return setAsking(true);
    setSending(true);
    // The talk of today, and one I had no day for, are over once they tell me of them.
    const { data, error } = await send<{ id: string }>("/api/interviews", { do: "real", n: n || null, company, round: round || null, date, told, same: same ?? (row?.met === date || Boolean(row?.booked && (!row.date || row.date === date))) });
    setAsking(false);
    setSending(false);
    setProblem(error);
    if (!data) return;
    write("");
    save("");
    router.push(`/interviews/${data.id}`);
  });
  const ready = Boolean(told.trim()) && !sending;
  const keys = useCommand(ready && { id: "tell", title: "Go over what they asked", main: true, run: () => debrief() });
  return (
    <>
      {row && !changing ? (
        <p className="text-sm">{!(titled && n === job) && <span className="font-medium">{unnamed(`${row.company}, ${row.title}`)}. </span>}{named ? `${named}, ${midSentence(dayWords(date))}` : dayWords(date)}. <button type="button" onClick={() => setChanging(true)} className="link finger:-my-3 finger:min-h-11">Change</button></p>
      ) : <div className="grid gap-4 @sentence:grid-cols-2">
        <Field label="Which job">
          <Select autoFocus={sure} value={n} onChange={(event) => change(known(jobs.find((row) => row.n === event.target.value)))}>
            {jobs.map((job) => <option key={job.n} value={job.n}>{unnamed(`${job.company}, ${job.title}`)}</option>)}
            <option value="">Another company</option>
          </Select>
        </Field>
        {!n && <Field label="Company"><Input value={company} onChange={(event) => change({ company: event.target.value })} /></Field>}
        <Field label="Kind of round">
          <Select value={round} onChange={(event) => change({ round: event.target.value })}>
            <option value="">Not sure, or a mix</option>
            {rounds.filter((r) => r.id !== "full").map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </Select>
        </Field>
        <Field label="Day"><Input type="date" value={date} max={today()} onChange={(event) => change({ date: event.target.value })} /></Field>
      </div>}
      <section>
        <h3 className="text-lg font-semibold">{ASK}</h3>
        <ul role="list" className="mb-4 mt-3 space-y-1 text-sm text-quiet">
          <li>Every question you remember, and what you said.</li>
          <li>Where they disagreed or got interested.</li>
          <li>What comes next, and anything you promised to send.</li>
        </ul>
        <AnswerBox label={ASK} placeholder="First they asked me to walk through my background. I said…" value={told} onChange={tell} dictation={dictation} onSend={() => debrief()}>
          <Button onClick={() => debrief()} disabled={!ready} aria-keyshortcuts={keys}>{sending ? "Saving" : "Go over what they asked"}</Button>
        </AnswerBox>
        {asking && early && (
          <div ref={showHere} className="mt-4"><Note title={`Was this the talk ${onDay(row!.date!).replace(/^tomorrow/, "set for tomorrow")}?`} action={<span className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" disabled={sending} onClick={() => debrief(true)}>Yes</Button><Button size="sm" variant="secondary" disabled={sending} onClick={() => debrief(false)}>No, another one</Button></span>} /></div>
        )}
        {problem && <p role="alert" className="mt-3 text-sm font-medium text-problem">{problem}</p>}
      </section>
    </>
  );
}
