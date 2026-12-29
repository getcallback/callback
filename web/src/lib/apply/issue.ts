// Safe in the browser: no playwright import. `block`: cannot go on (login wall, expired posting). `warn`: went on, but the
// person should look. `info`: good to know (the form has more than one step).
export type ApplyIssue = { level: "block" | "warn" | "info"; code: string; labels?: string[]; ids?: string[] };

// One step of the drive loop. `refusal` is set only when the step was refused: the guard saw a submit control or stopped the page
// from submitting, the ref was not offered this turn, or the element was gone. Read this and not the words of `note`.
export type DriveStep = { turn: number; action: string; detail: string; note?: string; refusal?: "submit-control" | "not-offered" | "gone" };
