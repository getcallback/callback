"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { AsWide } from "@/components/ui/press";
import { send } from "@/components/you/post";
import { useRouter } from "@/lib/use-router";

/** What came of the last update that a button started (agent/update.mjs). `moved`: the address the app has since then, when it is another one. */
export type Came = { back: boolean; ok: boolean; to: string; said: string | null; moved: string | null };

/** Said for a day. */
export const CameOfIt = ({ came: { back, ok, to, said, moved } }: { came: Came }) => ok
  ? <Note kind="good" title={back ? `You are back on version ${to}.` : `Callback is now version ${to}.`} className="mb-4">{moved && `My address is now ${moved.replace("http://", "")}. If you saved the old one, save this one.`}</Note>
  : <Note kind="problem" title={`${back ? "Going back" : "The update"} did not work. You still have version ${to}.`} className="mb-4"><span className="whitespace-pre-line break-words">{said?.split(/(https:\S+)/).map((part, at) => at % 2 ? <a key={at} href={part} target="_blank" rel="noreferrer" className="link">GitHub</a> : part)}</span></Note>;

/** By itself I ask once a day. */
export function LookForOne() {
  const router = useRouter();
  const [asked, setAsked] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const look = async () => {
    setAsked(true);
    const { data, error } = await send<{ newer: string | null }>("/api/update", { look: true });
    setAsked(false);
    setSaid(data ? "This is the newest version." : error);
    if (data?.newer) router.refresh();
  };
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="secondary" disabled={asked} onClick={look}><AsWide most="Look for a new version">{asked ? "Looking" : "Look for a new version"}</AsWide></Button>
      <p role="status" className="text-sm text-quiet">{said}</p>
    </div>
  );
}

/** One press. The page it leads to is not of the app, because the app is away meanwhile, and it comes back here by itself. */
export function UpdateButton({ back = false, small = false, children }: { back?: boolean; /** Beside something that matters more. */ small?: boolean; children: string }) {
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
      <Button size={small ? "sm" : undefined} variant={back || small ? "secondary" : "primary"} disabled={asked} onClick={start}><AsWide most={children}>{asked ? "Starting" : children}</AsWide></Button>
      {problem && <p role="alert" className="text-sm font-medium text-problem">{problem}</p>}
    </div>
  );
}
