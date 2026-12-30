#!/usr/bin/env node
/**
 * Saves a live job posting as a PDF, because a posting goes away once the job is filled.
 *
 * Usage: node engine/archive-posting.mjs <url> [--company=… --role=…] [--report=042] [--dry-run]
 *
 * Give --report: outcome.mjs finds a capture by its report number. Without it only the file name of that day finds it.
 */

import { open, unlink } from 'fs/promises';
import { createHash } from 'crypto';
import { mkdirSync } from 'fs';
import { join } from 'path';
import { getCallbackRoot } from './path-resolver.mjs';
import { captureSlug, reportPrefix } from './jd-capture.mjs';
import { LIVENESS_CONTEXT_OPTIONS, turnedAway, validateUrlSecurity } from './liveness-browser.mjs';
import { rejectUnreadable } from './lib/jd-page-fetch.mjs';
import { cloudflareInterstitial } from './liveness-core.mjs';
import { validateFlags } from './lib/cli-flags.mjs';
import { isMainModule } from './lib/is-main-module.mjs';
import { localToday } from './lib/local-today.mjs';
import { detectNonContentMarker, MIN_ARCHIVE_CHARS } from './check-jd-archive.mjs';
import { browserLaunchOptions } from './lib/browser-launch.mjs';
import { keepOutOfClosed } from './providers/_http.mjs';

const DATA_ROOT = getCallbackRoot();
const JDS_DIR = join(DATA_ROOT, 'jds');

const KNOWN_FLAGS = ['--company', '--role', '--report', '--dry-run', '--help', '-h'];
const VALUE_FLAGS = ['--company', '--role', '--report'];

// A login wall or a 404 page is a few sentences, a real posting thousands of characters. A real posting can carry the
// same phrases ("sign in to save this job"), so a phrase counts only on a page this short.
const NON_CONTENT_PAGE_MAX_CHARS = 600;

export async function postingPdfText(bytes, { expectedText = '', title = '', company = '', expectedRole = '' } = {}) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, isEvalSupported: false, verbosity: 0 });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 50) throw new Error('refusing to archive: PDF exceeds 50 pages');
    let text = '';
    const pageTexts = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const pageText = content.items.map(item => 'str' in item ? item.str : '').join(' ');
      pageTexts.push(pageText);
      text += pageText + '\n';
      page.cleanup();
      if (text.length > 300000) throw new Error('refusing to archive: PDF text exceeds the posting limit');
    }
    if (text.trim().length < MIN_ARCHIVE_CHARS) throw new Error('refusing to archive: PDF has insufficient readable posting text');
    const marker = pageTexts.map(pageText => pageText.trim().length <= NON_CONTENT_PAGE_MAX_CHARS ? detectNonContentMarker(pageText) : null).find(Boolean) ?? null;
    if (marker) throw new Error(`refusing to archive: PDF ${marker.reason}`);
    const normalize = value => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    const extracted = normalize(text);
    const rendered = normalize(expectedText);
    const wantedRole = normalize(expectedRole);
    if (wantedRole && !extracted.includes(wantedRole)) {
      throw new Error('refusing to archive: PDF lost the expected job title');
    }
    for (const value of [title, company]) {
      const wanted = normalize(value);
      if (wanted && rendered.includes(wanted) && !extracted.includes(wanted)) {
        throw new Error('refusing to archive: PDF lost the rendered job title or employer');
      }
    }
    const unique = [...new Set(expectedText.toLowerCase().match(/\p{L}{5,}/gu) ?? [])];
    const stride = Math.max(1, unique.length / 150);
    const expected = Array.from({ length: Math.min(150, unique.length) }, (_, i) => unique[Math.floor(i * stride)]);
    if (expected.length && expected.filter(word => extracted.includes(normalize(word))).length / expected.length < 0.8) {
      throw new Error('refusing to archive: PDF lost the rendered posting description');
    }
    return text.trim();
  } finally {
    await task.destroy();
  }
}

