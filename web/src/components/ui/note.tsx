import { Children } from "react";
import Link from "next/link";
import { AlertTriangle, Check, Info } from "lucide-react";
import { cn } from "@/lib/cn";

const KINDS = {
  problem: { icon: AlertTriangle, tone: "text-problem", ground: "bg-problem/8" },
  good: { icon: Check, tone: "text-good", ground: "bg-wash" },
  plain: { icon: Info, tone: "text-quiet", ground: "bg-fill" },
} as const;

/** A sentence of mine about what went wrong. The words that send them to Settings are the way there. */
export function Said({ children: text }: { children: string }) {
  const [, before, way, after] = text.match(/^(.*Claude is signed out\. (?=Sign in)|.*\. (?=The Settings page))(Sign in|The Settings page)(.*)$/s) ?? [];
  return way ? <>{before}<Link href={before.includes("Claude") ? "/settings#claude" : "/settings#update"} className="link">{way}</Link>{after}</> : text;
}

/** Something the user has to know: what happened, then what to do about it. `inText`: part of what they read, or what the keyboard goes to, so it is not said on its own as well. */
export function Note({ kind = "plain", title, children, action, inText, className }: {
  kind?: keyof typeof KINDS; inText?: boolean; title: string; children?: React.ReactNode; action?: React.ReactNode; className?: string;
}) {
  const { icon: Icon, tone, ground } = KINDS[kind];
  return (
    <div role={kind === "problem" && !inText ? "alert" : undefined} data-said={(kind !== "problem" && !inText) || undefined} className={cn("flex items-start gap-3 rounded-2xl px-4 py-3 text-sm", ground, className)}>
      <Icon aria-hidden className={cn("h-lh w-5 shrink-0", tone)} />
      <div className="flex min-w-0 flex-1 flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 basis-40">
          <p className="font-semibold"><Said>{title}</Said></p>
          {children && <div className="text-pretty text-quiet">{Children.map(children, (part) => (typeof part === "string" ? <Said>{part}</Said> : part))}</div>}
        </div>
        {action}
      </div>
    </div>
  );
}

/** `client`: true, or "maybe" when it has not been confirmed. */
export const ClientNote = ({ client }: { client: true | "maybe" }) => client === "maybe"
  ? <Note title="This may be a client of your employer.">Someone there could know people you work with. Check before you contact anyone.</Note>
  : <Note kind="problem" title="A client of your employer. Be careful.">Someone there may know your team, so applying or writing to them could reach your employer.</Note>;

/** A screen or list with nothing in it: what belongs here and how to fill it. */
export function Empty({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="my-10 max-w-sentence">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children && <p className="mt-1 text-quiet">{children}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}
