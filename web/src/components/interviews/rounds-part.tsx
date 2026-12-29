"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Changed } from "@/components/ui/changed";
import { Field, Select, Textarea } from "@/components/ui/field";
import { Press } from "@/components/ui/press";
import { Source } from "@/components/ui/source";
import { trend } from "@/lib/interviews/words.mjs";
import type { LikelyRound, PastRow, Round, RoundId, RoundSet, Target, Tracks } from "@/lib/interviews/types";
import { onDay } from "@/components/applications/band";
import { useOpener } from "@/lib/use-opener";
import { useRewrite } from "@/lib/use-rewrite";
import { unnamed } from "@/lib/applications.mjs";
import { FoldRow, Part } from "./pane";
import { send } from "./use-session";

/** The rounds this job is likely to hold, in order, and where I learned each one. They can put me right here. */
export function RoundsPart({ target, rounds, tracks, past, fold, onStart, onChanged }: {
  target: Target; rounds: RoundSet; tracks: Tracks; past: PastRow[]; fold: boolean; onStart: (round: RoundId) => void; onChanged: () => Promise<void>;
}) {
  const words = useRewrite(`rounds-${target.n}`, target.told_rounds);
  const { open: telling, setOpen: setTelling } = words;
  const tell = useOpener(telling);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [now, setNow] = useState<string | undefined>();
  const correct = async (change: { track: string; told_rounds: string; from: string }) => {
    setSaving(true);
    const { error, now } = await send("/api/interviews", { do: "correct", n: target.n, ...change });
    if (!error) await onChanged();
    setProblem(now === undefined ? error : null);
    setNow(now);
    setSaving(false);
    return !error;
  };
  const close = () => { setTelling(false); setProblem(null); setNow(undefined); };
  // Where most of them came from is said once, above. Pay comes last whatever the source, so it has no say.
  const sources = rounds.likely.slice(0, -1).map((round) => round.from);
  const main = [...new Set(sources)].sort((a, b) => sources.filter((from) => from === b).length - sources.filter((from) => from === a).length)[0] ?? "typical";
  const row = (round: Round | LikelyRound) => {
    // Newest first in `past`, and a trend reads from the oldest.
    const mine = past.filter((entry) => entry.kind === "practice" && entry.round === round.id);
    const tries = mine.filter((entry) => entry.done).reverse();
    const stopped = mine.find((entry) => !entry.ended);
    const press = { className: "link-alone -my-2 shrink-0 text-sm", "aria-label": `${stopped ? "Continue" : "Practise"} ${round.name}` };
    return (
      <li key={round.id} className="flex items-baseline justify-between gap-6">
        <div className="min-w-0">
          <p className="font-medium">{round.name} <span className="whitespace-nowrap text-sm font-normal text-quiet">{round.minutes} min</span></p>
          {"from" in round && <Origin round={round} known={round.from === main} />}
          {tries.length > 0 && <p className="text-sm">Your practice: {trend(tries)}.</p>}
        </div>
        {stopped ? <Link href={`/interviews/${stopped.id}`} {...press}>Continue</Link> : <Press type="button" onClick={() => onStart(round.id)} {...press}>Practise</Press>}
      </li>
    );
  };
  return (
    <Part title="The rounds I expect" fold={fold}>
      <p className="text-sm text-quiet">{FROM[main]}</p>
      <ol role="list" className="rows">{rounds.likely.map(row)}</ol>
      <FoldRow title="Other rounds you can practise"><ul role="list" className="rows">{rounds.others.map(row)}</ul></FoldRow>
      {!target.told_rounds && !rounds.likely.some((round) => round.held) && (
        <FoldRow title="What to ask on the first call">
          <ul role="list" className="rows text-sm">{FIRST_CALL.map((question) => <li key={question}>{question}</li>)}</ul>
          <p className="mt-2 text-sm text-quiet">Then tell me what they said, and I prepare you for those rounds.</p>
        </FoldRow>
      )}
      {telling
        ? <Tell words={words} told={target.told_rounds} track={rounds.track} tracks={tracks} company={target.company} saving={saving} now={now} onClose={close} onOther={() => { close(); void onChanged(); }} onSave={correct} />
        : <Button ref={tell} size="sm" variant="ghost" className="-ml-3 mt-1" onClick={() => setTelling(true)}>Change these rounds</Button>}
      {problem && <p role="alert" className="mt-3 text-sm font-medium text-problem">{problem}</p>}
    </Part>
  );
}

const FIRST_CALL = [
  "What are the rounds, in order, and how long is each one?",
  "In which rounds may I use AI tools, and which tools?",
  "What level is this role, and what would you need to see for the level above it?",
  "When do you want to decide, and when will I hear from you after each round?",
];

const FROM = {
  you: "What they told you.", post: "What the post says.", reports: "What candidates and the company say.", study: "My best guess from studying this job.", typical: "The usual ones.",
} as const;

/** Where a round came from. `known`: the line above the list already says so, and only the detail is left. */
function Origin({ round: { from, said, link, held }, known }: { round: LikelyRound; known: boolean }) {
  const words = from === "you" ? said && <>{!known && "They told you: "}&ldquo;{said}&rdquo;</>
    : from === "post" ? <>{!known && "The post says: "}&ldquo;{said}&rdquo;</>
    : from === "reports" ? <>{said} {link && <Source href={link} />}</>
    : from === "study" ? <>{!known && "My guess from studying this job: "}{said}</>
    : known ? null : "Usual for this kind of work.";
  return (
    <>
      {words && <p className="break-words text-sm text-quiet">{words}</p>}
      {held && <p className="text-sm text-quiet">You had this one {onDay(held)}.</p>}
    </>
  );
}

function Tell({ words: { text, from, write, drop }, told, track: before, tracks, company, saving, now, onSave, onClose, onOther }: { words: ReturnType<typeof useRewrite>; told: string; track: string; tracks: Tracks; company: string; saving: boolean; now: string | undefined; onSave: (change: { track: string; told_rounds: string; from: string }) => Promise<boolean>; onClose: () => void; onOther: () => void }) {
  const [track, setTrack] = useState(before);
  const save = async (began = from) => { if (await onSave({ track, told_rounds: text, from: began })) { drop(); onClose(); } };
  return (
    <form className="mt-3 space-y-4" onKeyDown={(event) => { if (event.key === "Escape") onClose(); }} onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <Field label={unnamed(`What ${company} told you about the rounds`)} hint="Paste their message or list them. I will go by this. Leave it empty to go back to my guess.">
        <Textarea autoFocus value={text} onChange={(event) => write(event.target.value)} className="field-sizing-content" />
      </Field>
      <Field label="Kind of work" className="max-w-field"><Select value={track} onChange={(event) => setTrack(event.target.value)}>{Object.entries(tracks).map(([id, { name }]) => <option key={id} value={id}>{name}</option>)}</Select></Field>
      {now !== undefined && <Changed now={now} onMine={() => void save(now)} onOther={() => { drop(); onOther(); }} />}
      <div className="flex gap-2"><Button type="submit" size="sm" variant="secondary" disabled={saving || (text.trim() === told && track === before)}>{saving ? "Saving" : "Save"}</Button><Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button></div>
    </form>
  );
}
