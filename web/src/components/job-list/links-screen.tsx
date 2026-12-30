"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Empty } from "@/components/ui/note";
import { send } from "@/components/you/post";
import type { JobLink, JobLinks } from "@/lib/agent/types";
import { cn } from "@/lib/cn";
import { onDay } from "@/lib/interviews/words.mjs";
import { toPaste } from "./alerts-screen";

/** Jobs that only the person can open: no score and no word on whether they are real, because I have not read them. */
export function LinksScreen({ links, passed, none }: JobLinks) {
  return (
    <div className="max-w-reading">
      {none ? <Nothing why={none} /> : <ul role="list" className="rows">{links.map((job) => <OneLink key={job.id} job={job} />)}</ul>}
      {passed.length > 0 && (
        <details className="mt-6 border-t border-line pt-2">
          <summary className="text-sm font-semibold">Show the ones you said no to</summary>
          <ul role="list" className="rows">{passed.map((job) => <OneLink key={job.id} job={job} no />)}</ul>
        </details>
      )}
    </div>
  );
}

/** Why there is no link. */
function Nothing({ why }: { why: NonNullable<JobLinks["none"]> }) {
  if (why === "off") return <Empty title="None, because the index is off." action={<Link href="/settings#where" className={buttonVariants({ variant: "secondary" })}>Open Settings</Link>}>Some sites keep software out. I know their jobs only from the Open job index, and you switched it off. It is among your job boards in Settings.</Empty>;
  if (why === "titles") return <Empty title="None yet." action={<Link href="/you#want" className={buttonVariants({ variant: "secondary" })}>Say what you look for</Link>}>Some sites keep software out, so I know only the title and the place of their jobs. I do not know yet which titles you look for.</Empty>;
  return <Empty title="None right now.">Some sites keep software out. When I find a job there that fits you by its title and place, its link is here.</Empty>;
}

/** `no`: they said no to it before they came to this page. */
function OneLink({ job: { id, url, site, title, company, place, posted, seen }, no = false }: { job: JobLink; no?: boolean }) {
  const [passed, setPassed] = useState(no);
  const [problem, setProblem] = useState<string | null>(null);
  const name = `${title} at ${company}`;
  const says = !passed ? "Not for me" : no ? "Bring it back" : "Undo"; // as on Jobs
  const pass = async () => {
    setPassed(!passed);
    const { error } = await send("/api/jobs/links", { id, passed: !passed }, "PUT");
    setProblem(error);
    if (error) setPassed(passed);
  };
  return (
    <li className="text-sm wrap-anywhere">
      <p className={passed ? "text-quiet" : "font-medium"}>{title}</p>
      <p className="text-xs text-quiet">{company}, {place}</p>
      {no && !passed && <p data-said className="mt-1">It is back on your list.</p>}
      {!passed && <p className="mt-1 text-xs text-quiet" suppressHydrationWarning>Posted {onDay(posted)}.{seen && ` It was still open ${onDay(seen)}.`}</p>}
      {problem && <p role="alert" className="mt-1 font-medium text-problem">{problem}</p>}
      <div className="mt-1 flex flex-wrap items-center gap-x-6 max-strip:gap-x-3 max-strip:text-xs">
        {!passed && <>
          <a href={url} target="_blank" rel="noreferrer" aria-label={`Open on ${site}: ${name}`} className="link-alone gap-1">Open on {site} <ArrowUpRight aria-hidden className="size-4 max-strip:hidden" /></a>
          <a href="#add-job=post" onClick={() => { toPaste.link = url; }} aria-label={`Paste the post: ${name}`} className="link-alone">Paste the post</a>
        </>}
        {passed && !no && <p data-said>Not for you, so it is off this list.</p>}
        <Button size="sm" variant={passed ? "secondary" : "ghost"} className={cn(!passed && "-mx-3 max-strip:text-xs")} aria-label={`${says}: ${name}`} onClick={pass}>{says}</Button>
      </div>
    </li>
  );
}
