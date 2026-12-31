"use client";

import { useState } from "react";
import Link from "next/link";
import { fromFiles, openGoto } from "@/components/goto/open";
import { useNewer, useWorkItem } from "@/components/job-list/use-work";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { sends } from "@/components/ui/press";
import { send } from "@/components/you/post";
import type { MailFolder } from "@/lib/agent/types";
import { say } from "@/lib/keep-focus";
import { useMac, useWindows } from "@/lib/use-mac";
import { useRouter } from "@/lib/use-router";

type Read = MailFolder["read"][number];

/** Read on their help pages on 30 December 2026: Mail User Guide "Save emails as files or PDFs", Outlook "Save an Outlook message as a .eml file", Gmail Help "Download & send emails as attachments". */
const HOW = [
  ["Apple Mail", "Drag the email from the list into the folder."],
  ["Outlook", "Open the email, choose More actions, then Save as. In classic Outlook choose File, then Save As, with HTML as the type."],
  ["Gmail", "On a computer, open the email, choose More, then Download message. Move the file from your downloads into the folder."],
] as const;

const About = ({ says, name }: Read) => <span className="min-w-0 flex-1 basis-64"><span className="block text-pretty">{says}</span><span className="block truncate text-xs text-quiet">{name}</span></span>;

/** `mornings`: I also start by myself every morning. */
export function Emails({ mail, at, mornings }: { mail: MailFolder; at: string; mornings: boolean }) {
  const { folder, left, lost, tomorrow, asks, read } = mail;
  const router = useRouter();
  const [mac, windows] = [useMac(), useWindows()];
  const work = useWorkItem("mail", "folder");
  useNewer(at, work);
  const reading = work?.status === "queued" || work?.status === "running";
  const [typed, setTyped] = useState("");
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async (body: { folder: string | null } | { make: true } | { earlier: true } | { done: string }, done: string) => {
    setBusy(true);
    const { error } = await send<MailFolder>("/api/you/mail", body);
    setBusy(false);
    setProblem(error);
    if (error) return;
    setChoosing(false);
    setTyped("");
    router.refresh();
    say(done);
  };
  /** The box where they paste anything says what it can be, and only a button there does something with it. */
  const open = async ({ id, name }: Read) => {
    const res = await fetch(`/api/you/mail?id=${id}`, { cache: "no-store" }).catch(() => null);
    if (!res?.ok) return setProblem(`I cannot find ${name} in the folder now. If you moved or changed it, save it there again.`);
    setProblem(null);
    openGoto({ given: { ...fromFiles([new File([await res.blob()], name)]), placed: () => void send("/api/you/mail", { done: id }).then(() => router.refresh()) } });
  };
  return (
    <div className="space-y-4">
      {folder ? <p>I look in <span className="break-words font-medium">{folder}</span> while Callback runs{mornings && ", and every morning"}.</p>
        : <p>For Outlook, Apple Mail or any other program. I make a folder, you save job alerts and answers from companies in it, and I read them.</p>}
      <p className="text-sm text-quiet">I never change, move or delete a file. Only job alerts and emails about your applications go to Claude.</p>
      {folder && lost && <Note kind="problem" title="I cannot open this folder now.">If it is on another disk, connect that disk. If you moved it, choose it again. If it is where it was, this computer does not let me look in it: allow that in its privacy settings.</Note>}
      {folder && tomorrow > 0 && <p className="text-sm">{tomorrow === 1 ? "One more file waits" : `${tomorrow} more files wait`} for tomorrow. I read 25 in a day, so that a full folder does not use up your Claude plan.</p>}
      {folder && left > 0 && !lost && <Note inText title={left === 1 ? "One file was there already." : `${left} files were there already.`} action={<Button size="sm" variant="secondary" disabled={busy} onClick={() => save({ earlier: true }, "I am reading them.")}>{left === 1 ? "Read it too" : "Read them too"}</Button>}>I read only what you save there from now on.</Note>}
      {!folder && !choosing && <div className="flex flex-wrap gap-2"><Button variant="secondary" disabled={busy} onClick={() => save({ make: true }, "The folder is there, and I look in it now.")}>Make the folder</Button><Button variant="ghost" disabled={busy} onClick={() => setChoosing(true)}>Use one I have</Button></div>}
      {choosing && (
        <form onSubmit={sends(() => save({ folder: typed }, "I look in this folder now."))} className="flex flex-wrap items-end gap-2">
          <Field label="The folder" hint={mac ? "In Finder, pick the folder and press Option, Command and C to copy where it is." : windows ? "In File Explorer, hold Shift, right-click the folder and choose Copy as path." : undefined} className="min-w-0 max-w-field flex-1 basis-64"><Input autoFocus required value={typed} placeholder={windows ? "C:\\Users\\you\\Documents\\Emails" : "~/Documents/Emails"} onChange={(event) => { setTyped(event.target.value); setProblem(null); }} /></Field>
          <Button type="submit" variant="secondary" className="min-h-11" disabled={busy}>Look in this folder</Button>
          <Button variant="ghost" className="min-h-11" disabled={busy} onClick={() => { setChoosing(false); setProblem(null); }}>Cancel</Button>
        </form>
      )}
      {problem && <Note kind="problem" title={problem} />}
      <p role="status" className="text-sm text-quiet empty:hidden">{folder && reading && <span className="at-work">I am reading what is new there.</span>}</p>
      {folder && asks.length > 0 && (
        <section aria-labelledby="waiting-emails">
          <h4 id="waiting-emails" className="text-sm font-medium">{asks.length === 1 ? "One waits for you to say what it is" : `${asks.length} wait for you to say what they are`}</h4>
          <ul role="list" className="mt-1 divide-y divide-line">
            {asks.map((one) => (
              <li key={one.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 py-3 text-sm">
                <About {...one} />
                <span className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" aria-label={`Say what ${one.name} is`} onClick={() => open(one)}>Say what it is</Button><Button size="sm" variant="ghost" disabled={busy} aria-label={`Leave ${one.name}`} onClick={() => save({ done: one.id }, "I leave it.")}>Leave it</Button></span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {folder && read.length > 0 && (
        <section aria-labelledby="saved-emails">
          <h4 id="saved-emails" className="text-sm font-medium">What I read there last</h4>
          <ul role="list" className="mt-1 divide-y divide-line">
            {read.map((one) => (
              <li key={one.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 py-3 text-sm">
                <About {...one} />
                {one.n ? <Link href={`/applications/${one.n}`} aria-label={`See the application, for ${one.name}`} className="link-alone">See the application</Link>
                  : one.alert ? <Link href="/jobs/alerts" aria-label={`See the jobs, for ${one.name}`} className="link-alone">See the jobs</Link> : null}
              </li>
            ))}
          </ul>
        </section>
      )}
      <details className="text-sm">
        <summary className="font-medium">How to save an email there, and what I read</summary>
        <p className="pt-1 text-pretty text-quiet">I read each new .eml, .txt, .html and .pdf file there once, and nothing in the folders inside it. Only two things go to Claude to be read: a job alert, and an email from a company where you applied or from somebody who wrote to you about that application before. Everything else stays on this computer until you say what it is.</p>
        <dl className="space-y-2 pt-3">{HOW.map(([name, how]) => <div key={name}><dt className="inline font-medium">{name}: </dt><dd className="inline text-quiet">{how}</dd></div>)}</dl>
      </details>
      {folder && !choosing && <div className="flex flex-wrap gap-2"><Button variant="secondary" disabled={busy} onClick={() => setChoosing(true)}>Choose another folder</Button><Button variant="ghost" disabled={busy} onClick={() => save({ folder: null }, "I look in no folder now.")}>Stop looking there</Button></div>}
    </div>
  );
}
