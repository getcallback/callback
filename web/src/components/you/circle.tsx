"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "@/lib/use-router";
import { Copy, Doubts } from "@/components/applications/words";
import { DeleteButton } from "@/components/interviews/delete-button";
import { askAgent, useNewer, useWork } from "@/components/job-list/use-work";
import { SwitchAccount } from "@/components/settings/claude";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { sends } from "@/components/ui/press";
import { Takes } from "@/components/ui/takes";
import type { Work } from "@/lib/agent/types";
import { onDay } from "@/lib/interviews/words.mjs";
import { mailLink } from "@/lib/mail-link.mjs";
import { useDraft } from "@/lib/use-draft";
import { whenBack } from "@/lib/when-back.mjs";
import type { Circle, Friend, FriendNote } from "@/lib/you/types";
import { WhatTheySaid } from "./known-people";
import { send } from "./post";

const COUNTED = "https://www.ashbyhq.com/talent-trends-report/reports/referrals";
const LIST = "/api/you/circle";
const REMOVE = { ask: "Take them off the list", sure: "Take them off, with the notes to them?", press: "Take them off", going: "Taking them off", keep: "Keep them" };
const firstOf = (name: string) => name.split(" ")[0];
const isLive = (item?: Work) => item?.status === "queued" || item?.status === "running";

/** The people who have seen their work, and the note to each, one at a time. It is here with no job in sight. */
export function PeopleWhoKnowYou({ circle: { at, first, people } }: { circle: Circle }) {
  const notes = useWork().filter((item) => item.kind === "ask" && people.some(({ name }) => name === item.subject));
  useNewer(at, ...notes);
  const [adding, setAdding] = useState(false);
  const add = useRef<HTMLButtonElement>(null);
  // A first note I am asked for goes before the next one, also while it waits for Claude.
  const waits = first ?? notes.find((item) => (isLive(item) || item.status === "waiting") && !item.input?.said && !item.input?.remind)?.subject;
  const close = () => { setAdding(false); requestAnimationFrame(() => add.current?.focus({ preventScroll: true })); };
  return (
    <section aria-labelledby="seen-your-work" className="max-w-reading">
      <h3 id="seen-your-work" className="font-semibold">People who have seen your work</h3>
      <p className="mt-1">Name a few people you have worked or studied with. People you knew only a little count too, and often hear of other jobs. I write one short note at a time, and you send it yourself. You need no job in mind.</p>
      {!people.length && <p className="mt-2 text-sm text-quiet">Ashby, whose software many companies hire with, counted 38 million applications from 2021 to 2024. Of the people somebody referred, 40% got an interview. Of those who applied by themselves, 3%. Part of that may be that people refer those who fit. <a href={COUNTED} target="_blank" rel="noreferrer" className="link">See how they counted</a></p>}
      {people.length > 0 && <ul role="list" className="rows mt-3">{people.map((person) => <Row key={person.name} person={person} work={notes.find((item) => item.subject === person.name)} wait={waits && waits !== person.name ? waits : null} />)}</ul>}
      {waits && people.some(({ name, draft }) => !draft && name !== waits) && <p className="mt-3 text-sm text-quiet">When your note to {firstOf(waits)} is out, you can write to the next one.</p>}
      {adding || !people.length ? <About key={people.length} focus={adding} onClose={people.length ? close : undefined} onSaved={() => setAdding(true)} /> : <Button ref={add} variant="secondary" className="mt-4" onClick={() => setAdding(true)}>Add someone</Button>}
      <p className="mt-4 text-sm text-quiet">This list and what they answer stay on this computer. Claude reads them to write for you, and I never write to anyone myself.</p>
    </section>
  );
}

