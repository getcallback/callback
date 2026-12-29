"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Fit } from "@/components/ui/fit";
import { KeepPlace } from "@/components/ui/keep-place";
import { Empty } from "@/components/ui/note";
import { Tile } from "@/components/ui/tile";
import { ToPart } from "@/components/ui/to-part";
import type { Application, Weighed } from "@/lib/agent/types";
import { grouped, rowOf, underOffers, unnamed } from "@/lib/applications.mjs";
import { useOpener } from "@/lib/use-opener";
import { today } from "./band";
import { CompareOffers } from "./compare-offers";
import { PasteReply } from "./paste-reply";
import { Copy } from "./words";

/** What they sent, for an unemployment office. `undated`: how many are not in it, because I do not know their day. */
export type SentList = { count: number; undated: number; text: string };

/** `work`: where getting it ready stands, while it is not done. */
function Row({ entry, work }: { entry: Application; work?: string }) {
  const { act, fact, careful } = rowOf(entry, today(), work);
  return (
    <li>
      {/* Each page asked for ahead reads every application, and 60 of those in a row hold up the one they press. */}
      <Link href={`/applications/${entry.n}`} prefetch={false} className="row grid min-h-14 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 @reading:grid-cols-[auto_minmax(0,1fr)_40%]">
        <Tile name={entry.company} className="@max-reading:row-span-2 @max-reading:self-start" />
        <span className="min-w-0"><span className="line-clamp-2 text-sm font-medium">{entry.title}</span><span className="block truncate text-xs text-quiet">{unnamed(entry.company)}</span></span>
        {/* The fit is for deciding. Once it is ready or sent, it has done its work. */}
        {entry.stage === "looked" && !act && !fact && !careful ? <Fit score={entry.score} className="justify-self-end text-sm" />
          : (
            <span className="min-w-0 text-sm @max-reading:col-start-2 @max-reading:mt-1">
              {act && <span className="block font-medium">{act}</span>}
              {(careful || fact) && <span className="line-clamp-3 text-xs text-quiet">{careful && <span className="mr-1 inline-block font-medium text-careful">{careful}{fact && ". "}</span>}{fact && <span className="inline-block">{fact}</span>}</span>}
            </span>
          )}
      </Link>
    </li>
  );
}

/** `wrote`: the user came to paste what a company wrote. */
export function ApplicationsScreen({ applications, weighed, wrote, office, preparing }: { applications: Application[]; weighed: Weighed | null; wrote: boolean; /** Null for somebody who is not out of work. */ office: SentList | null; /** What I am getting ready, or stopped halfway. */ preparing: { job: string; status: string; company: string }[] }) {
  const [pasting, setPasting] = useState(wrote);
  const paste = useRef<HTMLElement>(null);
  const opener = useOpener(pasting);
  useEffect(() => { if (wrote) setPasting(true); }, [wrote]);
  useEffect(() => { if (pasting) paste.current?.querySelector("textarea")?.focus(); }, [pasting]);
  const groups = grouped(applications);
  const making = preparing.filter(({ status }) => status !== "failed").map(({ company }) => company);
  const list = (items: Application[]) => <ul className="-mx-3 mt-1">{items.map((entry) => <Row key={entry.n} entry={entry} work={preparing.find(({ job }) => job === entry.job_id)?.status} />)}</ul>;
  const under = underOffers(groups);
  return (
    <div className="page-edge page-top pb-24"><div className="max-w-page">
      <KeepPlace />
      <ToPart />
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h1 className="min-w-0 text-2xl font-semibold">Applications</h1>
        <div className="flex flex-wrap gap-2">
          <Link href="/applications/call" className={buttonVariants({ variant: "secondary" })}>A recruiter is calling</Link>
          <Button ref={opener} variant="secondary" aria-expanded={pasting} onClick={() => setPasting(!pasting)}>Paste what a company wrote</Button>
        </div>
      </div>
      {pasting && (
        <section ref={paste} aria-label="Paste what a company wrote" onKeyDown={(event) => { if (event.key === "Escape") setPasting(false); }} className="panel mt-6 bg-canvas">
          <PasteReply applications={applications} main asked />
        </section>
      )}
      {!groups.length && !pasting && (
        <Empty title={making.length ? "I am getting your first applications ready." : "You have not started any applications."} action={<Link href={making.length ? "/activity" : "/jobs"} className={buttonVariants()}>{making.length ? "See how far I am" : "See your best jobs"}</Link>}>
          {making.length ? `${making.join(", ")}. Each one is here once its CV and letter are done.` : <>Pick a job and press &ldquo;Get ready to apply&rdquo;. I will write the CV, the letter and the answers, and they will be here.</>}
        </Empty>
      )}
      <div className="@container mt-10 space-y-10">
        {groups.map(({ id, title, about, folded, items }) => (
          <Fragment key={id}>
          <section aria-labelledby={`stage-${id}`}>
            {folded ? (
              <details>
                <summary className="text-lg font-semibold" id={`stage-${id}`}>{title} ({items.length})</summary>
                {about && <p className="text-sm text-quiet">{about}</p>}
                {list(items)}
              </details>
            ) : (
              <>
                <h2 id={`stage-${id}`} className="text-lg font-semibold">{title}</h2>
                {about && <p className="text-sm text-quiet">{about}</p>}
                {list(items)}
              </>
            )}
          </section>
          {id === under && <CompareOffers applications={applications} weighed={weighed} />}
          </Fragment>
        ))}
      </div>
      {office && office.count > 0 && (
        <details className="mt-10 max-w-reading text-sm">
          <summary className="font-medium">For the unemployment office</summary>
          <p className="my-3">Many offices ask where you applied. This is what you told me you sent. Your office may want more, so check its own form. If you have not asked for benefit yet, ask early, even when you are not sure you can get it.</p>
          {office.undated > 0 && <p className="my-3">{office.undated === 1 ? "One more is" : `${office.undated} more are`} not in the list, because I do not know the day you sent {office.undated === 1 ? "it" : "them"}.</p>}
          <Copy text={office.text} label="Copy the list" />
        </details>
      )}
    </div></div>
  );
}
