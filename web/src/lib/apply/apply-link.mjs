// Whether a link on a posting can lead to its application form. A "Powered by …" logo matches the host of the board too, but
// leads to the vendor's own site. Postings live on a subdomain, such as jobs.lever.co or acme.recruitee.com.

// Bare or with www.
const VENDOR_SITES = new Set([
  "ashbyhq.com",
  "greenhouse.io",
  "greenhouse.com",
  "lever.co",
  "smartrecruiters.com",
  "workable.com",
  "recruitee.com",
  "bamboohr.com",
  "jobvite.com",
  "teamtailor.com",
  "icims.com",
  "ultipro.com",
  "ultipro.ca",
  "workday.com",
]);

/** @param {unknown} href @returns {boolean} */
export function isApplicationHref(href) {
  if (typeof href !== "string" || !/^https?:\/\//i.test(href) || /submit/i.test(href)) return false;
  try {
    const url = new URL(href);
    if (VENDOR_SITES.has(url.hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, ""))) return false;
    // A banner about an outage links to the board's status page.
    return !/^(?:status(?:page)?|support|help|blog)\./i.test(url.hostname) && url.pathname.replace(/\/+$/, "") !== "";
  } catch {
    return false;
  }
}

/**
 * The link to the form among those on a posting. The logo on jobs.lever.co/acme leads up to the list of jobs, so a link to the
 * page itself or one above it is never followed. A link that says "apply" comes first.
 * @param {(string | null)[]} hrefs in page order
 * @param {string} pageUrl
 * @returns {string | null}
 */
export function pickApplicationHref(hrefs, pageUrl) {
  const pathOf = (url) => url.pathname.replace(/\/+$/, "");
  const here = URL.canParse(pageUrl) ? new URL(pageUrl) : null;
  const leadsUp = (href) => {
    const url = new URL(href);
    return url.host === here?.host && !url.search && `${pathOf(here)}/`.startsWith(`${pathOf(url)}/`);
  };
  const links = hrefs.filter((href) => isApplicationHref(href) && !leadsUp(href));
  return links.find((href) => /\/(apply|application)$/i.test(pathOf(new URL(href)))) ?? links[0] ?? null;
}

/** What the control says that opens a form, in the languages of the jobs I find. Zoho Recruit has "interested" on its button. */
export const SAYS_APPLY = /\bapply\b|\b(?:start|begin) (?:your |the |my )?application\b|^\W*i.?m interested\b|\bbewerben\b|zur bewerbung|\bpostuler?\b|\bje postule\b|\bcandidater\b|\bsollicite(?:er|ren)\b|\baplicar\b|\bpost[uú]late\b|\bpostular(?:me|se)?\b|\bcandidat(?:ar|e)-se\b|\bcandidati\b|ansök|ansøg|\bsøg (?:jobbet|stillingen)|\bsøk (?:på )?(?:jobben|stilling)|sök (?:jobbet|tjänsten)|\bhae (?:työ)?(?:paikkaa|tehtävää)|\baplikuj|\baplică|başvur|応募|지원하기|申请|應徵|应聘|ứng tuyển|\blamar\b/i;
/** "Apply with Indeed" opens another company's form, "Apply later" none, and "Apply filters" belongs to a list of jobs. */
const OTHER_WAY = /\b(?:with|via|using|through|on) (?:your )?(?:indeed|linked ?in|seek|xing|google|facebook|naukri|glassdoor|monster|ziprecruiter|stepstone|whatsapp)\b|\blater\b|\bhow to\b|filt(?:er|r)/i;
const NOT_NOW = /submit|applied|withdraw/i;

/**
 * Which of a page's controls opens the application form, or -1. One that starts with the word comes first: "Apply now"
 * before "Alumni who apply again". A first one that sends, or says that they have applied, means there is nothing to open.
 * @param {string[]} names what each says, in page order
 */
export function pickApplyControl(names) {
  const fits = names.map((name, at) => ({ name: name.replace(/\s+/g, " ").trim(), at })).filter(({ name }) => SAYS_APPLY.test(name) && !OTHER_WAY.test(name));
  if (!fits.length || NOT_NOW.test(fits[0].name)) return -1;
  return (fits.find(({ name }) => name.search(SAYS_APPLY) === 0 && !NOT_NOW.test(name)) ?? fits[0]).at;
}
