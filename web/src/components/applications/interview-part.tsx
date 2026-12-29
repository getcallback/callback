import Link from "next/link";
import { FoldRow } from "@/components/interviews/pane";
import { buttonVariants } from "@/components/ui/button";
import type { Kit } from "@/lib/agent/types";
import { today } from "./band";

/** `practise`: the header's main button does something else, so this part brings its own. */
export function InterviewPart({ n, kit, practise }: { n: string; kit: Kit | null; practise: boolean }) {
  const plan = kit?.evaluation?.interview;
  // "I found no description of their interview steps. These are the likely ones." is no round.
  const [told, rounds] = [plan?.rounds.filter((round) => /^I /.test(round)) ?? [], plan?.rounds.filter((round) => !/^I /.test(round)) ?? []];
  const next = kit?.interview?.round_name && kit.interview.on && kit.interview.on >= today() && !kit.interview.off ? kit.interview.round_name : null;
  return (
    <div className="max-w-reading space-y-6">
      {plan && (
        <>
          <div>{next && <p className="mb-6"><strong>Next round: {next}.</strong> <Link href={`/interviews?application=${n}`} className="link">See what comes up in it</Link>. What follows is about all the rounds.</p>}<h3 className="font-semibold">The rounds</h3>{told.map((line) => <p key={line} className="mt-1 text-quiet">{line}</p>)}<ol className="mt-1 list-decimal space-y-1 pl-5 marker:normal-nums marker:text-quiet">{rounds.map((round) => <li key={round}>{round}</li>)}</ol></div>
          <div>
            <h3 className="font-semibold">The questions</h3>
            <ul role="list" className="divide-y divide-line">
              {plan.questions.map((question) => (
                <li key={question.question}>
                  <FoldRow title={question.question} className="space-y-2 text-sm"><p><span className="font-semibold">Why they ask. </span>{question.why}</p><p><span className="font-semibold">Answer with. </span>{question.use}</p></FoldRow>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
      {practise && <Link href={`/interviews?application=${n}`} className={buttonVariants({ variant: "secondary" })}>{plan ? "Practise these" : "Practise for this interview"}</Link>}
    </div>
  );
}
