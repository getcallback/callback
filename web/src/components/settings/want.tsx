"use client";

import { useState } from "react";
import Link from "next/link";
import { Note } from "@/components/ui/note";
import { Fact, type Refused } from "@/components/you/fact";
import { send } from "@/components/you/post";
import type { Search } from "@/lib/you/types";

export const NoSearch = () => <p>There is no search yet. <Link href="/start" className="link">Set it up</Link></p>;

/** What the job search keeps and drops before the agent reads anything. It follows the titles and the places they want by itself, so this is for a word they miss. */
export function Want({ search: saved }: { search: Search | null | { error: string } }) {
  const [search, setSearch] = useState(saved);
  const change = (key: "titles" | "places") => async (value: string | string[], from: string): Promise<Refused> => {
    const { data, error, now } = await send<Search>("/api/you/search", { [key]: value, from });
    if (data) setSearch(data);
    return data ? null : { error, now };
  };
  if (!search) return <NoSearch />;
  if ("error" in search) return <Note title="I cannot read these now.">What to mend is at the top of this page.</Note>;
  return (
    <>
      <p className="text-sm text-quiet">I made these from your job titles and places, and they change with them. I keep a job only when its title and its place have one of these words.</p>
      <dl className="rows">
        <Fact names says="In the job title" value={search.titles} hint="One on each line. A + means both words must be there. The first part of a long word is enough." missing="None yet." save={change("titles")} />
        <Fact names says="In the place" value={search.places} hint="One on each line, as a job post would write it. I skip a job anywhere else." missing="Anywhere." save={change("places")} />
      </dl>
    </>
  );
}
