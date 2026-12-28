/** Said when the app itself does not answer. It has to be true on every kind of computer. */
export const STOPPED = "Callback has stopped. Close this window, then open Callback again.";

/** What to say when a change was not kept. No answer at all means the app has stopped, so trying again cannot work. */
export const whyNotSaved = async (res: Response | null) =>
  !res ? STOPPED : ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "That did not save. Try again.";
