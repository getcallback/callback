"use client";

import { Filter } from "@/components/ui/field";
import { draftKey, useDraft } from "@/lib/use-draft";

const NAME = "feedback-when";
/** Do they answer straight through, and get all feedback at the end? What they picked last goes for every practice they start. */
export const straightThrough = () => localStorage.getItem(draftKey(NAME)) === "end";

/** When feedback comes. Asked where a practice starts, so that nothing stands between them and the first question. */
export function Pace() {
  const [when, pick] = useDraft(NAME, undefined, "each");
  return (
    <Filter aria-label="When do you want feedback?" className="-ml-3" value={when} onChange={(event) => pick(event.target.value)}>
      <option value="each">Feedback after each answer</option>
      <option value="end">Straight through, feedback at the end</option>
    </Filter>
  );
}
