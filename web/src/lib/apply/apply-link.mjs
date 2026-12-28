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
    return url.pathname.replace(/\/+$/, "") !== "";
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
