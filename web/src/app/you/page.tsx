import type { Metadata } from "next";
import fs from "node:fs";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Want } from "@/components/settings/want";
import { Learned } from "@/components/corrections/learned";
import { Avoid } from "@/components/you/avoid";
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
import { typeset } from "@/lib/typeset.mjs";
import { inRoot, readFound, readGrowth, readCircle, readNetwork, readPortals, readTalk, readUser, readVisas } from "@/lib/you/server";

export const metadata: Metadata = { title: "You" };

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export default async function YouPage() {
  await connection();
  const at = new Date().toISOString();
  const notes = readUser();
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
  return (
    <Page title="You" intro="I use this to pick jobs, leave out the ones you would never take, and write for you.">
      <KeepPlace />
      <div className="mb-10 grid gap-x-12 gap-y-10 lg:grid-cols-ends">
        <section aria-labelledby="your-cv" className="min-w-0 lg:col-start-2 lg:row-start-1 lg:w-[318px]">
          <div className="flex items-baseline justify-between gap-6 sm:max-lg:max-w-[318px]">
            <h2 id="your-cv" className="text-lg font-semibold">Your CV</h2>
            {approved && <Link href="/you/cv" aria-label="Edit your CV" className="link-alone text-sm">Edit</Link>}
          </div>
          {approved ? (
            // A4 is 794px wide. This is the page at 40%, and on a phone only its top half.
            <Link href="/you/cv" aria-label="Edit your CV" className="press block h-[225px] w-[318px] overflow-hidden rounded-paper bg-white shadow-paper hover:ring-2 hover:ring-accent/40 lg:h-[450px] max-w-full">
              <CvPicture />
            </Link>
          ) : <MakeCv />}
          {approved && <Link href="/you/talk" className="mt-2 flex min-h-11 max-w-[318px] items-center link text-sm">{ourTalk.lines?.length ? "New lines wait for your yes" : /open/.test(states) && /answered/.test(states) ? "Go on with our talk about your work" : "Talk about your work to make it stronger"}</Link>}
          {approved && <Link href="/you/profiles" className="flex min-h-11 max-w-[318px] items-center link text-sm">{profiles?.behind ? "Your CV has changed. Update your LinkedIn and other profiles" : profiles?.again ? `Paste ${profiles.again === 1 ? "one text" : `${profiles.again} texts`} again on your profiles` : "Use it on LinkedIn and other sites"}</Link>}
        </section>
        <div id="want" className="min-w-0 max-w-reading lg:col-start-1 lg:row-start-1">
          <Notes notes={notes} after={{ places: <VisaFacts key={JSON.stringify(visas)} visas={visas} />, rules: <Avoid key={avoided.join()} names={avoided} /> }} />
        </div>
      </div>
      <div>
        <Link href="/you/work" className="press flex flex-wrap items-baseline justify-between gap-x-6 border-t border-line py-4 text-lg font-semibold hover:text-link"><h2>Your work</h2><span className="text-sm font-normal text-quiet">{found ? "What I found waits for you" : "Add to it, change it, or let me look for more"}</span></Link>
        <Fold id="details" title={<h2>How employers reach you</h2>} side={!notes.email ? "No email address yet" : !notes.phone ? "No phone number yet" : notes.email}><div className="max-w-reading"><Notes notes={notes} details /></div></Fold>
        <Fold id="people" title={<h2>People who can help</h2>} side={network || people ? many(people, "person", "people") : "Nobody added yet"}>
          <PeopleWhoKnowYou circle={circle} />
          <h3 className="mt-10 font-semibold">Your LinkedIn connections</h3>
          <PeopleWhoCanHelp network={network} />
        </Fold>
        {outcomes && <Fold id="working" title={<h2>What is working</h2>} side={`${outcomes.stops.sent} sent`}><Working outcomes={outcomes} /></Fold>}
        {gaps.gaps.length > 0 && <Fold id="learn" title={<h2>What to learn next</h2>} side={many(gaps.gaps.length, "skill")}><Learn at={at} gaps={gaps} plan={plan} /></Fold>}
        {(things > 0 || counts) && (
          <Fold id="told" title={<h2>What you have told me</h2>} side={things > 0 && many(things, "thing")}>
            {toldMe > 0 && <ToldMe {...told} />}
            {corrections.length > 0 && (
              <div className={toldMe ? "mt-6 max-w-reading" : "max-w-reading"}>
                <h3 className="text-sm font-semibold">What you said was wrong</h3>
                <p className="text-sm text-quiet">Remove one and I forget it, with everything I changed because of it.</p>
                <Learned corrections={corrections} />
              </div>
            )}
            {counts && <p className={things ? "mt-6 max-w-reading text-sm" : "max-w-reading text-sm"}>{counts}</p>}
          </Fold>
        )}
        <Fold id="search" title={<h2>The exact words I search with</h2>}><div className="max-w-reading"><Want key={JSON.stringify(search)} search={search} /></div></Fold>
      </div>
    </Page>
  );
}
