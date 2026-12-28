import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CvScreen } from "@/components/cv-page/cv-screen";
import { buttonVariants } from "@/components/ui/button";
import { Empty } from "@/components/ui/note";
import { Page } from "@/components/ui/page";
import { openCv } from "@/lib/cv-page/server";
import { readUser } from "@/lib/you/server";

export const metadata: Metadata = { title: "Your CV" };

export default async function YourCvPage() {
  if (!readUser()) redirect("/start");
  const file = await openCv(null);
  if (file) return <CvScreen file={file} job={null} />;
  return (
    <Page back={{ href: "/you", label: "You" }} title="Your CV">
      <Empty title="You have not approved a CV yet." action={<Link href="/you" className={buttonVariants()}>Open You</Link>}>Every CV I write for a job starts from one you approve. It opens here once you have.</Empty>
    </Page>
  );
}
