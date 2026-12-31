"use client";

import type { Real, Thanks } from "@/lib/interviews/types";
import { SessionReading } from "./session-reading";
import { useSession } from "./use-session";

/** The debrief of a real interview, on its own page. */
export function RealScreen({ initial, roundName, thanks }: { initial: Real; roundName: string | null; thanks: Thanks | null }) {
  const { session, error, gone, act } = useSession(initial);
  return <SessionReading session={session} roundName={roundName} thanks={thanks} act={act} error={error} gone={gone} />;
}
