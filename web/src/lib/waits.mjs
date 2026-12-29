import { isHere } from "./nav-destinations.mjs";

/**
 * How many things wait for them in each place, for the sidebar and the Dock icon of the Mac window. It is what Today says too, so the two never disagree.
 * @param {readonly { href: string, button: string | null }[]} steps the one thing on top of Today, and what waits under it
 * @param {number} fresh new jobs that fit them well
 */
export function waitsIn(steps, fresh) {
  const asks = new Set(steps.filter(({ button }) => button).map(({ href }) => href.replace(/[?#].*/, "")));
  const at = (/** @type {string} */ place) => [...asks].filter((href) => isHere(place, href)).length;
  return { "/jobs": fresh, "/applications": at("/applications"), "/interviews": at("/interviews") };
}
