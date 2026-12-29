/** What the room of the page can hold: a list beside what it opens, a second column, or all three. The widths are in globals.css, where the styles go by the same ones. */
export function fits(what: "two" | "beside" | "three") {
  const root = getComputedStyle(document.documentElement);
  return document.getElementById("main-content")!.clientWidth >= parseFloat(root.getPropertyValue(`--container-${what}`)) * parseFloat(root.fontSize);
}
