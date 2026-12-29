"use client";

import { useEffect, useState } from "react";
import { setTheme } from "@/components/theme";
import { isTheme, THEME_STORAGE_KEY } from "@/lib/theme.mjs";

const LOOKS = [["system", "Same as this computer"], ["light", "Light"], ["dark", "Dark"]] as const;

export function Look() {
  const [look, setLook] = useState<string | null>(null);
  // The saved choice lives in this browser, so the server cannot know it.
  useEffect(() => {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    setLook(isTheme(saved) ? saved : "system");
  }, []);
  const pick = (next: (typeof LOOKS)[number][0]) => {
    setLook(next);
    setTheme(next === "system" ? null : next);
  };
  return (
    <fieldset className="flex gap-x-6 @max-sentence:flex-col">
      <legend className="sr-only">Light or dark</legend>
      {LOOKS.map(([value, name]) => <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3"><input type="radio" name="look" checked={look === value} onChange={() => pick(value)} />{name}</label>)}
    </fieldset>
  );
}
