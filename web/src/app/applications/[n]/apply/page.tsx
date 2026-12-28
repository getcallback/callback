import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ApplyScreen, Header } from "@/components/apply/apply-screen";
import { buttonVariants } from "@/components/ui/button";
import { kits, readApplications } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { mayLeave } from "@/lib/you/server";
import { unnamed } from "@/lib/applications.mjs";

type Props = { params: Promise<{ n: string }> };

const find = async (n: string) => (await readApplications()).find((entry) => entry.n === n) ?? null;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const application = await find((await params).n);
  return { title: application ? unnamed(`Apply to ${application.company}`) : "Apply" };
}

export default async function ApplyPage({ params }: Props) {
  const { n } = await params;
  const application = await find(n);
  if (!application) notFound();
  const back = (label: string) => <Link href={`/applications/${n}`} className={buttonVariants({ variant: "primary" })}>{label}</Link>;
  if (["applied", "interview", "offer"].includes(application.stage)) return <Header application={application} heading="You have applied for this one" text="I will not fill in the form twice.">{back("See the application")}</Header>;
  if (!(await kits()).loadKit(n, callbackRoot())?.cv || !await mayLeave(n)) return <Header application={application} heading="This one is not ready yet" text="I write your CV, letter and answers first. Then I can fill in the form.">{back("See the application")}</Header>;
  return <ApplyScreen application={application} />;
}
