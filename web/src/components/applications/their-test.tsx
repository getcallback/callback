"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "@/lib/use-router";
import { askAgent, useWorkItem } from "@/components/job-list/use-work";
import { Points } from "@/components/interviews/pane";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { sends } from "@/components/ui/press";
import { Takes } from "@/components/ui/takes";
import type { Application, Kit, Person } from "@/lib/agent/types";
import { LATE_TEST, TEST_REPLY } from "@/lib/applications.mjs";
import { aiRule, briefOf } from "@/lib/their-task.mjs";
import { useOpener } from "@/lib/use-opener";
import { Band, send, today } from "./band";
import { Send, SentToday } from "./message";
import { CheckTest } from "./test-check";
import { Copy } from "./words";

const hours = (minutes: number) => (minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`);

/** The quiet way out of a test. The application itself stays where it is. */
export function NoTest({ n }: { n: string }) {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const decline = async () => {
    const wrong = await send(`/api/applications/${n}/test`, "PATCH", { declined: true });
    setProblem(wrong);
    if (!wrong) router.refresh();
  };
  return <><Button variant="ghost" onClick={decline}>I will not do this test</Button>{problem && <Note kind="problem" title={problem} className="basis-full" />}</>;
}

/** Another last day for it, from a call or a message that says so. Without a time it is the whole day. */
function Longer({ n, day, onDone }: { n: string; day: string | null; onDone: () => void }) {
  const router = useRouter();
  const [[date, time], setUntil] = useState([day ?? "", ""]);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    const wrong = await send(`/api/applications/${n}/test`, "PATCH", { date, time: time || null });
    setSaving(false);
    setProblem(wrong);
    if (wrong) return;
    onDone();
    router.refresh();
  };
  return (
    <form onSubmit={sends(save)} className="space-y-4">
      <div className="flex max-w-field flex-wrap gap-3">
        <Field label="They want it by" className="min-w-0 flex-1 basis-40"><Input type="date" required autoFocus min={today()} value={date} onChange={(e) => setUntil([e.target.value, time])} /></Field>
        <Field label="Your time, if any" className="min-w-0 flex-1 basis-40"><Input type="time" value={time} onChange={(e) => setUntil([date, e.target.value])} /></Field>
      </div>
      {problem && <Note kind="problem" title={problem} />}
      <div className="flex flex-wrap items-center gap-2"><Button type="submit" variant="primary" disabled={!date || saving}>{saving ? "Saving" : "Save this day"}</Button><Button variant="ghost" onClick={onDone}>Go back</Button></div>
    </form>
  );
}

/** A test they have to do: when it is due, a plan for the hours that are left, and a check before it goes out. `main`: nothing else on the page is more pressing. `beside`: what else is on with them, above the long plan. */
export function TestPart({ application, kit, test, main, beside }: { application: Application; kit: Kit; test: NonNullable<Kit["test"]>; main: boolean; beside?: React.ReactNode }) {
  const { n, company } = application;
  const router = useRouter();
  const work = useWorkItem("test", n);
  const [problem, setProblem] = useState<string | null>(null);
  const busy = work?.status === "queued" || work?.status === "running";
  const wrong = problem ?? (work?.status === "failed" ? work.error : null);
  const plan = async () => setProblem(await askAgent("test", n, `${company}: plan the test`));
  const sent = async () => {
    const failed = await send(`/api/applications/${n}/test`, "POST");
    setProblem(failed);
    if (!failed) router.refresh();
  };
  const due = application.test?.due;
  const dated = Boolean(due) && !/no deadline/.test(due!);
  const [moving, setMoving] = useState(false);
  const longer = useOpener(moving);
  const brief = briefOf(kit);
  const missing = test.check?.requirements.some((one) => one.state === "missing") ?? false;
  const online = test.hand_in === "online"; // on a test site, so nothing is sent and there is nothing of theirs for me to read
  const check = !online && <CheckTest n={n} company={company} test={test} brief={brief} main={main && missing} plan={test.plan && <Plan plan={test.plan} />} />;
  // The next thing to do: plan it, have it checked, put in what is missing, then say it went.
  const next = missing ? "again" : test.check ? "send" : !test.plan ? "plan" : online ? "practise" : aiRule(brief)?.bans ? "send" : "check";
  const look = (what: typeof next) => (main && next === what ? "primary" : "secondary");
  const band = (
      <Band title={dated ? `The test from ${company} is ${application.test!.hours_left! < 0 ? "" : "due "}${due}.` : `${company} sent you a test.`} why={(application.test?.hours_left ?? 0) < 0 ? `${LATE_TEST} ${test.what}` : test.what}>
        {wrong && <Note kind="problem" title={wrong} />}
        {moving ? <Longer n={n} day={test.on} onDone={() => setMoving(false)} /> : <div className="flex flex-wrap items-center gap-2">
          {!test.plan && <Button variant={look("plan")} disabled={busy} onClick={plan}>{busy ? "Planning it" : "Plan it with me"}</Button>}
          {next === "check" && <a href="#check" className={buttonVariants({ variant: look("check") })}>Check my finished work</a>}
          {online && <Link href={`/interviews?application=${n}&round=test`} className={buttonVariants({ variant: look("practise") })}>Practise for it</Link>}
          <Button variant={look("send")} onClick={sent}>{online ? "I did it" : "I sent it"}</Button>
          <Button ref={longer} variant="ghost" onClick={() => setMoving(true)}>{dated ? "They gave me more time" : "Set the day"}</Button>
          <NoTest n={n} />
        </div>}
      </Band>
  );
  return (
    <div className="space-y-10">
      {beside ? <div className="space-y-6">{band}{beside}</div> : band}
      {test.check && check}
      {test.plan && !test.check && <Plan plan={test.plan} online={online} />}
      {check && !test.check && <div className="max-w-reading">{check}</div>}
    </div>
  );
}

/** My reply to the message with the test, when an offer stands beside it and has a reply of its own. `writing`: I am at it now. */
export function TestReply({ application, kit, people, writing }: { application: Application; kit: Kit; people: Person[]; writing: boolean }) {
  const reply = kit.messages?.find(({ at }) => at === application.test_reply);
  if (!reply && !writing && !application.sent.some(({ test, date }) => test && date === today())) return null;
  return (
    <div className="max-w-reading">
      <h3 className="mb-3 text-lg font-semibold">{TEST_REPLY}</h3>
      {reply ? <Send key={reply.at} application={application} replies={kit.replies} message={reply} people={people} main={false} name={TEST_REPLY} />
        : writing ? <p data-said data-wait className="at-work text-quiet">I am writing it now. <Takes seconds={30} /></p>
        : <SentToday application={application} test />}
    </div>
  );
}

/** What wins it, the hours it takes, and what to ask, explain and leave out. */
function Plan({ plan, online = false }: { plan: NonNullable<NonNullable<Kit["test"]>["plan"]>; online?: boolean }) {
  return (
    <div className="max-w-reading space-y-10">
      {plan.ask_first.length > 0 && <div><Points title="Ask them before you start" items={plan.ask_first} /><Copy text={plan.ask_first.join("\n")} what="the questions" /></div>}
      <section><h3 className="text-lg font-semibold">What wins it</h3><p className="mt-3">{plan.win}</p></section>
      <section>
        <h3 className="text-lg font-semibold">Your plan</h3>
        <ol role="list" className="rows">{plan.steps.map((step) => <li key={step.do} className="flex items-baseline justify-between gap-6"><span>{step.do}</span><span className="shrink-0 text-sm tabular-nums text-quiet">{hours(step.minutes)}</span></li>)}</ol>
        <p className="mt-1 max-w-none text-right text-sm text-quiet">{hours(plan.steps.reduce((sum, step) => sum + step.minutes, 0))} in all</p>
      </section>
      {plan.explain.length > 0 && <Points title={online ? "What they may ask you about it later" : "Explain in your notes"} items={plan.explain} />}
      {plan.leave_out.length > 0 && <Points title="Do not spend time on" items={plan.leave_out} />}
    </div>
  );
}
