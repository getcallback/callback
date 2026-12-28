import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ApplyScreen, Header } from "@/components/apply/apply-screen";
import { buttonVariants } from "@/components/ui/button";
import { agent, kits, readApplications } from "@/lib/agent/server";
import { whereToWrite } from "@/lib/apply/where-to-write.mjs";
import { callbackRoot } from "@/lib/callback";
import { whyKept } from "@/lib/you/server";
import { unnamed } from "@/lib/applications.mjs";

type Props = { params: Promise<{ n: string }> };

const find = async (n: string) => (await readApplications()).find((entry) => entry.n === n) ?? null;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const application = await find((await params).n);
  return { title: application ? unnamed(`Apply to ${application.company}`) : "There is nothing here" };
}

export default async function ApplyPage({ params }: Props) {
  const { n } = await params;
  const application = await find(n);
  if (!application) notFound();
  const back = (label: string) => <Link href={`/applications/${n}`} className={buttonVariants({ variant: "primary" })}>{label}</Link>;
  if (["applied", "interview", "offer"].includes(application.stage)) return <Header application={application} heading="You have applied for this one" text="I will not fill in the form twice.">{back("See the application")}</Header>;
  const kit = (await kits()).loadKit(n, callbackRoot());
  if (!kit?.cv) return <Header application={application} heading="This one is not ready yet" text="I write your CV, letter and answers first. Then I can fill in the form.">{back("See the application")}</Header>;
  const kept = await whyKept(n);
  // The one reason that is put right somewhere else.
  const settings = kept?.includes("Settings page") && <Link href="/settings#update" className={buttonVariants()}>Open Settings</Link>;
  if (kept !== null) return <Header application={application} heading="Your CV cannot go out yet" text={`Everything is written, but I could not bring your CV up to date. ${kept}`}>{settings || back("See the application")}</Header>;
  const { loadPost } = await agent<{ loadPost(id: string, root: string): string | null }>("job-reads");
  return <ApplyScreen application={application} says={kit.job_id ? whereToWrite(loadPost(kit.job_id, callbackRoot())) : null} />;
}
