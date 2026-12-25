/** The task a company set, in its own words, and what they say about using AI on it. The page and the agent both ask. */

/** All of it that I have: what they gave me for the check, then the message it came in, then the sentence I kept. @param {{ replies?: { text: string, test?: unknown }[], test?: { what: string, brief?: string } | null }} kit */
export const briefOf = ({ replies, test }) => test?.brief ?? replies?.find((reply) => reply.test)?.text ?? test?.what ?? "";

const AI = /\b(?:A\.?I\.?|LLMs?|language models?|(?:Chat)?GPT(?:-?\d\w*)?|Copilot|Claude|Gemini|Cursor|code assistants?|coding assistants?)(?!\w)/;
/** A test can be about AI too, so the line has to be about the person using it. */
const TO_THEM = /\byou(?:r|rself)?\b|\bcandidates?\b|\b(?:use|using|used|help|aid|assist\w*|written|generated|tools?)\b/i;
const NO = /\b(?:no|not|never|without|cannot|forbid\w*|prohibit\w*|banned|disqualif\w*|reject\w*|refrain|avoid)\b|n['’]t\b/i;
const YES = /\b(?:allow(?:ed|s)?|welcome|free to|may|can|encouraged?|fine|okay|ok|permitted)\b/i;
/** "We do not mind if you use AI" is a yes. */
const NO_MATTER = /\b(?:not|n['’]t) (?:mind|penali[sz]e|object|forbid\w*|prohibit\w*|a problem|an issue)\b|\bno (?:problem|issue|restriction|limit|rule)s?\b/i;

/**
 * The line of their task about using AI on it, and whether it says no. Null when there is none. A guess by its words, so the person has the last say.
 * @param {string} brief @returns {{ quote: string, bans: boolean } | null}
 */
export function aiRule(brief) {
  const lines = brief.split(/(?<=[.!?])\s+|\n+/).map((line) => line.trim()).filter((line) => AI.test(line) && TO_THEM.test(line));
  const bans = lines.find((line) => NO.test(line) && !NO_MATTER.test(line));
  const quote = bans ?? lines.find((line) => NO_MATTER.test(line) || (YES.test(line) && /\byou/i.test(line)));
  return quote ? { quote, bans: Boolean(bans) } : null;
}
