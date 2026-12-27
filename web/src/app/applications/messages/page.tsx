import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { readEmployer } from "@/app/api/companies/load";
import { Send, SentToday, Write } from "@/components/applications/message";
import { buttonVariants } from "@/components/ui/button";
import { Empty } from "@/components/ui/note";
import { Page } from "@/components/ui/page";
import { readMessages } from "@/lib/agent/server";
import { toWhom, unnamed } from "@/lib/applications.mjs";

export const metadata: Metadata = { title: "Follow-ups" };

/** Every follow-up that is due, one below the other, so sending them takes no walking about. */
export default async function MessagesPage() {
  await connection();
  const messages = await Promise.all((await readMessages()).map(async (entry) => ({ ...entry, people: (await readEmployer(entry.application.company)).people })));
  if (!messages.length) return <Page title="Follow-ups"><Empty title="No follow-ups today." action={<Link href="/" className={buttonVariants({ variant: "secondary" })}>Back to Today</Link>}>When one is due, you will see it on Today.</Empty></Page>;
  return (
    <Page back={{ href: "/", label: "Today" }} title="Follow-ups" intro="None of these is urgent. Send the ones you still want to send. After two weeks I stop showing the others.">
      <ul className="max-w-reading space-y-10">
        {messages.map(({ application, kit, message, people }, at) => (
          <li key={application.n}>
            <h2 className="mb-3 font-semibold"><Link href={`/applications/${application.n}`} className="hover:underline">{application.title}</Link> <span className="font-normal text-quiet">{unnamed(application.company)}</span></h2>
            {message ? <Send application={application} replies={kit?.replies} message={message} people={people} main={at === 0} />
              : application.due && application.message && "on" in application.message ? <Write n={application.n} company={application.company} purpose={application.message.purpose} first={toWhom(kit, application.message.purpose, application.sent.length)} people={people} main={at === 0} />
              : <SentToday application={application} />}
          </li>
        ))}
      </ul>
    </Page>
  );
}
