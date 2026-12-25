import type { Metadata } from "next";
import Link from "next/link";
import { CvScreen } from "@/components/cv-page/cv-screen";
import { buttonVariants } from "@/components/ui/button";
import { Empty } from "@/components/ui/note";
import { openCv } from "@/lib/cv-page/server";

export const metadata: Metadata = { title: "Your CV" };

export default async function YourCvPage() {
  const file = await openCv(null);
  if (file) return <CvScreen file={file} job={null} />;
  return (
    <div className="px-5 md:px-12">
      <Empty title="You have not approved a CV yet." action={<Link href="/you" className={buttonVariants()}>Open You</Link>}>Every CV I write for a job starts from one you approve. It opens here once you have.</Empty>
    </div>
  );
}
