import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { callbackRoot } from "@/lib/callback";
import { interviews, roundOf } from "@/lib/interviews/server";
import { PracticeScreen } from "@/components/interviews/practice";
import { RealScreen } from "@/components/interviews/real-screen";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const session = (await interviews()).loadSession((await params).id, callbackRoot());
  const held = session && await roundOf(session);
  return { title: [held?.round.name, session?.job?.company, session?.kind === "real" ? "Your interview" : "Interview practice"].filter(Boolean).join(", ") };
}

export default async function InterviewPage({ params }: Props) {
  const { id } = await params;
  const agent = await interviews();
  const root = callbackRoot();
  const found = agent.loadSession(id, root);
  if (!found) notFound();
  const session = agent.viewSession(found, root);
  const held = await roundOf(session);
  if (session.kind === "plan") redirect(`/interviews?application=${session.job?.n}`);
  if (session.kind === "real") return <RealScreen initial={session} roundName={held?.round.name ?? null} />;
  if (!held) notFound();
  return <PracticeScreen initial={session} {...held} />;
}
