import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { readInterviews } from "@/lib/interviews/server";
import { openTitle } from "@/lib/interviews/words.mjs";
import { InterviewsScreen } from "@/components/interviews/interviews-screen";
import { preparesFirst, readUser } from "@/lib/you/server";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const trackIn = ({ track }: Awaited<Props["searchParams"]>) => (typeof track === "string" ? track : null);

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const asked = await searchParams;
  const address = new URLSearchParams(Object.entries(asked).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  return { title: openTitle(address, await readInterviews(trackIn(asked))) };
}
export const dynamic = "force-dynamic";

export default async function InterviewsPage({ searchParams }: Props) {
  if (readUser() === null && !preparesFirst()) redirect("/start");
  return <InterviewsScreen {...await readInterviews(trackIn(await searchParams))} />;
}
