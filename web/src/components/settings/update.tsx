"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { AsWide } from "@/components/ui/press";
import { send } from "@/components/you/post";

/** What came of the last update that a button started (agent/update.mjs). `moved`: the address the app has since then, when it is another one. */
export type Came = { back: boolean; ok: boolean; to: string; said: string | null; moved: string | null };

/** Said for a day. */
export const CameOfIt = ({ came: { back, ok, to, said, moved } }: { came: Came }) => ok
  ? <Note kind="good" title={back ? `You are back on version ${to}.` : `Callback is now version ${to}.`} className="mb-4">{moved && `Another program uses the address I had, so I have a new one: ${moved.replace("http://", "")}. If you saved the old one, save this one instead.`}</Note>
  : <Note kind="problem" title={`${back ? "Going back" : "The update"} did not work. You still have version ${to}, and it works as before.`} className="mb-4"><span className="whitespace-pre-line break-words">{said}</span></Note>;

/** One press. The page it leads to is not of the app, because the app is away meanwhile, and it comes back here by itself. */
export function UpdateButton({ back = false, children }: { back?: boolean; children: string }) {
  const [asked, setAsked] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const start = async () => {
    setAsked(true);
    setProblem(null);
    const { data, error } = await send<{ page: string }>("/api/update", { back });
    if (data) return location.assign(`${data.page}?look=${document.documentElement.classList.contains("dark") ? "dark" : "light"}`);
    setAsked(false);
    setProblem(error);
  };
  return (
    <div className="space-y-3">
      <Button variant={back ? "secondary" : "primary"} disabled={asked} onClick={start}><AsWide most={children}>{asked ? "Starting" : children}</AsWide></Button>
      {problem && <p role="alert" className="text-sm font-medium text-problem">{problem}</p>}
    </div>
  );
}
