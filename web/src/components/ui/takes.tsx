"use client";

import { useEffect, useState } from "react";

const SAY: Record<number, string> = { 30: "half a minute", 60: "a minute", 240: "four minutes" };

/** How long a wait takes, and once it has taken four times that, that I am still there. */
export function Takes({ seconds }: { seconds: number }) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), seconds * 4_000);
    return () => clearTimeout(timer);
  }, [seconds]);
  return late ? "This is taking longer than usual. I am still working." : `This takes about ${SAY[seconds] ?? `${seconds} seconds`}.`;
}
