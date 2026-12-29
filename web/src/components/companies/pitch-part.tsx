"use client";

import { useState } from "react";
import { Copy, Doubts } from "@/components/applications/words";
import { askAgent, useWorkItem } from "@/components/job-list/use-work";
import { SwitchAccount } from "@/components/settings/claude";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { Source } from "@/components/ui/source";
import { onDay } from "@/lib/interviews/words.mjs";
import { whenBack } from "@/lib/when-back.mjs";
import type { Pitch } from "./company-row";

/** Under this, the case is a guess and the page says not to send it. */
const WORTH_SENDING = 4;
/** An older one can say who in whole sentences, which is no heading. */
const LONGEST_WHO = 60;

export function PitchPart({ company, pitch }: { company: string; pitch: Pitch | null }) {
  const work = useWorkItem("pitch", company);
  const [problem, setProblem] = useState<string | null>(null);
  const busy = work?.status === "queued" || work?.status === "running";
  const status = work?.status;
  const write = async () => setProblem(await askAgent("pitch", company, `${company}: propose a job`));
  return (
    <section>
      <h3 className="text-lg font-semibold">Propose a job they have not posted</h3>
      {!pitch && <p className="mt-3 text-quiet">I look for something they need and you have already built, and write a note to the person who could hire you for it. If the chance is small, I say so.</p>}
      {pitch && (
        <div className="mt-3 space-y-4">
          {pitch.conviction < WORTH_SENDING
            ? <Note kind="problem" title="I would not send this one.">{pitch.risk}</Note>
            : <p className="text-lg"><strong>{pitch.role}.</strong> {pitch.need}</p>}
          {pitch.conviction < WORTH_SENDING && <p><strong>{pitch.role}.</strong> {pitch.need}</p>}
          <div>
            <h4 className="font-semibold">What shows it</h4>
            <ul role="list" className="rows text-sm">{pitch.evidence.map(({ fact, source }) => <li key={fact}>{fact} <Source href={source} /></li>)}</ul>
          </div>
          <div>
            <h4 className="font-semibold">Your first 90 days</h4>
            <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm marker:normal-nums">{pitch.first_90_days.map((line) => <li key={line}>{line}</li>)}</ol>
          </div>
          <p className="text-sm"><strong>Why you.</strong> {pitch.proof}</p>
          <div className="border-t border-line pt-4">
            <div className="flex items-baseline justify-between gap-6"><h4 className="font-semibold">Your note{pitch.who.length <= LONGEST_WHO && ` to ${pitch.who.replace(/^(The|A) /, (word) => word.toLowerCase()).replace(/\.$/, "")}`}</h4><Copy text={pitch.message} what="your note" /></div>
            <p className="mt-1 whitespace-pre-wrap">{pitch.message}</p>
            <Doubts claims={pitch.doubts} />
          </div>
          {pitch.try_first && (
            <div className="border-t border-line pt-4 text-sm">
              <h4 className="font-semibold">If you want to try something first</h4>
              <p className="mt-1">{pitch.try_first.what} <Source href={pitch.try_first.where} /></p>
              <p className="mt-1 text-quiet">The note is ready without it. If you do try it, add what you found in a sentence of your own.</p>
            </div>
          )}
          {pitch.conviction >= WORTH_SENDING && <p className="text-sm text-quiet">What could go wrong: {pitch.risk}</p>}
          <p className="text-sm text-quiet">Written {onDay(pitch.at)}. I never send it. You do.</p>
        </div>
      )}
      {problem && <Note kind="problem" title={problem} className="mt-4" />}
      {status === "failed" && <Note kind="problem" title="I could not finish the proposal." className="mt-4">{work?.error}</Note>}
      {status === "waiting" && <Note title={work!.error!} action={<SwitchAccount />} className="mt-4">This starts by itself {whenBack(work!.error)}.</Note>}
      {status !== "waiting" && <Button className={busy ? "at-work mt-4" : "mt-4"} variant="secondary" aria-disabled={busy} onClick={busy ? undefined : write}>{busy ? work?.step ?? "Starting" : pitch ? "Rewrite" : "Find a job to propose"}</Button>}
    </section>
  );
}
