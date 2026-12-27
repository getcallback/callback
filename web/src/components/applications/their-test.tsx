"use client";

import { useState } from "react";
import { useRouter } from "@/lib/use-router";
import { askAgent, useWorkItem } from "@/components/job-list/use-work";
import { Points } from "@/components/interviews/pane";
import { Button, buttonVariants } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import type { Application, Kit } from "@/lib/agent/types";
import { aiRule, briefOf } from "@/lib/their-task.mjs";
import { Band, send } from "./band";
import { CheckTest } from "./test-check";
import { Copy } from "./words";

const hours = (minutes: number) => (minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`);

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
  const brief = briefOf(kit);
  const missing = test.check?.requirements.some((one) => one.state === "missing") ?? false;
  const check = <CheckTest n={n} company={company} test={test} brief={brief} main={main && missing} plan={test.plan && <Plan plan={test.plan} />} />;
  // The next thing to do: plan it, have it checked, put in what is missing, then say it went.
  const next = missing ? "again" : test.check ? "send" : !test.plan ? "plan" : aiRule(brief)?.bans ? "send" : "check";
  const look = (what: typeof next) => (main && next === what ? "primary" : "secondary");
  const band = (
      <Band title={due && !/no deadline/.test(due) ? `The test from ${company} is ${application.test!.hours_left! < 0 ? "" : "due "}${due}.` : `${company} sent you a test.`} why={test.what}>
        {wrong && <Note kind="problem" title={wrong} />}
        <div className="flex flex-wrap items-center gap-2">
          {!test.plan && <Button variant={look("plan")} disabled={busy} onClick={plan}>{busy ? "Planning it" : "Plan it with me"}</Button>}
          {next === "check" && <a href="#check" className={buttonVariants({ variant: look("check") })}>Check my finished work</a>}
          <Button variant={look("send")} onClick={sent}>I sent it in</Button>
        </div>
      </Band>
  );
  return (
    <div className="space-y-10">
      {beside ? <div className="space-y-6">{band}{beside}</div> : band}
      {test.check && check}
      {test.plan && !test.check && <Plan plan={test.plan} />}
      {!test.check && <div className="max-w-reading">{check}</div>}
    </div>
  );
}

/** What wins it, the hours it takes, and what to ask, explain and leave out. */
function Plan({ plan }: { plan: NonNullable<NonNullable<Kit["test"]>["plan"]> }) {
  return (
    <div className="max-w-reading space-y-10">
      <section><h3 className="text-lg font-semibold">What wins it</h3><p className="mt-3">{plan.win}</p></section>
      {plan.ask_first.length > 0 && <div><Points title="Ask them before you start" items={plan.ask_first} /><Copy text={plan.ask_first.join("\n")} what="the questions" /></div>}
      <section>
        <h3 className="text-lg font-semibold">Your plan</h3>
        <ol className="rows">{plan.steps.map((step) => <li key={step.do} className="flex items-baseline justify-between gap-6"><span>{step.do}</span><span className="shrink-0 text-sm tabular-nums text-quiet">{hours(step.minutes)}</span></li>)}</ol>
        <p className="mt-1 text-right text-sm text-quiet">{hours(plan.steps.reduce((sum, step) => sum + step.minutes, 0))} in all</p>
      </section>
      {plan.explain.length > 0 && <Points title="Explain in your notes" items={plan.explain} />}
      {plan.leave_out.length > 0 && <Points title="Do not spend time on" items={plan.leave_out} />}
    </div>
  );
}