const HELP_TEXT = `
╔══════════════════════════════════════════════════════════════════╗
║           Callback — Job Posting Archiver                     ║
╚══════════════════════════════════════════════════════════════════╝

  Save a live job posting as PDF before it disappears.

  USAGE
    node engine/archive-posting.mjs <url>
    node engine/archive-posting.mjs <url> --company=Anthropic --role=senior-ai-engineer
    node engine/archive-posting.mjs --dry-run <url>

  OPTIONS
    --company <name>   Override auto-detected company name
    --role <title>     Override auto-detected role title
    --report <num>     Key the capture to a report/tracker number (recommended)
    --dry-run          Preview filename without saving
    --help             Show this help

  OUTPUT
    jds/YYYY-MM-DD_company-slug_role-slug_{sha256(url)[0:16]}.pdf
    jds/NNN-YYYY-MM-DD_company-slug_role-slug_{sha256(url)[0:16]}.pdf     with --report
    Add -2, -3, etc. before .pdf when the filename already exists.

  WHY --report
    Without it, a capture is only findable by rebuilding its filename from
    today's date and the scraped company and role, so it stops resolving the
    next day. outcome.mjs looks captures up by report number.

  PIPELINE REFERENCE (paste into pipeline.md or reports/)
    local:jds/{filename}

  EXAMPLES
    node engine/archive-posting.mjs "https://jobs.ashbyhq.com/anthropic/abc123"
    node engine/archive-posting.mjs "https://boards.greenhouse.io/openai/jobs/456" --company=OpenAI
    node engine/archive-posting.mjs "https://jobs.lever.co/acme/xyz" --report=42
    npm run archive -- "https://jobs.lever.co/elevenlabs/abc"
`;

let targetUrl = null;
let overrideCompany = null;
let overrideRole = null;
let dryRun = false;
let reportNum = null;

function parseCliArgs(args) {
  // In the function: a check at the top of the module would read the arguments of whoever imports this file.
  validateFlags(args, KNOWN_FLAGS, HELP_TEXT, {
    valueFlags: VALUE_FLAGS,
    requireOperand: true,
  });

  if (args.length === 0) {
    console.log(HELP_TEXT);
    process.exit(0);
  }

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg.startsWith('--company=')) {
      overrideCompany = arg.slice('--company='.length).trim();
    } else if (arg === '--company') {
      // `--company --dry-run`: the next flag is not a company name.
      if (args[i + 1] === undefined || args[i + 1].startsWith('--')) {
        console.error('--company requires a value.');
        process.exit(1);
      }
      overrideCompany = args[++i].trim();
    } else if (arg.startsWith('--role=')) {
      overrideRole = arg.slice('--role='.length).trim();
    } else if (arg === '--role') {
      if (args[i + 1] === undefined || args[i + 1].startsWith('--')) {
        console.error('--role requires a value.');
        process.exit(1);
      }
      overrideRole = args[++i].trim();
    } else if (arg.startsWith('--report=')) {
      reportNum = arg.slice('--report='.length).trim();
    } else if (arg === '--report') {
      // A missing value becomes '', which the check below refuses. Else the posting is saved with no report number.
      reportNum = args[++i]?.trim() ?? '';
    } else if (!arg.startsWith('--') && !targetUrl) {
      targetUrl = arg;
    }
  }

  if (reportNum !== null) {
    if (!/^\d+$/.test(reportNum) || Number(reportNum) <= 0) {
      console.error(`Invalid --report value: "${reportNum}". Expected a positive report number.`);
      process.exit(1);
    }
  }

  if (!targetUrl) {
    console.error('No URL provided. Run with --help for usage.');
    process.exit(1);
  }
}

/** With --report the name starts with the report number: the date, the company and the role can change between runs. */
function captureFilename(company, role, url) {
  const identity = createHash('sha256').update(url).digest('hex').slice(0, 16);
  // A company with no letter or digit (`?`) has no slug, and an empty field in the name matches no lookup later.
  // The day where the person is: on an evening in the Americas the UTC day is already tomorrow.
  const base = `${localToday()}_${captureSlug(company) || 'unknown'}_${captureSlug(role)}_${identity}.pdf`;
  return reportNum ? `${reportPrefix(reportNum)}-${base}` : base;
}

