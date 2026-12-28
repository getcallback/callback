/** Speech to words: the rules that need no browser. `components/ui/use-dictation.ts` has the rest. */

/** A sentence starts here: at the start of the box or of a line, or after a full stop. */
const STARTS = /(?:^|\n|[.!?…]["”’)\]]*)\s*(?:[-*•]\s+)?$/;
/** They stopped in the middle of a sentence, and what they say next comes with a capital of its own. A name keeps it. */
const SMALL = /^(?:An?|And|As|At|Because|But|By|For|From|If|In|It|My|Of|On|Or|So|That|The|Then|There|They|This|To|We|When|Which|While|With|You)(?=\s|$)/;
/** A full stop inside what they said, but not the one of "e.g." or "10 a.m.". */
const INSIDE = /(?<!\b(?:e\.g|i\.e|etc|vs|a\.m|p\.m))([.!?…]\s+)(\p{Ll})/gu;
/** Japanese, Chinese and Thai put no space between two words. */
const UNSPACED = /[\p{scx=Hani}\p{scx=Hira}\p{scx=Kana}\p{scx=Thai}]/u;
const spaced = (left, right) => !UNSPACED.test(left) || !UNSPACED.test(right);
const WORDS = new Intl.Segmenter(undefined, { granularity: "word" });
/** Where each word begins: after a space, or where the word lists of the platform say so. */
const beginnings = (text) => [...text.matchAll(/\S+/g)].flatMap(({ 0: piece, index }) => (UNSPACED.test(piece) ? [...WORDS.segment(piece)].filter(({ isWordLike }) => isWordLike).map((word) => index + word.index) : index));
export const countWords = (text) => beginnings(text).length;

/** What they said, as it has to stand between what is before the caret and what is after it. */
export function joined(before, said, after) {
  let words = said.replace(/\s+/g, " ").trim().replace(INSIDE, (_, stop, letter) => stop + letter.toUpperCase());
  if (!words) return "";
  words = STARTS.test(before) ? words[0].toUpperCase() + words.slice(1) : words.replace(SMALL, (word) => word.toLowerCase());
  if (/^\s*[\p{Ll},;:.!?)]/u.test(after)) words = words.replace(/\.$/, ""); // the sentence goes on
  const space = before && !/[\s([“‘/-]$/.test(before) && !/^[,.;:!?)]/.test(words) && spaced(before.at(-1), words[0]) ? " " : "";
  return space + words + (/^[\p{L}\p{N}(“]/u.test(after) && spaced(words.at(-1), after[0]) ? " " : "");
}

/**
 * Puts words into a box while they are said. `type(from, to, text)` writes like a hand does, so the page saves it and Undo takes it
 * back. Only the end that changed is written. When they typed or moved the caret themselves, the next words go where it is now.
 */
export function typist(box, type) {
  let from = -1, was = "", whole = "", said = "", settled = 0;
  const touched = () => box.value !== whole || box.selectionEnd !== from + was.length;
  return {
    /** `late`: they have stopped, so a box they have changed since keeps what it has. */
    write(words, late = false) {
      if (from < 0 || touched()) {
        if (late && from >= 0) return;
        if (from >= 0) settled = countWords(said);
        [from, was, whole] = [box.selectionStart, box.value.slice(box.selectionStart, box.selectionEnd), box.value];
      }
      said = words;
      const now = joined(box.value.slice(0, from), words.slice(beginnings(words)[settled] ?? words.length), box.value.slice(from + was.length));
      if (!now || now === was) return;
      let same = 0;
      while (same < was.length && was[same] === now[same]) same++;
      type(from + same, from + was.length, now.slice(same));
      [was, whole] = [now, box.value];
    },
    /** What was said so far stays. The next words are new ones. */
    settle() { from = -1; said = ""; settled = 0; },
  };
}

/** In India English is heard best as it is spoken there. Elsewhere the language of the computer. */
export const languageOf = (zone, own) => (/Kolkata|Calcutta/.test(zone) ? "en-IN" : own);

/**
 * The Mac's own speech, in the shape browsers have for theirs. Only Callback's own window has it, on macOS 26 and later: `Ears` in
 * desktop/Callback.swift. It goes on until it is stopped, so its end is the end.
 */
export function macSpeech(win) {
  const mac = win.webkit?.messageHandlers?.speech;
  if (!mac) return undefined;
  return class {
    lasting = true;
    start() {
      this.id = crypto.randomUUID();
      this.hear = ({ detail: { id, words, getting, ready, error, end } }) => {
        if (id !== this.id) return;
        if (words !== undefined) this.onresult?.({ results: [[{ transcript: words }]] });
        if (getting || ready) this.onready?.(Boolean(ready));
        if (error) this.onerror?.({ error });
        if (!error && !end) return;
        win.removeEventListener("callback:speech", this.hear);
        this.onend?.();
      };
      win.addEventListener("callback:speech", this.hear);
      mac.postMessage({ do: "start", id: this.id, language: this.lang });
    }
    stop() { mac.postMessage({ do: "stop" }); }
    abort() { win.removeEventListener("callback:speech", this.hear); mac.postMessage({ do: "abort" }); }
  };
}

/** Who gets the sound when the browser cannot do it on the computer. Firefox has nobody. */
const makerOf = ({ userAgent, vendor = "" }) => (/Firefox\//.test(userAgent) ? null : /Edg\//.test(userAgent) ? "Microsoft" : /Apple/.test(vendor) ? "Apple" : "Google");

/** Where the sound goes, in a line. `way`: "mac", "computer", "getting" (the parts for that are not here yet) or "online". */
export function whereWords(way, browser) {
  if (way === "mac") return "The sound stays on this Mac.";
  if (way === "computer") return "The sound stays on this computer.";
  if (way === "getting") return "The sound stays on this computer. The first time, it has to get the parts for that, which takes about a minute.";
  const maker = makerOf(browser);
  return maker === "Apple" ? "The sound stays on this computer if it knows your language. If not, it goes to Apple." : maker ? `The sound goes to ${maker}, which turns it into words.` : "";
}

/** What went wrong, by the name browsers have for it. */
export function problemWords(error, mac, browser) {
  switch (error) {
    case "not-allowed": return mac ? "Your Mac does not let me use the microphone. Allow it in System Settings, under Privacy & Security, Microphone." : "The microphone is blocked for this page. Allow it in the address bar, or type it.";
    case "audio-capture": return "I cannot find a microphone. Plug one in, or type it.";
    case "network": return mac ? "I could not get the parts for your language from Apple. Check your connection, or type it." : "The browser could not reach its speech service. Check your connection, or type it.";
    case "language-not-supported": return `This ${mac ? "Mac" : "browser"} cannot turn your language into words yet. Type it.`;
    case "parts": return makerOf(browser) ? `I could not get the parts to do this on your computer. Press again to go on without them. Then the sound goes to ${makerOf(browser)}, which turns it into words.` : "This browser could not get the parts it needs for this. Try again later, or type it.";
    default: return `This ${mac ? "Mac" : "browser"} does not turn speech into words here. Type it.`;
  }
}
