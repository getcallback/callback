import { useState } from "react";
import Link from "next/link";
import { askAgent } from "@/components/job-list/use-work";
import { SwitchAccount } from "@/components/settings/claude";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import type { Application, Weighed } from "@/lib/agent/types";
import { unnamed } from "@/lib/applications.mjs";
import { apart, offerRows } from "@/lib/offers.mjs";
import { isRunning, usePageWork } from "./use-page-work";

const ROW = "py-3 pr-4 last:pr-0 md:pr-6 font-normal text-quiet";
const Cell = ({ main, notes, colSpan }: { main: string; notes: string[]; colSpan?: number }) => <td colSpan={colSpan} className="py-3 pr-4 last:pr-0 md:pr-6 font-medium">{main}{notes.map((note) => <span key={note} className="block font-normal text-quiet">{note}</span>)}</td>;

/** Offers I have read, beside each other: which one I would take, then where they differ. The choice is theirs. */
export function CompareOffers({ applications, weighed }: { applications: Application[]; weighed: Weighed | null }) {
  const offers = applications.flatMap(({ offer, ...entry }) => (offer && entry.stage === "offer" ? [{ ...entry, offer }] : []));
  if (offers.length < 2) return null;
  const { rows, same } = apart(offerRows(offers));
  const said = weighed?.said;
  return (
    <details id="beside">
      <summary className="flex flex-wrap items-baseline justify-between gap-x-6 text-lg font-semibold"><h2>Your offers beside each other</h2>{said && <span className="text-sm font-normal text-quiet">{unnamed(said.close ? `I would lean to ${said.company}` : `I would take ${said.company}`)}</span>}</summary>
      <div className="mt-3">
      {weighed && <Weigh said={weighed.said} />}
      {offers.length > 3 && <p className="text-sm text-quiet md:hidden">Slide the table sideways to see all {offers.length}.</p>}
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Your offers beside each other">
      <table className="w-full text-left text-sm">
        <thead><tr className="border-b border-line"><td className="w-1/4" />{offers.map(({ n, company }) => <th key={n} scope="col" className="py-3 pr-4 last:pr-0 md:pr-6"><Link href={`/applications/${n}`} className="-my-3 block py-3 text-link underline-offset-4 hover:underline">{company}</Link></th>)}</tr></thead>
        <tbody>
          {rows.map(({ name, cells }) => <tr key={name} className="border-b border-line align-baseline"><th scope="row" className={ROW}>{name}</th>{cells.map((cell, i) => <Cell key={offers[i].n} {...cell} />)}</tr>)}
          {same.map(({ name, cells: [{ main, notes }] }) => <tr key={name} className="border-b border-line align-baseline"><th scope="row" className={ROW}>{name}</th><Cell main={main} notes={[...notes, offers.length === 2 ? "The same in both" : "The same in all of them"]} colSpan={offers.length} /></tr>)}
        </tbody>
      </table>
      </div>
      </div>
    </details>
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
      {isRunning(work) ? <p className="text-quiet">I am weighing them against what you told me you want. It takes less than half a minute.</p>
        : said ? (
          <>
            <h3 className="font-semibold">{unnamed(said.close ? `It is close. I would lean to ${said.company}.` : `I would take ${said.company}.`)}</h3>
            <p className="mt-1">{said.why}</p>
            <p className="mt-3"><span className="font-medium">What would change my mind.</span> {said.change}</p>
            <p className="mt-3 text-sm text-quiet">I go by what these offers say and by <Link href="/you" className="link">what you told me you want</Link>. The choice is yours.</p>
          </>
        ) : work?.status === "waiting" ? <div className="flex flex-wrap items-center gap-4"><p className="text-quiet">I weigh them for you once Claude is back.</p><SwitchAccount /></div>
        : <>
          <p className="max-w-sentence text-quiet">I can weigh them against what you told me you want, and say which one I would take and what would change my mind.</p>
          <Button className="mt-3" variant="secondary" onClick={async () => setProblem(await askAgent("weigh", "offers", "Your offers beside each other"))}>Tell me which one you would take</Button>
        </>}
      {!said && wrong && <Note className="mt-3" kind="problem" title={wrong} />}
    </div>
  );
}
