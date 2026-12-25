"use client";

import { useEffect, useState } from "react";
import { useTheme } from "@/components/theme-provider";
import { isTheme, THEME_STORAGE_KEY } from "@/lib/theme.mjs";

const LOOKS = [["system", "Same as this computer"], ["light", "Light"], ["dark", "Dark"]] as const;

export function Look() {
  const { setTheme } = useTheme();
  const [look, setLook] = useState<string | null>(null);
  // The saved choice lives in this browser, so the server cannot know it.
  useEffect(() => {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    setLook(isTheme(saved) ? saved : "system");
  }, []);
  const pick = (next: (typeof LOOKS)[number][0]) => {
    setLook(next);
    if (next !== "system") return setTheme(next);
    window.localStorage.removeItem(THEME_STORAGE_KEY);
    window.dispatchEvent(new StorageEvent("storage", { key: THEME_STORAGE_KEY, newValue: null }));
  };
  return (
    <fieldset className="flex flex-wrap gap-x-6">
      <legend className="sr-only">Light or dark</legend>
      {LOOKS.map(([value, name]) => <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3"><input type="radio" name="look" checked={look === value} onChange={() => pick(value)} />{name}</label>)}
    </fieldset>
  );
}
