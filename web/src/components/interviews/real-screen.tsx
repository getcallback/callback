"use client";

import type { Real } from "@/lib/interviews/types";
import { SessionReading } from "./session-reading";
import { useSession } from "./use-session";

/** The debrief of a real interview, on its own page. */
export function RealScreen({ initial, roundName, thank }: { initial: Real; roundName: string | null; /** Their thank-you for it is still to be sent. */ thank: boolean }) {
  const { session, error, gone, act } = useSession(initial);
  return <SessionReading session={session} roundName={roundName} thank={thank} act={act} error={error} gone={gone} />;
}
