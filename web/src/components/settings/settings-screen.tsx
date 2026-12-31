"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Note } from "@/components/ui/note";
import type { BrokenBoard, Gmail as GmailState, MailFolder } from "@/lib/agent/types";
import { cn } from "@/lib/cn";
import { tell } from "@/lib/native";
import { partNamed } from "@/lib/opened.mjs";
import type { Search } from "@/lib/you/types";
import { Claude, Command } from "./claude";
import { Emails } from "./emails";
import { Gmail } from "./gmail";
import { Leaves } from "./leaves";
import { Look } from "./look";
import { Morning, type Schedule } from "./morning";
import { Report } from "./report";
import { type Came, CameOfIt, UpdateButton } from "./update";
import { NoSearch } from "./want";
import { Watching } from "./watching";

/** What is typed to update it and to remove it, and where. */
type Lines = { update: string; back: string; remove: string; place: string };

/** Each makes sense alone, because Callback's own window on a Mac has their names in its toolbar and shows one at a time. */
const PARTS = [["general", "General"], ["morning", "Mornings"], ["email", "Email"], ["claude", "Claude"], ["privacy", "Privacy"], ["files", "Your files"], ["help", "Help"]] as const;
type PartId = (typeof PARTS)[number][0];

/** The part the address names, or the one that holds what it names. Null until the page is here. */
function usePart() {
  const [part, setPart] = useState<string | null>(null);
  const address = useSearchParams(); // new after every move, also after one that only goes to another part
  useEffect(() => {
    const read = () => {
      const named = document.getElementById(partNamed(location.hash));
      setPart(named?.closest("[data-part]")?.id ?? PARTS[0][0]);
      // What was hidden a moment ago could not be gone to.
      if (document.documentElement.dataset.window) requestAnimationFrame(() => (named && !named.matches("[data-part]") ? named.scrollIntoView() : scrollTo(0, 0)));
    };
    read();
    addEventListener("hashchange", read);
    return () => removeEventListener("hashchange", read);
  }, [address]);
  // The window on a Mac marks the part in its toolbar, and is as high as the part.
  useEffect(() => {
    const now = part && document.getElementById(part);
    if (now) tell("part", { part, height: now.getBoundingClientRect().bottom + scrollY + 40 });
  }, [part]);
  return part;
}

/** Something to set inside a part. */
const Block = ({ id, title, children }: { id?: string; title: string; children: React.ReactNode }) => (
  <section id={id} className="mt-10 first-of-type:mt-0"><h3 className="mb-2 font-semibold">{title}</h3>{children}</section>
);
/** A command for those who want it. Nobody has to look at it before. */
const Typed = ({ id, open, title, children }: { id?: string; open?: boolean; title: string; children: React.ReactNode }) => (
  <details id={id} open={open} className="mt-3 text-sm"><summary className="font-medium">{title}</summary><div className="space-y-3 pt-1">{children}</div></details>
);

