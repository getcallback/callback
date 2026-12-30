"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useRouter } from "@/lib/use-router";
import { askAgent } from "@/components/job-list/use-work";
import { SwitchAccount } from "@/components/settings/claude";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { PersonLink } from "@/components/ui/person-link";
import { sends } from "@/components/ui/press";
import { Takes } from "@/components/ui/takes";
import type { Application, Found, Kit, Person } from "@/lib/agent/types";
import { copyText } from "@/lib/copy";
import { useDraft } from "@/lib/use-draft";
import { whenBack } from "@/lib/when-back.mjs";
import type { Known } from "@/lib/you/types";
import { onDay, send } from "./band";
import { SmallFirst } from "./small-first";
import { isRunning, usePageWork } from "./use-page-work";
import { Copy, Doubts, patch } from "./words";

const ROLES: Record<string, string> = { lead: "Leads the team", recruiter: "Hires for them", peer: "Would be a colleague", "hiring-manager": "Leads the team" };
/** LinkedIn's own search, which only they can open. */
const search = (words: string) => `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(words)}`;
const same = (a: string) => (b: { name: string }) => a.trim().toLowerCase() === b.name.trim().toLowerCase();

/** Who at the company to write to about this job, and the words for each. I look for them by myself, and I never send anything. `people`: everybody I have found at this company so far. `past`: their schools and past employers. `connected`: they gave me their LinkedIn connections. `known`: those of them who work there, who have a place of their own. `says`: whom their post says to write to. `small`: I know that few people work there. */
export function PeoplePart({ application: { n, company, stage, person: now }, kit, people, past, connected, known, says, small }: { application: Application; kit: Kit | null; people: Person[]; past: string[]; connected: boolean; known: Known[]; says: string | null; small: boolean }) {
  const work = usePageWork(n).find("people");
  const busy = isRunning(work);
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const [other, setOther] = useState({ name: "", title: "", note: "" });
  const asked = useSearchParams().get("to"); // the company page links here with the person picked
  const found = kit?.people?.found ?? [];
  const rest = people.filter((person) => person.type !== "internal-referral" && ![...found, ...known].some(same(person.name))).map((person): Found => ({ name: person.name, title: person.title, role: person.type, why: person.notes, source: person.link, profile: null }));
  const all = [...found, ...rest];
  const first = asked && all.find(same(asked));
  const rows = first ? [first, ...all.filter((person) => person !== first)] : all;
  /** The one the page speaks of at the top, whose note a link there leads to. */
  const next = rows.findIndex(now ? same(now.name) : ({ message }) => Boolean(message && !message.sent));
  const [shown, setShown] = useState(Math.max(4, next + 1));
  const ask = async (label: string, input?: object) => setProblem(await askAgent("people", n, `${company}: ${label}`, input));
  const failed = problem ?? (work?.status === "failed" ? work.error : null);
  const looked = kit?.people?.at;
  const named = /[\p{L}\p{N}]/u.test(company); // "?" stands for an employer that the post does not name
  return (
    <div className="max-w-reading space-y-6">
      {says && <p className="text-pretty [overflow-wrap:anywhere]">Their post says whom to write to: “{says}”</p>}
      <p className="text-pretty text-sm text-quiet">{rows.length ? `Write to one person at a time${/^(ready|looked)$/.test(stage) ? ", on the day you apply or just before" : ""}. If nobody answers in three days, write to the next one.` : !named ? <>The post does not name the employer, so there is nobody I can look for. If you know who it is, <a href="#add-job" className="link">add the job again</a>: paste the text of the post, with the name of the company above it.</> : looked ? `I looked ${onDay(new Date(looked).toLocaleDateString("en-CA"))} and found nobody ${says ? "else " : ""}I am sure of. A wrong name would cost you more than none.` : "I look for who leads this team and who hires for it, and I write a short note to them."}</p>
      <SmallFirst name={n} first={kit?.evaluation?.try_first} did={kit?.did_first} save={async (did_first) => { const wrong = await send(`/api/applications/${n}`, "PATCH", { did_first }); if (!wrong) router.refresh(); return wrong; }} />
      {rows.length > 0 && <ul role="list" className="rows">{rows.slice(0, shown).map((person, i) => <Row key={person.name} id={i === next ? "note" : undefined} n={n} company={company} person={person} small={small} did={kit?.did_first?.at} busy={busy} writing={busy && (work?.input?.name ? same(String(work.input.name))(person) : work?.step?.endsWith(person.name) ?? false)} onAsk={ask} />)}</ul>}
      {busy && <p data-said data-wait className="at-work text-sm text-quiet">{work?.step ?? "I start on this in a moment"}. <Takes seconds={60} /></p>}
      {work?.status === "waiting" && <Note title={work.error ?? "Your Claude plan is used up."} action={<SwitchAccount />}>I continue with this {whenBack(work.error)}.</Note>}
      {failed && !busy && <Note kind="problem" title={failed} />}
      <div className={rows.length ? "-ml-3 flex flex-wrap gap-x-2" : "empty:hidden"}>
        {rows.length > shown && <Button variant="ghost" size="sm" onClick={() => setShown(rows.length)}>Show all {rows.length}</Button>}
        {named && <Button variant={rows.length ? "ghost" : "secondary"} size={rows.length ? "sm" : undefined} disabled={busy} onClick={() => ask("who to write to", { again: true })}>{looked ? "Look again" : "Find who to write to"}</Button>}
      </div>
      {named && !known.length && (
        <section className="text-sm">
          <h3 className="text-lg font-semibold">Somebody who could refer you</h3>
          <p className="mt-1 text-pretty text-quiet">{connected ? "None of your connections works there." : <>Do you know somebody there? <Link href="/you#people" className="link">Add your LinkedIn connections</Link> once, and I check every company for you.</>}{past.length > 0 && " People who worked or studied where you did often answer too. These open LinkedIn’s own search:"}</p>
          {past.length > 0 && <ul role="list" className="mt-2">{past.map((place) => <li key={place}><a href={search(`"${place}" "${company}"`)} target="_blank" rel="noreferrer" className="link-alone">People there from {place}</a></li>)}</ul>}
        </section>
      )}
      <details>
        <summary className="text-sm font-medium">Write to somebody you found</summary>
        <form className="mt-3 space-y-4" onSubmit={sends(() => ask(`write to ${other.name}`, other))}>
          <div className="grid gap-4 @sentence:grid-cols-2">
            <Field label="Their name"><Input required maxLength={100} value={other.name} onChange={(e) => setOther({ ...other, name: e.target.value })} /></Field>
            <Field label="What they do there"><Input maxLength={150} value={other.title} onChange={(e) => setOther({ ...other, title: e.target.value })} placeholder="Engineering Manager" /></Field>
            <Field label="What you share, if anything" className="@sentence:col-span-2"><Input value={other.note} onChange={(e) => setOther({ ...other, note: e.target.value })} placeholder="We went to the same college" /></Field>
          </div>
          <Button type="submit" variant="secondary" disabled={busy} aria-label="Write it for me, to the person you found">Write it for me</Button>
        </form>
      </details>
    </div>
  );
}

