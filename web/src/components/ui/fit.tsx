import { AlertTriangle, BadgeCheck, CircleSlash, HelpCircle } from "lucide-react";
import { cn } from "@/lib/cn";

/** The fit score. The words carry the meaning, so the number never stands alone for long. */
export function Fit({ score, words, className }: { score: number | null; words?: string | null; className?: string }) {
  if (score === null) return <span className={cn("text-xs", className)}>Not read yet</span>;
  return (
    <span className={cn("inline-flex items-baseline gap-2", className)}>
      <span className="font-semibold tabular-nums">{score.toFixed(1)}<span className="sr-only"> out of 5</span></span>
      {words && <span className="text-sm">{words}</span>}
    </span>
  );
}

const TRUST = {
  verified: { label: "Verified", means: "I opened its page, it looks like the employer’s own, and I found no warning signs", icon: BadgeCheck, tone: "text-good" },
  check: { label: "Check first", means: "Something about it needs a look before you spend time on it", icon: HelpCircle, tone: "text-careful" },
  fake: { label: "Likely fake", means: "It shows signs real employers do not", icon: AlertTriangle, tone: "text-problem" },
  closed: { label: "Closed", means: "It was no longer open when I last looked", icon: CircleSlash, tone: "text-quiet" },
} as const;

export type TrustVerdict = keyof typeof TRUST;

/** What I found when I checked a job. In a long list the good news stays quiet: `calm` shows only its tick. */
export function Trust({ verdict, calm = false, className }: { verdict: TrustVerdict; calm?: boolean; className?: string }) {
  const { label, means, icon: Icon, tone } = TRUST[verdict];
  const quiet = calm && verdict === "verified";
  return (
    <span title={means} className={cn("inline-flex items-center gap-1 text-xs font-medium", quiet ? "text-quiet" : tone, className)}>
      <Icon aria-hidden className="size-4" />
      <span className={quiet ? "sr-only" : undefined}>{label}</span>
    </span>
  );
}
