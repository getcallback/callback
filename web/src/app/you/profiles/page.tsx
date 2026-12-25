import type { Metadata } from "next";
import fs from "node:fs";
import { connection } from "next/server";
import { ProfilesScreen } from "@/components/profiles/profiles-screen";
import { Page } from "@/components/ui/page";
import { agent } from "@/lib/agent/server";
import type { Profiles } from "@/lib/agent/types";
import { callbackRoot } from "@/lib/callback";
import { inRoot } from "@/lib/you/server";

export const metadata: Metadata = { title: "Your profiles" };

export default async function ProfilesPage() {
  await connection();
  const at = new Date().toISOString();
  const { profileSites } = await agent<{ profileSites(root: string): Profiles | null }>("profiles");
  return (
    <Page back={{ href: "/you", label: "You" }} title="Your profiles" intro="Written from your CV, for you to paste in. I never open these sites for you.">
      <ProfilesScreen at={at} profiles={profileSites(callbackRoot())} hasCv={fs.existsSync(inRoot("data/cv-approved.json"))} />
    </Page>
  );
}
