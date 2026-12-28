import type { Old } from "@/lib/you/types";

type Site = { url: string; display?: string };

export type Cv = {
  lang?: string; page_format?: "a4" | "letter"; sections?: Record<string, string>; /** The sections from top to bottom, as sectionOrder chose them when it was written. */ order?: string[]; summary?: string; competencies?: string[]; consent?: string;
  candidate: { name: string; title?: string; phone?: string; email?: string; location?: string; linkedin?: Site; github?: Site; portfolio?: Site; /** That they may work where this job is, in the words of permitWords. */ permit?: string };
  experience: { company: string; role: string; location?: string; dates: string; context?: string; bullets: string[] }[];
  projects?: { name: string; badge?: string; description?: string; bullets?: string[]; tech?: string }[];
  education?: { title: string; org?: string; location?: string; year?: string; description?: string }[];
  certifications?: { title: string; org?: string; year?: string; url?: string }[];
  awards?: { title: string; org?: string; year?: string; url?: string }[];
  skills?: { category?: string; items: string }[];
};

/** A thing in the user's history that is not on this page, ready to go on it. */
export type Extra = { list: "experience" | "projects" | "awards" | "certifications" | "skills"; job: Cv["experience"][number] | null; text: string; entry: unknown };
/** How a line is printed: its rows, and the share of the last one that has text on it. */
export type Row = { rows: number; last: number };
/** Another way to say a line. `unsure`: theirs to check. */
export type Way = { text: string; unsure: boolean };
/** A line I put on the page in new words, and the question about it that they can answer. */
export type Check = { line: string; id: string };
export type LeftOut = { what: string; why: string; extra: Extra | null };
export type Problem = { path: string | null; title: string; why: string; /** What the line said before they changed it. */ before?: string };
/** What stays as it was after their own CV is saved: `still`, lines of their history with the old words, `old`, what else says it the old way once their history does not, and how many CVs are written and not sent. */
export type Stays = { still: { was: string; text: string }[]; old: Old[]; unsent: number };
export type CvFile = { cv: Cv; version: string; css: string; /** The look of a page with less than `under` percent on it. */ larger: { under: number; style: Record<string, string> } | null; /** The smaller type it was printed in, which it keeps while it does not fit in today's. */ smaller: Record<string, string> | null; hasPdf: boolean; /** The most pages it may take. */ pages: number; /** They have the years for two pages, so the choice is theirs. */ mayChoose: boolean };
