"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useRouter } from "@/lib/use-router";
import { Copy, Doubts } from "@/components/applications/words";
import { askAgent, useWork, useWorkItem } from "@/components/job-list/use-work";
import { SwitchAccount } from "@/components/settings/claude";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { sends } from "@/components/ui/press";
import { dayWords } from "@/lib/interviews/words.mjs";
import { useDraft } from "@/lib/use-draft";
import type { Ask, Known } from "@/lib/you/types";
import { send } from "./post";

const SHOWN = 3;
const CAN = { refer: "Could refer you", hire: "Works in hiring" };
export const on = (day: string) => dayWords(day).replace(/^(Today|Yesterday)$/, (word) => word.toLowerCase()).replace(/^(?=[A-Z])/, "on ");
const month = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });

/** `known`: what the page has read already. Without it, empty while it loads, and when it cannot be read: this is an extra on someone else's page. */
function useKnown(company: string, known: Known[] = []) {
  const [people, setPeople] = useState(known);
  const [tries, setTries] = useState(0);
  const written = useWork().filter((item) => item.kind === "ask" && item.status === "done").length;
  useEffect(() => {
    let live = true;
    fetch(`/api/you/people?company=${encodeURIComponent(company)}`, { cache: "no-store" }).then((res) => (res.ok ? res.json() : { people: [] })).then((answer) => { if (live) setPeople(answer.people); }).catch(() => {});
    return () => { live = false; };
  }, [company, tries, written]);
  return { people, reload: () => setTries((n) => n + 1) };
}

/** Who they know at a company, and a message to the one they pick. `known`: who, when the page has read it already. `n`: the application it is about, if there is one. `children`: the way to write to anyone else, folded away while there is someone they know, unless `open`. */
export function KnownPeople({ company, n = null, known, open = false, children }: { company: string; n?: string | null; known?: Known[]; open?: boolean; children?: React.ReactNode }) {
  const { people, reload } = useKnown(company, known);
  const [all, setAll] = useState(false);
  // The company page links here with someone else picked.
  const picked = useSearchParams().has("to");
  if (!people.length) return children;
  return (
    <section>
      <h3 className="text-lg font-semibold">People you know there</h3>
      <ul className="rows">{(all ? people : people.slice(0, SHOWN)).map((person) => <Row key={person.name} person={person} company={company} n={n} onSent={reload} />)}</ul>
      {!all && people.length > SHOWN && <Button variant="secondary" className="mt-3" onClick={() => setAll(true)}>Show all {people.length}</Button>}
      {children && <details open={picked || open} className="mt-4"><summary className="text-sm font-medium">Or write to someone else there</summary><div className="mt-3">{children}</div></details>}
    </section>
  );
}

/** What came back, which the next message is written from. */
export function WhatTheySaid({ name, said, onChange, onSend, onClose }: { name: string; said: string; onChange: (said: string) => void; onSend: () => unknown; onClose: () => void }) {
  return (
    <form onSubmit={sends(onSend)} onKeyDown={(event) => { if (event.key === "Escape") onClose(); }} className="mt-4 space-y-3">
      <Field label={`What did ${name.split(" ")[0]} say?`} hint="Paste it, or say it in a line. I write your next message from it.">
        <Textarea autoFocus required value={said} onChange={(e) => onChange(e.target.value)} />
      </Field>
      <div className="flex flex-wrap gap-2"><Button type="submit" variant="secondary">Write it for me</Button><Button variant="ghost" onClick={onClose}>Not now</Button></div>
    </form>
  );
}

/** Said over a message that is not what they may expect. */
const ABOUT: Partial<Record<Ask["step"], string>> = { hello: "You have not talked for years, so this one says hello and tells them why you write. I ask for help after they answer.", thanks: "Send your CV with this one." };

