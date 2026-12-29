/** What a search on a screen compares. People type "zurich" for Zürich, and a straight ' where the screen shows ’. */

/** @param {string} text */
export const searchable = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").replace(/[‘’]/g, "'").toLowerCase();

/** Whether a text has every word of `query`. @param {string} query @returns {(text: string) => boolean} */
export function searchFor(query) {
  const words = searchable(query).split(/\s+/).filter(Boolean);
  return (text) => { const here = searchable(text); return words.every((word) => here.includes(word)); };
}
