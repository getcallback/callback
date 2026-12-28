"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import Form from "next/form";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Filter, Input, Search } from "@/components/ui/field";
import { Empty } from "@/components/ui/note";
import { PickList, PickRow } from "@/components/ui/pick-list";
import { onDay } from "@/lib/interviews/words.mjs";
import { useAddress } from "@/lib/use-address";
import { useTitle } from "@/lib/use-title";
import { CompanyDetail } from "./company-detail";
import { dateWords, type Avoided, type CompanyRow } from "./company-row";

const GOOD_FIT = 3.5;

const LISTS = [
  { id: "look", label: "May suit you", about: "Companies that suit you, the ones with the best open job first.", has: (c: CompanyRow) => !c.avoid && ((c.fit ?? 0) >= GOOD_FIT || (c.bestJob?.score ?? 0) >= GOOD_FIT), order: (a: CompanyRow, b: CompanyRow) => (b.bestJob?.score ?? 0) - (a.bestJob?.score ?? 0) },
  { id: "hiring", label: "Might be hiring", about: "New funding, or a post from someone there. None of these is a confirmed opening.", has: (c: CompanyRow) => !c.avoid && Boolean(c.signal), order: (a: CompanyRow, b: CompanyRow) => (b.signal?.date ?? "").localeCompare(a.signal?.date ?? "") },
  { id: "avoid", label: "Avoid", about: "I skip these when I look for jobs. You can take any of them off.", has: (c: CompanyRow) => Boolean(c.avoid), order: (a: CompanyRow, b: CompanyRow) => a.name.localeCompare(b.name) },
  { id: "all", label: "All companies", about: "Every company I know of, A to Z.", has: () => true, order: (a: CompanyRow, b: CompanyRow) => a.name.localeCompare(b.name) },
] as const;
type ListId = (typeof LISTS)[number]["id"];

const hrefOf = (name: string | null | undefined) => (name ? `/companies?company=${encodeURIComponent(name)}` : "/companies");

function secondLine(row: CompanyRow, list: ListId): string {
  if (list === "hiring" && row.signal) return row.signal.signal;
  if (row.avoid) return row.avoid.reason || "You asked me to avoid it";
  return row.what || row.studied?.what || (row.goodJobs ? row.bestJob!.title : row.signal?.signal ?? (row.studied ? `Researched ${onDay(row.studied.at)}` : "Not researched yet"));
}

function aside(row: CompanyRow, list: ListId): string {
  if (list === "hiring") return dateWords(row.signal?.date ?? null);
  if (row.avoid) return list === "avoid" ? dateWords(row.avoid.since) : "Avoid";
  return row.goodJobs > 1 ? `${row.goodJobs} good jobs` : "";
}

