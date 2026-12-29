import type { PayWords, Plan, Target } from "@/lib/interviews/types";
import { WithGaps } from "./feedback";
import { FoldRow } from "./pane";

const Under = ({ title, children }: { title: string; children: React.ReactNode }) => <div><h4 className="font-semibold">{title}</h4>{children}</div>;
/** A question, and what they can say to it. */
const Asked = ({ ask, children }: { ask: string; children: React.ReactNode }) => <li><p className="font-medium">{ask}</p><p className="mt-1">{children}</p></li>;

/** What my study of the job says they ask about, and which work of theirs answers it. */
export const Likely = ({ questions, gaps, why = false }: Pick<Target, "questions" | "gaps"> & { why?: boolean }) => (
  <ul role="list" className="rows">
    {questions.map((q) => <Asked key={q.question} ask={q.question}>{q.use}{why && <span className="mt-1 block text-sm text-quiet">{q.why}</span>}</Asked>)}
    {gaps.map((g) => <Asked key={g.gap} ask={g.gap}>{g.answer}</Asked>)}
  </ul>
);

/** All of it in the order they need it: what to say, what they will ask, what to ask them, and pay. The plan for this talk has the best questions. Without one, those of my study are here. */
export function ReadBefore({ plan, target: { questions, gaps }, pay, asks }: { plan: Plan | null; target: Target; pay: PayWords | null; asks: string[] }) {
  const more = questions.length + gaps.length;
  return (
    <section>
      <h3 className="text-lg font-semibold">Read this 15 minutes before</h3>
      <div className="mt-4 space-y-6">
        {plan && <Under title="Say this first">
          <p className="mt-3 border-l-2 border-line pl-4 text-lg leading-relaxed"><WithGaps text={plan.anchor} /></p>
          <ul role="list" className="mt-3 space-y-1">{plan.remember.map((line) => <li key={line} className="letters"><WithGaps text={line} /></li>)}</ul>
        </Under>}
        {(plan || more > 0) && <Under title="They will likely ask">
          {plan ? <ul role="list" className="rows">{plan.likely.map((q) => <Asked key={q.question} ask={q.question}>&ldquo;<WithGaps text={q.open_with} />&rdquo;</Asked>)}</ul> : <Likely questions={questions} gaps={gaps} why />}
          {plan && more > 0 && <FoldRow title={`${more} more they may ask, and what answers ${more === 1 ? "it" : "them"}`}><Likely questions={questions} gaps={gaps} why /></FoldRow>}
        </Under>}
        <Under title="Ask them"><ul role="list" className="rows">{(plan?.ask_them ?? asks).map((q) => <li key={q}><p className="letters">{q}</p></li>)}</ul></Under>
        {pay && <Under title="Pay, if it comes up">
          <ul role="list" className="rows">
            <Asked ask="When they ask what pay you want">&ldquo;{pay.say}&rdquo;</Asked>
            <Asked ask="When they ask what you earn now">&ldquo;{pay.now}&rdquo;</Asked>
          </ul>
        </Under>}
        <p className="text-sm text-quiet">A fast heartbeat before you start is your body getting ready. You do not have to calm down first.</p>
      </div>
    </section>
  );
}
