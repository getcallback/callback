/** Voices that are a joke or a robot. A Mac lists them with the others, and first. */
const TOYS = /^(?:Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Deranged|Eddy|Flo|Fred|Good News|Grandma|Grandpa|Hysterical|Jester|Junior|Kathy|(?:Pipe )?Organ|Princess|Ralph|Reed|Rocko|Sandy|Shelley|Superstar|Trinoids|Whisper|Wobble|Zarvox)\b/;
const quality = (/** @type {string} */ about) => (/premium/i.test(about) ? 2 : /enhanced|natural/i.test(about) ? 1 : 0);

/**
 * The voice that asks the questions, or null. They are in English, whatever language the browser is in. Only one that is on this computer: any other sends the words away.
 * @template {{ name: string, lang: string, voiceURI: string, localService: boolean, default: boolean }} V
 * @param {V[]} voices @param {string} region as "en-IN" @returns {V | null}
 */
export function pickVoice(voices, region) {
  const place = (/** @type {V} */ { lang }) => lang.replace("_", "-").toLowerCase();
  /** The most natural, then the one that speaks as people do where they are, then the one they chose for this computer. @param {V} voice */
  const rank = (voice) => quality(`${voice.name} ${voice.voiceURI}`) * 4 + Number(place(voice) === region.toLowerCase()) * 2 + Number(voice.default);
  return voices.filter((voice) => voice.localService && /^en\b/.test(place(voice)) && !TOYS.test(voice.name)).reduce((/** @type {V | null} */ best, voice) => (best && rank(best) >= rank(voice) ? best : voice), null);
}

/** A question as a voice says it, sentence by sentence: some browsers go silent in the middle of a long text. @param {string} question */
export const spokenLines = (question) => question.replaceAll("`", "").split(/(?<=[.!?:]["”’)]?)\s+/).filter((line) => /\p{L}/u.test(line));
