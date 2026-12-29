"use client";

import { useState } from "react";
import { askAgent, useWorkItem } from "@/components/job-list/use-work";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import type { Kit, Review } from "@/lib/agent/types";
import { unnamed } from "@/lib/applications.mjs";
import { TellMe } from "./tell-me";

const SAYS = { yes: "I think they would call you.", maybe: "I think they might call you.", no: "As it is now, I think they would say no." };

/** The reading and the rewriting of this CV, and what went wrong with either. */
function useReview(jobId: string, company: string) {
  const [problem, setProblem] = useState<string | null>(null);
  const reading = useWorkItem("review", jobId);
  const writing = useWorkItem("cv", jobId);
  const preparing = useWorkItem("prepare", jobId);
  const live = (item: typeof reading) => item?.status === "queued" || item?.status === "running";
  return {
    reading: live(reading), writing: live(writing), preparing: live(preparing),
    failed: problem ?? (reading?.status === "failed" ? reading.error : null) ?? (writing?.status === "failed" ? writing.error : null),
    read: async () => setProblem(await askAgent("review", jobId, `${company}: read your CV as the hiring manager`)),
    improve: async () => setProblem(await askAgent("cv", jobId, `${company}: improve the CV`, { improve: true })),
  };
}

/** One more pair of eyes, when nobody has read the page yet. */
export function AskReview({ jobId, company }: { jobId: string; company: string }) {
  const { reading, preparing, failed, read } = useReview(jobId, company);
  if (preparing) return null; // I read it by myself then, and the top of the page says so
  return (
    <div className="border-t border-line pt-6">
      <p>{unnamed(`I can read this page like the hiring manager at ${company},`)} and tell you what they may not believe.</p>
      <Button variant="secondary" className="mt-3" onClick={read} disabled={reading}>{reading ? "Reading it" : "Read it like the hiring manager"}</Button>
      {failed && <Note kind="problem" title={failed} className="mt-4" />}
    </div>
  );
}

/** What the person hiring would make of the page, and one button to act on it. `told`: what they told me about its gaps. */
export function CvReview({ review, jobId, company, n, told }: { review: Review; jobId: string; company: string; n: string; told: NonNullable<Kit["cv"]>["told"] }) {
  const { writing, failed, improve } = useReview(jobId, company);
  return (
    <div className="mt-10 max-w-reading">
      <h3 className="text-lg font-semibold">{SAYS[review.advance]}</h3>
      <p className="mt-3">{review.because}</p>
      {review.doubts.length > 0 && (
        <>
          <h4 className="mt-6 font-semibold">What they may not believe</h4>
          <ul role="list" className="rows">{review.doubts.map((d) => <li key={d.doubt}>{d.quote && <p className="mb-1 truncate text-sm text-quiet" title={d.quote}>&ldquo;{d.quote}&rdquo;</p>}<p className="font-medium">{d.doubt}</p><p className="text-sm">{d.fix}</p>{d.needs_fact && <TellMe n={n} about={d.doubt} as="doubt" told={told} />}</li>)}</ul>
        </>
      )}
      <p className="mt-4 text-sm"><span className="font-semibold">Their first question:</span> {review.first_question}</p>
      {failed && <Note kind="problem" title={failed} className="mt-4" />}
      {review.kept ? <p data-said className="mt-6">I wrote the page again for these doubts. It did not read better, so I kept this one. To change a line yourself, open the CV.</p>
        : review.doubts.some((d) => !d.needs_fact) && <Button variant="secondary" className="mt-6" onClick={improve} disabled={writing}>{writing ? "Improving the CV" : "Improve the CV"}</Button>}
    </div>
  );
}
