/** Whether one text says already all that a sentence says, so that a screen says each thing once. In doubt it does not: better a thing said twice than one left out. */

/** They only hold a sentence together. Every other word says something, also a short one: Go, SQL, "not", a figure. */
const HOLDS = /^(?:an?|and|are|as|asks?|at|be|been|but|by|do|does|for|from|has|have|if|in|into|is|it|its|of|on|or|our|so|that|the|their|there|these|they|this|those|to|was|we|were|what|which|who|will|with|would|you|your)$/;
const tellingWords = (text) => (String(text ?? '').toLowerCase().match(/[\p{L}\p{N}]+(?:[.'’%][\p{L}\p{N}]+)*[+#]*/gu) ?? []).filter((word) => !HOLDS.test(word)).map((word) => word.replace(/(?<=\p{L}\p{L})(?:ing|ed|e?s|e)$/u, '')); // "asks" is "ask"

export function saidIn(sentence, text) {
  const said = new Set(tellingWords(text));
  return tellingWords(sentence).every((word) => said.has(word));
}
