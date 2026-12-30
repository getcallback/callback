"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useCommand } from "@/lib/use-command";
import { useRouter } from "@/lib/use-router";
import { ArrowUpRight, X } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { Press } from "@/components/ui/press";
import { SwitchAccount } from "@/components/settings/claude";
import { send } from "@/components/you/post";
import type { ReadySearches } from "@/lib/agent/types";
import { cn } from "@/lib/cn";
import { readPasted, shortName } from "@/lib/pasted.mjs";
import { draftKey, useDraft } from "@/lib/use-draft";
import { whenBack } from "@/lib/when-back.mjs";
import { markOpened } from "./use-opened";
import { alertWork, pastedFor, toPaste } from "./alerts-screen";
import { askAgent, dropWork, useWorkItem } from "./use-work";

const OPENS = "#add-job";

/** Opens wherever a link to #add-job is pressed, on any screen. As #add-job=post it asks for the text of the post in `toPaste`. `newHere`: they have not given me their CV, and how well a job fits comes from that. */
export function AddJob({ newHere }: { newHere: boolean }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [shown, setShown] = useState(false);
  const [pasted, setPasted] = useDraft("add-job");
  const [asked, setAsked] = useState<{ subject: string; url: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** The link of a job from an alert, whose post they paste. */
  const [given, setGiven] = useState("");
  /** What they pasted, as the page or email it came from had it: the words in the box have lost their links. */
  const rich = useRef({ text: "", html: "" });
  const [over, setOver] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  useCommand({ id: "add", title: "Add a job", key: "mod+n", run: () => { location.hash = OPENS; } });
  const item = useWorkItem("add", asked?.subject ?? "");
  const running = sending || (Boolean(asked) && !problem && item?.status !== "failed" && item?.status !== "waiting");

  useEffect(() => {
    const open = () => {
      if (!location.hash.startsWith(OPENS)) return dialog.current?.close(); // they pressed Back
      if (dialog.current?.open) return;
      const { link } = toPaste;
      if (link && location.hash !== OPENS) {
        setGiven(link);
        setAsked(null);
        setProblem(null);
        if (!localStorage.getItem(draftKey("add-job"))?.startsWith(link)) setPasted(`${link}\n`);
      }
      dialog.current?.showModal();
      setShown(true);
    };
    open();
    // Not "hashchange": Next takes the hash out of the address again, and then Back changes no hash.
    addEventListener("popstate", open);
    return () => removeEventListener("popstate", open);
  }, [setPasted]);
  const reset = () => { setPasted(""); setAsked(null); setProblem(null); setGiven(""); };

  // Once they have read here why it failed, it needs no second place that says so.
  const wrong = shown && asked && !problem && item?.status === "failed" ? item : null;
  useEffect(() => {
    if (!wrong) return;
    setProblem(wrong.error ?? "I could not add this job. Try again.");
    void dropWork(wrong.id);
  }, [wrong]);

  const job = item?.status === "done" ? String(item.result?.job ?? "") : "";
  const list = item?.status === "done" && Boolean(item.result?.alert); // it was no single post, so I read it as an alert
  useEffect(() => {
    if (!job && !list) return;
    if (list) pastedFor.set(String(item!.result!.alert), pasted);
    reset(); // closed or not, the next one starts afresh
    if (!dialog.current?.open) return;
    dialog.current.close();
    if (job) markOpened([job]);
    router.push(job ? `/jobs?job=${job}` : "/jobs/alerts");
    router.refresh();
  }, [job, list, router]); // eslint-disable-line react-hooks/exhaustive-deps -- once, when it is done

  /** Files, or pasted words that may be an alert. Resolves to false when it is no alert. */
  const alert = async (form: FormData) => {
    setProblem(null);
    setAsked(null);
    setSending(true);
    const { data, error } = await send<{ alert: string | null }>("/api/jobs/alerts", form);
    const failed = error ?? (data!.alert && await askAgent(...alertWork(data!.alert)));
    setSending(false);
    setProblem(failed || null);
    if (failed || !data!.alert) return Boolean(failed);
    pastedFor.set(data!.alert, String(form.get("text") ?? ""));
    reset();
    if (!dialog.current?.open) return true; // they closed it and went on with something else
    dialog.current.close();
    router.push("/jobs/alerts");
    router.refresh();
    return true;
  };
  const take = (chosen: FileList | null) => {
    if (!chosen?.length || running) return;
    const form = new FormData();
    for (const file of chosen) form.append("file", file);
    void alert(form);
  };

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
  const at = given || asked?.url;
  const needsText = Boolean(given || (at && problem && (words || problem.includes("paste the text"))));
  /** They chose a site that turns all software away, so nothing went wrong: this is only the second step. */
  const second = needsText && problem?.includes("does not let software read");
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
    void (async () => {
      const { url, text } = readPasted(pasted);
      if (!url) {
        const form = new FormData();
        form.set("text", text);
        if (rich.current.text === text) form.set("html", rich.current.html);
        if (await alert(form)) return;
      }
      setPasted([url, text].filter(Boolean).join("\n"));
      setGiven("");
      await add(url, text);
    })();
  };

  return (
    <dialog
      ref={dialog} aria-labelledby="add-job-title"
      onClose={() => { if (location.hash.startsWith(OPENS)) history.replaceState(history.state, "", location.pathname + location.search); setShown(false); if (given && !words.trim()) reset(); }}
      // It gets smaller when the adding starts, so the second press of an impatient hand lands beside it.
      onClick={(event) => { if ((event.target === dialog.current && !running) || (event.target as Element).closest('a[href^="/"]')) dialog.current?.close(); }}
      className="m-auto max-strip:mt-3 w-11/12 max-w-sentence rounded-3xl bg-page p-0 text-ink shadow-float backdrop:bg-black/40"
    >
      <form
        onSubmit={submit} className="space-y-4 p-5 strip:p-6"
        onDragOver={(event) => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(event) => { setOver(false); if (event.dataTransfer.files.length) { event.preventDefault(); take(event.dataTransfer.files); } }}
      >
        <div className="flex items-center justify-between gap-4">
          <h2 id="add-job-title" className="text-lg font-semibold">Add a job</h2>
          <Button variant="ghost" size="icon" aria-label="Close" onClick={() => dialog.current?.close()} className="-my-2 -mr-2"><X aria-hidden className="size-5" /></Button>
        </div>
        {/* While a dialog is open, a screen reader hears nothing of the page behind it. So it has a status of its own. */}
        <p role="status" className={running ? "mb-1 font-medium" : "sr-only"}>{running && (item?.step ?? "Starting")}</p>
        {newHere ? <>
          <p>I need your CV before I can tell you how well a job fits you.</p>
          <Link href="/start" className={buttonVariants()}>Give me your CV</Link>
        </> : running ? (
          <p className="text-sm text-quiet">You can close this. It shows up in your list when I have read it.</p>
        ) : <>
          {item?.status === "waiting" && <Note title={item.error!} action={<SwitchAccount />}>I will add this job {whenBack(item.error)}.</Note>}
          {problem && <Note kind={second ? "plain" : "problem"} title={second ? "I need the text of this one." : "I could not add this one."}>{problem}</Note>}
          {needsText && <a href={at} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "secondary" })}>See the post <ArrowUpRight aria-hidden className="size-4" /></a>}
          <Field label={needsText ? "The text of the post" : "Its link, the whole post, or a job alert"} hint={needsText ? "Everything from the title to the end." : "I check that it is real and how well it fits, and get a strong match ready. Of a job alert, paste the whole email or drop its file, and I look for each of its jobs."}>
            <Textarea mic={false} key={String(needsText)} autoFocus required value={needsText ? words : pasted} onChange={(event) => setPasted(needsText ? `${at}\n${event.target.value}` : event.target.value)} onPaste={(event) => { rich.current = { text: event.clipboardData.getData("text/plain").replace(/\r\n/g, "\n").trim(), html: event.clipboardData.getData("text/html") }; }} onKeyDown={onEnter} rows={needsText ? 8 : 4} className={cn("max-h-64", over && "border-accent")} placeholder={needsText ? undefined : "https://"} />
          </Field>
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <Button type="submit" disabled={!(needsText ? words : pasted).trim()}>Add this job</Button>
            {needsText ? <Button variant="ghost" onClick={reset}>Use another link</Button> : <Button variant="ghost" onClick={() => files.current?.click()}>Choose files</Button>}
            <input ref={files} type="file" multiple aria-label="Job alert emails" accept=".eml,.html,.htm,.txt,.md" className="hidden" onChange={(event) => { take(event.target.files); event.target.value = ""; }} />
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
  if (!sites) return <p className="text-sm"><Press type="button" onClick={load} className="link finger:min-h-11">Look on LinkedIn and other sites yourself</Press>{failed && <span role="alert" className="ml-3 font-medium text-problem">That did not load. Try again.</span>}</p>;
  return (
    <section aria-label="Searches to open yourself" className="space-y-3 border-t border-line pt-4 text-sm">
      <p className="text-quiet">{sites.length ? "These sites do not let me read them. Open a search and paste a job you like, or give me the job alerts they email you." : "Tell me which jobs you want on the You page, and I will make searches for them here."}</p>
      {sites.map(({ site, searches }) => (
        <div key={site} className="grid gap-x-4 gap-y-1 strip:grid-cols-dates">
          <span className="font-medium">{site}</span>
          <ul role="list" className="flex flex-wrap gap-x-4 gap-y-1">{searches.map(({ title, url }) => <li key={url}><a href={url} target="_blank" rel="noreferrer" className="link inline-flex items-center finger:min-h-11">{title}</a></li>)}</ul>
        </div>
      ))}
    </section>
  );
}
