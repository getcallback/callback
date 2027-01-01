"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import Form from "next/form";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Filter, Input, Search } from "@/components/ui/field";
import { Empty } from "@/components/ui/note";
import { ListHead, ListLine, ListLines, PickList, PickRow } from "@/components/ui/pick-list";
import { cn } from "@/lib/cn";
import { midSentence, onDay } from "@/lib/interviews/words.mjs";
import { readAhead } from "@/lib/ahead";
import { searchFor } from "@/lib/search.mjs";
import { useAddress } from "@/lib/use-address";
import { useTitle } from "@/lib/use-title";
import { CompanyDetail, detailOf } from "./company-detail";
import { arrange, dateWords, LISTS, type Avoided, type CompanyRow, type ListId } from "./company-row";

/** The one word that sets a company apart, and what it does. */
function lineOf(row: CompanyRow, list: ListId | undefined) {
  const what = row.what || row.studied?.what || (row.goodJobs ? row.bestJob!.title : row.signal?.signal ?? (row.studied ? `Researched ${onDay(row.studied.at)}` : "Not researched yet"));
  if (row.client) return [<span className="font-medium text-careful">{row.client === "maybe" ? "May be a client" : "Your employer’s client"}</span>, what];
  if (list === "hiring" && row.signal) return [dateWords(row.signal.date), row.signal.signal];
  if (row.avoid) return list === "avoid" ? [`Since ${midSentence(dateWords(row.avoid.since))}`, row.avoid.reason || "You asked me to avoid it"] : ["You avoid it", what];
  if (row.application) return ["Among your applications", what];
  return [row.goodJobs > 1 ? `${row.goodJobs} good jobs` : "", what];
}