// Whole words only: the company "Headway" is not a role because it contains "head".
const ROLE_KEYWORDS = /\b(?:engineer(?:s|ing)?|(?:manager|director|analyst|scientist|designer|developer|lead|head|vp|president|officer|specialist|architect)s?)\b/i;

/**
 * The company and the role from the title of the page:
 *   "Senior AI Engineer at Anthropic", "Anthropic | Senior AI Engineer", "Senior AI Engineer - Anthropic"
 * The company is one end of the title, never a middle piece: a role can carry its own separator
 * ("Customer Success Manager - Dutch Speaking - Teamtailor").
 */
export function parsePageTitle(title) {
  if (!title) return { company: null, role: null };

  // The name of the job board at the end is not the company.
  const cleaned = title.replace(/\s+/g, ' ')
    .replace(/\s*[|–—-]\s*(greenhouse|lever|ashby|workday|linkedin|indeed|wellfound|angellist)\s*$/i, '')
    .trim();

  const atMatch = cleaned.match(/^(.+?)\s+at\s+(.+)$/i);
  if (atMatch) return { role: atMatch[1].trim(), company: atMatch[2].trim() };

  // Parts and the separators between them: [part, separator, part, …]. A hyphen separates only with spaces around it ("Co-Founder").
  const parts = cleaned.split(/(\s*[|–—]\s*|\s+-\s+)/);
  if (parts.length < 3) return { company: null, role: cleaned };

  const first = parts[0].trim();
  const last = parts[parts.length - 1].trim();
  const companyFirst = { company: first, role: parts.slice(2).join('').trim() };
  const companyLast = { company: last, role: parts.slice(0, -2).join('').trim() };

  // The end that reads like a job title is the role; the other end is the company.
  const firstIsRole = ROLE_KEYWORDS.test(first);
  const lastIsRole = ROLE_KEYWORDS.test(last);
  if (lastIsRole && !firstIsRole) return companyFirst;
  if (firstIsRole && !lastIsRole) return companyLast;

  // Undecided: "Company | Role" / "Company – Role" lead with the company,
  // "Role - Company" ends with it.
  return /[|–—]/.test(cleaned) ? companyFirst : companyLast;
}

/** The company from the address, for a title that does not name it. */
function extractCompanyFromUrl(url) {
  try {
    const { hostname, pathname } = new URL(url);
    const parts = pathname.split('/').filter(Boolean);
    if (hostname === 'boards.greenhouse.io') return parts[0] || null;
    if (/^jobs\.(eu\.)?lever\.co$/.test(hostname)) return parts[0] || null;
    if (hostname === 'jobs.ashbyhq.com') return parts[0] || null;
    if (hostname === 'app.dover.io') return parts[0] || null;
    return null;
  } catch {
    return null;
  }
}

/**
 * On the context, not on the page: a route of one page does not cover the requests made outside it.
 * The address is checked first, then its DNS answer: a public host name can point into a private network.
 *
 * @param {import('playwright').BrowserContext} context - Context to guard.
 */
export async function installEgressGuard(context) {
  await context.route('**/*', async (route) => {
    const requestUrl = route.request().url();

    const verdict = rejectUnreadable(requestUrl);
    if (verdict) {
      console.warn(`   Blocked request to restricted destination: ${requestUrl} (${verdict.reason})`);
      return route.abort('blockedbyclient');
    }

    try {
      await validateUrlSecurity(requestUrl);
      return route.continue();
    } catch (err) {
      console.warn(`   Blocked request to restricted destination (DNS): ${requestUrl} - ${err.message}`);
      return route.abort('blockedbyclient');
    }
  });
}

