import { siteName } from "@/components/companies/company-row";

/** The page a fact comes from. What is no web address is shown as it was written, and cannot be pressed. */
export const Source = ({ href }: { href: string }) => (/^https?:/i.test(href) && URL.canParse(href)
  ? <a href={href} target="_blank" rel="noreferrer" className="link">{siteName(href)}</a>
  : <span className="break-words text-quiet">{href}</span>);
