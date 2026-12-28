import type { Doubt } from "@/lib/agent/types";

export type ApplyQuestion = {
  id: string; type: string; label: string; required: boolean; options: string[]; maxLength?: number;
  /** What goes in the form. Empty means the user leaves it, or does it there. */
  value: string; from: "kit" | "letter" | "profile" | "you" | null;
  /** The prepared answer it was matched to, when the words differ. */
  matched?: string;
  /** The page asks the user for this one. */
  yours: boolean; why?: "personal" | "ai" | "ai_rule" | "fit" | "unread"; suggestion?: string; fits?: boolean;
  /** Why it is empty, or what they told me that answers it. */
  note?: string;
  /** What in it I cannot find in their history. */
  doubts?: Doubt[];
  /** What they typed gives away pay they keep to themselves. */
  caution?: string;
  /** The form cannot be filled without it. */
  must?: boolean;
  by_hand?: "file" | "consent";
  /** The form takes the letter as a file here, and I have one. */
  letter?: "waiting" | "attached" | "refused";
  /** After filling: it is not in the form as shown here. */
  missed?: boolean;
};

export type ApplyState = {
  phase: "opening" | "reading" | "matching" | "writing" | "ready" | "filling" | "filled" | "stopped";
  site: string;
  questions: ApplyQuestion[];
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
  /** Everything to copy by hand, when the form's own questions are not known. */
  copy: { label: string; value: string }[];
};

/** agent/claude.mjs's `askClaude`: one checked answer on the user's own Claude plan. */
export type Ask = <T>(request: { task: string; system: string; prompt: string; schema: object; retries?: number; check?: (answer: T) => string | null }) => Promise<T>;
