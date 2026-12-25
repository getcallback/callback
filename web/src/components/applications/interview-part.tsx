import Link from "next/link";
import { FoldRow } from "@/components/interviews/pane";
import { buttonVariants } from "@/components/ui/button";
import type { Kit } from "@/lib/agent/types";

/** `practise`: the header's main button does something else, so this part brings its own. */
export function InterviewPart({ n, kit, practise }: { n: string; kit: Kit | null; practise: boolean }) {
  const plan = kit?.evaluation?.interview;
  return (
    <div className="max-w-reading space-y-6">
      {plan && (
        <>
          <div><h3 className="font-semibold">The rounds</h3><ol className="mt-1 list-decimal space-y-1 pl-5 marker:normal-nums marker:text-quiet">{plan.rounds.map((round) => <li key={round}>{round}</li>)}</ol></div>
          <div>
            <h3 className="font-semibold">What they will ask</h3>
            <ul className="divide-y divide-line">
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
