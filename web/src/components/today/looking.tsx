"use client";

import { useState } from "react";
import { useRouter } from "@/lib/use-router";
import { refresh } from "@/components/job-list/use-work";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { send } from "@/components/you/post";
import { chosen } from "@/lib/applications.mjs";

/** The search rests once they have signed. This starts it again, or lets it rest. */
export function Looking({ n, company, keeps, looking = false }: { n: string; company: string; /** They stay where they work. */ keeps?: boolean; looking?: boolean }) {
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
  return (
    <div className="max-w-reading">
      <p className="text-pretty text-sm text-quiet">{looking ? "I am still looking for jobs for you." : `${chosen({ company, keeps })}, so I have stopped looking. Everything I have is kept.`}</p>
      {problem && <Note className="mt-3" kind="problem" title={problem} />}
      <Button variant="secondary" size="sm" className="mt-4" disabled={saving} onClick={change}>{looking ? "Stop looking" : "Look for jobs again"}</Button>
    </div>
  );
}
