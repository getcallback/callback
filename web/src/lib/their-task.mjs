/** The task a company set, in its own words, and what they say about using AI on it. The page and the agent both ask. */

/** All of it that I have: what they gave me for the check, then the message it came in, then the sentence I kept. @param {{ replies?: { text: string, test?: unknown }[], test?: { what: string, brief?: string } | null }} kit */
export const briefOf = ({ replies, test }) => test?.brief ?? replies?.find((reply) => reply.test)?.text ?? test?.what ?? "";

const AI = /\b(?:A\.?I\.?|KI|LLMs?|language models?|(?:Chat)?GPT(?:-?\d\w*)?|Copilot|Claude|Gemini|Cursor|code assistants?|coding assistants?)(?!\w)|\b[Kk]ünstliche[rn]? Intelligenz|\bSprachmodelle?/;
/** A test can be about AI too, so the line has to be about the person using it. */
const TO_THEM = /\byou(?:r|rself)?\b|\bcandidates?\b|\b(?:use|using|used|help|aid|assist\w*|written|generated|tools?)\b|\b(?:Sie|Ihre?[mnr]?|du|dein\w*|verwend\w*|(?:be)?nutz\w*|nutzung|einsatz|einsetz\w*|hilf\w*)\b/i;
const NO = /\b(?:no|not|never|without|cannot|forbid\w*|prohibit\w*|banned|disqualif\w*|reject\w*|refrain|avoid)\b|n['’]t\b|\b(?:kein\w*|nicht|nie|ohne|verboten|untersagt|verzicht\w*|unerwünscht|ausgeschlossen|disqualifi\w*)\b|\bunzulässig/i;
const YES = /\b(?:allow(?:ed|s)?|welcome|free to|may|can|encouraged?|fine|okay|ok|permitted)\b|\b(?:erlaubt|darfst|gern\w*|willkommen|kannst|in Ordnung)\b|\b(?:dürfen|können) /i;
/** "We do not mind if you use AI" is a yes. */
const NO_MATTER = /\b(?:not|n['’]t) (?:mind|penali[sz]e|object|forbid\w*|prohibit\w*|a problem|an issue|required|necessary)\b|\bno (?:problem|issue|restriction|limit|rule)s?\b|\bnichts dagegen\b|\bnicht (?:verboten|untersagt|schlimm)\b|\bkeine?n? (?:Problem|Einschränkung|Beschränkung|Grenze|Regel)/i;
/** A no to something else: "do not spend more than 3 hours". */
const NOT_THIS = /\b(?:do(?:es)? not|don['’]t|never|not) (?:spend|take|exceed|need|worry|hesitate|have to)\b|\bno (?:more|longer|later|less|fewer) than\b|\bnicht (?:mehr|länger|später) als\b/gi;
/** Where another thought begins. A list goes on: "do not use Google, Stack Overflow or ChatGPT". */
const NEXT = /;|\s[-–—]\s|,?\s+(?:but|however|aber|jedoch)\s+|(?:,(?:\s+(?:and|und))?|\s(?:and|und))\s+(?=(?:please|tell|say|let|note|mention|write|describe|explain|do|don['’]t|you|we|that|this|it|feel|bitte|sag\w*|schreib\w*|geben|gib|erwähn\w*|nenn\w*|sie|du|wir|das)(?!\p{L}))/iu;
/** "If you use AI, you are out" is one thought. */
const thoughts = (/** @type {string} */ line) => line.split(NEXT).reduce((all, part) => (/^\s*(?:if|when|wenn|falls)\b/i.test(all.at(-1) ?? "") ? all.with(-1, `${all.at(-1)}, ${part}`) : [...all, part]), /** @type {string[]} */ ([]));
const saysNo = (/** @type {string} */ line) => thoughts(line).some((part) => AI.test(part) && !NO_MATTER.test(part) && NO.test(part.replace(NOT_THIS, "")));

/**
 * The line of their task about using AI on it, and whether it says no. Null when there is none. A guess by its words, so the person has the last say.
 * @param {string} brief @returns {{ quote: string, bans: boolean } | null}
 */
export function aiRule(brief) {
  const lines = brief.split(/(?<=[.!?])\s+|\n+/).map((line) => line.trim()).filter((line) => AI.test(line) && TO_THEM.test(line));
  const bans = lines.find(saysNo);
  const quote = bans ?? lines.find((line) => NO_MATTER.test(line) || (YES.test(line) && /\byou|\b(?:Sie|du|dein\w*)\b/i.test(line)));
  return quote ? { quote, bans: Boolean(bans) } : null;
}
