import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { PagePicture } from "@/components/ui/page-picture";
import { AskReview, CvReview } from "./cv-review";
import { NotOnPage, TellMe } from "./tell-me";
import type { Kit } from "@/lib/agent/types";
import { permitAdded } from "@/lib/applications.mjs";

const LINK = "link-alone";

/** `open`: it has not gone out, so what I ask and what they tell me can still change it. After that, it is only there to read. */
export function CvPart({ n, kit, cv, jobId, company, open }: { n: string; kit: Kit; cv: NonNullable<Kit["cv"]>; jobId: string | null; company: string; open: boolean }) {
  const unproven = cv.asks.filter((ask) => !ask.line);
  const file = `/api/applications/${n}/file`;
  return (
    <>
    <div className="grid grid-cols-1 gap-x-10 gap-y-6 xl:grid-cols-[auto_minmax(0,1fr)]">
      <Link href={`/applications/${n}/cv`} className="press block w-field max-w-full overflow-hidden rounded-paper shadow-paper hover:ring-2 hover:ring-accent/40">
        <PagePicture src={`${file}?picture&at=${encodeURIComponent(kit.at)}`} label={open ? "Your CV for this job. Open it to edit." : "The CV you sent. Open it to read it."} />
      </Link>
      <div className="min-w-0 max-w-sentence space-y-6 text-sm">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          {open && <Link href={`/applications/${n}/cv`} className={buttonVariants({ variant: "secondary" })}>Edit</Link>}
          <a href={file} target="_blank" rel="noreferrer" className={LINK}>Open the PDF</a>
          <a href={`${file}?download`} className={LINK}>Download</a>
        </div>
        {open && <p>I checked it against your own history, and hiring software can read it. I cannot judge every claim, so read it once before you send it.</p>}
        {open && cv.permit_line && <p>{permitAdded(cv.permit_line, kit.evaluation?.where)}</p>}
        {open && cv.permit_note && <p>{cv.permit_note}</p>}
        {open && !!cv.new_wording?.length && (
          <div>
            <h3 className="font-semibold">New wording, please check</h3>
            <p className="mt-1 text-quiet">Your history does not say this clearly.</p>
            <ul className="rows">{cv.new_wording.map((line) => <li key={line}>{line}</li>)}</ul>
          </div>
        )}
        {open && cv.left_out.length > 0 && (
          <details>
            <summary className="font-semibold">What I left out ({cv.left_out.length})</summary>
            <ul className="mt-1 space-y-3">{cv.left_out.map((item) => <li key={item.what}><span className="font-medium">{item.what}</span><span className="block text-quiet">{item.why}</span></li>)}</ul>
          </details>
        )}
        {open && jobId && !cv.review && <AskReview jobId={jobId} company={company} />}
      </div>
    </div>
    {open && unproven.length > 0 && (
      <div className="mt-10 max-w-reading">
        <h3 className="text-lg font-semibold">What they ask for and your CV does not show</h3>
        {jobId && <p className="mt-3">If you have done one of these, tell me, and I write your CV again with it.</p>}
        <ul className="rows">{unproven.map((ask) => <li key={ask.need} className="flex flex-wrap items-center justify-between gap-x-6"><span className="min-w-0 max-md:w-full md:flex-1">{ask.need}</span>{jobId && <TellMe n={n} about={ask.need} as="need" told={cv.told} />}</li>)}</ul>
      </div>
    )}
    {open && jobId && <NotOnPage told={cv.told} jobId={jobId} company={company} />}
    {open && jobId && cv.review && <CvReview review={cv.review} jobId={jobId} company={company} n={n} told={cv.told} />}
    </>
  );
}
