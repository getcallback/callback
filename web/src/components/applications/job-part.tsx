import { siteName } from "@/components/companies/company-row";
import { NewThere } from "@/components/companies/new-there";
import Link from "next/link";
import { Prose } from "@/components/ui/prose";
import { papersLine } from "@/lib/their-language.mjs";
import { readable } from "@/lib/money.mjs";
import { worksOn } from "@/lib/new-there.mjs";
import { ended } from "@/lib/typeset.mjs";
import { placeName } from "@/lib/you/start.mjs";
import type { Application, Evaluation, Kit, Person } from "@/lib/agent/types";
import { onDay } from "./band";

/** What I looked at and when, then what came of it. A study from before I kept the day only has the second part. */
export function real({ checked, legitimacy: { tier, doubt } }: Pick<Evaluation, "checked" | "legitimacy">, url: string) {
  const site = siteName(url);
  const looked = !checked ? "" : `${checked.open_on ? `I opened this post ${onDay(checked.open_on)} and it was taking applications.` : `I studied this post ${onDay(checked.on)}, but could not open its page to see if it is still taking applications.`} ${checked.own_page ? `The employer runs the page it is on, ${site}.` : `It is on ${site}, which is not the employer’s own page.`} `;
  return looked + (doubt?.what ?? (tier === "High Confidence" ? "I found no sign that the post is fake." : tier === "Suspicious" ? "What I found suggests it may not be real." : "Nothing I found outside the post shows that this employer and this job are real. Look them up before you apply."));
}
/** Whether they may do the job where it is, and what the public list says about the employer. Said only when it is a question. */
function permission({ where, work_auth: auth, visa_record: record }: Evaluation, applied: boolean) {
  if (!where || !auth || auth === "not_needed") return null;
  const place = where.countries.map(placeName).join(" or ") || "that country";
  const said = auth === "sponsors" ? `It is in ${place}, and the post offers help with a visa: ${ended(`“${where.permission_quote}”`)}`
    : auth === "no_sponsorship" ? `It is in ${place}, and the post limits who can have it: ${ended(`“${where.permission_quote}”`)} Skip it unless that sentence leaves you in.`
    : `It is in ${place}, and the post does not say if they sponsor a visa.${record || applied ? "" : " Ask before you spend time on it."}`;
  return record ? `${said} ${record}` : said;
}

const MATCH = { strong: { word: "You have it", tone: "text-good" }, partial: { word: "Partly", tone: "text-careful" }, none: { word: "Not shown", tone: "text-careful" } } as const;

/** What the report of a job they applied to without me says. See recordJob() in agent/evaluate.mjs. */
const BY_HAND = "Added by hand after applying.";

