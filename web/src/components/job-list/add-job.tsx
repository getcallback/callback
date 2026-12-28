"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "@/lib/use-router";
import { ArrowUpRight, X } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { Press } from "@/components/ui/press";
import { SwitchAccount } from "@/components/settings/claude";
import type { ReadySearches } from "@/lib/agent/types";
import { readPasted, shortName } from "@/lib/pasted.mjs";
import { draftKey, useDraft } from "@/lib/use-draft";
import { markOpened } from "./use-opened";
import { askAgent, dropWork, useWorkItem } from "./use-work";

const OPENS = "#add-job";

/** Opens wherever a link to #add-job is pressed, on any screen. `newHere`: they have not given me their CV, and how well a job fits comes from that. */
export function AddJob({ newHere }: { newHere: boolean }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [shown, setShown] = useState(false);
  const [pasted, setPasted] = useDraft("add-job");
  const [asked, setAsked] = useState<{ subject: string; url: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const item = useWorkItem("add", asked?.subject ?? "");
  const running = sending || (Boolean(asked) && !problem && item?.status !== "failed" && item?.status !== "waiting");

  useEffect(() => {
    const open = () => {
      if (location.hash !== OPENS) return dialog.current?.close(); // they pressed Back
      if (dialog.current?.open) return;
      dialog.current?.showModal();
      setShown(true);
    };
    open();
    // Not "hashchange": Next takes the hash out of the address again, and then Back changes no hash.
    addEventListener("popstate", open);
    return () => removeEventListener("popstate", open);
  }, []);
  const reset = () => { setPasted(""); setAsked(null); setProblem(null); };

  // Once they have read here why it failed, it needs no second place that says so.
  const wrong = shown && asked && !problem && item?.status === "failed" ? item : null;
  useEffect(() => {
    if (!wrong) return;
    setProblem(wrong.error ?? "I could not add this job. Try again.");
    void dropWork(wrong.id);
  }, [wrong]);

  const job = item?.status === "done" ? String(item.result?.job ?? "") : "";
  useEffect(() => {
    if (!job) return;
    reset(); // closed or not, the next one starts afresh
    if (!dialog.current?.open) return;
    dialog.current.close();
    markOpened([job]);
    router.push(`/jobs?job=${job}`);
    router.refresh();
  }, [job, router]);

  const add = async (url: string, text: string) => {
    setProblem(null);
    // Until the new request is in, what carries its name is the last try. Following that one would take this one away with it.
    setAsked(null);
    setSending(true);
    const subject = url.slice(-70) || `${text.length} ${text.slice(0, 60)}`;
    const failed = await askAgent("add", subject, `Adding ${shortName(url, text)}`, { url, text });
    setSending(false);
    setAsked({ subject, url });
    setProblem(failed);
  };
  const words = pasted.includes("\n") ? pasted.slice(pasted.indexOf("\n") + 1) : "";
  /** A site that turns me away is the one time the words are needed as well as the link. They go under it. */
  const needsText = Boolean(asked?.url && problem && (words || problem.includes("paste the text")));
  /** They chose a site that turns all software away, so nothing went wrong: this is only the second step. */
  const second = needsText && problem!.includes("does not let software read");
  /** A link is all I need, so Enter sends it. In a post it makes a new line. */
  const onEnter = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || needsText) return;
    const { url, text } = readPasted(pasted);
    if (!url || text) return;
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const { url, text } = readPasted(pasted);
    setPasted([url, text].filter(Boolean).join("\n"));
    void add(url, text);
  };

  return (
    <dialog
      ref={dialog} aria-labelledby="add-job-title"
      onClose={() => { if (location.hash === OPENS) history.replaceState(history.state, "", location.pathname + location.search); setShown(false); }}
      // It gets smaller when the adding starts, so the second press of an impatient hand lands beside it.
      onClick={(event) => { if ((event.target === dialog.current && !running) || (event.target as Element).closest('a[href^="/"]')) dialog.current?.close(); }}
      className="m-auto max-md:mt-3 w-11/12 max-w-sentence rounded-3xl bg-page p-0 text-ink shadow-float backdrop:bg-black/40"
    >
      <form onSubmit={submit} className="space-y-4 p-5 md:p-6">
        <div className="flex items-center justify-between gap-4">
          <h2 id="add-job-title" className="text-lg font-semibold">Add a job</h2>
          <Button variant="ghost" size="icon" aria-label="Close" onClick={() => dialog.current?.close()} className="-my-2 -mr-2"><X aria-hidden className="size-5" /></Button>
        </div>
        {newHere ? <>
          <p>I need your CV before I can tell you how well a job fits you.</p>
          <Link href="/start" className={buttonVariants()}>Give me your CV</Link>
        </> : running ? (
          <div role="status" className="space-y-1">
            <p className="font-medium">{item?.step ?? "Starting"}</p>
            <p className="text-sm text-quiet">You can close this and I will continue. The job shows up in your list when I have read it.</p>
          </div>
        ) : <>
          {item?.status === "waiting" && <Note title={item.error!} action={<SwitchAccount />}>I will add this job when it is back.</Note>}
          {problem && <Note kind={second ? "plain" : "problem"} title={second ? "I need the text of this one." : "I could not add this one."} action={!asked?.url && problem.startsWith("That is not one job post") && <Link href="/applications?wrote" onClick={() => { localStorage.setItem(draftKey("wrote-any"), pasted); reset(); }} className={buttonVariants({ size: "sm", variant: "secondary" })}>Paste what a company wrote</Link>}>{problem}</Note>}
          {needsText && <a href={asked!.url} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "secondary" })}>See the post <ArrowUpRight aria-hidden className="size-4" /></a>}
          <Field label={needsText ? "The text of the post" : "Its link, or the whole post"} hint={needsText ? "Everything from the title to the end." : "I read it, check that it is real, and tell you how well it fits you. If it is a strong match, I also get your application ready."}>
            <Textarea mic={false} key={String(needsText)} autoFocus required value={needsText ? words : pasted} onChange={(event) => setPasted(needsText ? `${asked!.url}\n${event.target.value}` : event.target.value)} onKeyDown={onEnter} rows={needsText ? 8 : 4} className="max-h-64" placeholder={needsText ? undefined : "https://"} />
          </Field>
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <Button type="submit" disabled={!(needsText ? words : pasted).trim()}>Add this job</Button>
            {needsText && <Button variant="ghost" onClick={reset}>Use another link</Button>}
          </div>
          {!problem && <Searches />}
        </>}
      </form>
    </dialog>
  );
}

