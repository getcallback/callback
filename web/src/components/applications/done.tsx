"use client";

import { useState } from "react";
import { useRouter } from "@/lib/use-router";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { useCommand } from "@/lib/use-command";
import { useOnce } from "@/lib/use-once";
import { send } from "./band";

/** What just happened, with a way back. */
export function Done({ title, path, method = "DELETE", body, children }: { title: string; path: string; method?: string; body?: object; children?: React.ReactNode }) {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const once = useOnce(); // the key does not wait for the button
  const undo = () => once(async () => {
    const wrong = await send(path, method, body);
    setProblem(wrong);
    if (!wrong) router.refresh();
  });
  const keys = useCommand({ id: "undo", title: "Undo", key: "mod+z", run: undo });
  return <Note kind={problem ? "problem" : "good"} title={problem ?? title} action={<Button size="sm" variant="secondary" aria-keyshortcuts={keys} onClick={undo}>Undo</Button>}>{children}</Note>;
}
