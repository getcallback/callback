import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Page } from "@/components/ui/page";

export default function NotFound() {
  return <Page narrow news title="This practice is not here" intro="It was deleted, or the link is wrong."><Link href="/interviews" className={buttonVariants()}>See your interviews</Link></Page>;
}
