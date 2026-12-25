import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Page } from "@/components/ui/page";

export default function NotFound() {
  return <Page title="There is nothing here" intro="It may have closed, or the link is old."><Link href="/" className={buttonVariants()}>Go to Today</Link></Page>;
}
