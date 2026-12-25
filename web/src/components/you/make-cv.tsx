"use client";

import { useState } from "react";
import { useRouter } from "@/lib/use-router";
import { Button } from "@/components/ui/button";
import { Said } from "@/components/ui/note";
import { send } from "./post";

export function MakeCv() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const make = async () => {
    setBusy(true);
    const { error } = await send("/api/you/cv", {});
    setProblem(error ?? null);
    if (error) setBusy(false);
    else router.push("/you/cv");
  };
  return (
    <div className="max-w-field">
      <p className="text-sm text-quiet">I write every CV for a job from one page you have approved, and you do not have that page yet. I can lay it out from your CV, and you check it.</p>
      <Button variant="secondary" className="mt-4" onClick={make} disabled={busy}>{busy ? "Laying it out" : "Lay out my CV"}</Button>
      {problem && <p role="alert" className="mt-2 text-sm font-medium text-problem"><Said>{problem}</Said></p>}
    </div>
  );
}
