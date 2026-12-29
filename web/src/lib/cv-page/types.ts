import type { Old } from "@/lib/you/types";

type Site = { url: string; display?: string };
/** The facts of an entry before they changed one on the page. */
type Facts = Record<string, string | Site | undefined>;

export type Cv = {
  lang?: string; page_format?: "a4" | "letter"; sections?: Record<string, string>; /** The sections from top to bottom, as sectionOrder chose them when it was written. */ order?: string[]; summary?: string; competencies?: string[]; consent?: string;
  candidate: { was?: Facts; /** What only this CV says of them. */ own?: Facts; name: string; title?: string; phone?: string; email?: string; location?: string; linkedin?: Site; github?: Site; portfolio?: Site; /** That they may work where this job is, in the words of permitWords. */ permit?: string };
  experience: { was?: Facts; company: string; role: string; location?: string; dates: string; context?: string; bullets: string[] }[];
  projects?: { name: string; badge?: string; description?: string; bullets?: string[]; tech?: string }[];
  education?: { was?: Facts; title: string; org?: string; location?: string; year?: string; description?: string }[];
  certifications?: { was?: Facts; title: string; org?: string; year?: string; url?: string }[];
  awards?: { title: string; org?: string; year?: string; url?: string }[];
  skills?: { category?: string; items: string }[];
  /** Sections of their own. `id` is how `order` names one. */ more?: { id: string; name: string; lines: string[] }[];
  /** Sections that stay in the file and off the page. */ hidden?: string[];
  /** They put the sections in this order themselves. */ moved?: boolean;
  design?: Design;
  /** What they gave a line beyond bold and a link, by the words of that line. */ marks?: Record<string, Mark[]>;
};
/** What their history says of their work and studies, as it can stand on a page. */
export type History = Pick<Cv, "experience" | "projects" | "education" | "certifications" | "awards">;
/** How the whole page looks where it is not as usual: see AMOUNTS and CHOICES in design.mjs. */
export type Design = { size?: number; lines?: number; air?: number; margin?: number; name?: number; headings?: number; top?: "center"; rule?: "under" | "none"; caps?: "yes"; bullet?: "dash" | "square" | "none"; edge?: "straight"; dates?: "after"; links?: "plain"; /** The colour of headings and the headline. */ color?: string; ink?: string };
/** Colour, size (1 is that of its line), weight, italic and underlined. */
export type Look = { c?: string; s?: number; w?: number; i?: 1; u?: 1 };
/** `nth`: which of the lines with these words, from the top of the page. Without it, all of them. */
export type Mark = [start: number, end: number, look: Look, nth?: number];
/** A stretch of a line that looks the same all along. */
export type Run = { text: string; bold: boolean; em: boolean; href: string | null; look: Look | null };
/** Neighbours in one list, from the first to the last of them. `whole`: more than they picked, so they move as one and are not removed as one. */
export type Together = { list: string; from: number; to: number; whole?: true };
/** One change from the toolbar. */
export type Format = { bold?: true; italic?: true; underline?: true; color?: string | null; scale?: number; href?: string | null; clear?: true };

/** A thing in the user's history that is not on this page, ready to go on it. */
export type Extra = { list: "experience" | "projects" | "awards" | "certifications" | "skills"; job: Cv["experience"][number] | null; text: string; entry: unknown };
/** How a line is printed: its rows, and the share of the last one that has text on it. */
export type Row = { rows: number; last: number };
/** Another way to say a line. `unsure`: theirs to check. */
export type Way = { text: string; unsure: boolean };
/** A line I put on the page in new words, and the question about it that they can answer. */
export type Check = { line: string; id: string };
export type LeftOutNote = { what: string; why: string; /** A link that the line of contact details has no room for. Asking for it does not bring it back. */ link?: boolean };
export type LeftOut = LeftOutNote & { extra: Extra | null };
export type Problem = { path: string | null; title: string; why: string; /** It can stay once their history says it. */ open?: boolean; /** What the line said before they changed it. */ before?: string; /** Sent back with the next save when they say that it is true. Only for what they changed or typed themselves. */ vouch?: string };
/** What stays as it was after their own CV is saved: `still`, lines of their history with the old words, `old`, what else says it the old way once their history does not, and how many CVs are written and not sent. */
export type Stays = { still: { was: string; text: string }[]; old: Old[]; unsent: number };
export type CvFile = { cv: Cv; version: string; css: string; /** The look of a page with less than `under` percent on it. */ larger: { under: number; style: Record<string, string> } | null; /** The smaller type it was printed in, which it keeps while it does not fit in today's. */ smaller: Record<string, string> | null; hasPdf: boolean; /** The most pages it may take. */ pages: number; /** They have the years for two pages, so the choice is theirs. */ mayChoose: boolean; history: History };
