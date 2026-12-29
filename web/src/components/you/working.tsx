import Link from "next/link";
import type { Outcomes, Stops } from "@/lib/you/types";

const SCORES = {
  separating: "You get further with the jobs I score higher. You can trust my scores.",
  inverted: "Jobs I scored lower have gone better for you. When a job feels right, do not go by my score.",
  flat: "My scores do not show yet which companies will interview you.",
  insufficient: null,
};
/** The engine writes a range as "4.0-4.4", "<3.5" or ">=4.5". */
const range = (band: string) => band.replace(/^>=(.+)/, "$1 or more").replace(/^</, "under ").replace("-", " to ");

const WROTE = {
  first: "It has gone better when you wrote to somebody at the company before you applied.",
  only: "So far it has gone better when you only applied, and wrote to nobody at the company first.",
  none: "It has made no clear difference yet whether you wrote to somebody at the company before you applied.",
};

const STOPS = {
  sent: { says: "Most of your applications stop before anyone has spoken to you.", then: "This happens to many people, and it is not about how you interview. What you can change is which jobs you pick and what the top of your CV shows.", href: "/jobs", go: "See the jobs that fit best" },
  call: { says: "Your CV gets you the first call, and most stop there.", then: "So your CV works. Practise the first call.", href: "/interviews", go: "Practise the first call" },
  rounds: { says: "You reach the later rounds, and few of them end in an offer.", then: "So your CV and your first calls work. Go over the last rounds with me, and practise the kind that went worst.", href: "/interviews", go: "Go over an interview" },
};

/** The step where applications stop, or that there are too few to say. Counts, and never a verdict on few. */
function WhereItStops({ stops: { sent, steps: [first, second, third], at, early } }: { stops: Stops }) {
  const found = at && STOPS[at];
  return (
    <div>
      <p>{found ? `${found.says} ${found.then}` : early ? "It is too early to say at which step your applications stop." : "No step stands out as the one where your applications stop."}</p>
      <p className="mt-1 text-sm text-quiet">
        You sent {sent}.{sent > 1 && ` An application counts when the company answers or after a month, and ${first.came || "none"} ${first.came === 1 ? "does" : "do"} so far.`}{" "}
        {early ? `I can tell you more after ${early}.` : `${first.passed} led to a call or a test.`}
        {!early && second.came > 0 && ` Of ${second.came} where I know how the first call or the test ended, ${second.passed} went on to later rounds.`}
        {!early && third.came > 0 && ` Of ${third.came} that finished the later rounds, ${third.passed} ended in an offer.`}
      </p>
      {found && <Link href={found.href} className="link inline-flex min-h-11 items-center text-sm">{found.go}</Link>}
    </div>
  );
}

/** Only what the engine found enough outcomes for. The page leaves this out until there is something. */
export function Working({ outcomes: { stops, scores, wrote, bands, kinds, all } }: { outcomes: Outcomes }) {
  return (
    <div className="max-w-reading space-y-4">
      <WhereItStops stops={stops} />
      {SCORES[scores] && (
        <div>
          <p>{SCORES[scores]}</p>
          <table className="mt-3 w-full text-left">
            <caption className="sr-only">Applications that led to an interview, by my score</caption>
            <thead className="sr-only"><tr><th scope="col">My score</th><th scope="col">Led to an interview</th></tr></thead>
            <tbody>{bands.map(({ band, sent, interviews }) => <tr key={band} className="border-b border-line align-baseline"><th scope="row" className="py-3 pr-6 font-normal">Scored {range(band)}</th><td className="whitespace-nowrap text-right font-semibold">{interviews} of {sent} interviewed you</td></tr>)}</tbody>
          </table>
        </div>
      )}
      {kinds.map(({ name, sent, interviews }) => <p key={name}>{name} jobs interview you more often: {interviews} of {sent}, against {all!.interviews} of {all!.sent} for everything you sent.</p>)}
      {wrote && (
        <div>
          <p>{WROTE[wrote.better ?? "none"]}</p>
          <p className="mt-1 text-sm text-quiet">When you wrote first, {wrote.first.interviews} of {wrote.first.sent} led to a call or a test. When you only applied, {wrote.only.interviews} of {wrote.only.sent}. I leave out the ones where you wrote on the same day or later.</p>
        </div>
      )}
      {(SCORES[scores] || wrote || kinds.length > 0) && <p className="text-sm text-quiet">To compare, I count only the ones that ended or reached an interview. This does not change which jobs I show you.</p>}
    </div>
  );
}
