import type { Metadata } from "next";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Page } from "@/components/ui/page";

export const metadata: Metadata = { title: "There is nothing here" };

export default function NotFound() {
  return <Page narrow news title="There is nothing here" intro="The link may be old, or the job has closed."><Link href="/" className={buttonVariants()}>Go to Today</Link></Page>;
}
