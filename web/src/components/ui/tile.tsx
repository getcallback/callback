"use client";

import { createContext, useContext } from "react";
import { cn } from "@/lib/cn";
import { logoKey } from "@/lib/logo-key.mjs";

const Logos = createContext<Record<string, string>>({});
/** The logos saved on this computer: the file for each company's key. */
export const LogoProvider = Logos.Provider;

/** A company's logo, or its initial when I do not have one, so the eye can find it again in a long list. */
export function Tile({ name, className }: { name: string; className?: string }) {
  const logos = useContext(Logos);
  const key = logoKey(name);
  const file = Object.hasOwn(logos, key) ? logos[key] : null;
  const frame = cn("grid size-10 shrink-0 select-none place-items-center overflow-hidden rounded-lg text-sm font-semibold", className);
  if (!file) return <span aria-hidden className={cn(frame, "bg-fill text-quiet shadow-[inset_0_0_0_1px_var(--line)]")}>{name.match(/[\p{L}\p{N}]/u)?.[0]?.toUpperCase() ?? "?"}</span>;
  return (
    <span aria-hidden className={cn(frame, "relative bg-white after:absolute after:inset-0 after:rounded-[inherit] after:shadow-[inset_0_0_0_1px_rgb(18_40_32/0.1)]")}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a small local file, already the right size */}
      <img src={`/api/logo/${encodeURIComponent(file)}`} alt="" loading="lazy" decoding="async" className="size-full object-contain" />
    </span>
  );
}
