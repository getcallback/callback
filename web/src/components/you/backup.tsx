"use client";

import { useEffect, useState } from "react";
import { useRouter } from "@/lib/use-router";
import { askAgent, useNewer, useWorkItem } from "@/components/job-list/use-work";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { Press } from "@/components/ui/press";
import type { Work } from "@/lib/agent/types";
import { clockAt, whenAt } from "@/lib/applications.mjs";
import { dayWords, midSentence } from "@/lib/interviews/words.mjs";
import type { Copy } from "@/lib/you/types";

const when = (at: string) => `${dayWords(at)} at ${clockAt(at)}`;
const files = (n: number) => `${n.toLocaleString("en-IN")} ${n === 1 ? "file" : "files"}`;
const isLive = (item?: Work) => item?.status === "queued" || item?.status === "running";
const restore = (from: string, replace = false) => askAgent("restore", "copy", "Bring your copy back", { from, replace });

type Compared = { missing: number; changed: number };
type Asked = { to: "leave out" | "bring back"; from: string };

/**
 * I copy everything of theirs each week, and one button does it now, into a folder they can find. From the copy they can take out what they deleted, or bring things back.
 * `folder` is where the next copy goes. A copy that was made somewhere else stays as it is, in its own folder.
 */
export function Backup({ at, folder, shown, mine, copies, weekly }: { at: string; folder: string; shown: string; /** Where their files are now. */ mine: string; copies: Copy[]; /** The ones I make by myself: where they are, when the last one was made, and why the one of this week did not work. */ weekly: { shown: string; at: string | null; failed: string | null } }) {
  const [saving, bringing] = [useWorkItem("backup", "copy"), useWorkItem("restore", "copy")];
  const [asked, setAsked] = useState<"copy" | "back" | null>(null);
  const [open, setOpen] = useState<(Compared & Asked) | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const live = [saving, bringing].find(isLive);
  const copy = copies.find((one) => one.folder === folder);
  const others = copies.filter((one) => one !== copy && !one.weekly);
  const back = asked === "back" && bringing?.status === "done" ? (bringing.result as { back: number; kept: number }) : null;
  // The folders are read on the server, so they are read again when a copy was saved or brought back.
  useNewer(at, saving, bringing);

  const start = async (what: "copy" | "back", ask: Promise<string | null>) => {
    setOpen(null);
    const wrong = await ask;
    setProblem(wrong);
    setAsked(wrong ? null : what);
  };
  const save = (fresh = false) => start("copy", askAgent("backup", "copy", "Save a copy of everything", fresh ? { fresh } : undefined));
  const compare = async (to: Asked["to"], from: string) => {
    setAsked(null);
    const found = await fetch(`/api/you/backup?from=${encodeURIComponent(from)}`, { cache: "no-store" }).then((res) => (res.ok ? (res.json() as Promise<Compared>) : null)).catch(() => null);
    setProblem(found ? null : "I could not read the copy. Check that the folder is still there, then try again.");
    setOpen(found && { ...found, to, from });
  };
  const latest = saving && bringing ? (saving.addedAt > bringing.addedAt ? saving : bringing) : saving ?? bringing;
  const failed = latest?.status === "failed" ? latest.error : null;
  const link = "min-h-11 link text-left";

  return (
    <div className="max-w-reading">
      <p>Your CVs, applications and notes are saved only on this computer, in <span className="font-medium break-words">{mine}</span>. Once a week I copy them to <span className="font-medium break-words">{weekly.shown}</span>, where I keep the newest four copies.{weekly.at && ` The last one is from ${midSentence(when(weekly.at))}.`}</p>
      {weekly.failed && <Note kind="problem" inText title="This week’s copy did not work." className="mt-3">{weekly.failed}</Note>}
      <p className="mt-2">The button makes one now, in <span className="font-medium break-words">{shown}</span>. That one stays until you delete it.</p>
      {others.length > 0 && <p className="mt-2">{others.length === 1 ? `The copy from ${midSentence(when(others[0].at))} may have things that are not here, so I leave it as it is and save this one beside it.` : `${others.length} other copies may have things that are not here, so I leave them as they are and save this one beside them.`}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button variant="secondary" disabled={Boolean(live)} onClick={() => save()}>{isLive(saving) ? "Copying" : "Save a copy"}</Button>
        <p role="status" className={!live && asked === "copy" && saving?.status === "done" ? "text-sm font-medium text-good" : "text-sm text-quiet"}>
          {live ? `${live.status === "queued" ? "I will start as soon as I am free." : `${live.step ?? "Starting"}.`} You can leave this page.`
            : !copy ? "" : copy.missed ? `I tried ${whenAt(copy.at)} and could not copy ${files(copy.missed)}.` : `Last saved ${whenAt(copy.at)}.`}
        </p>
      </div>
      {(problem ?? failed) && <Note kind="problem" title={(problem ?? failed)!} className="mt-4" />}
      {back && <Note kind="good" className="mt-4" title={back.back ? `I brought back ${files(back.back)}.` : "There was nothing to bring back."}>{back.kept > 0 && `${files(back.kept)} ${back.kept === 1 ? "is" : "are"} different here. I left ${back.kept === 1 ? "it" : "them"} as ${back.kept === 1 ? "it is" : "they are"}.`}</Note>}
      <p className="mt-3 text-sm text-quiet">A copy has other people&rsquo;s contact details in it, and it keeps files you delete here later.</p>
      {copies.length > 0 && !live && (
        <>
          <p className="mt-2 text-sm text-quiet">Keep one on another disk too. On a new computer, put its folder in the same place and I will offer to bring it back.</p>
          <div className="mt-1 flex flex-wrap gap-x-6 text-sm">
            {copy && <Press type="button" className={link} onClick={() => compare("leave out", copy.folder)}>Leave out what I deleted</Press>}
            {copies.map((one) => <Press key={one.folder} type="button" className={link} onClick={() => compare("bring back", one.folder)}>Bring things back from {copies.length > 1 ? midSentence(when(one.at)) : "the copy"}</Press>)}
          </div>
        </>
      )}
      {open && !live && <Choice to={open.to} missing={open.missing} changed={open.changed} onCancel={() => setOpen(null)} onFresh={() => save(true)} onRestore={(replace) => start("back", restore(open.from, replace))} />}
    </div>
  );
}

/** What would happen, before it does. */
function Choice({ to, missing, changed, onCancel, onFresh, onRestore }: Compared & Pick<Asked, "to"> & { onCancel: () => void; onFresh: () => void; onRestore: (replace: boolean) => void }) {
  const [title, says, buttons] = to === "leave out"
    ? missing ? [`The copy has ${files(missing)} you no longer have here.`, `I will make a fresh copy without ${missing === 1 ? "it. After that it is" : "them. After that they are"} gone for good.`, <Button key="fresh" size="sm" variant="secondary" onClick={onFresh}>Make a fresh copy</Button>]
      : ["There is nothing to leave out.", "Everything in the copy is still here too.", null]
    : missing || changed ? [
      [missing && `${files(missing)} in the copy ${missing === 1 ? "is not" : "are not"} here.`, changed && `${files(changed)} ${changed === 1 ? "is" : "are"} different here.`].filter(Boolean).join(" "),
      [missing && "I can bring back what is missing. That includes anything you deleted on purpose.", changed && "Putting the copy’s version over what is different loses what you have now, and that cannot be undone."].filter(Boolean).join(" "),
      <>{missing > 0 && <Button key="missing" size="sm" variant="secondary" onClick={() => onRestore(false)}>Bring back what is missing</Button>}{changed > 0 && <Button key="all" size="sm" variant="secondary" onClick={() => onRestore(true)}>Use the copy for everything</Button>}</>,
    ] : ["Everything in the copy is here already.", "Nothing is missing, and nothing is different.", null];
  return (
    <Note className="mt-3" title={title as string}>
      {says}
      <span className="mt-3 flex flex-wrap gap-2">{buttons}<Button size="sm" variant="ghost" onClick={onCancel}>{buttons ? "Cancel" : "Close"}</Button></span>
    </Note>
  );
}

/** On the first page, when there is a copy on this computer and nothing is set up yet. The newest comes first. */
export function BringBack({ copies }: { copies: Copy[] }) {
  const router = useRouter();
  const work = useWorkItem("restore", "copy");
  const [problem, setProblem] = useState<string | null>(null);
  const done = work?.status === "done";
  useEffect(() => { if (done) router.push("/"); }, [done, router]);
  const wrong = problem ?? (work?.status === "failed" ? work.error : null);
  const busy = isLive(work) || done;
  const [last] = copies;
  const many = copies.length > 1;
  return (
    <Note className="mb-6" kind={wrong ? "problem" : "good"} title={wrong ?? (many ? `I found ${copies.length} copies of your things.` : `I found a copy of your things from ${midSentence(when(last.at))}.`)}>
      I can bring back your CV, applications and notes as they were then, and you can skip these steps. Files you deleted may come back too.{!many && last.missed > 0 && ` I could not copy ${files(last.missed)} that day, so ${last.missed === 1 ? "it" : "they"} may be missing or older.`}{many && " The other copies stay where they are, and you can bring things back from them later in Settings."}
      {copies.map((one, i) => (
        <span key={one.folder} className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
          <Button variant={i ? "secondary" : "primary"} disabled={busy} aria-describedby={many ? `copy-${i}` : undefined} onClick={async () => setProblem(await restore(one.folder))}>{busy ? "Bringing it back" : "Bring it back"}</Button>
          {many && <span id={`copy-${i}`}>{when(one.at)}, {files(one.files)}{one.missed > 0 && `, ${one.missed} could not be copied`}</span>}
        </span>
      ))}
    </Note>
  );
}
