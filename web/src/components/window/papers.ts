import { useEffect } from "react";
import { tell } from "@/lib/native";
import { paperIn } from "@/lib/paper.mjs";

/** The PDF that a link opens, or that it shows a picture of. */
function paperAt(at: EventTarget | null) {
  const link = at instanceof Element ? at.closest("a[href]") : null;
  return link && (paperIn(link.getAttribute("href")) ?? paperIn(link.querySelector("img")?.getAttribute("src")));
}

/** Files from outside, dropped where no part of the page takes them, or on the icon in the Dock. Who can use them listens for "callback:files" and calls `preventDefault()`. */
export function give(files: File[]) {
  if (files.length && dispatchEvent(new CustomEvent("callback:files", { detail: files, cancelable: true }))) tell("untaken");
}

/** A PDF on the page is a file in the window: Space shows it, the toolbar shares it, the menu bar prints it, and it can be dragged into an email. All of that is in desktop/Papers.swift. */
export function usePapers() {
  useEffect(() => {
    let paper: string | null | undefined; // the one they are on, or the first
    let over: string | null = null;
    let soon = 0;
    const look = () => {
      soon = 0;
      const now = paperAt(document.activeElement) ?? [...document.querySelectorAll('a[href^="/api/"]')].map(paperAt).find(Boolean) ?? null;
      if (now !== paper) tell("paper", { paper: paper = now });
    };
    const later = () => { soon ||= window.setTimeout(look, 100); };
    const page = new MutationObserver(later);
    page.observe(document.body, { childList: true, subtree: true, attributeFilter: ["href"] });
    later();
    const listens = new AbortController();
    const on = <K extends keyof WindowEventMap>(name: K, does: (event: WindowEventMap[K]) => void) => addEventListener(name, does, { signal: listens.signal });
    on("focusin", later);
    // A drag cannot wait for the file.
    on("pointerover", ({ target }) => {
      const now = paperAt(target);
      if (now && now !== over) tell("fetch", { paper: now });
      over = now;
    });
    on("dragstart", (event) => {
      const taken = paperAt(event.target);
      if (!taken) return;
      event.preventDefault();
      tell("drag", { paper: taken });
    });
    on("keydown", (event) => {
      if (event.key !== " " || !paper || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select, button, summary, [contenteditable], dialog")) return;
      event.preventDefault();
      tell("show");
    });
    on("dragover", (event) => { if (event.dataTransfer?.types.includes("Files")) event.preventDefault(); });
    on("drop", (event) => {
      if (event.defaultPrevented || !event.dataTransfer?.files.length) return;
      event.preventDefault();
      give([...event.dataTransfer.files]);
    });
    return () => { page.disconnect(); clearTimeout(soon); listens.abort(); };
  }, []);
}
