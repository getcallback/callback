"use client";

import { useState } from "react";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/page";
import type { BrokenBoard } from "@/lib/agent/types";
import type { Search } from "@/lib/you/types";
import { Claude } from "./claude";
import { Leaves } from "./leaves";
import { Look } from "./look";
import { Morning, type Schedule } from "./morning";
import { Report } from "./report";
import { NoSearch } from "./want";
import { Watching } from "./watching";

/** What is typed to update it and to remove it, and where. */
type Lines = { update: string; back: string; remove: string; place: string };

export function SettingsScreen({ search: loaded, schedule, signed, broken, copy, lines, newer }: { /** The version that waits for them. */ newer: string | null; copy: React.ReactNode; lines: Lines; broken: BrokenBoard[]; search: Search | null | { error: string }; schedule: Schedule; /** The company they signed with: I do not look then. */ signed: string | null }) {
  const [search, setSearch] = useState(loaded);
  return (
    <div className="max-w-reading">
      <Section id="claude" title="Claude"><Claude /></Section>
      <Section id="morning" title="Each morning"><Morning schedule={schedule} signed={signed} /></Section>
      <Section id="where" title="Companies and job boards I check">{!search ? <NoSearch /> : "error" in search ? <Note kind="problem" title={search.error} /> : <Watching search={search} broken={broken} onChange={setSearch} />}</Section>
      <Section id="copy" title="Keep a copy">{copy}</Section>
      <Section title="Light or dark"><Look /></Section>
      <Section title="What I send out" intro="Your files are saved on this computer. To read and write for you, I send Claude what is in them. There is no tracking."><details><summary className="font-medium">Everything that goes out, and to whom</summary><Leaves /></details></Section>
      <Section id="report" title="Report a problem"><Report /></Section>
      <p id="update" className="border-t border-line pt-6 text-sm text-quiet">{newer ? `Version ${newer} is out. To get it` : "To get the newest version"}, run <code className="break-words">{lines.update}</code> in {lines.place}. It also puts back what I need and cannot find, such as the browser that draws your PDFs. I copy your files first, and they stay as they are. If a new version is worse for you, <code className="break-words">{lines.back}</code> brings back the one before.</p>
      <p className="mt-3 text-sm text-quiet">To delete everything, run <code className="break-words">{lines.remove}</code> in {lines.place}, and say no when it asks whether to keep your files. The older versions I keep of your CV and profile go with them.</p>
    </div>
  );
}
