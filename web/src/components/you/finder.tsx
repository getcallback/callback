"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { AT_ONCE, groupsOf } from "@/lib/you/found.mjs";
import type { Found, Listing, Proposal } from "@/lib/you/types";
import { FirstScreen } from "./add";
import { send } from "./post";

type Looked = { looked: { lines: number; questions: number; problem?: string | null; page?: Proposal["page"] } };
const nameOf = (folder: string) => folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder;

/** The three ways I can find work they have not told me about: their GitHub, a folder, and asking them. `place`: a folder they put in the box above. */
export function Finder({ place, hasGithub, folders, open, reading, act, onRead }: {
  place: string | null; hasGithub: boolean; folders: string[]; open: number; reading: boolean; act: <T>(body: { do: string; picks?: string[] }) => Promise<(Found & T) | undefined>; onRead: () => void;
}) {
  const [at, setAt] = useState<"github" | "folder" | null>(place ? "folder" : null);
  const [busy, setBusy] = useState(Boolean(place));
  const [problem, setProblem] = useState<string | null>(null);
  /** "none": GitHub's own program is not here, or nobody is signed in to it. */
  const [list, setList] = useState<Listing | "none" | null>(null);
  const [folder, setFolder] = useState(place ?? "");
  const [looked, setLooked] = useState<Looked["looked"] | null>(null);
  const here = useRef<HTMLDivElement>(null);

  const look = async (from: "github" | "folder", where?: string) => {
    setAt(from);
    setBusy(true);
    setProblem(null);
    setList(null);
    setLooked(null);
    if (where) setFolder(where);
    const { data, error } = await send<{ list: Listing | null }>("/api/you/work", { do: from, folder: where });
    setBusy(false);
    setProblem(error ?? null);
    if (data) setList(data.list ?? "none");
    requestAnimationFrame(() => here.current?.focus({ preventScroll: true }));
  };
  // A folder from the box above is one they have asked me to look in already. It has its own key, so this runs once for it.
  const asked = useRef(false);
  useEffect(() => { if (place && !asked.current) { asked.current = true; void look("folder", place); } });
  const close = () => { setAt(null); setList(null); setProblem(null); };
  const read = async (picks: string[]) => {
    setBusy(true);
    const data = await act({ do: "read", picks });
    setBusy(false);
    if (data) { close(); onRead(); }
  };
  const lookPublic = async () => {
    setBusy(true);
    const data = await act<Looked>({ do: "public" });
    setBusy(false);
    if (!data) return;
    setLooked(data.looked);
    if (data.looked.lines) onRead();
  };

  if (!at) {
    return (
      <ul className="rows max-w-reading">
        <Way title="Your GitHub" about="All your repositories, private ones too when GitHub’s own program is signed in on this computer."><Button variant="secondary" disabled={reading} onClick={() => look("github")}>Look at my GitHub</Button></Way>
        <Way title="A folder on this computer" about="Repositories, papers, reports, certificates and old CVs."><Button variant="secondary" disabled={reading} onClick={() => setAt("folder")}>Choose a folder</Button></Way>
        <Way title="What only you know" about={open ? `${open === 1 ? "One question waits" : `${open} questions wait`} for you, about a minute each.` : "I ask you about your work, one question at a time, about a minute each. Stop whenever you like."}><Link href="/you/talk" className={buttonVariants({ variant: "secondary" })}>Interview me</Link></Way>
      </ul>
    );
  }
  return (
    <div ref={here} tabIndex={-1} className="max-w-reading focus-visible:outline-none!">
      {at === "folder" && !list && (
        <form onSubmit={(event) => { event.preventDefault(); if (folder.trim()) void look("folder", folder); }}>
          {folders.length > 0 && <div className="mb-4 flex flex-wrap gap-2">{folders.map((one) => <Button key={one} variant="secondary" disabled={busy} title={one} onClick={() => look("folder", one)}>{nameOf(one)}</Button>)}</div>}
          <div className="flex flex-wrap items-end gap-2">
            <Field label={folders.length ? "Or another folder or file" : "Which folder or file?"} className="min-w-0 max-w-field flex-1 basis-64"><Input autoFocus={!folders.length} value={folder} onChange={(event) => setFolder(event.target.value)} placeholder="~/Documents/papers" autoCapitalize="none" spellCheck={false} /></Field>
            <Button type="submit" variant="secondary" disabled={busy || !folder.trim()}>Look in it</Button>
          </div>
        </form>
      )}
      <p role="status" className="mt-3 text-sm text-quiet empty:hidden">{busy ? at === "folder" ? "I am looking at the names of what is in it. I open nothing yet." : list === "none" ? "I am comparing your CV with your public GitHub. This takes less than a minute. Keep this page open." : "I am looking at which repositories you changed. This takes about ten seconds." : ""}</p>
      {problem && <Note kind="problem" title={problem} className="mt-4" />}
      {list === "none" && (
        <>
          <Note title="I cannot see your private repositories yet." action={<Button size="sm" variant="secondary" disabled={busy} onClick={() => look("github")}>Look again</Button>}>Get GitHub’s own program from <a href="https://cli.github.com" target="_blank" rel="noreferrer" className="link">cli.github.com</a>, run <code>gh auth login</code> in a terminal, and press this. I never see your password.</Note>
          {hasGithub && <Button className="mt-4" variant="secondary" disabled={busy} onClick={lookPublic}>Look at what is public</Button>}
          {looked && <Note className="mt-4" title={looked.problem ?? (looked.lines ? "What I found is at the top of this page." : "I found no new line for your CV in your public work.")}>{looked.questions > 0 && <p>I have {looked.questions === 1 ? "a question" : `${looked.questions} questions`} about it. <Link href="/you/talk" className="link">Answer {looked.questions === 1 ? "it" : "them"}</Link></p>}</Note>}
          {looked?.page && <FirstScreen page={looked.page} />}
        </>
      )}
      {list && list !== "none" && <Picker key={list.where ?? "github"} list={list} busy={busy} onRead={read} />}
      {!busy && <Button variant="ghost" className="mt-4" onClick={close}>{list || problem ? "Look somewhere else" : "Cancel"}</Button>}
    </div>
  );
}

