"use client";

import { useState } from "react";
import { useRouter } from "@/lib/use-router";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { useDictation } from "@/components/ui/use-dictation";
import { today } from "@/components/applications/band";
import { dayWords, midSentence } from "@/lib/interviews/words.mjs";
import type { JobRow, Round } from "@/lib/interviews/types";
import { useDraft } from "@/lib/use-draft";
import { useOnce } from "@/lib/use-once";
import { unnamed } from "@/lib/applications.mjs";
import { AnswerBox } from "./answer-box";
import { Pane } from "./pane";
import { send } from "./use-session";

/** Tell the agent about a real interview, by voice, from memory or as a pasted transcript. */
export function RealForm({ rounds, jobs, job }: { rounds: Round[]; jobs: JobRow[]; job: string | null }) {
  const router = useRouter();
  const known = (row: JobRow | undefined) => ({ n: row?.n ?? "", round: row?.round ?? "", date: row?.met ?? today() });
  // A company that only sent a test has not asked them anything yet.
  const talks = jobs.filter((row) => row.booked && /^interview$/i.test(row.status));
  const first = { ...known(jobs.find((row) => row.n === job) ?? talks.find((row) => row.met) ?? talks.find((row) => !row.date) ?? talks[0]), company: "", link: job };
  const [told, write] = useDraft("real-interview");
  const [saved, save] = useDraft("real-interview-about");
  // What they wrote belongs to the job they wrote it for. With no words yet, a link to another job goes first.
  const kept = saved ? (JSON.parse(saved) as typeof first) : null;
  const about = kept && (told.trim() || kept.link === job) && (!kept.n || jobs.some((row) => row.n === kept.n)) ? kept : first;
  const { n, company, round, date } = about;
  const change = (part: Partial<typeof first>) => save(JSON.stringify({ ...about, ...part, link: job }));
  const tell = (text: string) => { write(text); change({}); };
  // An interview I know took place needs no form about it, only a way to put it right.
  const row = jobs.find((one) => one.n === n);
  const named = rounds.find((r) => r.id === round)?.name;
  const sure = Boolean(row && (row.met || row.n === job));
  const [changing, setChanging] = useState(!sure);
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const dictation = useDictation();
  const speakFirst = dictation.supported && !told.trim();
  const once = useOnce();
  const debrief = () => once(async () => {
    dictation.finish();
    setSending(true);
    const { data, error } = await send<{ id: string }>("/api/interviews", { do: "real", n: n || null, company, round: round || null, date, told });
    setSending(false);
    setProblem(error);
    if (!data) return;
    write("");
    save("");
    router.push(`/interviews/${data.id}`);
  });
  return (
    <Pane title="Go over what they asked" facts={<span>I will find the gaps, write stronger answers and tell you what comes next.</span>}>
      {row && !changing ? (
        <p className="text-sm"><span className="font-medium">{unnamed(`${row.company}, ${row.title}`)}.</span> {named ? `${named}, ${midSentence(dayWords(date))}` : dayWords(date)}. <button type="button" onClick={() => setChanging(true)} className="link">Change</button></p>
      ) : <div className="grid gap-4 sm:grid-cols-2">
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
        <h3 className="text-lg font-semibold">What happened</h3>
        <ul className="mb-4 mt-3 space-y-1 text-sm">
          <li>Every question you remember, and what you said.</li>
          <li>Where they disagreed or got interested.</li>
          <li>What comes next, and anything you promised to send.</li>
        </ul>
        <AnswerBox label="What happened in the interview" placeholder="First they asked me to walk through my background. I said…" value={told} onChange={tell} dictation={dictation} onSend={debrief} speakFirst={speakFirst}>
          <Button variant={speakFirst ? "secondary" : "primary"} onClick={debrief} disabled={sending || !told.trim()}>{sending ? "Saving" : "Go over what they asked"}</Button>
        </AnswerBox>
        {problem && <p role="alert" className="mt-3 text-sm font-medium text-problem">{problem}</p>}
      </section>
    </Pane>
  );
}
