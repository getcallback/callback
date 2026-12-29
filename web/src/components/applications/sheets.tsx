"use client";

import { useEffect, useState } from "react";
import { Tabs } from "@/components/ui/tabs";
import { partNamed } from "@/lib/opened.mjs";

/** `state`: what is left for them in it. */
export type Sheet = { id: string; name: string; state?: string; body: React.ReactNode };

/** The CV, the letter and the answers, one at a time. What they type in one stays while they look at another. A link to one of them shows it. */
export function Sheets({ sheets }: { sheets: Sheet[] }) {
  const [picked, pick] = useState("");
  const names = sheets.map(({ id }) => id).join();
  useEffect(() => {
    const named = () => { const name = partNamed(location.hash); if (names.split(",").includes(name)) pick(name); };
    named();
    addEventListener("hashchange", named);
    return () => removeEventListener("hashchange", named);
  }, [names]);
  const shown = (sheets.find(({ id }) => id === picked) ?? sheets[0])?.id;
  const choose = (id: string) => {
    pick(id);
    // The address would name another one, and a link to that one would do nothing.
    if (location.hash) window.history.replaceState(null, "", location.pathname + location.search);
  };
  return (
    <div>
      {sheets.length > 1 && <Tabs label="Your papers" value={shown} options={sheets.map(({ id, name, state }) => [id, state ? `${name}, ${state}` : name])} onChange={choose} className="mb-6" />}
      {sheets.length === 1 && sheets[0].state && <p className="mb-4 text-sm text-careful">{sheets[0].state.replace(/^./, (first) => first.toUpperCase())}</p>}
      {/* All of them begin at the same place, so a link to one goes there before it is on show. */}
      <div className="grid items-start *:col-start-1 *:row-start-1 *:min-w-0">
        {sheets.map(({ id, name, body }) => <div key={id} id={id} role="group" aria-label={name} className="scroll-mt-40"><div hidden={id !== shown}>{body}</div></div>)}
      </div>
    </div>
  );
}
