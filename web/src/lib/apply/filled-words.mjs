/**
 * What I say once the first page of their form is done. `typed`: how many answers stand in it. `left`: how many are theirs to do.
 * @param {Pick<import("./types").ApplyState, "shown" | "notes" | "cv" | "questions">} state @param {number} typed @param {number} left @returns {{ heading: string, text: string }}
 */
export function filledWords({ shown, notes, cv, questions }, typed, left) {
  const refused = cv.state === "refused";
  if (!shown && !typed) return { heading: "Nothing went into the form", text: "Look at it, and copy what is below into it yourself. Then press Submit there." };
  if (!shown) return { heading: refused ? "The form did not take your CV" : "Some answers did not go in", text: refused ? "The rest is filled in. Attach the CV below yourself, then check the form and press Submit." : "The rest is filled in. Finish what is below in the form, then press Submit there." };
  const more = notes.includes("multi-step");
  const missing = `${/^(unasked|missing)$/.test(cv.state) ? "Your CV is not attached. " : ""}${questions.some((q) => q.letter === "refused") ? "Your letter is not attached. " : ""}${left ? "Do what is below in the form too. " : ""}`;
  return { heading: more ? "The first page is filled in, and not sent yet" : "Your form is filled in, and not sent yet", text: `${missing}${more ? "Check it in the other window and press Next there. When the next page is open, I can fill in that one too." : "Check the form in the other window and press Submit there. Keep this page open: when theirs thanks you, I save that you applied."}` };
}
