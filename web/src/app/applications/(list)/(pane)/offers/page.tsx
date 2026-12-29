import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CompareOffers } from "@/components/applications/compare-offers";
import { agent, readApplications } from "@/lib/agent/server";
import type { Application, Weighed } from "@/lib/agent/types";
import { callbackRoot } from "@/lib/callback";
import { readOffers } from "@/lib/offers.mjs";
import { typeset } from "@/lib/typeset.mjs";

export const metadata: Metadata = { title: "Your offers beside each other" };

export default async function OffersPage() {
  const applications = await readApplications();
  const offers = readOffers(applications);
  if (offers.length < 2) redirect("/applications");
  const { weighed } = await agent<{ weighed(applications: Application[], root: string): Weighed | null }>("weigh");
  return <CompareOffers offers={offers} weighed={typeset(weighed(applications, callbackRoot()))} />;
}
