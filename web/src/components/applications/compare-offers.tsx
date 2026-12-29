"use client";

import { useState } from "react";
import Link from "next/link";
import { askAgent } from "@/components/job-list/use-work";
import { SwitchAccount } from "@/components/settings/claude";
import { Button } from "@/components/ui/button";
import { Head } from "@/components/ui/head";
import { Note } from "@/components/ui/note";
import { Takes } from "@/components/ui/takes";
import type { Weighed } from "@/lib/agent/types";
import { unnamed } from "@/lib/applications.mjs";
import { cn } from "@/lib/cn";
import { apart, offerRows, readOffers } from "@/lib/offers.mjs";
import { PANE } from "./pane-shape";
import { isRunning, usePageWork } from "./use-page-work";

/** Offers I have read, beside each other: which one I would take, then where they differ. The choice is theirs. */
export function CompareOffers({ offers, weighed }: { offers: ReturnType<typeof readOffers>; weighed: Weighed | null }) {
  const { rows, same } = apart(offerRows(offers));
  const names = offers.map(({ company }) => unnamed(company));
  // Two fit on a phone when the name of each fact stands over them. Three need the whole width, so there the table slides.
  const two = offers.length === 2;
  return (
    <article id="beside" className={PANE}>
      <Head level="h2" title="Your offers beside each other" under={new Intl.ListFormat("en").format(names)} />
      <div className="page-edge pt-6 @two/page:pb-24"><div className="max-w-page">
        {weighed && <Weigh said={weighed.said} />}
        {!two && <p className="text-sm text-quiet @reading:hidden">Slide the table sideways to see all {offers.length}.</p>}
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Your offers beside each other">
          <table role="table" className={cn("w-full table-fixed text-left text-sm", !two && "min-w-reading")}>
            <thead role="rowgroup"><tr role="row" className={cn("border-b border-line", two && "@max-sentence:grid @max-sentence:grid-cols-2 @max-sentence:gap-x-4")}><td className={cn("w-1/4", two && "@max-sentence:hidden")} />{offers.map(({ n, company }) => <th key={n} role="columnheader" scope="col" className="py-3 pr-4 text-base last:pr-0 @reading:pr-6"><Link href={`/applications/${n}`} className="link-alone">{unnamed(company)}</Link></th>)}</tr></thead>
            <tbody role="rowgroup">
              {[...rows, ...same.map(({ name, cells: [cell] }) => ({ name, cells: [{ ...cell, notes: [...cell.notes, two ? "The same in both" : "The same in all of them"] }] }))].map(({ name, cells }, row) => (
                <tr key={name} role="row" className={cn("border-b border-line align-baseline", two && "@max-sentence:grid @max-sentence:grid-cols-2 @max-sentence:gap-x-4 @max-sentence:py-3")}>
                  <th role="rowheader" scope="row" className={cn("py-3 pr-4 font-normal text-quiet @reading:pr-6", two && "@max-sentence:col-span-2 @max-sentence:py-0")}>{name}</th>
                  {cells.map(({ main, notes }, i) => (
                    <td key={offers[i].n} role="cell" colSpan={cells.length === 1 ? offers.length : undefined} className={cn("py-3 pr-4 font-medium last:pr-0 @reading:pr-6", two && "@max-sentence:py-1", two && cells.length === 1 && "@max-sentence:col-span-2", row === 0 && "text-lg font-semibold")}>
                      {main}{notes.map((note) => <span key={note} className="block text-sm font-normal text-quiet">{note}</span>)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div></div>
    </article>
  );
}

/** What I would take and why, once for these offers as they are. When one changes, I weigh them again. */
function Weigh({ said }: { said: Weighed["said"] }) {
  const { find } = usePageWork("offers");
  const work = find("weigh");
  const [problem, setProblem] = useState<string | null>(null);
  const wrong = problem ?? (work?.status === "failed" ? work.error : null);
  return (
    <div className="mb-6 max-w-reading" aria-live="polite">
      {isRunning(work) ? <p className="at-work text-quiet">I am weighing them against what you told me you want. <Takes seconds={30} /></p>
        : said ? (
          <>
            <h3 className="font-semibold">{unnamed(said.close ? `It is close. I would lean to ${said.company}.` : `I would take ${said.company}.`)}</h3>
            <p className="mt-1">{said.why}</p>
            <p className="mt-3"><span className="font-medium">What would change my mind.</span> {said.change}</p>
            <p className="mt-3 text-sm text-quiet">I go by what these offers say and by <Link href="/you" className="link">what you told me you want</Link>. The choice is yours.</p>
          </>
        ) : work?.status === "waiting" ? <div className="flex flex-wrap items-center gap-4"><p className="text-quiet">I weigh them for you once Claude is back.</p><SwitchAccount /></div>
        : <>
          <p className="text-quiet">I go by what you told me you want, and say what would change my mind.</p>
          <Button className="mt-3" variant="secondary" onClick={async () => setProblem(await askAgent("weigh", "offers", "Your offers beside each other"))}>Tell me which one you would take</Button>
        </>}
      {!said && wrong && <Note className="mt-3" kind="problem" title={wrong} />}
    </div>
  );
}
