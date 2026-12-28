"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useOpener } from "@/lib/use-opener";
import { send } from "./use-session";

const DELETE = { ask: "Delete", sure: "Delete it for good?", press: "Delete", going: "Deleting", keep: "Keep it" };

/** Delete one thing, after asking once. `onDeleted` opens the list again, and one navigation both reads it afresh and moves there. */
export function DeleteButton({ url, body, words = DELETE, onDeleted, onProblem }: { url: string; body?: unknown; words?: typeof DELETE; onDeleted: (answer: unknown) => void; onProblem: (problem: string) => void }) {
  const [asked, setAsked] = useState<"no" | "sure" | "going">("no");
  const button = useOpener(asked !== "no");
  const remove = async () => {
    setAsked("going");
    const { data, error } = await send(url, body, "DELETE");
    if (!error) return onDeleted(data);
    setAsked("sure");
    onProblem(error);
  };
  return asked === "no"
    ? <Button ref={button} variant="ghost" onClick={() => setAsked("sure")}>{words.ask}</Button>
    : <span onKeyDown={(event) => { if (event.key === "Escape" && asked === "sure") { event.stopPropagation(); setAsked("no"); } }} className="flex flex-wrap items-center gap-2 text-sm"><span>{words.sure}</span><Button variant="secondary" autoFocus disabled={asked === "going"} onClick={remove}>{asked === "going" ? words.going : words.press}</Button><Button variant="ghost" disabled={asked === "going"} onClick={() => setAsked("no")}>{words.keep}</Button></span>;
}