function Row({ person, company, n, onSent }: { person: Known; company: string; n: string | null; onSent: () => void }) {
  const { name, title, link, since, old, can, draft } = person;
  const router = useRouter();
  const subject = `${name}, ${company}`;
  const work = useWorkItem("ask", subject);
  const busy = work?.status === "queued" || work?.status === "running";
  // Which box is open: how they know each other, or what came back.
  const [open, setOpen] = useState<"how" | "said" | null>(null);
  const [how, setHow] = useDraft(`know-${subject}`);
  // They go once my next message is written, and not with a reminder.
  const [said, setSaid] = useDraft(`said-${subject}`, work?.input?.said ? work.status : undefined);
  const [problem, setProblem] = useState<string | null>(null);
  const row = useRef<HTMLLIElement>(null);
  /** The box goes away with the button that was pressed, so the keyboard goes on from the button that is there now. */
  const close = () => {
    setOpen(null);
    requestAnimationFrame(() => row.current?.querySelector("button")?.focus({ preventScroll: true }));
  };
  const ask = async (input: { how: string; last: FormDataEntryValue | null } | { said: string } | { remind: true }) => {
    const error = await askAgent("ask", subject, `${company}: write to ${name}`, { company, name, n, ...input });
    setProblem(error);
    if (!error) close();
  };
  const again = () => {
    if (draft?.reminder) return ask({ remind: true });
    if (!said) setSaid(draft?.said ?? "");
    setOpen(draft?.last ? "said" : "how");
  };
  const sent = async () => {
    const { error } = await send("/api/you/people", { company, name }, "PUT");
    setProblem(error);
    if (error) return;
    onSent();
    router.refresh(); // the page around this says who was asked
  };
  const failed = problem ?? (work?.status === "failed" ? work.error : work?.status === "waiting" ? `${work.error} I will write it when it is back.` : null);
  const about = draft && !draft.sent && (draft.reminder ? "One short reminder. After this one we stop." : ABOUT[draft.step]);
  const words = draft && (
    <>
      {about && <p className="mt-3 text-sm text-quiet">{about}{draft.step === "thanks" && draft.n && <> <Link href={`/applications/${draft.n}/cv`} className="link">Open your CV</Link></>}</p>}
      <p className="mt-3 whitespace-pre-line break-words">{draft.message}</p>
      {!draft.sent && <Copy text={draft.message} what={`the message to ${name}`} />}
      {draft.forward && <><p className="mt-4 text-sm font-semibold">For their referral form, if they say yes</p><p className="mt-1 text-sm">{draft.forward}</p><Copy text={draft.forward} label="Copy it for the form" /></>}
      {!draft.sent && <Doubts claims={draft.doubts} />}
    </>
  );
  const answered = draft?.follows && <Button size={draft.sent ? "sm" : undefined} variant={draft.sent ? "secondary" : "ghost"} onClick={() => setOpen("said")}>{draft.step === "talk" ? "We talked" : "They answered"}</Button>;
  return (
    <li ref={row}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 text-sm">
        <span className="min-w-0 flex-1 basis-40">
          <span className="font-medium">{name}</span>
          <span className="block">{title}</span>
          <span className="block text-xs text-quiet">{[can && CAN[can], since && `Connected since ${month(since)}`].filter(Boolean).join(". ")}</span>
        </span>
        <span className="flex shrink-0 items-center gap-6">
          {link && <a href={link} target="_blank" rel="noreferrer" aria-label={`${name}’s profile`} className="link-alone">Profile</a>}
          {busy ? <Button size="sm" variant="secondary" aria-disabled>Writing</Button>
            : !draft && !open && <Button size="sm" variant="secondary" aria-label={`Write to ${name}`} onClick={() => { if (!how) setHow(person.how ?? ""); setOpen("how"); }}>Write to them</Button>}
        </span>
      </div>
      {open === "how" && !busy && (
        <form onSubmit={sends((form) => ask({ how, last: new FormData(form).get("last") }))} onKeyDown={(event) => { if (event.key === "Escape") close(); }} className="mt-4 space-y-3">
          <Field label={`How do you know ${name.split(" ")[0]}?`} hint="Leave it empty if you have never really talked. Then I ask about the work, not for a referral.">
            <Input autoFocus value={how} onChange={(e) => setHow(e.target.value)} placeholder="We worked on the same team for two years" />
          </Field>
          {old && how.trim() && (
            <fieldset className="flex flex-wrap items-center gap-x-6 text-sm">
              <legend className="font-medium">When were you last in touch?</legend>
              {([["recent", "In the last year or so"], ["years", "Years ago"]] as const).map(([value, say]) => <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3"><input type="radio" name="last" value={value} required />{say}</label>)}
            </fieldset>
          )}
          <div className="flex flex-wrap gap-2"><Button type="submit" variant="secondary">Write it for me</Button><Button variant="ghost" onClick={close}>Not now</Button></div>
        </form>
      )}
      {open === "said" && !busy && <WhatTheySaid name={name} said={said} onChange={setSaid} onSend={() => ask({ said })} onClose={close} />}
      {failed && !busy && <Note className="mt-3" kind="problem" title={failed} action={work?.status === "waiting" && <SwitchAccount />} />}
      {draft && !busy && !open && (draft.sent ? (
        <>
          <details className="mt-1 text-sm"><summary className="text-quiet">{draft.reminder ? "You reminded them" : "You wrote to them"} {on(draft.sent)}</summary>{words}</details>
          {draft.follows && <div className="mt-1 flex flex-wrap items-center gap-2">{answered}{draft.follows.remind && <Button size="sm" variant="ghost" onClick={() => ask({ remind: true })}>No answer, write a reminder</Button>}</div>}
        </>
      ) : (
        <>
          {words}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={sent}>I sent it</Button>
            <Button variant="ghost" onClick={again}>Change it</Button>
            {draft.reminder && answered}
          </div>
        </>
      ))}
    </li>
  );
}
