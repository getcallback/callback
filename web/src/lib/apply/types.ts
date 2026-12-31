import type { Doubt } from "@/lib/agent/types";

export type ApplyQuestion = {
  id: string; type: string; label: string; required: boolean; options: string[]; maxLength?: number;
  /** What goes in the form. Empty means the user leaves it, or does it there. */
  value: string; from: "kit" | "letter" | "profile" | "cv" | "you" | null;
  /** The prepared answer it was matched to, when the words differ. */
  matched?: string;
  /** The page asks the user for this one. */
  yours: boolean; why?: "personal" | "ai" | "ai_rule" | "fit" | "unread"; suggestion?: string; fits?: boolean;
  /** Why it is empty, or what they told me that answers it. */
  note?: string;
  /** It is about somebody else, such as a referee, so it answers no other question with the same words. */
  another?: boolean;
  /** What in it I cannot find in their history. */
  doubts?: Doubt[];
  /** What they typed gives away pay they keep to themselves. */
  caution?: string;
  /** The form cannot be filled without it. */
  must?: boolean;
  by_hand?: "file" | "consent" | "choose";
  /** The form takes the letter as a file here, and I have one. */
  letter?: "waiting" | "attached" | "refused";
  /** After filling: it is not in the form as shown here. */
  missed?: boolean;
  /** On a later page: what the form already said there, from them or from the site. */
  there?: string;
};

export type ApplyState = {
  phase: "opening" | "reading" | "matching" | "writing" | "ready" | "filling" | "filled" | "stopped";
  site: string;
  /** The form is on this site, which is not the one of the post and no job board I know. */
  elsewhere?: string | null;
  questions: ApplyQuestion[];
  /** While I fill in: the questions whose answers are in the form by now. */
  done: string[];
  cv: { name: string; state: "waiting" | "attached" | "refused" | "unasked" | "missing" };
  /** Things about the form the user should know: diagnose.ts's codes. */
  notes: string[];
  /** Why I could not answer all I meant to, in a sentence. Those questions are the user's then. */
  unanswered: string | null;
  /** The form's window is in front of the user. */
  shown: boolean;
  /** The words of their page that say the application went in, after the user pressed Submit. */
  sent: string | null;
  /** The user closed that window. */
  closed: boolean;
  stop: { code: string; name?: string } | null;
  /** Everything to copy by hand, for a form or a page of it that I do not fill in. */
  copy: CopyGroup[];
  /** The form has a page open that I have not filled in. */
  next: boolean;
  /** What became of the last page after the first. Without a `code`, I filled in what I know. */
  later: { code?: "nothing" | "sign-in" | "refused" | "moved" | "untrue" | "failed"; name?: string } | null;
};

/** `also`: the same in the words a list would show. `note`: why there is nothing to copy. `long`: they can read it in their CV or letter. */
export type CopyCell = { label: string; value: string; also?: string; note?: string; long?: boolean; doubts?: Doubt[] };
/** One thing a form asks about, such as one job. The cells of one line are what forms often split. */
export type CopyGroup = { title: string; lines: CopyCell[][] };

/** agent/claude.mjs's `askClaude`: one checked answer on the user's own Claude plan. */
export type Ask = <T>(request: { task: string; system: string; prompt: string; schema: object; retries?: number; check?: (answer: T) => string | null }) => Promise<T>;