export function CompaniesScreen({ rows: loaded, country, open }: { rows: CompanyRow[]; country: string; open: { name: string; id: string } | null }) {
  const [rows, setRows] = useState(loaded);
  useEffect(() => setRows(loaded), [loaded]);
  const [address, change] = useAddress("/companies");
  const name = address.get("company");
  const picked = (name && rows.find((row) => row.name === name || (open?.name === name && row.id === open.id))) || null;
  const place = address.get("place") === "here" ? "here" : null;
  const query = address.get("q") ?? "";
  const search = useDeferredValue(query);
  // A company that was just avoided, or taken back, stays where it is until the user moves on, so it can be undone.
  const [changed, setChanged] = useState<string | null>(null);

  const found = useMemo(() => {
    const fits = searchFor(search);
    return rows.filter((row) => (!place || row.hiresHere) && fits(row.name));
  }, [rows, place, search]);
  const inAddress = LISTS.find(({ id }) => id === address.get("list"))?.id;
  const { suits, first, best, lists } = useMemo(() => arrange(found, changed, inAddress), [found, changed, inAddress]);
  /** From the first page they search every company there is. */
  const searches = !inAddress && Boolean(search.trim());
  // A link opens its company on the first list that has it.
  const listId = !picked || searches || (inAddress ? lists[inAddress] : first).includes(picked) ? inAddress : LISTS.find(({ id }) => lists[id].includes(picked))?.id;
  const list = LISTS.find(({ id }) => id === listId);
  const label = list?.label ?? "Companies";
  useTitle([picked?.name, list?.label, "Companies"].filter(Boolean).join(", "));
  const shown = listId ? lists[listId] : searches ? best : first;
  const chosen = picked ?? shown[0] ?? null;

  const names = useMemo(() => new Map(rows.map((row) => [row.id, row.name])), [rows]);
  const hrefOf = (company: string | null | undefined) => (company ? `/companies?company=${encodeURIComponent(company)}` : "/companies");
  const hrefTo = (id?: ListId) => `/companies${id || place ? "?" : ""}${new URLSearchParams({ ...(id && { list: id }), ...(place && { place }) })}`;
  const here = { list: listId ?? null, look: null }; // the search for a job board that a link began is for the company it opened
  const pick = (id: string | null) => { setChanged(null); change({ ...here, company: names.get(id ?? "") ?? null }); };
  const filter = (changes: Record<string, string | null>) => { setChanged(null); change({ ...here, company: null, ...changes }); };
  // What changed is put in the row here. After router.refresh() Next can load the whole page anew under another address (see jobs-screen.tsx).
  const put = useCallback((id: string, now: Partial<CompanyRow>) => setRows((all) => all.map((row) => (row.id === id ? { ...row, ...now } : row))), []);
  const setAvoid = (id: string, avoid: Avoided | null) => {
    setChanged(id);
    change({ ...here, company: names.get(id) ?? null });
    put(id, { avoid });
  };

  // What they avoid is not a company to look at, so a list of only those is still an empty one.
  const none = !picked && !listId && rows.every((row) => row.avoid);
  const filtered = Boolean(query) || Boolean(place);
  const unknown = !found.length && !place ? query.trim() : "";
  /** Part of a name I know can be the whole name of one I do not. */
  const other = shown.length && !rows.some((row) => row.name.toLowerCase() === search.trim().toLowerCase()) ? search.trim() : "";
  /** What stands on this page already needs no line that leads to it. */
  const lines = listId || searches ? [] : LISTS.filter(({ id }) => lists[id].length > (id === "look" || id === "all" ? first.length : 0));
  return (
    <PickList
      alone={none}
      label={label} asked={search || place ? `${search} ${place}` : ""} back={label} chosenId={chosen?.id} open={Boolean(picked)} hrefOf={(id) => hrefOf(names.get(id ?? ""))} onPick={pick} onNear={(id) => readAhead(detailOf(names.get(id)!))}
      parts={[{ id: listId ?? "first", name: listId || searches ? undefined : suits ? `Look at ${first.length === 1 ? "this one" : "these"} first` : "None suits you well yet. These I know.", rows: shown }]}
      head={(
        <ListHead title={label} about={list?.about} back={list && { href: hrefTo(), label: "Companies" }}>
          {!none && <div className={cn("mt-3 flex flex-wrap gap-2", !list && "in-data-[window=mac]:mt-0")}>
            <Search aria-label="Search these companies" placeholder="Search" value={query} onChange={(e) => filter({ q: e.target.value })} className="min-w-0 grow basis-40" />
            <Filter wide on={Boolean(place)} aria-label="Where they hire" value={place ?? "any"} onChange={(e) => filter({ place: e.target.value === "any" ? null : e.target.value })}>
              <option value="any">Anywhere</option>
              <option value="here">{country ? `In ${country}` : "Where you live"}</option>
            </Filter>
          </div>}
        </ListHead>
      )}
      empty={none ? (
        <Empty title="No companies yet." action={(
          <Form action="/companies"><Field label="Is there one you like?" hint="I can read about it on the web, and watch its job board."><span className="flex gap-2"><Input name="company" required placeholder="Company name" /><Button type="submit">Look it up</Button></span></Field></Form>
        )}>They come with the first good job I find.</Empty>
      ) : (
        <>
          <p className="font-semibold">{unknown ? "I do not know this company yet." : query ? `Not found in ${list ? label : "your companies"}.` : place ? `None that I know hires ${country ? `in ${country}` : "where you live"}.` : "Nothing here now."}</p>
          {listId && listId !== "all" && query && found.length > 0
            ? <Button variant="secondary" size="sm" className="mt-4" onClick={() => filter({ list: null })}>Look in all companies ({found.length.toLocaleString("en-IN")})</Button>
            : unknown ? <Link href={hrefOf(unknown)} className={buttonVariants({ variant: "secondary", size: "sm", className: "mt-4" })}>Open {unknown}</Link>
            : filtered && <Button variant="secondary" size="sm" className="mt-4" onClick={() => filter({ q: null, place: null })}>{query ? "Clear the search" : "Show them anywhere"}</Button>}
        </>
      )}
      foot={<>
        {lines.length > 0 && <ListLines>{lines.map(({ id, label: line }) => <ListLine key={id} href={hrefTo(id)} label={line} count={lists[id].length} />)}</ListLines>}
        {other && <p className="mt-6 text-sm text-quiet">Is it another company? <Link href={hrefOf(other)} className="link">Open {other}</Link></p>}
      </>}
      stateOf={() => listId ?? ""}
      renderRow={(row) => {
        const [word, what] = lineOf(row, listId);
        return <PickRow tile={row.name} title={row.name} under={<span className="line-clamp-2">{word}{word && ". "}{what}</span>} score={row.bestJob?.score ?? null} />;
      }}
    >
      {/* On a phone the list and its heading are away while a company is open. */}
      {picked && <h1 className="sr-only @two/page:hidden">Companies</h1>}
      {chosen && <CompanyDetail country={country} key={chosen.id} row={chosen} onAvoid={setAvoid} onStudied={put} />}
    </PickList>
  );
}
