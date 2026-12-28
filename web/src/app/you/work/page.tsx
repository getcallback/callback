import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Fold } from "@/components/ui/fold";
import { KeepPlace } from "@/components/ui/keep-place";
import { Page } from "@/components/ui/page";
import { History } from "@/components/you/history";
import { YourWork } from "@/components/you/your-work";
import { callbackRoot } from "@/lib/callback";
import { interviews } from "@/lib/interviews/server";
import { findJob, readHistory } from "@/lib/you/history.mjs";
import { finder, inRoot, readFound, readOwn, readTalk, readUser } from "@/lib/you/server";
import { contactFrom } from "@/lib/you/start.mjs";

export const metadata: Metadata = { title: "Your work" };

/** Interviewers ask about a failure, a disagreement, a hard choice and more, and one story seldom fits two of them. */
const ENOUGH_STORIES = 10;

/** The query: a job on a CV whose heading they want to change, which opens. */
export default async function WorkPage({ searchParams }: { searchParams: Promise<{ company?: string; title?: string; dates?: string }> }) {
  await connection();
  const cv = readOwn(inRoot("cv.md"));
  if (!readUser() || cv === null) redirect("/start");
  const parts = readHistory(cv);
  const wanted = findJob(parts, await searchParams);
  const [found, { usualFolders }, { questions }, { loadStories }] = await Promise.all([readFound(), finder(), readTalk(), interviews()]);
  const stories = loadStories(callbackRoot());
  const open = questions.filter(({ state }) => state === "open").length;
  return (
    <Page back={{ href: "/you", label: "You" }} title="Your work" intro="Everything you have done, in one place. I choose from it for every CV, letter and interview answer I write for you.">
      <KeepPlace />
      <YourWork initial={found} hasGithub={Boolean(contactFrom(cv).github)} folders={usualFolders()} open={open} />
      <section aria-labelledby="all" className="border-t border-line pt-10">
        <h2 id="all" className="mb-3 text-lg font-semibold">What I have</h2>
        <History parts={parts} open={wanted?.text} />
        <Fold id="stories" title={<h3>Stories for interviews</h3>} side={stories.length || "None yet"}>
          {stories.length < ENOUGH_STORIES && <p className="max-w-reading text-sm text-quiet">Interviewers ask about a failure, a disagreement, a hard choice and more, so {ENOUGH_STORIES} stories are a good number to have ready. Tell me one at the top of this page, or <Link href="/you/talk" className="link">talk about your work</Link>.</p>}
          <ul className="rows mt-1 max-w-reading">
            {stories.map(({ title, theme }) => (
              <li key={title} className="flex items-baseline justify-between gap-6">
                <div className="min-w-0"><p className="font-medium wrap-anywhere">{title}</p><p className="text-sm text-quiet">{theme}</p></div>
                <Link href={`/interviews?story=${encodeURIComponent(title)}`} aria-label={`Open the story: ${title}`} className="link-alone -my-1 shrink-0 text-sm">Open</Link>
              </li>
            ))}
          </ul>
        </Fold>
      </section>
    </Page>
  );
}