/** Who they are. `person`: somebody on the list whose lines they change. */
function About({ person, again = false, focus = false, onClose, onSaved, children }: { person?: Friend; /** Their first note is not sent, and is written once more with what is changed here. */ again?: boolean; focus?: boolean; onClose?: () => void; onSaved: (name: string) => unknown; children?: React.ReactNode }) {
  const router = useRouter();
  const key = `friend-${person?.name ?? "new"}`;
  const [name, setName] = useDraft(`${key}-name`, undefined, person?.name);
  const [how, setHow] = useDraft(`${key}-how`, undefined, person?.how);
  const [company, setCompany] = useDraft(`${key}-company`, undefined, person?.company);
  const [problem, setProblem] = useState<string | null>(null);
  const clear = () => { setName(person?.name ?? ""); setHow(person?.how ?? ""); setCompany(person?.company ?? ""); };
  const save = async () => {
    const { error } = await send(LIST, { was: person?.name ?? "", name, how, company });
    setProblem(error);
    if (error) return;
    clear();
    await onSaved(name.replace(/\s+/g, " ").trim());
    router.refresh();
  };
  const cancel = onClose && (() => { clear(); onClose(); });
  return (
    <form onSubmit={sends(save)} onKeyDown={(event) => { if (event.key === "Escape") cancel?.(); }} className="mt-4 space-y-4">
      <div className="grid gap-4 @sentence:grid-cols-2">
        <Field label="Their name"><Input autoFocus={focus} required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" /></Field>
        <Field label="Where they work now, if you know"><Input maxLength={100} value={company} onChange={(e) => setCompany(e.target.value)} autoComplete="off" /></Field>
      </div>
      <Field label="How do you know each other?" hint={person?.through ? "Leave it empty if you have never met." : "The note starts from this, so say what you did together."}><Input required={!person?.through} maxLength={300} value={how} onChange={(e) => setHow(e.target.value)} placeholder="We built the search page together" /></Field>
      {problem && <Note kind="problem" title={problem} />}
      <div className="flex flex-wrap items-center gap-2"><Button type="submit" variant="secondary">{!person ? "Add them" : again ? "Save and write it again" : "Save"}</Button>{cancel && <Button variant="ghost" onClick={cancel}>{person ? "Cancel" : "Close"}</Button>}{children}</div>
    </form>
  );
}

const WAY: Record<FriendNote["step"], string> = { look: "You wrote to them", answer: "You answered them" };

