"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Changed } from "@/components/ui/changed";
import { Field, Filter, Textarea } from "@/components/ui/field";
import { dayWords, trend } from "@/lib/interviews/words.mjs";
import type { LikelyRound, PastRow, Round, RoundId, RoundSet, Target, Tracks } from "@/lib/interviews/types";
import { useOpener } from "@/lib/use-opener";
import { useRewrite } from "@/lib/use-rewrite";
import { FoldRow } from "./pane";
import { send } from "./use-session";

/** Every language a round of this job can be written in. A round with only one, such as SQL, leaves no choice. */
const languagesIn = ({ likely, others }: RoundSet) => [...new Set([...likely, ...others].flatMap(({ languages }) => (languages && languages.length > 1 ? languages : [])))];

/** The rounds this job is likely to hold, in order, and where I learned each one. They can put me right here. */
export function RoundsPart({ target, rounds, tracks, past, language, onLanguage, onStart, onChanged }: {
  target: Target; rounds: RoundSet; tracks: Tracks; past: PastRow[]; language: string | undefined; onLanguage: (language: string) => void; onStart: (round: RoundId) => void; onChanged: () => Promise<void>;
}) {
  const words = useRewrite(`rounds-${target.company}`, target.told_rounds);
  const { open: telling, setOpen: setTelling } = words;
  const tell = useOpener(telling);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [now, setNow] = useState<string | undefined>();
  const correct = async (change: { track?: string; told_rounds?: string; from?: string }) => {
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
    const tries = past.filter((entry) => entry.kind === "practice" && entry.round === round.id && entry.done).reverse();
    return (
      <li key={round.id}>
          <button type="button" aria-label={`Practise ${round.name}`} onClick={() => onStart(round.id)} className="link press max-md:min-h-11 text-left">{round.name}</button>
          {"from" in round && <Source round={round} known={round.from === main} />}
          {tries.length > 0 && <p className="text-sm">Your practice: {trend(tries)}.</p>}
      </li>
    );
  };
  return (
    <section>
      <h3 className="text-lg font-semibold">The rounds I expect</h3>
      <p className="mt-1 text-sm text-quiet">Pick one to practise it.</p>
      <div className="mt-1 flex flex-wrap items-center gap-x-1 text-sm text-quiet">
        <span>{FROM[main]}</span>
        <span className="flex items-center gap-x-1">Kind of work:
          <Filter aria-label="Kind of work for this job" value={rounds.track} disabled={saving} onChange={(event) => void correct({ track: event.target.value })} className="-ml-1">
            {Object.entries(tracks).map(([id, { name }]) => <option key={id} value={id}>{name}</option>)}
          </Filter>
        </span>
        {language && <span className="flex items-center gap-x-1">Code in:
          <Filter aria-label="Language to write code in" value={language} onChange={(event) => onLanguage(event.target.value)} className="-ml-1">
            {languagesIn(rounds).map((name) => <option key={name} value={name}>{name}</option>)}
          </Filter>
        </span>}
      </div>
      <ol className="rows">{rounds.likely.map(row)}</ol>
      <FoldRow title="Other rounds you can practise"><ul className="rows">{rounds.others.map(row)}</ul></FoldRow>
      {!target.told_rounds && !rounds.likely.some((round) => round.held) && (
        <FoldRow title="What to ask on the first call">
          <ul className="rows text-sm">{FIRST_CALL.map((question) => <li key={question}>{question}</li>)}</ul>
          <p className="mt-2 text-sm text-quiet">Then tell me what they said, and I prepare you for those rounds.</p>
        </FoldRow>
      )}
      {telling
        ? <Tell words={words} told={target.told_rounds} company={target.company} saving={saving} now={now} onClose={close} onOther={() => { close(); void onChanged(); }} onSave={(text, from) => correct({ told_rounds: text, from })} />
        : <Button ref={tell} size="sm" variant="ghost" className="-ml-3 mt-1" onClick={() => setTelling(true)}>{target.told_rounds ? "Change what they told you" : "Did they tell you the rounds?"}</Button>}
      {problem && <p role="alert" className="mt-3 text-sm font-medium text-problem">{problem}</p>}
    </section>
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
function Source({ round: { from, said, link, held }, known }: { round: LikelyRound; known: boolean }) {
  const words = from === "you" ? said && <>{!known && "They told you: "}&ldquo;{said}&rdquo;</>
    : from === "post" ? <>{!known && "The post says: "}&ldquo;{said}&rdquo;</>
    : from === "reports" ? <>{said} {link && <a href={link} target="_blank" rel="noreferrer" className="link">{new URL(link).hostname.replace(/^www\./, "")}</a>}</>
    : from === "study" ? <>{!known && "My guess from studying this job: "}{said}</>
    : known ? null : "Usual for this kind of work.";
  return (
    <>
      {words && <p className="break-words text-sm text-quiet">{words}</p>}
      {held && <p className="text-sm text-quiet">You had this one on {dayWords(held)}.</p>}
    </>
  );
}

function Tell({ words: { text, from, write, drop }, told, company, saving, now, onSave, onClose, onOther }: { words: ReturnType<typeof useRewrite>; told: string; company: string; saving: boolean; now: string | undefined; onSave: (text: string, from: string) => Promise<boolean>; onClose: () => void; onOther: () => void }) {
  const save = async (began = from) => { if (await onSave(text, began)) { drop(); onClose(); } };
  return (
    <form className="mt-3" onKeyDown={(event) => { if (event.key === "Escape") onClose(); }} onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <Field label={`What ${company} told you about the rounds`} hint="Paste their message or list them. I will go by this. Leave it empty to go back to my guess.">
        <Textarea autoFocus maxLength={4000} value={text} onChange={(event) => write(event.target.value)} />
      </Field>
      {now !== undefined && <Changed now={now} onMine={() => void save(now)} onOther={() => { drop(); onOther(); }} />}
      <div className="mt-3 flex gap-2"><Button type="submit" size="sm" variant="secondary" disabled={saving || text.trim() === told}>{saving ? "Saving" : "Save"}</Button><Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button></div>
    </form>
  );
}