// A JD is archived whole; the extractor's 12,000-character default would cut a long Workday posting.
const WORKDAY_ARCHIVE_TEXT_CAP = 200_000;

const escapeHtml = value => String(value).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// A Workday posting is read from its public endpoint and only drawn here. null = not Workday, or no clear answer:
// the caller then opens the page. A refusal ends the archive.
async function readWorkdayPosting(url, fetchJd) {
  const { workdayCxsUrl, fetchJdViaKnownApi } = await import('./browser-extract.mjs');
  if (!workdayCxsUrl(url)) return null;
  try {
    const posting = await (fetchJd ?? fetchJdViaKnownApi)(url, WORKDAY_ARCHIVE_TEXT_CAP);
    if (posting?.refused) return posting;
    // A posting often closes after the person applied, and that is when the archive is needed:
    // the text that Workday still serves is saved, and says that the posting is closed.
    const text = !posting?.closed ? posting?.text
      : posting.closedPostingText && `Posting closed (${posting.evidence})\n\n${posting.closedPostingText}`;
    return posting?.title && text ? { ...posting, text } : null;
  } catch {
    return null;
  }
}

export async function archiveUrl(browser, url, { company: companyHint, role: roleHint, fetchJd, askRobots = keepOutOfClosed } = {}) {
  console.log(`\n🔗  ${url}`);

  const preGuard = rejectUnreadable(url);
  if (preGuard) {
    throw new Error(`refusing to archive restricted destination: ${preGuard.reason}`);
  }
  await askRobots(url).catch((err) => { throw new Error(`refusing to archive: ${err.message}`); });

  const context = await browser.newContext(LIVENESS_CONTEXT_OPTIONS);
  await installEgressGuard(context);
  const page = await context.newPage();

  try {
    const posting = await readWorkdayPosting(url, fetchJd);
    if (posting?.refused) throw new Error(`refusing to archive: HTTP ${posting.refused}, the site does not let software read it`);
    let httpStatus, pageTitle, h1Text, bodyText;
    if (posting) {
      httpStatus = 200;
      pageTitle = posting.title;
      h1Text = posting.title;
      bodyText = `${posting.title}\n\n${posting.text}`;
      await page.setContent(`<!doctype html><meta charset="utf-8"><title>${escapeHtml(posting.title)}</title><h1>${escapeHtml(posting.title)}</h1><div style="white-space:pre-wrap">${escapeHtml(posting.text)}</div>`);
    } else {
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      httpStatus = response?.status() ?? 0;
      if (turnedAway(response)) throw new Error(`refusing to archive: HTTP ${httpStatus}, the site does not let software read it`);

      // A redirect can end somewhere else.
      const postGuard = rejectUnreadable(page.url());
      if (postGuard) {
        throw new Error(`refusing to archive restricted destination after redirect: ${postGuard.reason}`);
      }

      // Ashby, Lever and Workday draw the posting with a script, which takes a moment.
      await page.waitForTimeout(2000);

      pageTitle = await page.title();
      h1Text = await page.$eval('h1', el => el.innerText.trim()).catch(() => '');
      // No catch: when this fails the content is unknown, not empty.
      bodyText = await page.evaluate(() => document.body?.innerText ?? '');
    }
    const urlCompany = extractCompanyFromUrl(url);
    if (!bodyText.trim()) {
      throw new Error('refusing to archive: page has no visible text');
    }
    const expectedRole = overrideRole || roleHint || '';
    if (expectedRole) {
      const normalize = value => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
      if (!normalize(bodyText).includes(normalize(expectedRole))) {
        throw new Error('refusing to archive: rendered page does not contain the expected job title');
      }
    }
    const nonContentMarker = bodyText.length <= NON_CONTENT_PAGE_MAX_CHARS
      ? detectNonContentMarker(bodyText)
      : null;
    if (nonContentMarker) {
      throw new Error(`refusing to archive: page ${nonContentMarker.reason}`);
    }

    const detected = parsePageTitle(pageTitle);
    const resolvedCompany = overrideCompany || companyHint || detected.company || urlCompany || 'unknown';
    const resolvedRole = overrideRole || roleHint || detected.role || h1Text || 'job';

    // "Job Application for …" stands in titles of Greenhouse and Lever.
    const company = resolvedCompany.replace(/^job\s+application\s+for\s+/i, '').trim();
    const role = resolvedRole.replace(/^job\s+application\s+for\s+/i, '').trim();

    console.log(`   Company: ${company}`);
    console.log(`   Role:    ${role}`);
    if (httpStatus === 404) {
      throw new Error('refusing to archive: HTTP 404');
    }
    const interstitial = httpStatus >= 400 ? cloudflareInterstitial(pageTitle) : null;
    if (interstitial) {
      throw new Error(`refusing to archive: HTTP ${httpStatus} Cloudflare ${interstitial} ("${pageTitle.trim()}"), not a posting`);
    }
    if (httpStatus && httpStatus >= 400) {
      console.log(`HTTP ${httpStatus} — page may be closed, archiving anyway`);
    }

    mkdirSync(JDS_DIR, { recursive: true });

    await page.emulateMedia({ media: 'screen' });
    const pdfBuffer = await page.pdf({
      format: 'a4',
      printBackground: true,
      margin: { top: '0.5in', right: '0.5in', bottom: '0.5in', left: '0.5in' },
      preferCSSPageSize: false,
    });
    await postingPdfText(pdfBuffer, { expectedText: bodyText, title: h1Text || detected.role || '', company: detected.company || company, expectedRole });

    const baseFilename = captureFilename(company, role, url);
    let filename;
    // The same address saved twice, even at the same moment, keeps both files: 'wx' never writes over one.
    for (let attempt = 0; ; attempt++) {
      filename = attempt ? baseFilename.replace(/\.pdf$/, `-${attempt + 1}.pdf`) : baseFilename;
      const outputPath = join(JDS_DIR, filename);
      let file;
      try {
        file = await open(outputPath, 'wx');
      } catch (err) {
        if (err.code === 'EEXIST') continue;
        throw err;
      }
      try {
        await file.writeFile(pdfBuffer);
        await file.close();
      } catch (err) {
        await file.close().catch(() => {});
        await unlink(outputPath).catch(() => {});
        throw err;
      }
      break;
    }
    const reference = `local:jds/${filename}`;
    console.log(`   Output:  jds/${filename}`);

    const sizeKb = (pdfBuffer.length / 1024).toFixed(1);
    console.log(`Saved (${sizeKb} KB)`);
    console.log(`Reference: ${reference}`);

    return { filename, reference, url, size: pdfBuffer.length };

  } finally {
    await context.close();
  }
}

async function main() {
  if (dryRun) {
    const company = overrideCompany || extractCompanyFromUrl(targetUrl) || 'unknown';
    const role = overrideRole || 'job';
    const filename = captureFilename(company, role, targetUrl);
    console.log(`🔗  ${targetUrl}`);
    console.log(`   Company: ${company}`);
    console.log(`   Role:    ${role}`);
    console.log(`   Output:  jds/${filename}`);
    console.log('   (dry-run — not saved)');
    console.log(`Reference: local:jds/${filename}`);
    return;
  }

  // Loaded here, so --help and --dry-run work when the browser package is not installed.
  const { chromium } = await import('./lib/hardened-chromium.mjs');
  const browser = await chromium.launch(browserLaunchOptions({ headless: true }));
  let failed = false;
  try {
    await archiveUrl(browser, targetUrl);
  } catch (err) {
    console.error(`   ❌  Failed: ${err.message.split('\n')[0]}`);
    failed = true;
  } finally {
    await browser.close();
  }
  if (failed) process.exit(1);
}

if (isMainModule(import.meta.url)) {
  parseCliArgs(process.argv.slice(2));
  main().catch(err => {
    console.error('❌  Fatal:', err.message);
    process.exit(1);
  });
}
