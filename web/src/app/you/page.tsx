import type { Metadata } from "next";
import fs from "node:fs";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Want } from "@/components/settings/want";
import { Learned } from "@/components/corrections/learned";
import { Add } from "@/components/you/add";
import { Backup } from "@/components/you/backup";
import { Learn } from "@/components/you/learn";
import { MakeCv } from "@/components/you/make-cv";
import { PeopleWhoCanHelp } from "@/components/you/network";
import { Notes } from "@/components/you/notes";
import { ToldMe } from "@/components/you/told";
import { VisaFacts } from "@/components/you/visa";
import { Working } from "@/components/you/working";
import { Fold } from "@/components/ui/fold";
import { KeepPlace } from "@/components/ui/keep-place";
import { Page, Section } from "@/components/ui/page";
import { agent, questions } from "@/lib/agent/server";
import type { Correction, Profiles } from "@/lib/agent/types";
import { callbackRoot } from "@/lib/callback";
import { contactFrom } from "@/lib/you/start.mjs";
import { typeset } from "@/lib/typeset.mjs";
import { backup, inRoot, readGrowth, readNetwork, readOwn, readPortals, readUser, readVisas } from "@/lib/you/server";

export const metadata: Metadata = { title: "You" };

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export default async function YouPage() {
  await connection();
  const at = new Date().toISOString();
  const notes = readUser();
  if (!notes) redirect("/start");
  const [{ gaps, plan, outcomes }, network, visas, { copies, nextFolder, shortPath }] = await Promise.all([readGrowth(), readNetwork(), readVisas(), backup()]);
  const [folder, saved] = [nextFolder(), copies()];
  const approved = fs.existsSync(inRoot("data/cv-approved.json"));
  const told = typeset((await questions()).told(callbackRoot()));
  const [{ profileSites }, { learned }, { markAvoided }] = await Promise.all([agent<{ profileSites(root: string): Profiles | null }>("profiles"), agent<{ learned(root: string): Correction[] }>("corrections"), agent<{ markAvoided(companies: [], root: string): Promise<{ name: string }[]> }>("companies")]);
  const toldMe = told.learned.length + told.answers.length + told.unanswered.length;
  const [search, avoided] = await Promise.all([readPortals(), markAvoided([], callbackRoot())]);
  const [profiles, corrections] = [approved ? profileSites(callbackRoot()) : null, learned(callbackRoot())];
  return (
    <Page title="You" intro="I use this to pick jobs, leave out the ones you would never take, and write for you.">
      <KeepPlace />
      <div className="mb-10 grid gap-x-12 gap-y-10 lg:grid-cols-ends">
        <section aria-labelledby="your-cv" className="min-w-0 lg:col-start-2 lg:row-start-1 lg:w-[318px]">
          <div className="flex items-baseline justify-between gap-6 max-lg:max-w-[318px]">
            <h2 id="your-cv" className="text-lg font-semibold">Your CV</h2>
            {approved && <Link href="/you/cv" className="flex min-h-11 items-center link text-sm">Edit</Link>}
          </div>
          {approved ? (
            // A4 is 794px wide. This is the page at 40%, and on a phone only its top half.
            <Link href="/you/cv" aria-label="Edit your CV" className="press block h-[225px] w-[318px] overflow-hidden rounded-paper bg-white shadow-paper hover:ring-2 hover:ring-accent/40 lg:h-[450px] max-w-full">
              <iframe title="Your CV" src="/api/you/cv" tabIndex={-1} aria-hidden loading="lazy" className="pointer-events-none h-[1123px] w-[794px] origin-top-left scale-[0.4] border-0 bg-white" />
            </Link>
          ) : <MakeCv />}
          {approved && <p className="mt-3 max-w-[318px] text-sm text-quiet">Every CV I write for a job starts from this page.</p>}
          {approved && <Link href="/you/profiles" className="flex min-h-11 max-w-[318px] items-center link text-sm">{profiles?.behind ? "Your CV has changed. Update your LinkedIn and other profiles" : profiles?.again ? `Paste ${profiles.again === 1 ? "one text" : `${profiles.again} texts`} again on your profiles` : "Use it on LinkedIn and other sites"}</Link>}
        </section>
        <div className="min-w-0 max-w-reading lg:col-start-1 lg:row-start-1"><Notes notes={notes}><VisaFacts key={JSON.stringify(visas)} visas={visas} /></Notes></div>
      </div>
      <Section id="want" title="What I look for" intro="I look for these. A job that breaks one of your limits goes to the bottom of the list, and says which." className="first-of-type:border-t first-of-type:pt-10"><div className="max-w-reading"><Want key={JSON.stringify(search)} search={search} years={notes.years} doctorate={Boolean(notes.doctorate)} avoided={avoided.map((company) => company.name)} /></div></Section>
      <Section id="details" title="How employers reach you"><div className="max-w-reading"><Notes notes={notes} details /></div></Section>
      <div>
        {toldMe > 0 && <Fold id="told" title={<h2>What you have told me</h2>} side={many(toldMe, "thing")}><ToldMe {...told} /></Fold>}
        <Fold id="learn" title={<h2>What to learn next</h2>} side={gaps.gaps.length ? `${gaps.gaps.length} to learn` : undefined}><Learn at={at} gaps={gaps} plan={plan} /></Fold>
        <Fold id="people" title={<h2>People who can help</h2>} side={network ? many(network.companies.reduce((sum, { people }) => sum + people.length, 0), "person", "people") : "Nobody added yet"}><PeopleWhoCanHelp network={network} /></Fold>
        {outcomes && <Fold id="working" title={<h2>What is working</h2>} side={`${outcomes.stops.sent} sent`}><Working outcomes={outcomes} /></Fold>}
        <Fold id="add" title={<h2>What your CV is missing</h2>}><Add hasGithub={Boolean(contactFrom(readOwn(inRoot("cv.md")) ?? "").github)} /></Fold>
        {corrections.length > 0 && <Fold id="learned" title={<h2>What you have corrected</h2>} side={many(corrections.length, "thing")}><p className="mb-3 max-w-reading text-sm text-quiet">Remove one and I forget it, with everything I changed because of it.</p><Learned corrections={corrections} /></Fold>}
        <Fold id="copy" title={<h2>Keep a copy</h2>} side={saved.length ? `Last saved on ${new Date(saved[0].at).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}` : "No copy yet"}><Backup at={at} folder={folder} shown={shortPath(folder)} copies={saved} /></Fold>
      </div>
    </Page>
  );
}
