"use client";

import { useEffect } from "react";
import { isTheme, storedTheme, THEME_COLORS, THEME_STORAGE_KEY } from "@/lib/theme.mjs";

type Theme = "light" | "dark";

function show(theme: Theme) {
  document.documentElement.classList.toggle("dark", theme === "dark");
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLORS[theme]);
}

/** What they picked in Settings, or null for the same as this computer. Without a store to save it in, it holds until the page is closed. */
export function setTheme(theme: Theme | null) {
  show(theme ?? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
  try {
    if (theme) window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    else window.localStorage.removeItem(THEME_STORAGE_KEY);
  } catch {
    /* Private browsing. */
  }
}

/** The script in the layout sets the first look before anything is drawn. This follows the computer, and a choice made in another tab. */
export function FollowTheme() {
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const follow = (saved: string | null) => show(storedTheme(saved, media.matches ? "dark" : "light"));
    const onSystem = () => {
      let saved = null;
      try { saved = window.localStorage.getItem(THEME_STORAGE_KEY); } catch { /* Private browsing. */ }
      if (!isTheme(saved)) follow(null);
    };
    const onStorage = (event: StorageEvent) => { if (event.key === THEME_STORAGE_KEY) follow(event.newValue); };
    media.addEventListener("change", onSystem);
    window.addEventListener("storage", onStorage);
    return () => {
      media.removeEventListener("change", onSystem);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  return null;
}
