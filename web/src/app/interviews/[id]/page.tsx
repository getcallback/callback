import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { readApplications } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { interviews, openSession, roundOf } from "@/lib/interviews/server";
import { thanksOf } from "@/lib/interviews/words.mjs";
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
  const session = await openSession(id);
  if (!session) notFound();
  const held = await roundOf(session);
  if (session.kind === "plan") redirect(`/interviews?application=${session.job?.n}`);
  if (session.kind === "real") {
    const application = (await readApplications()).find(({ n }) => n === session.job?.n);
    return <RealScreen initial={session} roundName={held?.round.name ?? null} thanks={application ? thanksOf(application) : null} />;
  }
  if (!held) notFound();
  const day = session.job?.n ? (await interviews()).loadTarget(session.job.n, callbackRoot())?.day ?? null : null;
  return <PracticeScreen initial={session} {...held} day={day} />;
}
