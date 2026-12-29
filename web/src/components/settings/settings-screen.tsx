"use client";

import { useState } from "react";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/page";
import type { BrokenBoard } from "@/lib/agent/types";
import type { Search } from "@/lib/you/types";
import { Claude, Command } from "./claude";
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
      <Section id="update" title={newer ? `Version ${newer} is out` : "Update Callback"}>
        <div className="space-y-4">
          <p>To get {newer ? "it" : "the newest version"}, run this in {lines.place}. I copy your files first, and they stay as they are. It also puts back what I need and cannot find, such as the browser that draws your PDFs.</p>
          <Command>{lines.update}</Command>
          <p>If a new version is worse for you, this brings back the one before:</p>
          <Command>{lines.back}</Command>
        </div>
      </Section>
      <Section title="Leave Callback">
        <div className="space-y-4">
          <p>To delete Callback and your files, run this in {lines.place}, and say no when it asks whether to keep them. The older versions I keep of your CV and profile go too. A copy that you saved with the button above stays, and so does Claude Code.</p>
          <Command>{lines.remove}</Command>
        </div>
      </Section>
    </div>
  );
}