/** `study`: the long text from before a study had parts. */
export function JobPart({ application, kit, people, post, study, pay }: { application: Application; kit: Kit | null; people: Person[]; post: string | null; study: string | null; pay: React.ReactNode }) {
  const evaluation = kit?.evaluation;
  const saved = post && <details className="border-y border-line"><summary className="py-3 font-semibold">The post, as I saved it</summary><p className="whitespace-pre-line break-words pb-6 text-sm">{post.replace(/\*\*/g, "")}</p></details>;
  if (!evaluation && (kit?.job_id || study?.includes(BY_HAND))) {
    return <div className="max-w-reading space-y-6"><p>You applied to this one yourself, so I have only read the post. Before an interview, open <Link href={`/interviews?application=${application.n}`} className="link">Interviews</Link> and I will study them for you.</p>{saved}</div>;
  }
  if (!evaluation) {
    return (
      <div className="max-w-reading space-y-6">
        <p>{study ? "This study is from an earlier version of Callback." : "I have not studied this job."}{application.job_id && /^(ready|looked)$/.test(application.stage) && <> Press &ldquo;Get my application ready&rdquo; and I {study ? "study it again" : "do"}.</>}</p>
        <div>
          {study && <details className="border-t border-line last:border-b"><summary className="py-3 font-semibold">The full study</summary><div className="pb-6 pt-1"><Prose>{study}</Prose></div></details>}
          {saved}
        </div>
      </div>
    );
  }
  const language = papersLine(post, kit?.letter);
  const may = permission(evaluation, !/^(ready|looked)$/.test(application.stage));
  const pages = [...new Set(Object.values(kit?.research ?? {}).flatMap((facts) => (Array.isArray(facts) ? facts.map((fact) => fact.source) : [])).filter((href) => URL.canParse(href)))];
  return (
    <div className="@container max-w-reading space-y-10">
      <div>
        <p className="text-lg leading-relaxed">{evaluation.verdict}</p>
        {evaluation.close_to && <p className="mt-3 text-pretty text-sm text-quiet">You would work on {worksOn(evaluation.close_to)}. The post says: {ended(`“${evaluation.close_to.quote}”`)}</p>}
        {application.rescored && <p className="mt-3 text-pretty text-sm text-quiet">{application.rescored.why && `${ended(application.rescored.why)} `}{application.rescored.words}</p>}
      </div>
      <NewThere research={kit?.research} write={/^(ready|looked|applied)$/.test(application.stage)} hiring />
      <div>
        <h3 className="font-semibold">What they ask for, and your proof</h3>
        <ul role="list" className="rows">
          {evaluation.needs.map((need) => (
            <li key={need.need} className="grid items-baseline gap-x-6 gap-y-1 text-sm @sentence:grid-cols-[13rem_minmax(0,1fr)_auto]">
              <span className="font-semibold">{need.need}{need.importance === "must" && <span className="block text-xs font-normal text-quiet">Must have</span>}</span>
              <span>{need.proof ?? <span className={need.importance === "must" ? "text-careful" : "text-quiet"}>{need.match === "partial" ? "Your CV comes close, but no work in it shows this." : "Nothing in your CV shows this."}</span>}</span>
              {(need.proof || need.match !== "none") && <span className={`text-xs font-medium @sentence:text-right ${MATCH[need.match].tone}`}>{MATCH[need.match].word}</span>}
            </li>
          ))}
        </ul>
        {!kit?.cv && /^(ready|looked)$/.test(application.stage) && evaluation.needs.some(({ match }) => match === "none") && <p className="mt-3 text-sm text-quiet">Have you done any of what your CV does not show? <Link href="/you/work#add" className="link">Tell me about it</Link></p>}
      </div>
      {may && <div><h3 className="font-semibold">Can you work there?</h3><p className="mt-3">{may}</p></div>}
      {language && <div><h3 className="font-semibold">Language</h3><p className="mt-3">{language}</p></div>}
      <div>
        <h3 className="font-semibold">Pay</h3>
        <p className="mt-3">{evaluation.pay.stated ? `The post says ${evaluation.pay.stated.replace(/\.$/, "")}.` : "The post gives no pay."} {readable(evaluation.pay.market)}</p>
        {evaluation.pay.more && <p className="mt-2">What I found is more than you planned to ask for, so I leave any question about pay on their form to you.</p>}
        {pay && <div className="mt-4">{pay}</div>}
      </div>
      <div>
        <details className="border-t border-line">
          <summary className="py-3 font-semibold">The rest of what I found</summary>
          <div className="space-y-10 pb-6 pt-1">
            {evaluation.gaps.length > 0 && (
              <div>
                <h3 className="font-semibold">What they may ask you about</h3>
                <dl className="mt-3 space-y-4">
                  {evaluation.gaps.map((gap) => <div key={gap.gap}><dt className="font-semibold">{gap.gap}</dt><dd>{gap.answer}</dd></div>)}
                </dl>
              </div>
            )}
            <div className="grid gap-x-10 gap-y-6 wrap-anywhere @sentence:grid-cols-2">
              <div><h3 className="font-semibold">What to ask them first</h3><ul role="list" className="rows text-sm">{(evaluation.ask_first ?? []).map((ask) => <li key={ask}>{ask}</li>)}</ul></div>
              <div><h3 className="font-semibold">Your level</h3><p className="mt-3 text-sm">{evaluation.level_plan}</p></div>
              <div><h3 className="font-semibold">What could go wrong</h3><ul role="list" className="rows text-sm">{evaluation.risks.map((risk) => <li key={risk}>{risk}</li>)}</ul></div>
              <div><h3 className="font-semibold">Is it real?</h3><p className="mt-3 text-sm">{real(evaluation, application.url)}</p>{evaluation.legitimacy.tier !== "High Confidence" && <ul role="list" className="rows text-sm">{evaluation.legitimacy.signals.map((sign) => <li key={sign}>{sign}</li>)}</ul>}</div>
            </div>
          </div>
        </details>
        {pages.length > 0 && <details className="border-t border-line"><summary className="py-3 font-semibold">Where I found what I say about them</summary><ul role="list" className="pb-4 text-sm">{pages.map((href) => <li key={href}><a href={href} target="_blank" rel="noreferrer" className="link block truncate py-1 @max-reading:py-3">{href.replace(/^https?:\/\/(www\.)?/, "")}</a></li>)}</ul></details>}
        {saved}
      </div>
      {/[\p{L}\p{N}]/u.test(application.company) && <p className="flex flex-wrap gap-x-6 gap-y-2 text-sm font-semibold text-link">
        <Link href={`/companies?company=${encodeURIComponent(application.company)}`} className="link min-w-0 content-center finger:min-h-11">{people.length ? `More about ${application.company}, and ${people.length} ${people.length === 1 ? "person" : "people"} there` : `More about ${application.company}`}</Link>
      </p>}
    </div>
  );
}