/** `did`: when they said what they did first. */
function Row({ id, n, company, person, small, did, busy, writing, onAsk }: { id?: string; n: string; company: string; person: Found; small: boolean; did?: string; busy: boolean; writing: boolean; onAsk: (label: string, input: object) => Promise<void> }) {
  const { name, title, role, why, source, profile, new_there: fresh, message } = person;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useDraft(`mention-${n}-${name}`);
  const [problem, setProblem] = useState<string | null>(null);
  const write = (paid_week = message?.paid_week === true) => { setOpen(false); return onAsk(`write to ${name}`, { name, title, note, paid_week }); };
  const mark = async (sent: boolean) => {
    const left = await patch(n, { person: name, sent });
    setProblem(left && typeof left === "object" && "error" in left ? left.error : left === "waiting" ? "Callback is not running, so this is not saved. Try again when it runs." : null);
    if (!left) router.refresh();
  };
  const there = profile ?? search(`${name} ${company}`);
  const [copied, setCopied] = useState(false);
  /** One press for both: the words are on their clipboard when LinkedIn opens. */
  const take = async (text: string) => {
    const wrong = await copyText(text);
    setProblem(wrong);
    if (wrong) return;
    setCopied(true);
    window.open(there, "_blank", "noopener");
  };
  const words = message && (
    <div className="mt-4 space-y-5">
      {message.note && (
        <div>
          <h4 className="text-sm font-medium">{message.sent ? "What went with your invitation" : "Send this with your invitation to connect"}</h4>
          <p className="mt-1 break-words">{message.note}</p>
          {!message.sent && <Button size="sm" variant="secondary" className="mt-3" onClick={() => take(message.note!)}><span aria-live="polite">{copied ? "Copied. Paste it on LinkedIn" : "Copy it and open LinkedIn"}</span></Button>}
        </div>
      )}
      <div><h4 className="text-sm font-medium">Send this once they accept</h4><p className="mt-1 whitespace-pre-line break-words">{message.body}</p><Copy text={message.body} what={`the message to ${name}`} /></div>
      <Doubts claims={message.doubts} />
    </div>
  );
  return (
    <li id={id} className="scroll-mt-6">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 text-sm">
        <span className="min-w-0 flex-1 basis-40">
          <span className="font-medium">{name}</span>
          <span className="block">{[title, ROLES[role ?? ""]].filter(Boolean).join(". ")}</span>
          {why && <span className="mt-1 block text-pretty text-quiet">{why}{/* for them alone: said to that leader it would sound like advice */}{fresh && " New leaders sometimes change their team, so a note may reach them at a good time."}</span>}
        </span>
        {writing ? <Button size="sm" variant="secondary" aria-disabled>Writing</Button> : !message && <Button size="sm" variant="secondary" disabled={busy} aria-label={`Write it for me, to ${name}`} onClick={() => write()}>Write it for me</Button>}
      </div>
      <div className="flex flex-wrap gap-x-6 text-sm">
        {profile ? <PersonLink person={{ name, link: profile }} className="" /> : <a href={there} target="_blank" rel="noreferrer" aria-label={`Find ${name} on LinkedIn`} className="link-alone">Find on LinkedIn</a>}
        {source && source !== profile && !source.includes("linkedin.com/in/") && <a href={source} target="_blank" rel="noreferrer" aria-label={`Where I found ${name}`} className="link-alone">Where I found them</a>}
      </div>
      {message && !writing && (message.sent ? (
        <details className="mt-2 text-sm"><summary className="text-quiet">{message.note ? `You invited them ${onDay(message.sent)}. When they accept, your message is here` : `You wrote to them ${onDay(message.sent)}`}</summary>{words}<p className="mt-4 text-quiet">When they answer, <a href="#wrote" className="link">paste it here</a> and I write your reply.</p><Button size="sm" variant="ghost" className="-ml-3 mt-3" onClick={() => mark(false)}>I did not send it</Button></details>
      ) : (
        <>
          {words}
          {open && (
            <form className="mt-4 space-y-3" onSubmit={sends(() => write())}>
              <Field label="Anything to mention"><Input autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="I use your product at work" /></Field>
              <div className="flex flex-wrap gap-2"><Button type="submit" variant="secondary" disabled={busy}>Rewrite</Button><Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button></div>
            </form>
          )}
          {message.did !== did && <p className="mt-4 text-sm text-quiet">{did ? "It does not say yet what you did first." : "It was written with what you did first, and you took that back."} <button type="button" disabled={busy} className="link" onClick={() => write()}>Rewrite it</button></p>}
          {!open && <div className="mt-4 flex flex-wrap items-center gap-2"><Button variant="secondary" onClick={() => mark(true)}>{message.note ? "I sent the invitation" : "I sent it"}</Button><Button variant="ghost" disabled={busy} onClick={() => setOpen(true)}>Change it</Button></div>}
          {!open && (message.paid_week || (small && role !== "peer")) && <div className="mt-2 flex flex-wrap items-center gap-x-3 text-sm text-quiet"><Button variant="ghost" size="sm" className="-ml-3" disabled={busy} onClick={() => write(!message.paid_week)}>{message.paid_week ? "Leave out the paid week" : "Offer a paid week"}</Button>Check your contract first if you have a job now.</div>}
        </>
      ))}
      {problem && <Note className="mt-3" kind="problem" title={problem} />}
    </li>
  );
}
