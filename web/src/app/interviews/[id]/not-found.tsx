import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Empty } from "@/components/ui/note";

export default function NotFound() {
  return (
    <div className="px-5 md:px-12">
      <Empty title="This practice is not here." action={<Link href="/interviews" className={buttonVariants()}>See your interviews</Link>}>It was deleted, or the link is wrong.</Empty>
    </div>
  );
}
