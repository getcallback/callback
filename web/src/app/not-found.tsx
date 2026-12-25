import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Page } from "@/components/ui/page";

export default function NotFound() {
  return <Page title="There is nothing here" intro="The link may be old, or the job has closed."><Link href="/" className={buttonVariants()}>Go to Today</Link></Page>;
}