export function SettingsScreen({ search: loaded, schedule, refused, signed, broken, mail, gmail, at, copy, lines, version, newer, button, before, came }: { /** Whether a button can update it, and not only the command. */ button: boolean; /** The version that going back brings. */ before: string | null; came: Came | null; /** When this page was read. */ at: string; mail: MailFolder; gmail: GmailState; version: string; /** The version that waits for them. */ newer: string | null; copy: React.ReactNode; lines: Lines; broken: BrokenBoard[]; search: Search | null | { error: string }; schedule: Schedule; refused: boolean; /** The company they signed with: I do not look then. */ signed: string | null }) {
  const [search, setSearch] = useState(loaded);
  const shown = usePart();
  const part = (id: PartId, children: React.ReactNode) => (
    <section key={id} id={id} data-part aria-labelledby={`${id}-name`} className={cn("border-t border-line py-10 first-of-type:border-t-0 first-of-type:pt-0 in-data-[window=mac]:border-t-0 in-data-[window=mac]:py-0", shown !== id && "in-data-[window=mac]:hidden")}>
      <h2 id={`${id}-name`} className="mb-3 text-lg font-semibold in-data-[window=mac]:sr-only">{PARTS.find(([one]) => one === id)![1]}</h2>
      {children}
    </section>
  );
  return (
    <div className="gap-x-6 @two/page:grid @two/page:grid-cols-names">
      <nav aria-label="Parts of Settings" className="mb-10 flex flex-wrap gap-x-6 in-data-[window=mac]:hidden @two/page:sticky @two/page:top-10 @two/page:-mt-1 @two/page:mb-0 @two/page:flex-col @two/page:self-start">
        {PARTS.map(([id, name]) => <a key={id} href={`#${id}`} className="dims flex min-h-9 items-center text-sm font-medium text-quiet hover:text-link finger:min-h-11">{name}</a>)}
      </nav>
      <div className="max-w-reading">
        {part("general", <>
          <Block title="Light or dark"><Look /></Block>
          <Block id="update" title={newer ? `Version ${newer} is out` : "Updates"}>
            {came && <CameOfIt came={came} />}
            {button ? <div className="space-y-4">
              <p>{newer ? "It takes a few minutes, and Callback is away for a moment. I copy your files first, and what I am working on goes on after it." : `You have version ${version}. When there is a newer one, the button for it is here.`}</p>
              {newer && <UpdateButton>Update now</UpdateButton>}
            </div> : <p>{!newer && `You have version ${version}. `}A new version comes with one command in {lines.place}. I copy your files first.</p>}
            <Typed open={Boolean(newer && !button)} title="Show the command">
              <Command>{lines.update}</Command>
              <p className="text-quiet">{button && `It does the same in ${lines.place}. `}It also puts back what I need and cannot find, such as the browser that draws your PDFs.</p>
            </Typed>
            {(!button || before) && <Typed title="If a new version is worse for you">{button
              ? <><p>This brings back version {before}, the one you had before. Your files stay as they are now.</p><UpdateButton back>{`Go back to ${before}`}</UpdateButton></>
              : <><p>This brings back the one before:</p><Command>{lines.back}</Command></>}</Typed>}
          </Block>
        </>)}
        {part("morning", <>
          <Morning schedule={schedule} signed={signed} refused={refused} />
          <section id="where" className="mt-10"><h3 className="mb-2 font-semibold">Where I look</h3>{!search ? <NoSearch /> : "error" in search ? <Note title="I cannot read these now.">What to mend is at the top of this page.</Note> : <Watching search={search} broken={broken} onChange={setSearch} />}</section>
        </>)}
        {part("email", <>
          <Block id="gmail" title="Your Gmail"><Gmail gmail={gmail} at={at} /></Block>
          <Block id="emails" title="Emails you save"><Emails mail={mail} at={at} mornings={schedule.installed} /></Block>
        </>)}
        {part("claude", <Claude />)}
        {part("privacy", <>
          <p>Your files are saved on this computer. To read and write for you, I send Claude what is in them. There is no tracking.</p>
          <p className="mt-3">Whether Anthropic may train on it is your choice, in <a href="https://claude.ai/settings/data-privacy-controls" target="_blank" rel="noreferrer" className="link">your Claude settings</a>.</p>
          <details className="mt-3"><summary className="font-medium">Everything that goes out, and to whom</summary><Leaves /></details>
        </>)}
        {part("files", <>
          <Block id="copy" title="Save a copy">{copy}</Block>
          <Block title="Leave Callback">
            <p>One command in {lines.place} deletes Callback. It asks whether to keep your files, and when you say no, they go too, with the older versions I keep of your CV and profile. That cannot be undone. A copy that you saved with the button above stays, and so does Claude Code.</p>
            <Typed title="Show the command that deletes it"><Command>{lines.remove}</Command></Typed>
          </Block>
        </>)}
        {part("help", <Block id="report" title="Report a problem"><Report /></Block>)}
      </div>
    </div>
  );
}
