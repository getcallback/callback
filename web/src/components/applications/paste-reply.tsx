"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "@/lib/use-router";
import { askAgent, useWorkItem } from "@/components/job-list/use-work";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { sends } from "@/components/ui/press";
import type { Application } from "@/lib/agent/types";
import { namedIn, unnamed } from "@/lib/applications.mjs";
import { cn } from "@/lib/cn";
import { MAX_CV_SOURCE_CHARS, TOO_LONG } from "@/lib/cv/upload.mjs";
import { draftKey, useDraft } from "@/lib/use-draft";

type Job = { company: string; title: string };

/** The words in a file they were sent, or in what they pasted, and the applications it may be about. `now`: the job they have, when it comes from there. */
export async function openGiven(given: { file?: File; text?: string }): Promise<{ text: string; whose: string[]; now: Job | null } | { error: string }> {
  const form = new FormData();
  if (given.file) form.set("file", given.file);
  if (given.text) form.set("text", given.text);
  const res = await fetch("/api/applications/read", { method: "POST", body: form }).catch(() => null);
  const data = (await res?.json().catch(() => null)) as { text?: string; whose?: string[]; now?: Job | null; error?: string } | null;
  return res?.ok && data?.text ? { text: data.text, whose: data.whose ?? [], now: data.now ?? null } : { error: data?.error ?? "Only part of it arrived. Try again." };
}

/** The name of a company and the job make an application, so what they wrote or said has a place. */
export async function startPage(them: Job): Promise<{ n: string } | { error: string }> {
  const res = await fetch("/api/applications", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(them) }).catch(() => null);
  const made = (await res?.json().catch(() => null)) as { n?: string; error?: string } | null;
  return made?.n ? { n: made.n } : { error: made?.error ?? "That did not save. Try again." };
}

type Known = Pick<Application, "n" | "company" | "title" | "stage">;
/** They may have sent one without telling me, so every application can be picked. The ones in play come first. */
const inPlay = ({ stage }: Known) => /^(applied|interview|offer)$/.test(stage);
/** The choice for a company that is not on the list. */
const NEW = "new";

