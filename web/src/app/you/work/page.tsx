import type { Metadata } from "next";
import { homedir } from "node:os";
import path from "node:path";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Fold } from "@/components/ui/fold";
import { KeepPlace } from "@/components/ui/keep-place";
import { Note } from "@/components/ui/note";
import { Page } from "@/components/ui/page";
import { QUIET } from "@/components/you/change";
import { History } from "@/components/you/history";
import { YourWork } from "@/components/you/your-work";
import { cn } from "@/lib/cn";
import { callbackRoot } from "@/lib/callback";
import { interviews } from "@/lib/interviews/server";
import { aboveParts, readHistory } from "@/lib/you/history.mjs";
import { finder, inRoot, readFound, readTalk, readUser, readWork } from "@/lib/you/server";
import { contactFrom } from "@/lib/you/start.mjs";

const fromHome = (file: string) => (file.startsWith(homedir() + path.sep) ? `~${file.slice(homedir().length)}` : file);

export const metadata: Metadata = { title: "Your work" };

/** Interviewers ask about a failure, a disagreement, a hard choice and more, and one story seldom fits two of them. */
const ENOUGH_STORIES = 10;

export default async function WorkPage() {
  await connection();
  const { cv, unread } = readWork();
  if (!readUser() || (cv === null && !unread)) redirect("/start");
  const parts = [...aboveParts(cv ?? ""), ...readHistory(cv ?? "")];
  const [found, { usualFolders }, { questions }, { loadStories }] = await Promise.all([readFound(), finder(), readTalk(), interviews()]);
  const stories = loadStories(callbackRoot());
  const open = questions.filter(({ state }) => state === "open").length;
  return (
    <Page back={{ href: "/you", label: "You" }} title="Your work" intro="Everything you have done. I choose from it for every CV, letter and interview answer.">
      <div className="max-w-reading">
        <KeepPlace />
        {unread ? <Note kind="problem" inText className="mb-10" title={cv === null ? "I cannot read the file with your work." : "I cannot read some letters in the file with your work."}>{cv === null ? <>It is there, and this computer does not let me open it. I changed nothing in it.</> : <>It was not saved as UTF-8, so I show it here and change nothing in it, or those letters would be lost. Open it in the program you wrote it with, save it as UTF-8, and reload this page.</>} <span className="block text-ink wrap-anywhere">{fromHome(inRoot("cv.md"))}</span></Note>
          : <YourWork initial={found} hasGithub={Boolean(contactFrom(cv ?? "").github)} folders={usualFolders()} open={open} />}
        <section aria-labelledby="all" className="border-t border-line pt-10">
          <h2 id="all" className="mb-3 text-lg font-semibold">What I have</h2>
          {!parts.length && !unread && <p className="mb-6 text-quiet">There is nothing here yet. Tell me about your last job in the box above.</p>}
          <History parts={parts} shut={unread} waits={!unread && found.entries.length + found.stories.length > 0} />
          <Fold id="stories" title={<h3>Stories for interviews</h3>} side={stories.length || "None yet"}>
            {stories.length < ENOUGH_STORIES && <p className="text-sm text-quiet">Interviewers ask about a failure, a disagreement, a hard choice and more, so {ENOUGH_STORIES} stories are a good number to have ready. Tell me one in the box above, or <Link href="/you/talk" className="link">talk about your work</Link>.</p>}
            <ul role="list" className="rows mt-1">
              {stories.map(({ title, theme }) => (
                <li key={title} className="group flex items-baseline justify-between gap-6">
                  <div className="min-w-0"><p className="font-medium wrap-anywhere">{title}</p><p className="text-sm text-quiet">{theme}</p></div>
                  <Link href={`/interviews?story=${encodeURIComponent(title)}`} aria-label={`Open the story: ${title}`} className={cn(QUIET, "inline-flex items-center")}>Open</Link>
                </li>
              ))}
            </ul>
          </Fold>
        </section>
      </div>
    </Page>
  );
}