const Way = ({ title, about, children }: { title: string; about: string; children: React.ReactNode }) => (
  <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
    <div className="min-w-0 flex-1 basis-64"><h3 className="font-medium">{title}</h3><p className="text-sm text-quiet">{about}</p></div>
    {children}
  </li>
);

/** Rows of a group on show before they ask for all of it. */
const FEW = 8;

/** What is there, with a tick beside each thing I may read. Nothing in it is opened before they press the button. */
function Picker({ list, busy, onRead }: { list: Listing; busy: boolean; onRead: (picks: string[]) => void }) {
  const [groups] = useState(() => groupsOf(list));
  const [on, setOn] = useState(() => new Set(groups.flatMap(({ items }) => items.filter((item) => item.on).map(({ id }) => id))));
  const [whole, setWhole] = useState<string[]>([]);
  const flip = (ids: string[], tick: boolean) => setOn((now) => { const next = new Set(now); for (const id of ids) { if (tick) next.add(id); else next.delete(id); } return next; });
  const documents = [...on].some((id) => id.startsWith("paper:"));
  const repositories = [...on].some((id) => !id.startsWith("paper:"));
  return (
    <>
      {!groups.length && <Note title={list.where ? `I found no repositories and no documents in ${nameOf(list.where)}.` : "I found no repositories that you changed yourself."} />}
      <div className="space-y-6">
        {groups.map(({ name, note, items }) => {
          const ids = items.map(({ id }) => id);
          const ticked = ids.filter((id) => on.has(id)).length;
          return (
            <fieldset key={name} aria-label={name}>
              <label className="flex items-baseline gap-3 py-2 font-semibold">
                <input type="checkbox" checked={ticked === ids.length} ref={(box) => { if (box) box.indeterminate = ticked > 0 && ticked < ids.length; }} onChange={(event) => flip(ids, event.target.checked)} />
                <span className="min-w-0 flex-1 wrap-anywhere">{name}</span><span className="text-sm font-normal text-quiet">{ticked} of {ids.length}</span>
              </label>
              {note && <p className="pl-8 text-sm text-quiet">{note}</p>}
              <ul className="rows">
                {(whole.includes(name) ? items : items.slice(0, FEW)).map(({ id, name: title, about }) => (
                  <li key={id}><label className="flex items-baseline gap-3"><input type="checkbox" checked={on.has(id)} onChange={(event) => flip([id], event.target.checked)} /><span className="min-w-0"><span className="block wrap-anywhere">{title}</span><span className="block text-sm text-quiet">{about}</span></span></label></li>
                ))}
              </ul>
              {items.length > FEW && !whole.includes(name) && <button type="button" onClick={() => setWhole([...whole, name])} className="link-alone text-sm">Show all {items.length}</button>}
            </fieldset>
          );
        })}
      </div>
      {(list.shut?.length ?? 0) > 0 && <p className="mt-4 text-sm text-quiet">This computer keeps {list.shut!.map(nameOf).join(", ")} closed to me, so I left {list.shut!.length === 1 ? "it" : "them"} out.</p>}
      {list.more && <p className="mt-4 text-sm text-quiet">There is more in this folder than I show. Give me a folder inside it for the rest.</p>}
      {groups.length > 0 && (
        <div className="foot mt-6">
          <p className="mb-3 text-sm text-quiet">{on.size > AT_ONCE ? `I read up to ${AT_ONCE} at a time. Take out the tick beside ${on.size - AT_ONCE} of them.` : [repositories && "Of a repository, Claude gets the notes, the names of its files and packages, and what you wrote with your changes. It never gets your code.", documents && (repositories ? "Of a document, it gets the text." : "Of a document, Claude gets the text."), !on.size && "Tick what I may read."].filter(Boolean).join(" ")}</p>
          <Button disabled={busy || !on.size || on.size > AT_ONCE} onClick={() => onRead([...on])}>{busy ? "Starting" : on.size === 1 ? "Read it" : on.size ? `Read these ${on.size}` : "Read them"}</Button>
        </div>
      )}
    </>
  );
}