/** `wait`: whose first note has to go out before one to this person is written. */
function Row({ person, work, wait }: { person: Friend; work?: Work; wait: string | null }) {
  const { name, how, company, through, colleague, remind, job, draft } = person;
  const router = useRouter();
  const [open, setOpen] = useState<"about" | "said" | null>(null);
  const [said, setSaid] = useDraft(`friend-said-${name}`, work?.input?.said ? work.status : undefined);
  const [problem, setProblem] = useState<string | null>(null);
  const row = useRef<HTMLLIElement>(null);
  const busy = isLive(work);
  /** The box goes away with the button that was pressed, so the keyboard goes on from the button that is there now. */
  const close = () => { setOpen(null); requestAnimationFrame(() => row.current?.querySelector("button")?.focus({ preventScroll: true })); };
  const write = async (input: { said: string } | { remind: true } | null = null, who = name) => {
    const error = await askAgent("ask", who, `A note to ${who}`, { name: who, ...input });
    setProblem(error);
    if (!error) close();
  };
  const tell = async (method: "PUT" | "PATCH") => {
    const { error } = await send(LIST, { name }, method);
    setProblem(error);
    if (!error) { close(); router.refresh(); }
  };
  const again = () => {
    if (draft!.reminder) return write({ remind: true });
    if (draft!.step === "look") return setOpen("about");
    if (!said) setSaid(draft!.said);
    setOpen("said");
  };
  const failed = problem ?? (work?.status === "failed" ? work.error : work?.status === "waiting" ? `${work.error} I will write it ${whenBack(work.error)}.` : null);
  const known = [through && `${through} gave you their name`, how, company && `Works at ${company}`].filter(Boolean).join(". ");
  const goesOn = draft?.sent && !draft.over;
  /** Their first note is written and not sent: what they said about this person is changed with the note. */
  const firstReady = draft?.step === "look" && !draft.sent && !draft.reminder;
  return (
    <li ref={row}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 text-sm">
        <span className="min-w-0 flex-1 basis-40 break-words"><span className="font-medium">{name}</span><span className="block text-quiet">{known}</span></span>
        {open !== "about" && <span className="flex shrink-0 items-center gap-2">
          {busy ? <Button size="sm" variant="secondary" aria-disabled>Writing</Button> : !draft && !wait && <Button size="sm" variant="secondary" aria-label={`Write to ${name}`} onClick={() => write()}>Write to them</Button>}
          {!busy && !firstReady && <Button size="sm" variant="ghost" aria-label={`Change what you said about ${name}`} onClick={() => setOpen("about")}>Change</Button>}
        </span>}
      </div>
      {busy && <p data-said data-wait className="at-work mt-2 text-sm text-quiet"><Takes seconds={30} /></p>}
      {colleague && !draft?.sent && <p className="mt-2 text-sm text-careful">You work at the same company now. Write only if you trust them to keep it to themselves.</p>}
      {job && !busy && (!draft || draft.sent) && <p className="mt-2 text-sm">There is a good job for you at {company}. <Link href={`/companies?company=${encodeURIComponent(company)}`} className="link">Ask them about that one</Link></p>}
      {open === "about" && !busy && (
        <About person={person} again={firstReady} focus onClose={close} onSaved={(now) => (firstReady ? write(null, now) : close())}>
          <DeleteButton url={LIST} body={{ name }} words={REMOVE} onDeleted={() => router.refresh()} onProblem={setProblem} />
        </About>
      )}
      {open === "said" && !busy && <WhatTheySaid name={name} said={said} onChange={setSaid} onSend={() => write({ said })} onClose={close} />}
      {failed && !busy && <Note className="mt-3" kind="problem" title={failed} action={work?.status === "waiting" && <SwitchAccount />} />}
      {draft && !busy && open !== "about" && <LedTo draft={draft} />}
      {draft && !busy && !open && (draft.sent ? (
        <>
          <details className="mt-1 text-sm"><summary className="text-quiet">{draft.reminder ? "You reminded them" : WAY[draft.step]} {onDay(draft.sent)}</summary><Words draft={draft} name={name} /></details>
          {goesOn && <div className="mt-1 flex flex-wrap items-center gap-2"><Button size="sm" variant="secondary" onClick={() => setOpen("said")}>{draft.step === "look" ? "They answered" : "They wrote again"}</Button>{remind && <Button size="sm" variant="ghost" onClick={() => write({ remind: true })}>No answer, write a reminder</Button>}</div>}
        </>
      ) : (
        <>
          {draft.reminder && <p className="mt-3 text-sm text-quiet">One short reminder. After this one we stop.</p>}
          <Words draft={draft} name={name} />
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <a href={mailLink({ subject: draft.subject, body: [draft.message, draft.forward].filter(Boolean).join("\n\n") })} className={buttonVariants({ variant: "secondary" })}>Open in my email</a>
            <Button variant="secondary" onClick={() => tell("PUT")}>I sent it</Button>
            <Button variant="ghost" onClick={again}>Change it</Button>
            <Button variant="ghost" onClick={() => tell("PATCH")}>Do not send it</Button>
          </div>
        </>
      ))}
    </li>
  );
}

function Words({ draft, name }: { draft: FriendNote; name: string }) {
  return (
    <>
      <p className="mb-1 mt-3 whitespace-pre-line break-words rounded-2xl px-5 py-4 shadow-ring">{draft.message}</p>
      <Copy text={draft.message} what={`the note to ${name}`} />
      {draft.forward && <><p className="mt-4 text-sm font-semibold">About you, for {firstOf(name)} to pass on</p><p className="mb-1 mt-2 whitespace-pre-line break-words rounded-2xl px-5 py-4 text-sm shadow-ring">{draft.forward}</p><Copy text={draft.forward} label="Copy this too" what="the lines about you" /></>}
      {!draft.sent && <Doubts claims={draft.doubts} />}
    </>
  );
}

/** What came out of their answer: a job, and the next person. */
function LedTo({ draft: { jobs, people } }: { draft: FriendNote }) {
  if (!jobs.length && !people.length) return null;
  return (
    <ul role="list" className="mt-3 space-y-2 text-sm">
      {jobs.map(({ company, title, url }, i) => (
        <li key={i}>
          They told you about {title ? `a job as ${title}` : "a job"}{company && ` at ${company}`}. {url
            ? <>I read the post, and then it is with <Link href="/jobs" className="link">your jobs</Link>.</>
            : <>Give me its link or the whole post, and I read it for you. <Link href="#add-job" className="link">Add this job</Link>{company && <> or <Link href={`/companies?company=${encodeURIComponent(company)}`} className="link">look at {company}</Link></>}</>}
        </li>
      ))}
      {people.length > 0 && <li>{people.join(" and ")} {people.length === 1 ? "is" : "are"} on this list now.</li>}
    </ul>
  );
}
