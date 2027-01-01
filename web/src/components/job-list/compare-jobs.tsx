"use client";

import { useEffect, useState } from "react";
import { PANE } from "@/components/applications/pane-shape";
import { Button } from "@/components/ui/button";
import { Head } from "@/components/ui/head";
import { Note } from "@/components/ui/note";
import { Skeleton } from "@/components/ui/skeleton";
import type { AgentJob } from "@/lib/agent/types";
import { known, read, readAhead } from "@/lib/ahead";
import { apart } from "@/lib/offers.mjs";
import { detailOf } from "./job-detail";
import { compareRows, type JobRow } from "./job-row";

type Seen = { job: AgentJob };

/** Two or three jobs beside each other, first where they differ. Where the columns would be too narrow to read, each fact has the jobs under it. `among`: the ones to choose from. */
export function CompareJobs({ jobs, among, onChange, onPick }: { jobs: JobRow[]; among: JobRow[]; onChange: (ids: string[]) => void; onPick: (id: string) => void }) {
  const ids = jobs.map(({ id }) => id);
  const asked = ids.join(",");
  const [seen, setSeen] = useState<Record<string, Seen>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    setProblem(null);
    Promise.all(asked.split(",").map(async (id) => [id, await read<Seen>(detailOf(id))] as const)).then((all) => { if (live) setSeen((now) => ({ ...now, ...Object.fromEntries(all) })); }, (err: Error) => { if (live) setProblem(err.message || "These jobs did not load."); });
    return () => { live = false; };
  }, [asked, tries]);
  // The others are read ahead, so one they press stands there at once.
  useEffect(() => { for (const { id } of among) if (!ids.includes(id)) readAhead(detailOf(id)); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- only on arrival
  const loaded = ids.flatMap((id) => (seen[id] ?? known<Seen>(detailOf(id)))?.job ?? []);
  const { rows, same } = apart(loaded.length === ids.length ? compareRows(loaded) : []);
  const all = [...among, ...jobs.filter(({ id }) => !among.some((row) => row.id === id))];
  const press = (id: string) => onChange(ids.includes(id) ? ids.filter((one) => one !== id) : [...ids.slice(0, 2), id]);
  return (
    <article id="beside" className={PANE}>
      <Head level="h2" title="Side by side" />
      <div className="page-edge pt-6 @two/page:pb-24"><div className="max-w-page">
        {all.length > 2 && (
          <div role="group" aria-label="Which jobs, two or three" className="flex flex-wrap gap-2">
            {all.map(({ id, company }) => { const on = ids.includes(id); return <Button key={id} size="sm" variant="secondary" aria-pressed={on} disabled={on && ids.length < 3} className="aria-disabled:opacity-100 aria-pressed:bg-wash aria-pressed:text-link" onClick={() => press(id)}>{company}</Button>; })}
          </div>
        )}
        {problem ? <Note className="mt-6" kind="problem" title={problem} action={<Button size="sm" variant="secondary" onClick={() => setTries((n) => n + 1)}>Try again</Button>} />
          : !rows.length && !same.length ? <Skeleton className="late mt-6 h-64 w-full" />
          : (
            <div className="frame mt-4"><table role="table" className="w-full table-fixed text-left text-sm @max-sentence:block">
              <thead role="rowgroup" className="@max-sentence:block"><tr role="row" className="border-b border-line align-top @max-sentence:block @max-sentence:pb-2">
                <td className="w-1/6 @max-sentence:hidden" />
                {jobs.map(({ id, company, title }) => (
                  <th key={id} role="columnheader" scope="col" className="py-3 pr-6 font-normal last:pr-0 @max-sentence:block @max-sentence:py-2 @max-sentence:pr-0">
                    <a href={`/jobs?job=${id}`} onClick={(event) => { if (event.metaKey || event.ctrlKey || event.shiftKey) return; event.preventDefault(); onPick(id); }} className="link-alone text-base font-semibold">{company}</a>
                    <span className="block text-quiet">{title}</span>
                  </th>
                ))}
              </tr></thead>
              <tbody role="rowgroup" className="@max-sentence:block">
                {[...rows, ...same.map(({ name, cells: [cell] }) => ({ name, cells: [{ ...cell, notes: [...cell.notes, ids.length === 2 ? "The same in both" : "The same in all three"] }] }))].map(({ name, cells }) => (
                  <tr key={name} role="row" className="border-b border-line align-baseline last:border-b-0 @max-sentence:block @max-sentence:py-4">
                    <th role="rowheader" scope="row" className="py-3 pr-6 font-normal text-quiet @max-sentence:block @max-sentence:py-0 @max-sentence:font-semibold @max-sentence:text-ink">{name}</th>
                    {cells.map(({ main, notes }, i) => (
                      <td key={ids[i]} role="cell" colSpan={cells.length === 1 ? ids.length : undefined} className="py-3 pr-6 text-pretty last:pr-0 @max-sentence:block @max-sentence:pb-0 @max-sentence:pr-0 @max-sentence:pt-2">
                        {cells.length > 1 && <span className="block text-xs text-quiet @sentence:hidden">{jobs[i].company}</span>}
                        {main}{notes.map((note) => <span key={note} className="block text-quiet">{note}</span>)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
      </div></div>
    </article>
  );
}
