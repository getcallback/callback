"use client";

import { useState } from "react";
import { companiesIn } from "@/lib/you/start.mjs";
import { Fact, type Refused } from "./fact";
import { send } from "./post";

/** The companies they never want a job from. */
export function Avoid({ names }: { names: string[] }) {
  const [avoided, setAvoided] = useState(names);
  const save = async (value: string | string[]): Promise<Refused> => {
    const wanted = companiesIn(value as string[], avoided);
    for (const [company, on] of [...wanted.filter((name) => !avoided.includes(name)).map((name) => [name, true] as const), ...avoided.filter((name) => !wanted.includes(name)).map((name) => [name, false] as const)]) {
      const { error } = await send("/api/companies/avoid", { company, avoid: on });
      if (error) return { error };
      setAvoided((now) => (on ? [...now, company] : now.filter((name) => name !== company)));
    }
    return null;
  };
  return <Fact names says="Companies to avoid" value={avoided} hint="One on each line. Put a name with a comma in it in quotes, like “Smith, Jones and Reed”. I never show you a job from these." missing="None yet." save={save} />;
}
