/** One tap in place of an answer to something I could not work out in their CV. */
export const RIGHT = "That is right.", NOT = "It is not.", OUT = "Leave it out.";
/** A question that yes or no answers. "Was it a contract, or did they let you go?" is none, and neither is "Do you know which month?". */
const YES_OR_NO = /^(?:is|are|was|were|do|does|did|have|has|had)\b(?!.*\b(?:or|how|what|when|where|which|who|why)\b)/i;

/** The taps that fit what I asked. A question that starts with "what" has an answer only they can write. @param {string} doubt */
export function tapsFor(doubt) {
  const asks = doubt.split(/(?<=[.?!])\s+/).filter((part) => part.endsWith("?"));
  return [...(asks.every((one) => YES_OR_NO.test(one)) ? [RIGHT, NOT] : []), ...(/\bleave (?:it|that|this|them) out\b/i.test(doubt) ? [OUT] : [])];
}
