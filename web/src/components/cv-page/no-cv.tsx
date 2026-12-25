"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "@/lib/use-router";
import { askAgent, useWorkItem } from "@/components/job-list/use-work";
import { Button, buttonVariants } from "@/components/ui/button";
import { Empty, Note } from "@/components/ui/note";

/** The application is here but its CV is not, or its file has gone. */
export function NoCv({ n, jobId, company }: { n: string; jobId: string; company: string }) {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const items = [useWorkItem("cv", jobId), useWorkItem("prepare", jobId)];
  const busy = items.find((item) => item?.status === "queued" || item?.status === "running");
  const failed = items.find((item) => item?.status === "failed");
  // The CV is ready before the letter is, so look again at every step and not only at the end.
  const progress = `${busy?.id} ${busy?.step}`;
  const seen = useRef(progress);
  useEffect(() => {
    if (seen.current !== progress) router.refresh();
    seen.current = progress;
  }, [progress, router]);
  const write = async () => setProblem(await askAgent("cv", jobId, `${company}: write the CV`));
  return (
    <div className="page-edge">
      <Empty
        title={busy ? `I am writing your CV for ${company}.` : `There is no CV for ${company} yet.`}
        action={busy ? <p role="status" className="font-semibold">{busy.step ?? "Starting"}</p> : <div className="flex flex-wrap gap-2"><Button onClick={write}>Write the CV</Button><Link href={`/applications/${n}`} className={buttonVariants({ variant: "secondary" })}>Back to the application</Link></div>}
      >One page, written for this job from your approved CV. You can change any line of it here.</Empty>
      {!busy && (problem || failed) && <Note kind="problem" title={problem ?? "I could not write it last time."} className="max-w-sentence">{!problem && failed?.error}</Note>}
    </div>
  );
}
