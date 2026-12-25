import { useState } from "react";
import Link from "next/link";
import { askAgent } from "@/components/job-list/use-work";
import { SwitchAccount } from "@/components/settings/claude";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import type { Application, Weighed } from "@/lib/agent/types";
import { offerRows } from "@/lib/offers.mjs";
import { isRunning, usePageWork } from "./use-page-work";

/** Offers I have read, beside each other: the differences first, then which one I would take. The choice is theirs. */
export function CompareOffers({ applications, weighed }: { applications: Application[]; weighed: Weighed | null }) {
  const offers = applications.flatMap(({ offer, ...entry }) => (offer && entry.stage === "offer" ? [{ ...entry, offer }] : []));
  if (offers.length < 2) return null;
  return (
    <section id="beside" aria-labelledby="offers">
      <h2 id="offers" className="text-lg font-semibold">Your offers beside each other</h2>
      {offers.length > 3 && <p className="text-sm text-quiet md:hidden">Slide the table sideways to see all {offers.length}.</p>}
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-labelledby="offers">
      <table className="w-full text-left text-sm">
        <thead><tr className="border-b border-line"><td className="w-1/4" />{offers.map(({ n, company }) => <th key={n} scope="col" className="py-3 pr-4 last:pr-0 md:pr-6"><Link href={`/applications/${n}`} className="text-link underline-offset-4 hover:underline">{company}</Link></th>)}</tr></thead>
        <tbody>{offerRows(offers).map(({ name, cells }) => <tr key={name} className="border-b border-line align-baseline"><th scope="row" className="py-3 pr-4 last:pr-0 md:pr-6 font-normal text-quiet">{name}</th>{cells.map(({ main, notes }, i) => <td key={offers[i].n} className="py-3 pr-4 last:pr-0 md:pr-6 font-medium">{main}{notes.map((note) => <span key={note} className="block font-normal text-quiet">{note}</span>)}</td>)}</tr>)}</tbody>
      </table>
      </div>
      {weighed && <Weigh said={weighed.said} />}
    </section>
  );
}

/** What I would take and why, once for these offers as they are. When one changes, I weigh them again. */
function Weigh({ said }: { said: Weighed["said"] }) {
  const { find } = usePageWork("offers");
  const work = find("weigh");
  const [problem, setProblem] = useState<string | null>(null);
  const wrong = problem ?? (work?.status === "failed" ? work.error : null);
  return (
    <div className="mt-8 max-w-reading" aria-live="polite">
      {isRunning(work) ? <p className="text-quiet">I am weighing them against what you told me you want. It takes less than half a minute.</p>
        : said ? (
          <>
            <h3 className="font-semibold">{said.close ? `It is close. I would lean to ${said.company}.` : `I would take ${said.company}.`}</h3>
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