/** Where they put what a company wrote. Without `n`, I work out which application it is about. `asked`: they said it wrote. */
export function PasteReply({ n, company, applications = [], main = false, asked: known = main }: { n?: string; company?: string; applications?: Known[]; main?: boolean; asked?: boolean }) {
  const router = useRouter();
  const work = useWorkItem("reply", n ?? "");
  // I have not read their notes of a call yet, and they can try again from here.
  const call = /^(failed|waiting)$/.test(work?.status ?? "") && Boolean(work?.input?.call);
  const [text, setText] = useDraft(`wrote-${n ?? "any"}`, work?.status);
  const [asked, setAsked] = useState<string[] | null>(null);
  /** Where they work now, when what they pasted comes from there. */
  const [now, setNow] = useState<string | null>(null);
  const [picked, setPicked] = useState(n || applications.length ? "" : NEW);
  const [them, setThem] = useState({ company: "", title: "" });
  const [problem, setProblem] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [over, setOver] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  // They wait at the top of the page, where what I make of the message comes. When I could not read it, the reason stands at this box.
  const form = useRef<HTMLFormElement>(null);
  const before = useRef(work?.status);
  useEffect(() => {
    if (n && before.current === "running" && work?.status === "failed") form.current?.scrollIntoView({ block: "center" });
    before.current = work?.status;
  }, [n, work?.status]);
  const busy = opening || work?.status === "queued" || work?.status === "running";

  const open = async (given: { file?: File; text?: string }) => {
    setOpening(true);
    const found = await openGiven(given);
    setOpening(false);
    setProblem("error" in found ? found.error : null);
    return "error" in found ? null : found;
  };
  const take = async (given?: File | null) => {
    const found = given && (await open({ file: given }));
    if (!found) return;
    setText(found.text);
    setAsked(null);
  };
  const start = async () => {
    const made = await startPage(them);
    if ("error" in made) setProblem(made.error);
    return "n" in made ? made.n : undefined;
  };
  const read = async () => {
    if (text.trim().length > MAX_CV_SOURCE_CHARS) return setProblem(TOO_LONG);
    if (picked === NEW && !(them.company.trim() && them.title.trim())) return setProblem("Tell me the company and the title of the job, so that I can start a page for it.");
    let to = n ?? (picked === NEW ? await start() : picked);
    if (to === undefined) return;
    if (!to) {
      const found = await open({ text });
      if (!found) return;
      const whose = found.whose.filter((one) => applications.some((entry) => entry.n === one));
      setNow(found.now?.company ?? null);
      if (found.now) {
        setPicked(NEW);
        setThem({ ...found.now, title: namedIn(text).title || found.now.title });
      }
      if (whose.length !== 1) return setAsked(whose);
      to = whose[0];
    }
    const wrong = await askAgent("reply", to, `${company ?? applications.find((entry) => entry.n === to)?.company ?? them.company.trim()}: read what they ${call ? "said" : "wrote"}`, { text, call });
    setProblem(wrong);
    if (!wrong && n) scrollTo(0, 0);
    if (wrong || n) return;
    // The page I send them to keeps their words until I have read them.
    localStorage.setItem(draftKey(`wrote-${to}`), text);
    setText("");
    router.push(`/applications/${to}#next`);
  };
  // The ones it may be about come first, and the rest stay in reach.
  const choices = asked && [...applications].sort((a, b) => Number(asked.includes(b.n)) - Number(asked.includes(a.n)) || Number(inPlay(b)) - Number(inPlay(a)));
  return (
    <form ref={form} onSubmit={sends(read)} className="space-y-4" onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void take(e.dataTransfer.files[0]); }}>
      <Field label={call ? "Your notes of the call" : unnamed(known ? `What ${company ?? "they"} wrote` : `Did ${company ?? "a company"} write to you?`)} hint={call ? "Add what is missing, in your own words." : "Paste the email or message, or drop its file. I tell you what it means, keep the dates and write your reply. It can be from somebody new: I warn you when it reads like a scam."}>
        <Textarea mic={call} value={text} readOnly={busy} onChange={(e) => { setText(e.target.value); setAsked(null); setProblem(null); }} className={cn("field-sizing-content max-h-64 min-h-24 read-only:bg-fill", over && "border-accent")} />
      </Field>
      {choices && <Field label="Which one is it from?" hint={asked?.length ? "It could be more than one." : now ? `It reads as if it is from ${now}, where you work now. If it is not, choose another one.` : "I could not match it to one of your applications."}><Select value={picked} onChange={(e) => { setPicked(e.target.value); if (e.target.value === NEW && !them.company && !them.title) setThem(namedIn(text)); }}><option value="">Choose one</option>{choices.map((entry) => <option key={entry.n} value={entry.n}>{unnamed(`${entry.company}, ${entry.title}`)}</option>)}<option value={NEW}>Another company</option></Select></Field>}
      {picked === NEW && (
        <div className="grid gap-4 @sentence:grid-cols-2">
          <Field label="The company"><Input value={them.company} maxLength={120} autoComplete="off" onChange={(e) => { setThem({ ...them, company: e.target.value }); setProblem(null); }} /></Field>
          <Field label="The title of the job"><Input value={them.title} maxLength={120} autoComplete="off" onChange={(e) => { setThem({ ...them, title: e.target.value }); setProblem(null); }} /></Field>
        </div>
      )}
      {(problem ?? (work?.status === "failed" ? work.error : null)) && <Note kind="problem" title={problem ?? work?.error ?? ""} />}
      <div className="flex flex-wrap items-center gap-2 pt-2">
        <Button type="submit" variant={main ? "primary" : "secondary"} className={busy ? "at-work" : undefined} disabled={busy || !text.trim() || Boolean(choices && !picked)}>{busy ? work?.step ?? "Reading it" : call ? "Read my notes again" : "Tell me what it means"}</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => file.current?.click()}>Choose a file</Button>
        <input ref={file} type="file" aria-label="The file they sent" accept=".eml,.ics,.pdf,.docx,.txt,.md" className="hidden" onChange={(e) => { void take(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
    </form>
  );
}
