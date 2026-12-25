"use client";

import { useState } from "react";
import { useRouter } from "@/lib/use-router";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { send } from "./band";

/** What just happened, with a way back. */
export function Done({ title, path, method = "DELETE", body, children }: { title: string; path: string; method?: string; body?: object; children?: React.ReactNode }) {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const undo = async () => {
    const wrong = await send(path, method, body);
    setProblem(wrong);
    if (!wrong) router.refresh();
  };
  return <Note kind={problem ? "problem" : "good"} title={problem ?? title} action={<Button size="sm" variant="secondary" onClick={undo}>Undo</Button>}>{children}</Note>;
}
