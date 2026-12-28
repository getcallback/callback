"use client";

import { useState } from "react";
import { useRouter } from "@/lib/use-router";
import { refresh } from "@/components/job-list/use-work";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { send } from "@/components/you/post";
import { chosen } from "@/lib/applications.mjs";

/** The search rests once they have signed. This starts it again, or lets it rest. */
export function Looking({ n, company, keeps, looking = false, said = false }: { n: string; company: string; /** They stay where they work. */ keeps?: boolean; looking?: boolean; /** The one thing on top says it already. */ said?: boolean }) {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const change = async () => {
    setSaving(true);
    const { data, error } = await send<{ asks: boolean }>(`/api/applications/${n}/settle`, { looking: !looking }, "PATCH");
    setSaving(false);
    setProblem(error ?? null);
    if (!data) return;
    void refresh();
    if (data.asks) router.push("/");
    router.refresh();
  };
  const says = looking ? "I am still looking for jobs for you." : !said && `${chosen({ company, keeps })}, so I have stopped looking. Everything I have is kept.`;
  return (
    <div className="max-w-reading space-y-4">
      {says && <p className="text-pretty text-sm text-quiet">{says}</p>}
      {problem && <Note kind="problem" title={problem} />}
      <Button variant="secondary" size="sm" disabled={saving} onClick={change}>{looking ? "Stop looking" : "Look for jobs again"}</Button>
    </div>
  );
}
