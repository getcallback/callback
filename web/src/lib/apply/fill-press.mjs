/**
 * The press that lets me fill in another page of their form, and whether it comes before a look at the form itself. While Next is still to be pressed there,
 * the form comes first, and this press says what they did, so nobody takes it for a way to go on. Null when no page is left that I may fill in.
 * @param {Pick<import("./types").ApplyState, "shown" | "closed" | "next" | "notes" | "later">} state @returns {{ label: string, first: boolean } | null}
 */
export function fillPress({ shown, closed, next, notes, later }) {
  const code = later?.code;
  if (!shown || closed || code === "refused") return null;
  if (code === "sign-in") return { label: "I signed in", first: false }; // the page that asks for it counts as a new one too
  if (code === "failed" || code === "untrue") return { label: "Try again", first: true };
  if (code === "moved" || next) return { label: "Fill in this page", first: true };
  return code || notes.includes("multi-step") ? { label: "I pressed Next there", first: false } : null;
}
