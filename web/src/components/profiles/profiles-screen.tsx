"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "@/lib/use-router";
import { ArrowUpRight } from "lucide-react";
import { onDay } from "@/components/applications/band";
import { Doubts } from "@/components/applications/words";
import { askAgent, useNewer, useWorkItem } from "@/components/job-list/use-work";
import { SwitchAccount } from "@/components/settings/claude";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { AsWide } from "@/components/ui/press";
import { Fold } from "@/components/ui/fold";
import { send } from "@/components/you/post";
import type { ProfileField, Profiles } from "@/lib/agent/types";
import { copyText } from "@/lib/copy";
import { whenBack } from "@/lib/when-back.mjs";

const LONG = 420;

/** Each text for each site, ready to paste. They paste it in themselves. */
export function ProfilesScreen({ at, profiles, hasCv }: { at: string; profiles: Profiles | null; hasCv: boolean }) {
  const work = useWorkItem("profiles", "cv");
  const [problem, setProblem] = useState<string | null>(null);
  const busy = work?.status === "queued" || work?.status === "running";
  const status = work?.status;
  useNewer(at, work);
  const write = async () => setProblem(await askAgent("profiles", "cv", "Write your profiles from your CV"));
  const button = (label: string, variant: "primary" | "secondary" = "primary") => <Button variant={variant} className={busy ? "at-work" : undefined} aria-disabled={busy || undefined} onClick={busy ? undefined : write}>{busy ? work.step ?? "Starting" : label}</Button>;
  const wrong = <>
    {problem && <Note kind="problem" title={problem} />}
    {status === "failed" && <Note kind="problem" title="I could not write your profiles.">{work!.error}</Note>}
    {status === "waiting" && <Note title={work!.error!} action={<SwitchAccount />}>I will write them {whenBack(work!.error)}.</Note>}
  </>;
  if (!hasCv) return <p>I write these from your approved CV, and you do not have one yet. <Link href="/you" className="link">Make your CV first</Link></p>;
  if (!profiles) return <div className="max-w-reading space-y-4">{wrong}<p>I will write each text to fit the space the site gives it. Nothing goes in that is not on your CV, and nothing says you are looking for a job. It takes less than a minute.</p>{button("Write my profiles")}</div>;
  const { changes, behind, again, sites } = profiles;
  return (
    <>
      <div className="mb-10 max-w-reading space-y-4 empty:hidden">
        {wrong}
        {behind && <Note title="Your CV has changed since I wrote these." action={button("Update them")}>{changes.join(". ")}.</Note>}
        {!behind && again > 0 && <Note title={again === 1 ? "One text you pasted has changed." : `${again} texts you pasted have changed.`}>{changes.length > 0 && `${changes.join(". ")}. `}Look for &ldquo;Paste it again&rdquo; below.</Note>}
      </div>
      <div className="mb-6 max-w-reading">{sites.map(({ id, name, open, fields, seen, active }, i) => {
        const [copied, changed] = ["copied", "changed"].map((state) => fields.filter((field) => field.state === state).length);
        return (
          <Fold key={id} id={id} open={again ? changed > 0 : i === 0} title={<h2>{name}</h2>} side={changed ? `${changed} to paste again` : copied ? `${copied} of ${fields.length} copied` : fields.length === 1 ? "1 text" : `${fields.length} texts`}>
            <a href={open} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1 link text-sm">Open {name} <ArrowUpRight aria-hidden className="size-4" /></a>
            {seen && <p className="mb-3 text-sm text-quiet">{seen.says}{seen.source && <> <a href={seen.source} target="_blank" rel="noreferrer" className="link">Their page on this</a></>}</p>}
            {active && <p className="mb-3 text-sm text-quiet">{active.says} <a href={active.source} target="_blank" rel="noreferrer" className="link">Their page on this</a></p>}
            <ul role="list" className="rows border-y border-line">{fields.map((field) => <Text key={field.key} field={field} />)}</ul>
          </Fold>
        );
      })}</div>
      <p className="text-sm text-quiet">I checked the limits {onDay(profiles.checked)}. Where a site does not give its own, I took it from a guide.</p>
    </>
  );
}

function Text({ field: { key, name, text, note, count, most, state, on, doubts } }: { field: ProfileField }) {
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const long = text.length > LONG;
  const copy = async () => {
    const wrong = await copyText(text);
    if (wrong) return setProblem(wrong);
    setCopied(true);
    setTimeout(() => setCopied(false), 5000);
    const { error } = await send("/api/you/profiles", { copied: key });
    setProblem(error);
    if (!error) router.refresh();
  };
  return (
    <li>
      <div className="flex items-start justify-between gap-6">
        <div className="min-w-0">
          <h3 className="break-words font-semibold">{name}</h3>
          <p className="text-sm text-quiet">
            {most && <>{count.toLocaleString("en-IN")} of {most.toLocaleString("en-IN")} characters</>}
            {state === "copied" && <>{most && ". "}You copied it {onDay(on!)}.</>}
          </p>
          {state === "changed" && <p className="text-sm font-medium text-careful">Paste it again. It changed since you copied it {onDay(on!)}.</p>}
        </div>
        <Button size="sm" variant="secondary" aria-label={`Copy: ${name}`} onClick={copy}><span aria-live="polite"><AsWide most="Copied">{copied ? "Copied" : "Copy"}</AsWide></span></Button>
      </div>
      {note && <p className="mt-1 text-sm text-quiet">{note}</p>}
      <p className={`mt-3 whitespace-pre-line break-words ${long && !open ? "line-clamp-5" : ""}`}>{text}</p>
      {long && <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="min-h-11 link text-sm">{open ? "Show less" : "Show all of it"}</button>}
      <Doubts claims={doubts} />
      {problem && <p role="alert" className="mt-3 text-sm font-medium text-problem">{problem}</p>}
    </li>
  );
}