export function CompaniesScreen({ rows: loaded, country, open }: { rows: CompanyRow[]; country: string; open: { name: string; id: string } | null }) {
  const [rows, setRows] = useState(loaded);
  useEffect(() => setRows(loaded), [loaded]);
  const [address, change] = useAddress("/companies");
  const name = address.get("company");
  const picked = (name && rows.find((row) => row.name === name || (open?.name === name && row.id === open.id))) || null;
  useTitle(picked ? `${picked.name}, Companies` : "Companies");
  // A link opens its company on the first list that has it.
  const listId = LISTS.find((l) => l.id === address.get("list"))?.id ?? (picked ? LISTS.find((l) => l.has(picked))!.id : rows.some(LISTS[0].has) ? "look" : "all");
  const place = address.get("place") === "here" ? "here" : "any";
  const query = address.get("q") ?? "";
  const search = useDeferredValue(query);
  // A company that was just avoided, or taken back, stays where it is until the user moves on, so it can be undone.
  const [changed, setChanged] = useState<string | null>(null);

  const list = LISTS.find((l) => l.id === listId)!;
  const found = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((row) => (place === "any" || row.hiresHere) && words.every((word) => row.name.toLowerCase().includes(word)));
  }, [rows, place, search]);
  const shown = useMemo(() => {
    const here = found.filter((row) => list.has(row) || row.id === changed);
    return here.sort(list.order);
  }, [found, list, changed]);
  const counts = useMemo(() => Object.fromEntries(LISTS.map((l) => [l.id, rows.filter(l.has).length])), [rows]);
  const chosen = picked ?? shown[0] ?? null;

  const pick = (id: string | null) => {
    setChanged(null);
    change({ company: rows.find((row) => row.id === id)?.name ?? null, list: listId });
  };
  const filter = (changes: Record<string, string | null>) => { setChanged(null); change({ list: listId, company: null, ...changes }); };
  // What changed is put in the row here. After router.refresh() Next can load the whole page anew under another address (see jobs-screen.tsx).
  const put = useCallback((id: string, now: Partial<CompanyRow>) => setRows((all) => all.map((row) => (row.id === id ? { ...row, ...now } : row))), []);
  const setAvoid = (id: string, avoid: Avoided | null) => {
    setChanged(id);
    change({ company: rows.find((row) => row.id === id)?.name ?? null, list: listId });
    put(id, { avoid });
  };

  // What they avoid is not a company to look at, so a list of only those is still an empty one.
  const none = !picked && rows.every((row) => row.avoid);
  const filtered = Boolean(query) || place !== "any";
  const unknown = !found.length && place === "any" ? query.trim() : "";
  /** Part of a name I know can be the whole name of one I do not. */
  const other = shown.length && !rows.some((row) => row.name.toLowerCase() === search.trim().toLowerCase()) ? search.trim() : "";
  return (
    <PickList
      alone={none}
      label={list.label} asked={filtered ? `${query} ${place}` : ""} back="Companies" parts={[{ id: listId, rows: shown }]} chosenId={chosen?.id} open={Boolean(picked)} hrefOf={(id) => hrefOf(rows.find((row) => row.id === id)?.name)} onPick={pick}
      head={(
        <>
          <div className="flex items-baseline justify-between gap-4">
            <h1 className="text-2xl font-semibold">Companies</h1>
            {filtered && <p className="text-xs text-quiet">{shown.length.toLocaleString("en-IN")} shown</p>}
          </div>
          {!none && <><Search aria-label="Search these companies" placeholder="Search by name" value={query} onChange={(e) => filter({ q: e.target.value })} className="mt-3" />
          <div className="mt-2 flex gap-1">
            <Filter on aria-label="List" value={listId} onChange={(e) => filter({ list: e.target.value })}>
              {LISTS.filter((l) => l.id === listId || counts[l.id]).map((l) => <option key={l.id} value={l.id}>{l.label} ({counts[l.id].toLocaleString("en-IN")})</option>)}
            </Filter>
            <Filter on={place !== "any"} aria-label="Where they hire" value={place} onChange={(e) => filter({ place: e.target.value === "any" ? null : e.target.value })}>
              <option value="any">Anywhere</option>
              <option value="here">{country ? `In ${country}` : "Where you live"}</option>
            </Filter>
          </div>
          <p className="mt-2 text-pretty text-xs text-quiet">{list.about}</p></>}
        </>
      )}
      empty={none ? (
        <Empty title="No companies yet." action={(
          <Form action="/companies"><Field label="Is there one you like?" hint="I can read about it on the web, and watch its job board."><span className="flex gap-2"><Input name="company" required placeholder="Company name" /><Button type="submit">Open it</Button></span></Field></Form>
        )}>They come with the first good job I find.</Empty>
      ) : (
        <>
          <p className="font-semibold">{unknown ? "I do not know this company yet." : filtered ? "Nothing on this list matches that." : "Nothing here yet."}</p>
          {filtered && listId !== "all" && found.length > 0
            ? <Button variant="secondary" size="sm" className="mt-4" onClick={() => filter({ list: "all" })}>Look in all companies ({found.length.toLocaleString("en-IN")})</Button>
            : unknown ? <Link href={hrefOf(unknown)} className={buttonVariants({ variant: "secondary", size: "sm", className: "mt-4" })}>Open {unknown}</Link>
            : filtered ? <Button variant="secondary" size="sm" className="mt-4" onClick={() => filter({ q: null, place: null })}>Clear the search</Button>
            : listId === "look" && <p className="mt-1 text-sm text-quiet">They come with the first good job I find.</p>}
        </>
      )}
      foot={other && <p className="mt-6 text-sm text-quiet">Is it another company? <Link href={hrefOf(other)} className="link">Open {other}</Link></p>}
      stateOf={() => listId}
      renderRow={(row) => (
        <PickRow tile={row.name} title={row.name} under={secondLine(row, listId)} score={row.bestJob?.score ?? null}
          side={row.client ? <span className="font-medium text-careful">{row.client === "maybe" ? "May be a client" : "Your employer’s client"}</span> : aside(row, listId)} />
      )}
    >
      {/* On a phone the list and its heading are away while a company is open. */}
      {picked && <h1 className="sr-only lg:hidden">Companies</h1>}
      {chosen && <CompanyDetail country={country} key={chosen.id} row={chosen} onAvoid={setAvoid} onStudied={put} />}
    </PickList>
  );
}
