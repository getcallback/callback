"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import type { Code, Ran } from "@/lib/interviews/types";
import { noStop, testsWords } from "@/lib/interviews/words.mjs";
import { say } from "@/lib/keep-focus";
import { useCommand } from "@/lib/use-command";
import { showHere } from "@/lib/use-opener";
import { FoldRow } from "./pane";
import { send } from "./use-session";

const Mono = ({ children }: { children: React.ReactNode }) => <code className="break-words">{children}</code>;

function Outcome({ test }: { test: Ran }) {
  if (test.skipped) return <>I did not run this one, because the ones before it took too much time or memory.</>;
  if (test.ok) return <>Gives <Mono>{test.got}</Mono>, as it should.</>;
  const should = test.should !== undefined && <>{test.mixed && " These are the same values, in another order."} It should give <Mono>{test.should}</Mono>.</>;
  if (test.stopped) return <><span className="font-semibold text-problem">Still running after {test.stopped} seconds</span>, so I stopped it.{should}</>;
  if (test.error) return <><span className="font-semibold text-problem">Stops{test.line ? ` on line ${test.line}` : ""}</span> with <Mono>{noStop(test.error)}</Mono>.{should}</>;
  return <><span className="font-semibold text-problem">Gives</span> <Mono>{test.got}</Mono>.{should}</>;
}

/** What went in, what came out, and what they printed on the way. */
const TestRows = ({ ran }: { ran: Ran[] }) => (
  <ul role="list" className="rows">
    {ran.map((test, i) => (
      <li key={i} className="text-sm">
        <p className="font-medium">{test.what}</p>
        <p className="whitespace-pre-wrap text-quiet"><Mono>{test.input}</Mono></p>
        <p><Outcome test={test} /></p>
        {test.printed?.trim() && <p className="whitespace-pre-wrap">Printed: <Mono>{test.printed.trim()}</Mono></p>}
      </li>
    ))}
  </ul>
);

/** The tests, the failed ones first. One of them is enough to start fixing, so the rest of a long list opens on a press. */
export function Tests({ ran }: { ran: Ran[] }) {
  const all = ran.toSorted((a, b) => Number(a.ok) - Number(b.ok));
  if (all.length < 3) return <TestRows ran={all} />;
  return <><TestRows ran={all.slice(0, 1)} /><FoldRow title={`The other ${all.length - 1} tests`}><TestRows ran={all.slice(1)} /></FoldRow></>;
}

export const RUNS_AS: Record<string, string> = { Python: "Python 3.14 with its standard library", JavaScript: "JavaScript with no packages", TypeScript: "TypeScript with no packages", SQL: "SQLite" };

/** Try the code on the examples from the screen before sending it. */
export function RunCode({ id, code, runs }: { id: string; code: Code; runs: string }) {
  const [last, setLast] = useState<{ ran: Ran[] | null; problem: string | null; of: string; n: number } | null>(null);
  const [running, setRunning] = useState(false);
  // What runs the code takes seconds to start, so it starts when they write some. After a run the next one is started where it runs.
  const asked = useRef(0);
  useEffect(() => {
    if (running || code.language !== runs || !code.text.trim() || Date.now() - asked.current < 60_000) return;
    asked.current = Date.now();
    void send(`/api/interviews/${id}`, { do: "ready", code });
  });
  const off = running || !code.text.trim();
  const keys = useCommand(code.language === runs && !off && { id: "run", title: "Run the examples", key: "shift+mod+enter", run: () => run() });
  if (code.language !== runs) return <p className="mt-3 text-sm text-quiet">I can run this problem in {runs}. In {code.language} I follow your code by hand.</p>;
  async function run() {
    setRunning(true);
    say("Running");
    const { data, error } = await send<{ ran: Ran[] }>(`/api/interviews/${id}`, { do: "run", code });
    setLast((before) => ({ ran: data?.ran ?? null, problem: error, of: code.text, n: (before?.n ?? 0) + 1 }));
    setRunning(false);
    say(error ?? (data ? testsWords(data.ran) : ""));
  }
  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button variant="secondary" disabled={off} aria-keyshortcuts={keys} onClick={run}>{running ? "Running" : "Run the examples"}</Button>
        <p className="text-xs text-quiet">Runs on this computer, as {RUNS_AS[runs]}.</p>
      </div>
      {/* What came out last time stays until the new run ends, or all that is under it would go up and come down again. */}
      <div key={last?.n} className={cn(running && "opacity-55")}>
        {last && (last.problem
          ? <p ref={showHere} className="mt-3 text-sm font-medium text-problem">{last.problem}</p>
          : last.ran && <div ref={showHere} className="mt-4"><p className="text-sm font-semibold">{testsWords(last.ran)}{last.of !== code.text && <span className="font-normal text-quiet"> You have changed the code since.</span>}</p><Tests ran={last.ran} /></div>)}
      </div>
    </div>
  );
}
