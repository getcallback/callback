"use client";

import { useEffect } from "react";
import { landed, useRouter } from "@/lib/use-router";
import { useGone } from "@/components/job-list/use-work";
import { useAccountSays, useUpdateSays } from "@/components/shell/account-status";
import { useWorkSays } from "@/components/shell/work-status";
import { accentOn } from "@/lib/accent.mjs";
import { say } from "@/lib/keep-focus";
import { native, tell } from "@/lib/native";
import { STOPPED } from "@/lib/stopped";
import { THEME_STORAGE_KEY } from "@/lib/theme.mjs";
import { runCommand, useCommands } from "@/lib/use-command";
import { give, usePapers } from "./papers";

/** What the window can ask of the page, from desktop/PageWindow.swift. */
type Asks = {
  /** `byKey`: the keyboard goes with them, to the row they had open there or to the start of the page. */
  go(path: string, byKey: boolean): void;
  /** Whether it ran. */
  run(id: string, byKey: boolean): boolean;
  /** The colour of a chosen row on their Mac, or null when they have several and the app may use its own. */
  accent(color: string | null, dark: boolean): void;
  /** Another window is in front of this one. */
  behind(is: boolean): void;
  /** Files they dropped on the icon in the Dock. `data` is base64. */
  take(files: { name: string; data: string }[]): void;
};
declare global { interface Window { callback?: Asks } }

const inSettings = (path: string) => path.startsWith("/settings");
/** Settings has a window of its own, so a link to it and a link out of it go to the other window. */
function cross(event: MouseEvent) {
  const link = (event.target as Element).closest?.<HTMLAnchorElement>("a[href]");
  if (!link || !native() || event.button || event.metaKey || link.target || link.origin !== location.origin || link.pathname.startsWith("/api/") || inSettings(link.pathname) === inSettings(location.pathname)) return;
  event.preventDefault();
  tell("open", { path: link.pathname + link.search + link.hash });
}

/** The page's side of Callback's own window on a Mac: the sidebar, the toolbar and the menu bar are drawn there, and say what the page says here. */
export function MacWindow() {
  const router = useRouter();
  useEffect(() => {
    window.callback = {
      go: (path, byKey) => {
        if (path !== location.pathname + location.search + location.hash) router.push(path);
        if (byKey) void landed().then(() => (document.querySelector<HTMLElement>('main [data-row][aria-current="true"]') ?? document.getElementById("main-content"))?.focus({ preventScroll: true }));
      },
      run: runCommand,
      accent: (color, dark) => {
        const { style } = document.documentElement;
        const { chosen, ink, focus } = color ? accentOn(color, dark) : { chosen: "", ink: "", focus: "" };
        for (const [name, value] of [["--chosen", chosen], ["--chosen-ink", ink], ["--focus", focus]]) style.setProperty(name, value);
      },
      behind: (is) => { document.documentElement.toggleAttribute("data-behind", is); },
      take: (files) => give(files.map(({ name, data }) => new File([Uint8Array.from(atob(data), (byte) => byte.charCodeAt(0))], name, { type: name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "" }))),
    };
    return () => { delete window.callback; };
  }, [router]);

  usePapers();

  // Before the link itself hears of it.
  useEffect(() => {
    addEventListener("click", cross, true);
    return () => removeEventListener("click", cross, true);
  }, []);

  // What the menu under the right button may offer goes by where the link leads.
  useEffect(() => {
    const menu = ({ target }: MouseEvent) => {
      const link = target instanceof Element ? target.closest<HTMLAnchorElement>("a[href]") : null;
      tell("menu", { link: link && (link.origin !== location.origin ? "away" : link.pathname.startsWith("/api/") ? "file" : "page") });
    };
    addEventListener("contextmenu", menu, true);
    return () => removeEventListener("contextmenu", menu, true);
  }, []);

  // What they saved can change the numbers beside the places. These addresses the page asks by itself, again and again.
  useEffect(() => {
    const saved = new PerformanceObserver((list) => { if (list.getEntries().some(({ name }) => /\/api\/(?!work|account|visit|logo)/.test(name))) tell("saved"); });
    saved.observe({ type: "resource" });
    return () => saved.disconnect();
  }, []);

  const commands = useCommands();
  useEffect(() => tell("commands", { commands: commands.map(({ id, title, key, main }) => ({ id, title, key, main })) }), [commands]);

  const [work, account, update, gone] = [useWorkSays(), useAccountSays(), useUpdateSays(), useGone()];
  const says = JSON.stringify(gone ? [{ line: STOPPED }] : [...work.map(({ href, title, line, runs }) => ({ href, title, line, runs })), ...(update ? [update] : []), ...(account ? [{ href: "/settings#claude", line: account }] : [])]);
  useEffect(() => tell("says", { says: JSON.parse(says) }), [says]);
  useEffect(() => { if (gone) say(STOPPED); }, [gone]);

  // Light or dark, when they chose one in Settings. `setTheme` writes this tag each time, also when the page already looks that way.
  useEffect(() => {
    const look = () => { let theme = null; try { theme = localStorage.getItem(THEME_STORAGE_KEY); } catch { /* Nothing is kept then. */ } tell("look", { theme }); };
    look();
    const color = document.querySelector('meta[name="theme-color"]');
    if (!color) return;
    const chosen = new MutationObserver(look);
    chosen.observe(color, { attributes: true });
    return () => chosen.disconnect();
  }, []);
  return null;
}
