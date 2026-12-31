/** I stopped my own work, so that a part of their plan stays theirs (agent/plan-left.mjs). The sentence says already when it goes on. @param {string | null} [why] */
export const isPaused = (why) => /paused my own work/.test(why ?? "");

/** When work that waits for Claude goes on, for the sentence after why it waits (agent/claude.mjs). An update and a sign-in are theirs to do, and the rest passes by itself. @param {string | null} [why] */
export const whenBack = (why) => (isPaused(why) ? "then" : /signed out/.test(why ?? "") ? "once you sign in" : /has to be updated/.test(why ?? "") ? "once it is updated" : /not on this computer/.test(why ?? "") ? "once it is here" : "when it is back");

/** Why it waits and what gets it going again. On the screen "Sign in" is a link (`Said`). @param {string | null} [why] */
export const waitWords = (why) => `${why} ${isPaused(why) ? "What you ask me for does not wait." : /signed out/.test(why ?? "") ? "Sign in, and I continue by myself." : `I continue by myself ${whenBack(why)}.`}`;
