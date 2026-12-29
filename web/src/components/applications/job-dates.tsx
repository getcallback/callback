import type { JobDates } from "@/lib/agent/types";
import { unnamed } from "@/lib/applications.mjs";

/** Each job with its dates, to hold beside the papers before somebody else does. */
export const DatesPart = ({ company, dates: { sent, papers, jobs, left_out: leftOut } }: { company: string; dates: JobDates }) => (
  <div className="max-w-reading space-y-4">
    <p className="text-pretty text-quiet">{papers} {unnamed(sent ? `These are the dates on the CV that ${company} has from you.` : "These are the dates on your CV.")}</p>
    <ul role="list" className="rows border-y border-line">
      {jobs.map(({ company: at, role, dates, ask }, i) => (
        <li key={i}>
          <div className="flex flex-wrap justify-between gap-x-6"><span className="min-w-0 break-words font-medium">{at}</span><span className="font-medium">{dates || "No dates"}</span></div>
          <p className="text-sm text-quiet">{role}</p>
          {ask.map((line) => <p key={line} className="mt-1 text-pretty text-sm">{line}</p>)}
        </li>
      ))}
    </ul>
    {leftOut.length > 0 && <p className="text-pretty text-sm">{leftOut.join("; ")} {leftOut.length === 1 ? "is" : "are"} not on that CV. If their form asks for every job, give {leftOut.length === 1 ? "it" : "them"} too.</p>}
    <p className="text-pretty text-sm text-quiet">If a paper says something else, write on their form what the paper says, and tell them about the difference yourself.</p>
  </div>
);
