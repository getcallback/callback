"use client";

import { useState } from "react";
import Form from "next/form";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { send } from "@/components/you/post";
import type { BrokenBoard } from "@/lib/agent/types";
import type { Search, Watched } from "@/lib/you/types";
import { BrokenBoards, LookWider, NewCompanies } from "./more-companies";

const SHOWN = 10;
/** With fewer companies than this, they should hear that my own list is thin where they live. */
const FEW = 15;

export function Watching({ search, broken: loaded, onChange }: { search: Search; broken: BrokenBoard[]; onChange: (search: Search) => void }) {
  const [broken, setBroken] = useState(loaded);
  return (
    <div>
      <BrokenBoards boards={broken} onDone={(next) => { setBroken([]); onChange(next); }} />
      {search.companies.length < FEW && <p className="mb-4 max-w-reading">I know only {search.companies.length} companies by name that hire where you look, so most of your list comes from public job boards. Let me look for more, or add the ones you like.</p>}
      <LookWider />
      <WatchCompany />
      <NewCompanies onDone={onChange} />
      <div className="mt-6">
        <SwitchList title="Companies" list="companies" entries={search.companies} onChange={onChange} />
        <SwitchList title="Job boards" list="boards" entries={search.boards} onChange={onChange} />
      </div>
    </div>
  );
}

/** Their page has the button that looks for their job board and watches it. */
const WatchCompany = () => (
  <Form action="/companies">
    <Field label="Watch another company" hint="I open its page, and you say there that I should watch it."><span className="flex gap-2"><Input name="company" required placeholder="Company name" /><Button type="submit" variant="secondary">Open it</Button></span></Field>
  </Form>
);

function SwitchList({ title, list, entries, onChange }: { title: string; list: "companies" | "boards"; entries: Watched[]; onChange: (search: Search) => void }) {
  const [find, setFind] = useState("");
  const [all, setAll] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  // Ticked ones come first. One unticked just now keeps its place, so a slip is easy to undo.
  const [atFirst] = useState(() => new Set(entries.filter((entry) => entry.enabled).map((entry) => entry.name)));
  const isOn = (entry: Watched) => Number(entry.enabled || atFirst.has(entry.name));
  const on = entries.filter((entry) => entry.enabled).length;
  const words = find.trim().toLowerCase();
  const matches = words ? entries.filter((entry) => `${entry.name} ${entry.host}`.toLowerCase().includes(words)) : [...entries].sort((a, b) => isOn(b) - isOn(a) || a.name.localeCompare(b.name));
  const flip = async (entry: Watched) => {
    setSaving(entry.name);
    const { data, error } = await send<Search>("/api/you/search", { list, name: entry.name, on: !entry.enabled });
    setSaving(null);
    setProblem(error ?? null);
    if (data) onChange(data);
  };
  return (
    <details className="border-t border-line">
      <summary className="py-3 font-medium">{title} I check ({on} of {entries.length})</summary>
      <div className="mt-1 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <p className="text-sm text-quiet">Remove a tick, and I stop checking that one.</p>
        {entries.length > SHOWN && <Input type="search" aria-label={`Find in ${title.toLowerCase()}`} placeholder="Find one" value={find} onChange={(e) => setFind(e.target.value)} className="sm:w-1/3" />}
      </div>
      {problem && <p role="alert" className="mt-3 text-sm font-medium text-problem">{problem}</p>}
      <ul className="mt-1 divide-y divide-line">
        {(all || words ? matches : matches.slice(0, SHOWN)).map((entry) => (
          <li key={entry.name}>
            <label className="row -mx-3 flex min-h-11 cursor-pointer items-center gap-3">
              <input type="checkbox" checked={entry.enabled} aria-disabled={saving === entry.name || undefined} onChange={() => { if (saving !== entry.name) void flip(entry); }} />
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
