import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { PagePicture } from "@/components/ui/page-picture";
import { AskReview, CvReview } from "./cv-review";
import { NotOnPage, TellMe } from "./tell-me";
import type { Kit } from "@/lib/agent/types";

const LINK = "inline-flex min-h-8 max-md:min-h-11 items-center link";

/** `open`: it has not gone out, so what they tell me can still change it. */
export function CvPart({ n, kit, cv, jobId, company, open }: { n: string; kit: Kit; cv: NonNullable<Kit["cv"]>; jobId: string | null; company: string; open: boolean }) {
  const unproven = cv.asks.filter((ask) => !ask.line);
  const file = `/api/applications/${n}/file`;
  return (
    <>
    <div className="grid gap-x-10 gap-y-6 xl:grid-cols-[auto_minmax(0,1fr)]">
      <Link href={`/applications/${n}/cv`} className="press block w-full max-w-field overflow-hidden rounded-paper shadow-paper hover:ring-2 hover:ring-accent/40">
        <PagePicture src={`${file}?picture&at=${encodeURIComponent(kit.at)}`} label="Your CV for this job. Open it to edit." />
      </Link>
      <div className="min-w-0 max-w-sentence space-y-6 text-sm">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Link href={`/applications/${n}/cv`} className={buttonVariants({ variant: "secondary" })}>Edit</Link>
          <a href={file} target="_blank" rel="noreferrer" className={LINK}>Open the PDF</a>
          <a href={`${file}?download`} className={LINK}>Download</a>
        </div>
        <p>{cv.fill ? `One page, ${cv.fill}% full. ` : ""}I checked its numbers, tools, titles, projects and links against your own history, and that hiring software can read the page. I cannot judge every claim, so read it once before you send it.</p>
        {!!cv.new_wording?.length && (
          <div>
            <h3 className="font-semibold">New wording, please check</h3>
            <p className="mt-1 text-quiet">Your history does not say this clearly.</p>
            <ul className="rows">{cv.new_wording.map((line) => <li key={line}>{line}</li>)}</ul>
          </div>
        )}
        {cv.left_out.length > 0 && (
          <details>
            <summary className="font-semibold">What I left out ({cv.left_out.length})</summary>
            <ul className="mt-1 space-y-3">{cv.left_out.map((item) => <li key={item.what}><span className="font-medium">{item.what}</span><span className="block text-quiet">{item.why}</span></li>)}</ul>
          </details>
        )}
        {jobId && !cv.review && <AskReview jobId={jobId} company={company} />}
      </div>
    </div>
    {unproven.length > 0 && (
      <div className="mt-10 max-w-reading">
        <h3 className="text-lg font-semibold">Nothing on the page proves these</h3>
        {open && jobId && <p className="mt-3">People often do not write down good work. If you have done one of these, tell me, and I write this page again with it. Skip the others.</p>}
        <ul className="rows">{unproven.map((ask) => <li key={ask.need} className="flex flex-wrap items-center justify-between gap-x-6"><span className="min-w-0 max-md:w-full md:flex-1">{ask.need}</span>{open && jobId && <TellMe n={n} about={ask.need} as="need" told={cv.told} />}</li>)}</ul>
      </div>
    )}
    {open && jobId && <NotOnPage told={cv.told} jobId={jobId} company={company} />}
    {jobId && cv.review && <CvReview review={cv.review} jobId={jobId} company={company} n={n} told={open ? cv.told ?? [] : null} />}
    </>
  );
}
