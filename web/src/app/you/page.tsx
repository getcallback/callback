import type { Metadata } from "next";
import fs from "node:fs";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Want } from "@/components/settings/want";
import { Learned } from "@/components/corrections/learned";
import { Avoid } from "@/components/you/avoid";
import { QUIET } from "@/components/you/change";
import { CvPicture } from "@/components/you/cv-picture";
import { Learn } from "@/components/you/learn";
import { MakeCv } from "@/components/you/make-cv";
import { PeopleWhoKnowYou } from "@/components/you/circle";
import { PeopleWhoCanHelp } from "@/components/you/network";
import { Notes } from "@/components/you/notes";
import { ToldMe } from "@/components/you/told";
import { VisaFacts } from "@/components/you/visa";
import { Working } from "@/components/you/working";
import { Fold } from "@/components/ui/fold";
import { KeepPlace } from "@/components/ui/keep-place";
import { Page } from "@/components/ui/page";
import { agent, questions } from "@/lib/agent/server";
import type { Correction, Profiles } from "@/lib/agent/types";
import { callbackRoot } from "@/lib/callback";
import { cn } from "@/lib/cn";
import { typeset } from "@/lib/typeset.mjs";
import { isJobs } from "@/lib/you/fields.mjs";
import { readHistory } from "@/lib/you/history.mjs";
import { inRoot, readFound, readGrowth, readCircle, readNetwork, readPerson, readPortals, readTalk, readVisas, readWork } from "@/lib/you/server";

export const metadata: Metadata = { title: "You" };

