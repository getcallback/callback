"use client";

import { useRef } from "react";
import Link from "next/link";
import { AlertTriangle, Check, FileText, UserRound } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Tile } from "@/components/ui/tile";
import { cn } from "@/lib/cn";
import { useCommand } from "@/lib/use-command";

/** The one green button of Today. */
export function MainLink({ href, children }: { href: string; children: string }) {
  const link = useRef<HTMLAnchorElement>(null);
  const keys = useCommand({ id: "open", title: children, main: true, run: () => link.current?.click() });
  return <Link ref={link} href={href} aria-keyshortcuts={keys} className={buttonVariants({ className: "mt-6" })}>{children}</Link>;
}

const SIGNS = { person: { icon: UserRound, tone: "text-quiet" }, messages: { icon: FileText, tone: "text-quiet" }, done: { icon: Check, tone: "text-good" }, stopped: { icon: AlertTriangle, tone: "text-problem" } } as const;

export type Row = { key: string; title: string; href: string; button: string | null; /** The company it is about. Without one a sign stands there. */ tile?: string; sign?: keyof typeof SIGNS; about?: string; closing?: string | null; day?: string | null };

/** What waits, the facts under it in grey, and what to do about it at the right. */
export function Rows({ rows }: { rows: Row[] }) {
  // Two jobs at one company stand together, under its name.
  const shown = [...Map.groupBy(rows, ({ tile, key }) => tile ?? key).values()].flatMap((those) => those.map((row, at) => ({ ...row, again: at > 0 })));
  return (
    <ul role="list" className="-mx-3">
      {shown.map(({ key, title, href, button, tile, sign, about, closing, again }) => {
        const { icon: Icon, tone } = SIGNS[sign ?? "done"];
        return (
          <li key={key}>
            <Link href={href} className="row flex flex-wrap items-center gap-x-3 gap-y-2">
              {again ? <span className="w-10" /> : tile ? <Tile name={tile} /> : <span className="grid size-10 shrink-0 place-items-center"><Icon aria-hidden className={cn("size-5", tone)} /></span>}
              <span className="min-w-0 flex-1 text-xs text-quiet">
                <span className={again ? "sr-only" : cn("block text-sm font-medium text-ink", tile ? "truncate" : "text-pretty")}>{title}{again && ", "}</span>
                {(about || closing) && <span className={cn("block", again ? "text-pretty" : "line-clamp-2")}>{closing && <span className="font-medium text-careful">{closing}. </span>}{about}</span>}
              </span>
              {button && <span className="flex min-w-0 gap-3 @max-sentence:w-full"><span className="w-10 shrink-0 @sentence:hidden" /><span className="flex min-w-0"><span className={buttonVariants({ size: "sm", variant: "secondary" })}>{button}</span></span></span>}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
