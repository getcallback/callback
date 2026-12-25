"use client";

import { useState } from "react";
import Link from "next/link";
import { Note } from "@/components/ui/note";
import { Fact, type Refused } from "@/components/you/fact";
import { send } from "@/components/you/post";
import { MoreTitles } from "./more-titles";
import type { Notes, Search } from "@/lib/you/types";

export const NoSearch = () => <p>There is no search yet. <Link href="/start" className="link">Set it up</Link></p>;

/** What the job search keeps and drops before the agent reads anything. */
export function Want({ search: saved, years: loaded, doctorate, avoided: names }: { search: Search | null | { error: string }; years: number | null; doctorate: boolean; avoided: string[] }) {
  const [search, setSearch] = useState(saved);
  const [years, setYears] = useState(loaded);
  const [avoided, setAvoided] = useState(names);
  const change = (key: "titles" | "places") => async (value: string | string[], from: string): Promise<Refused> => {
    const { data, error, now } = await send<Search>("/api/you/search", { [key]: value, from });
    if (data) setSearch(data);
    return data ? null : { error, now };
  };
  /** Added to the list as it is now, whatever this window still shows. */
  const add = async (title: string, titles: string[]): Promise<string | null> => {
    const refused = await change("titles")([...titles, title], titles.join("\n"));
    return refused?.now !== undefined ? add(title, refused.now.split("\n")) : refused?.error ?? null;
  };
  const avoid = async (value: string | string[]): Promise<Refused> => {
    const wanted = [...new Set((value as string[]).map((name) => name.trim()).filter(Boolean))];
    for (const [company, on] of [...wanted.filter((name) => !avoided.includes(name)).map((name) => [name, true] as const), ...avoided.filter((name) => !wanted.includes(name)).map((name) => [name, false] as const)]) {
      const { error } = await send("/api/companies/avoid", { company, avoid: on });
      if (error) return { error };
      setAvoided((now) => (on ? [...now, company] : now.filter((name) => name !== company)));
    }
    return null;
  };
  if (!search) return <NoSearch />;
  if ("error" in search) return <Note kind="problem" title={search.error} />;
  return (
    <dl className="rows">
      <Fact says="Words in the job title" value={search.titles} hint="One on each line. A job is kept when its title has any of them. A + means both words must be there." missing="None yet." save={change("titles")}>
        <MoreTitles onAdd={(title) => add(title, search.titles)} />
      </Fact>
      <Fact says="Places" value={search.places} hint="One on each line, as a job post would write it. I skip a job anywhere else." missing="Anywhere." save={change("places")} />
      <Fact
        says="Your experience" note={doctorate ? "Your doctorate is counted in it" : undefined} value={years === null ? "" : `${years} ${years === 1 ? "year" : "years"}`} hint="In years. A job that asks for a lot more goes under Harder to get." missing="Not told yet."
        save={async (value) => {
          const { data, error } = await send<{ notes: Notes }>("/api/you/note", { key: "years", value });
          if (data) setYears(data.notes.years);
          return data ? null : { error };
        }}
      />
      <Fact says="Companies to avoid" value={avoided} hint="One on each line. I never show you a job from these." missing="None yet." save={avoid} />
    </dl>
  );
}
