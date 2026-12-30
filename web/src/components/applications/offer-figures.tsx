import type { OfferFigures, Signs } from "@/lib/agent/types";
import { answerWords, unnamed } from "@/lib/applications.mjs";
import { money } from "@/lib/money.mjs";
import { longDay } from "@/lib/interviews/words.mjs";
import { leftOut, months, noticeOf, notSalary, sharesWorth } from "@/lib/offers.mjs";
import { capital, ended } from "@/lib/typeset.mjs";

const lower = (text: string) => text[0].toLowerCase() + text.slice(1);

const Row = ({ name, value, children }: { name: string; value?: string; children?: React.ReactNode }) => (
  <div className="grid grid-cols-ends gap-x-6">
    <dt className="font-medium">{name}</dt>
    {value && <dd className="text-right font-medium tabular-nums">{value}</dd>}
    {children && <dd className="col-span-2 text-sm text-quiet">{children}</dd>}
  </div>
);

/** Where the yearly figure goes, and how I worked out the month. */
export function Money({ figures: f }: { figures: OfferFigures }) {
  const pay = (amount: number | null) => money(amount, f.currency);
  const kept = f.kept.reduce((sum, line) => sum + (line.yearly ?? 0), 0);
  const { variable_terms: variable, stock_terms: stock } = f;
  return (
    <div>
      <dl className="rows border-b border-line">
        {f.fixed !== f.paid && <Row name="Fixed pay, as they count it" value={pay(f.fixed)} />}
        <Row name="Salary, a year" value={`${f.kept.some((line) => line.guess) ? "About " : ""}${pay(f.paid)}`} />
        {variable && f.variable === 0 && <Row name="Variable, a year" value="None">The offer says there is none.</Row>}
        {variable && f.variable !== 0 && <Row name="Variable, a year" value={pay(f.variable)}>{variable.promised ? "They guarantee it." : variable.depends_on ? `Not certain. It depends on ${variable.depends_on}.` : "Not certain, and the offer does not say what it depends on."}{variable.paid && ` Paid ${lower(variable.paid)}.`}{f.month?.more ? ` If they pay all of it, you keep about ${pay(f.month.more)} after tax.` : ""}</Row>}
        {f.once.map((one) => <Row key={one.name} name={`${one.name}, once`} value={money(one.amount, one.currency)}>{one.back}</Row>)}
        {f.kept.length > 0 && <Row name="Counted in, but not paid to you as salary" value={kept ? pay(kept) : undefined}>{f.kept.map((line) => `${line.name}${line.yearly ? ` ${line.guess ? "about " : ""}${pay(line.yearly)}` : ""}`).join(", ")}</Row>}
        {stock && <Row name={f.stock ? "Shares, a year" : "Shares"} value={f.stock ? pay(f.stock) : sharesWorth(stock) ?? undefined}>{ended(stock.what)}{stock.first_months ? ` The first part is yours after ${months(stock.first_months)}` : ""}{stock.first_months && stock.years ? `, all of it after ${months(stock.years * 12)}.` : stock.years ? ` All of it is yours after ${months(stock.years * 12)}.` : stock.first_months ? "." : ""}{stock.leaving && ` ${stock.leaving}`}{stock.options && " The price in the offer comes off what a share brings you, so it is worth something only when a share is worth more than that."}{stock.last_price && " The last price is usually what investors paid for a kind of share with more rights, so yours can be worth less."}</Row>}
        {f.sure && (f.sure !== f.paid || f.unsure > 0 || leftOut(f)) && <Row name="Certain in a full year" value={pay(f.sure)}>{[notSalary(f), f.unsure > 0 && `Another ${pay(f.unsure)} comes only if they pay all of the variable part.`, leftOut(f)].filter(Boolean).join(" ")}</Row>}
      </dl>
      {f.month && (
        <details className="mt-3 text-sm">
          <summary className="text-quiet">How I worked out the month</summary>
          <ul className="mb-3 mt-1 list-disc space-y-1 pl-5">{f.month.assumed.map((line) => <li key={line}>{line}</li>)}</ul>
          <p>It is an estimate. Check it with the <a href="https://www.incometax.gov.in/iec/foportal/" target="_blank" rel="noreferrer" className="link">Income Tax Department’s calculator</a>, or ask them for a sample payslip.</p>
        </details>
      )}
    </div>
  );
}

/** Does anything in it name a day, or hold them to something? */
export const tied = ({ leaving, start_on: start, answer_by: answer, notice, probation, bond }: OfferFigures) => Boolean(leaving || start || answer || notice || probation || bond);

/** Getting out of the job they have, and what would tie them to this one. */
export function Ties({ figures: f, at, company }: { figures: OfferFigures; at: string | null; company: string }) {
  const { leaving, notice, probation, bond, start_on: start, answer_by: answer } = f;
  return (
    <dl className="rows max-w-reading">
      {answer && <Row name="They want your answer by" value={capital(answerWords({ answer_by: answer, answer_at: at }))} />}
      {start && <Row name="They want you to start on" value={longDay(start)} />}
      {leaving?.resigned && <Row name="Your last day where you work now" value={longDay(leaving.last_day)} />}
      {leaving && !leaving.resigned && (
        <Row name="Your notice where you are now" value={`${leaving.mine} days`}>
          {leaving.resign_by && !leaving.short_by ? answer && leaving.resign_by < answer ? `To serve all of it before that day, you would resign by ${longDay(leaving.resign_by)}, and they give you until ${longDay(answer)} to answer. Ask for a later start.` : `To serve all of it, resign by ${longDay(leaving.resign_by)}, once you have their signed letter.` : `If you resign today, your last day is ${longDay(leaving.last_day)}. Wait for their signed letter first.`}
        </Row>
      )}
      {notice && <Row name={unnamed(`Notice to leave ${company}`)} value={noticeOf(notice)} />}
      {probation && <Row name="Probation" value={months(probation.months)}>{probation.says}</Row>}
      {bond && <Row name="A bond">{bond.says}</Row>}
    </dl>
  );
}

/** What their interviewers showed, when it is more than one moment. */
export function SignsNote({ signs, company }: { signs: Signs; company: string }) {
  if (signs.level === "none") return null;
  return (
    <section aria-labelledby="signs" className="rounded-2xl bg-fill px-5 py-4">
      <h3 id="signs" className="text-lg font-semibold">{signs.level === "warning" ? unnamed(`Think again about ${company} before you accept`) : "What I noticed in your interviews"}</h3>
      <p className="mt-3">{signs.means}</p>
      <p className="mt-4 font-semibold">Ask them</p>
      <ul className="mt-1 list-disc space-y-1 pl-5">{signs.ask.map((question) => <li key={question}>{question}</li>)}</ul>
      <details className="mt-3 text-sm"><summary className="text-quiet">What I saw in your {signs.rounds === 1 ? "interview" : `${signs.rounds} interviews`}</summary><ul role="list" className="mt-1 space-y-3">{signs.signs.map((sign) => <li key={sign.what + sign.round}>{sign.what}<span className="block text-quiet">&ldquo;{sign.quote}&rdquo; {sign.round.replace(/\S+$/, longDay)}</span></li>)}</ul></details>
    </section>
  );
}
