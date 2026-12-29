import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CvScreen } from "@/components/cv-page/cv-screen";
import { NoCv } from "@/components/cv-page/no-cv";
import { kits, questions, readApplications } from "@/lib/agent/server";
import { callbackRoot } from "@/lib/callback";
import { openCv, withSources } from "@/lib/cv-page/server";
import { unnamed } from "@/lib/applications.mjs";

type Props = { params: Promise<{ n: string }> };

const find = async (n: string) => (/^\d{1,6}$/.test(n) ? (await kits()).loadKit(n, callbackRoot()) : null);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const kit = await find((await params).n);
  return { title: kit ? unnamed(`Your CV for ${kit.company}`) : "There is nothing here" };
}

export default async function ApplicationCvPage({ params }: Props) {
  const { n } = await params;
  const kit = await find(n);
  if (!kit) notFound();
  const file = await openCv(n);
  if (!file || !kit.cv) return <NoCv n={n} jobId={kit.job_id} company={kit.company} />;
  const application = (await readApplications()).find((one) => one.n === n);
  const checks = application ? (await questions()).linesToAsk(application, callbackRoot()) : [];
  return <CvScreen key={n} file={file} job={{ n, jobId: kit.job_id, company: kit.company, title: kit.title, asks: kit.cv.asks ?? [], leftOut: await withSources(kit.cv.left_out ?? [], file.cv), untrue: (kit.cv.untrue ?? []).map(({ line }) => line), checks, told: kit.cv.told }} />;
}
