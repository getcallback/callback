"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { PagePicture } from "@/components/ui/page-picture";
import { AskReview, CvReview } from "./cv-review";
import { TellMe } from "./tell-me";
import type { Kit } from "@/lib/agent/types";
import { doubtsOnce, permitAdded } from "@/lib/applications.mjs";

/** A save of the CV takes less. What waits longer in this browser waits for them. */
const SAVED_BY_MS = 10_000;
/** Edits of this CV that are not saved: they closed its page too soon, or I have a question about them. An employer would get the CV without them. */
export function EditsLeft({ n }: { n: string }) {
  const [waits, setWaits] = useState(false);
  useEffect(() => {
    const look = () => {
      try {
        setWaits(Object.keys(localStorage).filter((key) => key.startsWith(`callback:cv:${n}:`)).some((key) => { const kept = JSON.parse(localStorage.getItem(key) ?? "null"); return Boolean(kept?.cv) && Date.now() - (kept.at ?? 0) > SAVED_BY_MS; }));
      } catch {
        // Storage is off or the draft is broken, so there is nothing to finish.
      }
    };
    look();
    const timer = setInterval(look, SAVED_BY_MS / 4);
    return () => clearInterval(timer);
  }, [n]);
  return waits && <Note title="Your CV does not have your last edits yet." action={<Link href={`/applications/${n}/cv`} className={buttonVariants({ variant: "secondary", size: "sm" })}>Finish them</Link>}>The PDF is the version from before them.</Note>;
}

/** `open`: it has not gone out, so what I ask and what they tell me can still change it. After that, it is only there to read. */
export function CvPart({ n, kit, cv, jobId, company, open }: { n: string; kit: Kit; cv: NonNullable<Kit["cv"]>; jobId: string | null; company: string; open: boolean }) {
  const unproven = cv.asks.filter((ask) => !ask.line);
  const file = `/api/applications/${n}/file`;
  return (
    <>
    <div className="space-y-6">
      {open && !!cv.new_wording?.length && (
        <div className="text-sm">
          <h3 className="font-semibold">New wording, please check</h3>
          <p className="mt-1 text-quiet">Your work does not say this clearly.</p>
          <ul role="list" className="rows">{doubtsOnce(cv.new_wording).map((line) => <li key={line}>{line}</li>)}</ul>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        {open && <Link href={`/applications/${n}/cv`} aria-label="Edit your CV" className={buttonVariants({ variant: "secondary" })}>Edit</Link>}
        <a href={file} target="_blank" rel="noreferrer" className="link-alone">Open the PDF</a>
        <a href={`${file}?download`} className="link-alone">Download</a>
      </div>
      <Link href={`/applications/${n}/cv`} className="press block overflow-hidden rounded-paper shadow-paper hover:ring-2 hover:ring-accent/40">
        <PagePicture src={`${file}?picture&at=${encodeURIComponent(kit.at)}`} label={open ? "Your CV for this job. Open it to edit." : "The CV you sent. Open it to read it."} />
      </Link>
      {open && (
        <div className="max-w-sentence space-y-4 text-sm">
          <p>I checked it against Your work, and hiring software can read it. I cannot judge every claim, so read it once before you send it.</p>
          {cv.permit_line && <p>{permitAdded(cv.permit_line, kit.evaluation?.where)}</p>}
          {cv.permit_note && <p>{cv.permit_note}</p>}
          {cv.left_out.length > 0 && (
            <details>
              <summary className="font-semibold">What I left out ({cv.left_out.length})</summary>
              <ul role="list" className="mt-1 space-y-3">{cv.left_out.map((item) => <li key={item.what}><span className="font-medium">{item.what}</span><span className="block text-quiet">{item.why}</span></li>)}</ul>
            </details>
          )}
          {jobId && !cv.review && <AskReview jobId={jobId} company={company} />}
        </div>
      )}
    </div>
    {open && unproven.length > 0 && (
      <div className="mt-10">
        <h3 className="font-semibold">What they ask for and your CV does not show</h3>
        {jobId && <p className="mt-3">If you have done one of these, tell me, and I write your CV again with it.</p>}
        <ul role="list" className="rows">{unproven.map((ask) => <li key={ask.need} className="flex flex-wrap items-center justify-between gap-x-6"><span className="min-w-0 @max-reading:w-full @reading:flex-1">{ask.need}</span>{jobId && <TellMe n={n} about={ask.need} as="need" told={cv.told} />}</li>)}</ul>
      </div>
    )}
    {open && jobId && cv.review && <CvReview review={cv.review} jobId={jobId} company={company} n={n} told={cv.told} />}
    </>
  );
}