const named = (all: (string | 0)[]) => new Intl.ListFormat("en-GB").format(all.filter((one) => one !== 0));
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export default async function YouPage() {
  await connection();
  const at = new Date().toISOString();
  const notes = await readPerson();
  if (!notes) redirect("/start");
  const [{ gaps, plan, outcomes }, network, circle, visas] = await Promise.all([readGrowth(), readNetwork(), readCircle(), readVisas()]);
  const approved = fs.existsSync(inRoot("data/cv-approved.json"));
  const told = typeset((await questions()).told(callbackRoot()));
  const [{ profileSites }, { learned, alsoCounts }, { markAvoided }] = await Promise.all([agent<{ profileSites(root: string): Profiles | null }>("profiles"), agent<{ learned(root: string): Correction[]; alsoCounts(root: string): string | null }>("corrections"), agent<{ markAvoided(companies: [], root: string): Promise<{ name: string }[]> }>("companies")]);
  const ourTalk = await readTalk();
  const states = ourTalk.questions.map(({ state }) => state).join();
  const [search, avoided] = await Promise.all([readPortals(), markAvoided([], callbackRoot()).then((companies) => companies.map(({ name }) => name))]);
  const [profiles, corrections, counts] = [approved ? profileSites(callbackRoot()) : null, learned(callbackRoot()), alsoCounts(callbackRoot())];
  const toldMe = told.learned.length + told.answers.length + told.unanswered.length;
  const things = toldMe + corrections.length;
  const { entries, stories } = await readFound();
  const found = entries.length + stories.length > 0;
  const people = circle.people.length + (network?.companies.reduce((sum, { people }) => sum + people.filter((name) => !circle.people.some((friend) => friend.name === name)).length, 0) ?? 0);
  const { cv, unread } = readWork();
  const work = readHistory(cv ?? "").map(({ name, items }) => ({ name, n: items.length }));
  const has = [work.filter(({ name }) => isJobs(name)), work.filter(({ name }) => /project/i.test(name))].map((parts) => parts.reduce((sum, { n }) => sum + n, 0));
  return (
    <Page title="You" intro="I use this to pick jobs and write for you.">
      <KeepPlace />
      <div className="grid gap-x-12 gap-y-10 @two/page:grid-cols-ends">
        <div id="want" className="min-w-0 max-w-reading">
          <Notes notes={notes} after={{
            places: <VisaFacts key={JSON.stringify(visas)} visas={visas} />,
            rules: <Avoid key={avoided.join()} names={avoided} />,
            strengths: (
              <div className="group grid items-baseline gap-x-6 gap-y-1 @sentence:grid-cols-names">
                <dt className="text-sm text-quiet">All you have done</dt>
                <dd className="flex min-w-0 items-baseline justify-between gap-6">
                  <p>{unread ? "I cannot read the file it is in." : has.some(Boolean) ? named([has[0] && many(has[0], "job"), has[1] && many(has[1], "project")]) : work.length ? "Your history is there." : "Nothing yet."}{found && <span className="block text-sm text-quiet">I found more. It waits for you there.</span>}</p>
                  <Link href="/you/work" aria-label="Open: all you have done" className={cn(QUIET, "inline-flex items-center")}>Open</Link>
                </dd>
              </div>
            ),
          }} />
        </div>
        {/* From two panes on it stays beside what they read, and is the first thing after it on a phone. */}
        <section aria-labelledby="your-cv" className="min-w-0 border-t border-line pt-10 @two/page:sticky @two/page:top-10 @two/page:col-start-2 @two/page:row-span-2 @two/page:row-start-1 @two/page:w-[256px] @two/page:self-start @two/page:border-t-0 @two/page:pt-0">
          <h2 id="your-cv" className="mb-3 text-lg font-semibold">Your CV</h2>
          {approved ? (
            <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
              <Link href="/you/cv" aria-label="Open your CV" className="press block aspect-[210/297] w-[160px] shrink-0 overflow-hidden rounded-paper bg-white shadow-paper hover:ring-2 hover:ring-accent/40 @two/page:w-[256px]"><CvPicture /></Link>
              <div className="min-w-0 text-sm">
                <Link href="/you/cv" className="link flex min-h-11 items-center">Edit your CV</Link>
                <Link href="/you/talk" className="link flex min-h-11 items-center">{ourTalk.lines?.length ? "New lines wait for your yes" : /open/.test(states) && /answered/.test(states) ? "Continue our talk about your work" : "Make it stronger in a short talk"}</Link>
                <Link href="/you/profiles" className="link flex min-h-11 items-center">{profiles?.behind ? "Your CV has changed. Update your profiles" : profiles?.again ? `Paste ${profiles.again === 1 ? "one text" : `${profiles.again} texts`} again on your profiles` : "Use it on LinkedIn"}</Link>
              </div>
            </div>
          ) : <MakeCv />}
        </section>
        <div className="min-w-0 max-w-reading">
          <Fold id="details" title={<h2>How employers reach you</h2>} side={!notes.email ? "No email address yet" : !notes.phone ? "No phone number yet" : notes.email}><Notes notes={notes} details /></Fold>
          <Fold id="people" title={<h2>Your people</h2>} side={network || people ? many(people, "person", "people") : "Nobody added yet"}>
            <PeopleWhoKnowYou circle={circle} />
            <h3 className="mt-10 font-semibold">Your LinkedIn connections</h3>
            <PeopleWhoCanHelp network={network} />
          </Fold>
          {(things > 0 || counts) && (
            <Fold id="told" title={<h2>What you have told me</h2>} side={things > 0 && many(things, "thing")}>
              {toldMe > 0 && <ToldMe {...told} />}
              {corrections.length > 0 && (
                <div className={toldMe ? "mt-6" : undefined}>
                  <h3 className="text-sm font-semibold">What you said was wrong</h3>
                  <p className="text-sm text-quiet">Remove one and I forget it, with everything I changed because of it.</p>
                  <Learned corrections={corrections} />
                </div>
              )}
              {counts && <p className={things ? "mt-6 text-sm" : "text-sm"}>{counts}</p>}
            </Fold>
          )}
          {outcomes && <Fold id="working" title={<h2>What is working</h2>} side={`${outcomes.stops.sent} sent`}><Working outcomes={outcomes} /></Fold>}
          {gaps.gaps.length > 0 && <Fold id="learn" title={<h2>What to learn next</h2>} side={many(gaps.gaps.length, "skill")}><Learn at={at} gaps={gaps} plan={plan} /></Fold>}
          <Fold id="search" title={<h2>The exact words I search with</h2>}><Want key={JSON.stringify(search)} search={search} /></Fold>
        </div>
      </div>
    </Page>
  );
}
