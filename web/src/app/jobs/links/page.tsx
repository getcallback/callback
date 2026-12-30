import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { LinksScreen } from "@/components/job-list/links-screen";
import { Page } from "@/components/ui/page";
import { agent } from "@/lib/agent/server";
import type { JobLinks } from "@/lib/agent/types";
import { callbackRoot } from "@/lib/callback";
import { typeset } from "@/lib/typeset.mjs";
import { readUser } from "@/lib/you/server";

export const metadata: Metadata = { title: "On sites I may not read, Jobs" };

export default async function LinksPage() {
  await connection();
  if (readUser() === null) redirect("/start");
  const { linksPage } = await agent<{ linksPage(root: string): JobLinks }>("links");
  const { links, passed, none } = linksPage(callbackRoot());
  return (
    <Page back={{ href: "/jobs", label: "Jobs" }} title="On sites I may not read" intro={links.length > 0 && "These sites keep software out, so I never open them. I know these jobs from an open job index, and their titles and places fit you. Open the ones you like. When you paste a post here, I read it like any other job."}>
      <LinksScreen links={typeset(links)} passed={typeset(passed)} none={none} />
    </Page>
  );
}
