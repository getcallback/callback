import type { Person } from "@/lib/agent/types";

/** Where a person was found: their profile, or the page that names them. */
export function PersonLink({ person: { link, name }, className = "-my-3 shrink-0" }: { person: Pick<Person, "link" | "name">; className?: string }) {
  if (!link) return null;
  const profile = URL.canParse(link) && /(^|\.)linkedin\.com$/.test(new URL(link).hostname);
  return <a href={link} target="_blank" rel="noreferrer" aria-label={`${name}: ${profile ? "profile" : "where I found them"}`} className={`link-alone ${className}`}>{profile ? "Profile" : "Where I found them"}</a>;
}
