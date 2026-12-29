import { locationNameVariants } from "./place-names.mjs";

/** What a search on a screen compares. People type "zurich" for Zürich, and a straight ' where the screen shows ’. */

/** @param {string} text */
export const searchable = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").replace(/[‘’]/g, "'").toLowerCase();

/** The other names of a place, as whole words: "rome" finds Roma, and no Romania. Chinese and Japanese put nothing between words. @param {string} name @returns {((text: string) => boolean)[]} */
const otherNames = (name) => locationNameVariants(name).slice(1).map(searchable).filter((other) => other !== name).map((other) => {
  if (/\p{Script=Han}/u.test(other)) return (text) => text.includes(other);
  const whole = new RegExp(`(?<!\\p{L})${other.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\p{L})`, "u");
  return (text) => whole.test(text);
});

/** Whether a text has every word of `query`. A place counts under each of its names. @param {string} query @returns {(text: string) => boolean} */
export function searchFor(query) {
  const whole = searchable(query).trim().replace(/\s+/g, " ");
  const words = whole.split(" ").filter(Boolean).map((word) => ({ word, others: otherNames(word) }));
  const names = whole.includes(" ") ? otherNames(whole) : []; // "den haag"
  return (text) => {
    const here = searchable(text);
    return words.every(({ word, others }) => here.includes(word) || others.some((has) => has(here))) || names.some((has) => has(here));
  };
}
