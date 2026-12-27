"use client";

import { useRef, useState } from "react";
import { useRouter } from "@/lib/use-router";
import { askAgent, useWorkItem } from "@/components/job-list/use-work";
import { Coded } from "@/components/interviews/feedback";
import { startPractice } from "@/components/interviews/start";
import { Button } from "@/components/ui/button";
import { Field, Textarea } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { sends } from "@/components/ui/press";
import type { Kit, TestCheck } from "@/lib/agent/types";
import { unnamed } from "@/lib/applications.mjs";
import { aiRule } from "@/lib/their-task.mjs";
import { useDraft } from "@/lib/use-draft";
import { useMac, useWindows } from "@/lib/use-mac";
import { focusHere } from "@/lib/use-opener";
import { LookUp, type Part } from "./look-up";
import { openGiven } from "./paste-reply";
import { Copy } from "./words";

const ANSWERS = [["allowed", "Yes, they allow it"], ["banned", "No, they do not"], ["unsaid", "They do not say"]] as const;
const ASK_THEM = "May I use an AI tool to check my finished work against your task before I send it?";
const counted = (n: number, one: string, many: string) => (n === 1 ? `One ${one}` : `${n} ${many}`);

/** Their finished work, held against the task before it goes out. Whether the company lets AI near it comes first: where it does not, I open nothing. `brief`: their task, as far as I have it. `main`: checking it again is what comes next. `plan`: the plan they worked from, to look up once it is checked. */
export function CheckTest({ n, company, test, brief: known, main, plan }: { n: string; company: string; test: NonNullable<Kit["test"]>; brief: string; main: boolean; plan: React.ReactNode }) {
  const work = useWorkItem("check", n);
  const [picked, pick] = useDraft(`ai-${n}`, undefined, test.ai ?? "");
  const [brief, setBrief] = useDraft(`task-${n}`, work?.status, known);
  const [given, setGiven] = useDraft(`work-${n}`, work?.status, test.check?.where ?? "");
  /** What they asked to see, the form or the last check. Null: whichever says more. */
  const [form, setForm] = useState<boolean | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const [mac, windows] = [useMac(), useWindows()];
  const rule = aiRule(brief);
  // Their own words are a no until the person says otherwise.
  const ai = rule?.bans && picked !== "allowed" ? "banned" : picked || (rule ? "allowed" : "");
  const busy = work?.status === "queued" || work?.status === "running";
  const wrong = problem ?? (work?.status === "failed" ? work.error : null);
  const open = async (chosen?: File) => {
    const found = chosen && (await openGiven({ file: chosen }));
    if (!found) return;
    setProblem("error" in found ? found.error : null);
    if ("text" in found) setBrief(found.text);
  };
  const check = async () => {
    if (!given.trim()) return setProblem("Give me your work first: a folder, a public address or the text.");
    const failed = await askAgent("check", n, `${company}: check the test`, { ai, brief, given });
    setProblem(failed);
    setForm(null);
  };
  if (test.check && !busy && !(form ?? Boolean(wrong))) return <Found n={n} check={test.check} main={main} back={form === false} plan={plan} onAgain={() => setForm(true)} />;
  return (
    <section id="check">
      <h3 ref={form ? focusHere : undefined} tabIndex={-1} className="text-lg font-semibold focus-visible:outline-none!">Check it before you send it</h3>
      <p className="mt-3 max-w-sentence text-quiet">I compare your finished work with their task and tell you what is missing. I read your files and never run them.</p>
      <form onSubmit={sends(check)} className="mt-6 max-w-reading space-y-6">
        <fieldset disabled={busy}>
          <legend className="text-sm font-medium">{unnamed(`Does ${company} let you use AI on it?`)}</legend>
          {rule && <p className="mt-1 text-sm text-quiet">Their task says: “{rule.quote}”</p>}
          <div className="mt-1 flex flex-wrap gap-x-6">
            {ANSWERS.map(([value, name]) => <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3"><input type="radio" name={`ai-${n}`} checked={ai === value} onChange={() => pick(value)} />{name}</label>)}
          </div>
        </fieldset>
        {ai === "banned" && <Note title="Then I do not open your work.">My check would be the help that they do not allow. Read their task once more, line by line, with your work beside it.{rule?.bans && " If they have told you since that it is fine, or that line is about something else, pick the first answer."}</Note>}
        {ai === "unsaid" && <div><p>Then you decide. When you are not sure, ask them first:</p><p className="mt-3 border-l-2 border-line pl-4">{ASK_THEM}</p><Copy text={ASK_THEM} /></div>}
        {(ai === "allowed" || ai === "unsaid") && (
          <>
            <Field label="Their task" hint="All of it, word for word, so that I miss nothing."><Textarea required value={brief} readOnly={busy} onChange={(e) => setBrief(e.target.value)} className="field-sizing-content max-h-64 min-h-24 read-only:bg-fill" /></Field>
            <Field label="Your work" hint={`The folder on this computer, a public address, or the text itself.${mac ? " In Finder, pick the folder and press Option, Command and C to copy where it is." : windows ? " In File Explorer, hold Shift, right-click the folder and choose Copy as path." : ""}`}><Textarea value={given} readOnly={busy} onChange={(e) => { setGiven(e.target.value); setProblem(null); }} className="field-sizing-content max-h-64 min-h-11 read-only:bg-fill" /></Field>
            <p className="text-sm text-quiet">It is saved on this computer. I send it to Claude to read it, and to nobody else.</p>
            {wrong && <Note kind="problem" title={wrong} />}
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" variant="secondary" disabled={busy}>{busy ? work?.step ?? "Starting" : "Check my work"}</Button>
              <Button variant="ghost" disabled={busy} onClick={() => file.current?.click()}>Their task is in a file</Button>
              {test.check && !busy && <Button variant="ghost" onClick={() => { setProblem(null); setForm(false); }}>Keep the last check</Button>}
              <input ref={file} type="file" aria-label="The task they sent" accept=".pdf,.docx,.eml,.txt,.md" className="hidden" onChange={(e) => { void open(e.target.files?.[0]); e.target.value = ""; }} />
            </div>
          </>
        )}
      </form>
    </section>
  );
}

const STATE = { missing: ["Missing", "text-careful"], "cannot tell": ["I cannot tell", "text-quiet"], met: ["There", "text-good"] } as const;

function Requirements({ list }: { list: TestCheck["requirements"] }) {
  return (
    <ul className="rows">
      {list.map(({ quote, what, state, why }) => (
        <li key={quote + what}>
          <div className="flex items-baseline justify-between gap-6"><span className="font-medium"><Coded text={what} /></span><span className={`shrink-0 text-sm font-medium ${STATE[state][1]}`}>{STATE[state][0]}</span></div>
          <p className="max-w-sentence text-sm"><Coded text={why} /></p>
          <p className="max-w-sentence text-sm text-quiet">They wrote: “{quote}”</p>
        </li>
      ))}
    </ul>
  );
}

/** `back`: they closed the form to see it again, so the keyboard goes on from here. */
function Found({ n, check, main, back, plan, onAgain }: { n: string; check: TestCheck; main: boolean; back: boolean; plan: React.ReactNode; onAgain: () => void }) {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const of = (state: keyof typeof STATE) => check.requirements.filter((one) => one.state === state);
  const [missing, unsure, met] = [of("missing"), of("cannot tell"), of("met")];
  const practise = async () => {
    setStarting(true);
    setProblem(await startPractice(router, { round: "projects", n }));
    setStarting(false);
  };
  const listed = (list: TestCheck["requirements"]) => <div className="max-w-reading"><Requirements list={list} /></div>;
  const rest: (Part | false)[] = [
    unsure.length > 0 && { id: "unsure", name: "Check these yourself", state: counted(unsure.length, "thing I cannot tell", "things I cannot tell"), body: listed(unsure) },
    met.length > 0 && { id: "met", name: `What is there (${met.length})`, body: listed(met) },
    { id: "they-ask", name: "What they may ask about your test", body: (
      <div className="max-w-reading">
        <ol className="rows">{check.questions.map(({ question, why }) => <li key={question}><p className="font-medium"><Coded text={question} /></p><p className="max-w-sentence text-sm text-quiet"><Coded text={why} /></p></li>)}</ol>
        {problem && <Note className="mt-3" kind="problem" title={problem} />}
        <div className="mt-4"><Button variant="secondary" disabled={starting} onClick={practise}>{starting ? "Starting" : "Practise answering them"}</Button></div>
      </div>
    ) },
    Boolean(plan) && { id: "plan", name: "Your plan", body: plan },
    check.left.length > 0 && { id: "unread", name: `What I did not read (${check.left.length})`, body: <ul className="rows max-w-reading">{check.left.map(({ name, why }) => <li key={name} className="text-sm"><span className="break-all font-medium">{name}</span><span className="block text-quiet">{why}</span></li>)}</ul> },
    check.skipped.length > 0 && { id: "skipped", name: `Lines of their task that I did not check (${check.skipped.length})`, body: <ul className="rows max-w-reading">{check.skipped.map((line) => <li key={line} className="text-sm">“{line}”</li>)}</ul> },
  ];
  return (
    <section id="check">
      <h3 ref={back ? focusHere : undefined} tabIndex={-1} className="text-lg font-semibold focus-visible:outline-none!">{missing.length ? `${counted(missing.length, "thing they asked for is", "things they asked for are")} missing.` : "I found nothing missing."}</h3>
      <p className="mt-3 max-w-sentence text-quiet">I read {check.read === 1 ? "one file" : `${check.read} files`} and ran nothing. Claude can be wrong about your work, so look before you change it.</p>
      {missing.length > 0 && <div className="max-w-reading"><Requirements list={missing} /></div>}
      <div className="mt-4"><Button variant={main ? "primary" : "secondary"} onClick={onAgain}>Check it again</Button></div>
      <div className="mt-10">{rest.map((part) => part && <LookUp key={part.id} part={part} />)}</div>
    </section>
  );
}
