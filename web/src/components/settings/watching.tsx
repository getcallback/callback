"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { send } from "@/components/you/post";
import type { BrokenBoard } from "@/lib/agent/types";
import { searchFor } from "@/lib/search.mjs";
import { inLine } from "@/lib/unsaved.mjs";
import type { Search, Watched } from "@/lib/you/types";
import { BrokenBoards, LookWider, NewCompanies } from "./more-companies";

const SHOWN = 10;
/** With fewer companies than this, they should hear that my own list is thin where they live. */
const FEW = 15;
/** Each answer holds the whole list, so the answer to an earlier tick must not come after that to a later one. */
const turn = inLine();

export function Watching({ search, broken: loaded, onChange }: { search: Search; broken: BrokenBoard[]; onChange: (search: Search) => void }) {
  const [broken, setBroken] = useState(loaded);
  return (
    <div>
      <BrokenBoards boards={broken} onDone={(next) => { setBroken([]); onChange(next); }} />
      {search.companies.length < FEW && <p className="mb-4">{search.companies.length ? `I know only ${search.companies.length === 1 ? "one company by name that hires" : `${search.companies.length} companies by name that hire`} where you look, so most of your list comes from job boards.` : "I know no company by name yet that hires where you look, so your list comes from job boards."}</p>}
      <div className="mb-6">
        <SwitchList title="Companies" list="companies" entries={search.companies} onChange={onChange} />
        <SwitchList title="Job boards" list="boards" entries={search.boards} onChange={onChange} />
        {search.closed.length > 0 && <Closed entries={search.closed} />}
      </div>
      <LookWider />
      <NewCompanies onDone={onChange} />
    </div>
  );
}

/** On their list and in neither of the two above, so I say why. */
function Closed({ entries }: { entries: Search["closed"] }) {
  return (
    <details className="border-t border-line">
      <summary className="py-3 font-medium">On your list, and I may not check them ({entries.length})</summary>
      <p className="mt-1 text-sm text-quiet">Their sites keep software out. Look there yourself.</p>
      <ul role="list" className="mt-1 divide-y divide-line">
        {entries.map(({ name, site }) => (
          <li key={name} className="flex min-h-11 items-center gap-3">
            <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
            {site !== name && <span className="max-w-1/2 truncate text-sm text-quiet">{site}</span>}
          </li>
        ))}
      </ul>
    </details>
  );
}

function SwitchList({ title, list, entries, onChange }: { title: string; list: "companies" | "boards"; entries: Watched[]; onChange: (search: Search) => void }) {
  const [find, setFind] = useState("");
  const [all, setAll] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** Ticked at once, and put back when it did not save. */
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  // Ticked ones come first. One unticked just now keeps its place, so a slip is easy to undo.
  const [atFirst] = useState(() => new Set(entries.filter((entry) => entry.enabled).map((entry) => entry.name)));
  const isOn = (entry: Watched) => Number(entry.enabled || atFirst.has(entry.name));
  const on = entries.filter((entry) => ticked[entry.name] ?? entry.enabled).length;
  const words = find.trim();
  const fits = searchFor(words);
  const matches = words ? entries.filter((entry) => fits(`${entry.name} ${entry.host}`)) : [...entries].sort((a, b) => isOn(b) - isOn(a) || a.name.localeCompare(b.name));
  const flip = async (name: string, on: boolean) => {
    setTicked((now) => ({ ...now, [name]: on }));
    const { data, error } = await turn(() => send<Search>("/api/you/search", { list, name, on }));
    setTicked((now) => { const { [name]: last, ...rest } = now; return last === on ? rest : now; }); // they can have pressed it again
    setProblem(error);
    if (data) onChange(data);
  };
  if (!entries.length) return null;
  return (
    <details className="border-t border-line">
      <summary className="py-3 font-medium">{title} I check ({on} of {entries.length})</summary>
      <div className="mt-1 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <p className="text-sm text-quiet">I check the ones you select.{list === "companies" && <> To add one, search for its name under <Link href="/companies" className="link">Companies</Link>.</>}</p>
        {entries.length > SHOWN && <Input type="search" aria-label={`Find in ${title.toLowerCase()}`} placeholder="Find one" value={find} onChange={(e) => setFind(e.target.value)} className="@sentence:w-1/3" />}
      </div>
      {problem && <p role="alert" className="mt-3 text-sm font-medium text-problem">{problem}</p>}
      <ul role="list" className="mt-1 divide-y divide-line">
        {(all || words ? matches : matches.slice(0, SHOWN)).map((entry) => (
          <li key={entry.name}>
            <label className="row -mx-3 flex min-h-11 cursor-pointer items-center gap-3">
              <input type="checkbox" checked={ticked[entry.name] ?? entry.enabled} onChange={(event) => void flip(entry.name, event.target.checked)} />
              <span className="min-w-0 flex-1 truncate font-medium">{entry.name}</span>
              <span className="max-w-1/2 truncate text-sm text-quiet">{entry.host}</span>
            </label>
          </li>
        ))}
        {!matches.length && <li className="py-3 text-sm text-quiet">{words ? `None of them is called "${find.trim()}".` : "None yet."}</li>}
      </ul>
      {!words && entries.length > SHOWN && <Button variant="ghost" className="-ml-4" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${entries.length}`}</Button>}
    </details>
  );
}
