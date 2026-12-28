"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "@/lib/use-router";
import { askAgent, useWorkItem } from "@/components/job-list/use-work";
import { SwitchAccount } from "@/components/settings/claude";
import { Button } from "@/components/ui/button";
import { Empty, Note } from "@/components/ui/note";
import { Page } from "@/components/ui/page";
import { unnamed } from "@/lib/applications.mjs";
import { whenBack } from "@/lib/when-back.mjs";

/** The application is here but its CV is not, or its file has gone. */
export function NoCv({ n, jobId, company }: { n: string; jobId: string; company: string }) {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const items = [useWorkItem("cv", jobId), useWorkItem("prepare", jobId)];
  const busy = items.find((item) => item?.status === "queued" || item?.status === "running");
  const failed = items.find((item) => item?.status === "failed");
  const waits = items.find((item) => item?.status === "waiting");
  // The CV is ready before the letter is, so look again at every step and not only at the end.
  const progress = `${busy?.id} ${busy?.step}`;
  const seen = useRef(progress);
  useEffect(() => {
    if (seen.current !== progress) router.refresh();
    seen.current = progress;
  }, [progress, router]);
  const write = async () => setProblem(await askAgent("cv", jobId, `${company}: write the CV`));
  return (
    <Page back={{ href: `/applications/${n}`, label: unnamed(`${company} application`) }} title={unnamed(`Your CV for ${company}`)}>
      <Empty
        title={busy ? "I am writing it now." : "It is not written yet."}
        action={busy ? <p data-said data-wait className="font-semibold">{busy.step ?? "Starting"}</p> : !waits && !failed?.final && <Button onClick={write}>Write the CV</Button>}
      >One page, written for this job from your approved CV. You can change any line of it here.</Empty>
      {waits && <Note title={waits.error!} className="max-w-sentence" action={<SwitchAccount />}>I write it by myself {whenBack(waits.error)}.</Note>}
      {!busy && !waits && (problem || failed) && <Note kind="problem" title={problem ?? "I could not write it last time."} className="max-w-sentence">{!problem && failed?.error}</Note>}
    </Page>
  );
}