/** Sites that refuse software: a search with the person's own titles, for them to open. */
function Searches() {
  const [sites, setSites] = useState<ReadySearches | null>(null);
  const [failed, setFailed] = useState(false);
  const load = async () => {
    const res = await fetch("/api/jobs/searches").catch(() => null);
    setFailed(!res?.ok);
    if (res?.ok) setSites(((await res.json()) as { sites: ReadySearches }).sites);
  };
  if (!sites) return <p className="text-sm"><Press type="button" onClick={load} className="link finger:min-h-11">Look on LinkedIn and other sites yourself</Press>{failed && <span role="alert" className="ml-3 text-problem">That did not load. Try again.</span>}</p>;
  return (
    <section aria-label="Searches to open yourself" className="space-y-3 border-t border-line pt-4 text-sm">
      <p className="text-quiet">{sites.length ? "These sites do not let me read them. Open a search, and paste any job you like here." : "Tell me which jobs you want on the You page, and I will make searches for them here."}</p>
      {sites.map(({ site, searches }) => (
        <div key={site} className="grid gap-x-4 gap-y-1 sm:grid-cols-dates">
          <span className="font-medium">{site}</span>
          <ul className="flex flex-wrap gap-x-4 gap-y-1">{searches.map(({ title, url }) => <li key={url}><a href={url} target="_blank" rel="noreferrer" className="link inline-flex items-center finger:min-h-11">{title}</a></li>)}</ul>
        </div>
      ))}
    </section>
  );
}
