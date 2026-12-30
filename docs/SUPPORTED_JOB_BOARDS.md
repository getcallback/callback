# Supported Job Boards

Callback reads job boards with one reader for each kind, in `engine/providers/`. A file there whose name
starts with `_` is shared code and no reader.

**How to use this page.** The table says which addresses a reader knows by itself: put that address in
`careers_url`, and nothing else is needed. The names under it lead to the details: what a reader does on a
large board, what it cannot see, and which settings it takes.

**What holds for all of them**

- Every board is public. No reader signs in or needs a key.
- *Pages* is how many pages of a board are read. `max_pages` in the entry changes it, up to the number after "at most".
- *Fails* means that the scan names the board as not read. It is never taken for a board without jobs.
- *Partial* means that the scan keeps what it read, and says that the board was not read to its end.
- `provider:` in an entry chooses the reader, for a board whose address does not say it.

| Board | Read as | Found by |
| --- | --- | --- |
| [4 Day Week](#4-day-week) | API | `provider: 4dayweek` under `job_boards:` |
| [a16z speedrun talent network](#a16z-speedrun-talent-network) | API | `speedrun-talent-network.com`, or `provider: a16z-speedrun-talent` |
| [ADP Recruiting Management (myjobs)](#adp-recruiting-management-myjobs) | API | `myjobs.adp.com/{site}/cx/...` |
| [ADP Workforce Now](#adp-workforce-now) | API | `workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=...&ccId=...` |
| [ApplicantPro (isolved Talent Acquisition)](#applicantpro-isolved-talent-acquisition) | API | `<tenant>.applicantpro.com` |
| [Ashby](#ashby) | API | `https://jobs.ashbyhq.com/<slug>` |
| [Atlassian](#atlassian) | Parser | `www.atlassian.com`, with `careers` in the path |
| [Avature](#avature) | Parser | `<tenant>.avature.net` |
| Breezy HR | API | `<tenant>.breezy.hr`. Reads the public JSON list of positions |
| [CareerPuck](#careerpuck) | API | `https://app.careerpuck.com/job-board/<permalink>` |
| [Careers page (one card for each job)](#careers-page-one-card-for-each-job) | HTML | `provider: careers-page` |
| [Comeet / Spark Hire Recruit](#comeet--spark-hire-recruit) | API | `https://www.comeet.com/jobs/<slug>/<uid>` |
| [Cornerstone OnDemand](#cornerstone-ondemand) | API | `<tenant>.csod.com/ux/ats/careersite/...`, or `provider: csod` |
| [Darwinbox](#darwinbox) | API | `https://<tenant>.darwinbox.in/ms/candidatev2/<companyId>/careers/...`, or the same on `darwinbox.com` |
| [Deel](#deel) | Parser | `https://jobs.deel.com/<slug>` |
| [Eightfold AI](#eightfold-ai) | API | `<tenant>.eightfold.ai` |
| [Gem](#gem) | API | `https://jobs.gem.com/<boardId>` |
| [Get on Board](#get-on-board) | API | `provider: getonbrd` under `job_boards:` |
| [Google](#google) | XML | `google: { feed: true }` in the entry |
| [Greenhouse](#greenhouse) | API | Public Greenhouse boards, or their address in `api:` |
| [Hacker News (Who is hiring?)](#hacker-news-who-is-hiring) | API | `provider: hackernews` under `job_boards:` |
| [HiBob](#hibob) | API | `https://<tenant>.careers.hibob.com` |
| [Himalayas](#himalayas) | API | `provider: himalayas` under `job_boards:` |
| [HireHive](#hirehive) | API | `<tenant>.hirehive.com` |
| [Homerun](#homerun) | Atom | `<slug>.homerun.co` or `https://feed.homerun.co/<slug>` |
| [IBM Careers](#ibm-careers) | API | `provider: ibm` |
| [InHire](#inhire) | API | `<tenant>.inhire.app` |
| [InRecruiting (Zucchetti)](#inrecruiting-zucchetti) | Parser | `<tenant>.intervieweb.it` |
| [JazzHR](#jazzhr) | Parser | `*.applytojob.com` |
| [Jobicy](#jobicy) | API | `provider: jobicy` under `job_boards:` |
| [Jobvite](#jobvite) | API | `https://jobs.jobvite.com/<slug>` |
| [join.com](#joincom) | API | `join.com/companies/<slug>` |
| [Keka](#keka) | API | `https://<tenant>.keka.com` |
| [Kula](#kula) | RSS | `https://careers.kula.ai/<slug>` |
| [Lever](#lever) | API | `https://jobs.lever.co/<slug>` or `https://jobs.eu.lever.co/<slug>` |
| Local parser | Parser | A script of your own, named in `portals.yml`. For a steady HTML page that needs one: see [local-parser-cookbook.md](local-parser-cookbook.md) |
| [Manatal](#manatal) | API | `https://careers-page.com/<slug>`, also with `www.` |
| [MyNextHire](#mynexthire) | API | `https://<tenant>.mynexthire.com` |
| NoDesk | RSS | `provider: nodesk`. Reads `https://nodesk.co/remote-jobs/index.xml` |
| [Oracle Recruiting Cloud (ORC)](#oracle-recruiting-cloud-orc) | API | `<tenant>.fa[.<region>][.ocs].oraclecloud.com` |
| [Paycom](#paycom) | API | `www.paycomonline.net/v4/ats/web.php/portal/<client-key>/...` |
| [Personio](#personio) | Parser | `<slug>.jobs.personio.de` or `.com` |
| [Phenom People](#phenom-people) | API | `provider: phenom` |
| [Platsbanken (JobTech)](#platsbanken-jobtech) | API | `provider: jobtech` under `job_boards:` |
| [Polymer](#polymer) | API | `https://jobs.polymer.co/<slug>` or `https://api.polymer.co/v1/hire/organizations/<slug>/jobs` |
| [Recruitee](#recruitee) | API | `<slug>.recruitee.com` |
| [Remote (remote.com)](#remote-remotecom) | API | `https://apply.remote.com` |
| RemoteOK | API | Reads the whole feed at `https://remoteok.com/api`, and your filters choose from it. The salary comes from `salary_min` and `salary_max`, in USD a year, when either is above 0 |
| [SAP SuccessFactors](#sap-successfactors) | Parser | `*.successfactors.eu` or `.com`, `*.jobs2web.com`, `<tenant>.jobs.hr.cloud.sap` |
| [Sitemap (employer careers site)](#sitemap-employer-careers-site) | XML | `provider: sitemap` |
| [softgarden](#softgarden) | Parser | `provider: softgarden` |
| [Stapply (open job index)](#stapply-open-job-index) | API | `provider: stapply` |
| [Taleez](#taleez) | API | `<tenant>.taleez.com` |
| [TalentLink (Lumesse / Cornerstone)](#talentlink-lumesse--cornerstone) | API | `<tenant>.recruitmentplatform.com` |
| [Taleo Enterprise Edition](#taleo-enterprise-edition) | API | `*.taleo.net/careersection/<section>/jobsearch.ftl` |
| [Teamtailor](#teamtailor) | RSS | `<slug>.teamtailor.com` |
| [Trakstar Hire](#trakstar-hire) | API | `https://<client>.hire.trakstar.com`, or the older `https://<client>.recruiterbox.com` |
| [UKG Pro / UltiPro Recruiting](#ukg-pro--ultipro-recruiting) | API | `{host}/{tenant}/JobBoard/{boardId}/` |
| [UKG Ready](#ukg-ready) | API | `https://secure<N>.saashr.com/ta/<company>.careers` |
| [Varbi](#varbi) | RSS | `https://<tenant>.varbi.com`, under `tracked_companies:` |
| We Work Remotely | RSS | Reads `https://weworkremotely.com/remote-jobs.rss`. The `<type>` of an item is its employment type |
| [Workable](#workable) | API | `https://apply.workable.com/<slug>` |
| [Workday](#workday) | API | `<tenant>.<instance>.myworkdayjobs.com[/<locale>]/<site>` |
| Working Nomads | API | Reads the whole feed at `https://www.workingnomads.com/api/exposed_jobs/`, and your filters choose from it |
| [Zoho Recruit](#zoho-recruit) | Parser | `<tenant>.zohorecruit.<tld>` |

## Details

### 4 Day Week

Jobs of employers in many countries. Its terms keep software off its pages and let it use the public API, `https://4dayweek.io/api/v2/jobs`, when each job links to its page there.

- `country:` is a code or a name. Without it the remote jobs of all countries are read. `category:` takes one or more of the site's own, such as `engineering`, `data`, `devops` and `security`.
- The newest come first, from the last 60 days. Pages: 40, at most 100, with 100 jobs each and a little more than a second between two, because the site allows 60 requests a minute.
- A job shows there two days after its date, so a later scan goes back three days more than the last one.
- A job without the name of its employer is left out. The text of a job comes from the API too.

### a16z speedrun talent network

The jobs of the a16z speedrun program and the wider a16z portfolio, about 200 start-ups. The talent team of the program runs the site, and it links the privacy page, terms and disclosures of a16z.com.

- Reads the JSON feed `/api/v1/jobs` (described at `/api/v1/openapi.json`), with `?page=N` from 0. Pages: 6.
- `q:` or `keywords:` searches on the site itself, which also finds words that mean the same.
- `a16z_speedrun_talent.filters` holds the filters of the feed itself, such as `scope`, `fn`, `wp`, `sen`, `posted`, `comp` and `sort`. They go with every page, so only the roles asked for come back. A name or a value that the feed does not know fails before anything is asked.
- `a16z_speedrun_talent.fetchDetails: true` also reads `/api/v1/jobs/<id>`, one request for each job, five at a time. When a job is applied for on the page of the employer, that page becomes its `url`. It is off by default, and the weekly check skips it. `detailLimit` is how many are read in a scan: 25, at most 200.
- `salary` comes from the pay band for a year (`comp_period` is year, or null, which the feed says means a year). A band for an hour, a day, a week or a month gives none.
- A role that is not announced yet comes as "Stealth".

### ADP Recruiting Management (myjobs)

Not the same product as ADP Workforce Now.

- `{site}` is the first part of the path, such as `apply` for ADP's own. The page itself is built in the browser, so this reads the `job-requisitions` API on the same host.
- That API wants the `orgoid` of the employer in a header. It is looked up from the site at `/public/staffing/v1/career-site/{site}` and kept. `adpMyjobs: { orgoid: ... }` gives it directly.
- Pages: 100, with 200 jobs each. They are asked for with `$top` and `$skip`: the API ignores `limit` and `offset`.
- Each request says `Accept-Language: en-US`, because for the `*` that Node sends the API answers with no jobs and no error.
- A row without a title is a talent pool, and is left out. The list has no date.

### ADP Workforce Now

- Reads the `job-requisitions` staffing API. Pages: 100, with 20 jobs each. `$skip` counts rows from 1 and moves on by the rows that came. A short or empty page is the last one.
- The link to a job uses `ExternalJobID`, or else the internal `itemID`. It keeps the `lang` of the board, because a board in another language answers nothing without it.

### ApplicantPro (isolved Talent Acquisition)

- One entry for each employer. Its address can be the bare host, `/jobs/`, a job, or a `www.applicantpro.com/openings/<tenant>/...` link. Callback cannot find employers here by itself.
- The page is built in the browser, so this reads the JSON it loads, `/core/jobs/<domainId>`, which `robots.txt` leaves open. One request brings all open jobs, with title, place, date and yearly pay.
- The number `domainId` comes from the `/jobs/` page and is kept, so a scan is two requests, and later one. `applicantpro: { domainId }` gives it directly.
- `validThrough` and `employmentType` cannot be trusted here, and are never read.

### Ashby

- Reads the public posting API. It sends the whole board with every description in one answer, so this reader takes up to 64 MB (`ASHBY_MAX_BYTES`) where the others take 10 MB.
- A company can switch that API off. It then answers 404 while the board goes on. `ashby: { embed: true }` reads such a board from the page that careers sites embed, `jobs.ashbyhq.com/<slug>?embed=js`. It is not automatic, because a 404 mostly means a dead or mistyped name, and that should fail.
- The embedded page takes the name from `careers_url`, or from `ashby: { board: <slug> }` when that is another site. It has no description and no date. Its pay is one text (`compensationTierSummary`), such as `£90K – £105K • Offers Equity`, and is not read as a salary: a bare `$` does not name a currency.
- A board of more than 64 MB is read from the embedded page by itself, without descriptions and dates.
- The employment type is read from both.

### Atlassian

- Atlassian's own site, which runs on iCIMS. The page `/company/careers/all-jobs` has every open job in its own data (`careersGallery`), so one request is enough. A page without that data fails.
- A job links to `/company/careers/details/<id>`. That page stays online after the job has closed, so whether a job is open is looked up in the list. The list has no date.

### Avature

- Reads the list `/careers/SearchJobs?jobOffset=N`, 6 jobs a page. Pages: 50, at most 200. Some employers count with another word than `jobOffset`. That is found out by itself, and `offset_param:` names it when it is not.
- An own domain in front of Avature needs `provider: avature`, and in `api:` the address at Avature.
- Some employers have no `SearchJobs` and a list for each country, such as `/careers/JobOpeningsSpain`. Give the full address of that list, in `api:` with `provider: avature`, or in `careers_url` without `api:`. It brings the jobs of that country, each with its own place. A bare host in `api:` is asked for `/careers/SearchJobs`, which these employers do not have.
- Partial: a later page that still fails for a passing reason after more tries, and a board that goes on after the last page it may read. The warning says when that was the 200 of the reader itself.
- Fails: the first page; a refusal of any page (403, a bot check, a redirect that is not followed); a page that answers 200 with neither jobs nor the toolbar of the list, such as a bot check, a sign-in or an error page (a name that stands only in a script or a comment does not count); and any fault during the weekly check.

### CareerPuck

- Any page of the board will do, also a `/job/<id>` link. The page is built in the browser, so this reads what it loads, `https://api.careerpuck.com/v1/public/job-boards/<permalink>`. One answer has every job. The `/v1/employers/...` addresses need a sign-in and are never used.
- An unknown name is a 404 and fails. `jobs: []` is a board without jobs. A row whose `status` is not `public` is left out.
- A job links to its `applyUrl`, the page of the employer's own system, when that is an https address, and else to its `publicUrl` on `app.careerpuck.com`. `applyUrl` is kept and never opened.
- `language` is kept as it is. `requisitionId` is set only when the row has one.

### Careers page (one card for each job)

For an employer that wrote its careers page itself, such as D. E. Shaw and G-Research, when the page shows its jobs without a script.

- `job` is a regular expression for one card, with the groups `(?<url>)` and `(?<title>)`, and `(?<place>)` when the card has it. It is matched on the bare page: no scripts, styles, drawings or comments, no attribute except the `href` of a link, and no space beside a tag. So a new colour or class changes nothing.
- `more: '?page={n}'` is the address of page 2, 3 and so on. It stops at the first page with nothing new, at most 40.
- `places: { HYD: Hyderabad }` says what the short names of a page mean, in `HYD/BLR` too. `place` is where every job is, when only the posts say so.
- The `robots.txt` of the site is asked before each page (RFC 9309, `engine/robots-check.mjs`). A closed one fails. Links to another host are left out.
- Fails: a page without one card, because a page that was built anew looks the same as an employer without jobs.

### Comeet / Spark Hire Recruit

- `careers_url` is the careers page at Comeet, or any job under it. The page carries the key for the public careers API, and Callback keeps it for 30 days. Or give the full address of the API in `api:`.
- A careers page on the company's own domain is not recognised.
- A job links to its active page when that is a valid https address, and else to its page at Comeet.

### Cornerstone OnDemand

- `careers_url` has to be the address at csod.com. The search API wants a token. The home page of the careers site has one for everybody, without a sign-in, so each read takes that first and then goes through the pages.

### Darwinbox

- Many large employers in India use it. Reads `/ms/candidateapi/job/alljobs` on the same host, 50 jobs a page. Pages: 20, at most 200.
- The company id in the address is needed: `main` for most, another one for some. Asked with the wrong id, the site answers "no jobs" without an error. So a bare host is not accepted.
- A yearly salary is read when a job states one.

### Deel

- Klarna and others have their board here. The page has the whole board in its own data, so one request brings every job with title, places, remote, hybrid or on-site, and dates. No job is asked for by itself, and the closed `/api/` and `/application` are never touched.
- The date is the one of publication, or else `createdAt`.
- No pay is read: the amounts come without the period they are for, and a guess would be wrong.
- A company that has its careers page elsewhere answers with a redirect (Deel itself goes to `www.deel.com/careers/`). It is not followed, and the scan says so.

### Eightfold AI

- Reads `/api/apply/v2/jobs`. **A page has 10 jobs, whatever is asked for**, so a large board takes many requests. Pages: 200.
- `domain:` is optional and is passed on: an employer with several brands sorts its board by it.
- A branded host such as `careers.<company>.com` is not recognised. Put the `eightfold.ai` host in `careers_url` or `api`. When the API is only on the employer's own domain, name that host in `eightfold_host:`: one bare host name, https only, and private addresses are refused.
- A very large board can answer 429 before its end. `eightfold: { queries: ["data engineer"], location: "United States" }` searches on the site instead: each query has its own pages, with `location` when that is set, and a job found twice counts once. The scan says that the board was read through these words (`queryScope`).
- Partial: a 429 (`rate-limited`), a failed request (`fetch-error`) or the last page it may read (`page-cap`) in any query. After a 429 the other queries are not asked, because the site is slowing everybody down. After another fault they are.
- Fails: a 429 before any page was read, and a board where every query failed on its first page.
- `location` without `queries` is not sent, and a warning says so. Fails before anything is asked: a block that is no mapping, an unknown key, `queries` that are null, blank or no text, and a `location` that is null or no text.

### Gem

- Reads the board through the public GraphQL address of Gem.
- For the documented Job Board API instead, put its exact address in `api:`, `https://api.gem.com/job_board/v0/<vanity_path>/job_posts/`. It needs no key and only reads. A guessed name is not accepted.

### Get on Board

A board for technology jobs in Chile and the rest of Latin America. Its terms let a program show its public data with a link to each job.

- Reads `https://www.getonbrd.com/api/v0/categories/<category>/jobs`. `categories:` chooses among them. Without it the six for software, data and security are read, about 7 requests.
- A job has its cities or its region, its date, and whether it is done from home.

### Google

- Reads Google's own `jobs/feed.xml`, about 17 MB in one request, with dates. The results pages are not read, because `google.com/robots.txt` closes them.
- The feed is for the whole world. `google: { location }` filters it on this computer: `United States` also matches `USA`, and `United Kingdom` matches `UK`.
- A job links to `.../results/<jobid>`, and has the employer that the feed names: Google, Google DeepMind or YouTube.
- Fails: an answer that is not that feed, that has no closing `</jobs>`, or that has fewer than 1,000 jobs.

### Greenhouse

- A board that is too large to read with `content=true` is read as the plain list, without descriptions.
- On such a board, a job with a wanted title whose place is only "Remote" or "Hybrid" gets its city from its own record when there are no more than 25 of them. With more, or without a title filter, it comes from the `/offices` of the board.

### Hacker News (Who is hiring?)

- Finds the thread of this month with the search of Algolia, and reads the comments at the top level as jobs. "Company | Role | Location | URL" is taken apart. A comment in free words keeps its first line as the title.

### HiBob

- Any page of the site will do, also `/jobs/<uuid>` and `/jobs/<uuid>/apply`. One request brings all jobs, with date, language, site, remote or not, description, and yearly pay when a job states it.
- A job links to `https://<tenant>.careers.hibob.com/jobs/<uuid>`.

### Himalayas

- Reads the feed of remote jobs, `https://himalayas.app/jobs/api?limit=20`, and follows its `nextCursor`. Pages: 10, at most 50, with a warning when there was more.
- With any of `q`, `country`, `worldwide`, `exclude_worldwide`, `seniority`, `employment_type`, `company`, `timezone` or `sort` in the entry it searches at `https://himalayas.app/jobs/api/search` instead, with `page` from 1, and a job found twice counts once.
- The employment type is read. The date is the one of the last change, so a job is at least that old.

### HireHive

- The address can also be a job, as `/<title-slug>-<id>` or `/job/<number>/<title-slug>`. Pages: 20, at most 100, with 100 jobs each.
- Jobs come with description, language, date and any yearly salary, and link to the page that the API names.

### Homerun

- Reads the Atom feed at `feed.homerun.co` in one request. For a careers page on its own domain, put the `https://feed.homerun.co/<slug>` that the page links to in `api:`.
- Jobs come with the description, and a yearly salary when one is stated. The place is as the employer wrote it. An unknown name fails with "no such tenant".

### IBM Careers

- Reads IBM's public search API, 30 jobs a page. Pages: 20, at most 300, with a pause between them and more tries when one fails. The newest come first, so a limit leaves out the oldest.
- `ibm: { country, categories }` are the filters of IBM's own search, such as `country: Germany` and `categories: ["Software Engineering"]`.

### InHire

- A Brazilian system with one page for each employer. Only https addresses of that host are recognised, never one that looks like it, nor InHire's own `api`, `www` and `files`.
- Reads `api.inhire.app/job-posts/public/pages` with the employer in the header `X-Tenant`. One request brings the title, place, and remote or on-site of each job, but no date and no description. Only `published` jobs are taken.
- An unknown employer, or one that has left InHire, is a 404 and fails with "tenant not found".

### InRecruiting (Zucchetti)

- Many employers in Italy use it. The address can be `/it/career`, a `/jobs/...` link or the bare host. `/en/career` and the like choose the language of the page.
- Reads the careers page, 15 jobs a page. The next pages come the way its own buttons get them (`/app.php?...module=newcareer`, with the `section` of the page). Pages: 40, at most 200. There is no date.

### JazzHR

- The bare host or `/apply`. The page often says `Powered by JazzHR`. Reads the list on the page, which has no date.

### Jobicy

- Reads the feed of remote jobs, `https://jobicy.com/api/v2/remote-jobs`: the last 7 days, newest first, 100 a page, following `nextCursor` to the end. On 2026-11-05 that was 1,358 jobs on 14 pages. Pages: 25, at most 100, with a warning when there was more.
- `geo:` (from `?get=locations`, such as `latam`, `argentina`, `europe`), `industry:` (from `?get=industries`, such as `engineering`, `data-science`) and `tag:` (a word in the title) filter on the site. One that the site does not know fails, with its own message, which names the list to choose from.

### Jobvite

- Reads the XML feed `app.jobvite.com/CompanyJobs/Xml.aspx?c=<companyEId>`. That id is not the name in the address. Without `company_eid:` beside `careers_url:` it is read from the page of the board first, one request more for each scan.
- An employer without a usable `careers_url`: `provider: jobvite`, and the address of the feed in `api:`. The id is read from its `?c=`.
- The feed has every description in it (1.9 MB for a large employer), and the site answers `429 Retry-After: 30` from the second request on. So this reader waits longer than the others, and as long as the site asks.
- An employer without open jobs is a board without jobs and no fault.

### join.com

- Reads the list that the page itself loads (`join.com/candidate-api/graphql`), 100 jobs a request. Pages: 50, at most 200, with a warning when there was more.
- A job links to `join.com/companies/<slug>/<id>`. Its number stays the same when the job is published again. The number of the company is looked up once and kept, and `company_id:` gives it directly. The full description and the date of creation are in the list.
- When it is asked to slow down it waits and tries again. An answer of another shape fails.

### Keka

- Common among mid-size employers in India. `www.keka.com` and Keka's own other hosts are not taken for an employer.
- Reads `/careers/api/jobs/default/active`, which has every open job in one answer, with date and description. A job links to `<tenant>.keka.com/careers/jobdetails/<id>`.
- An employer that does not exist (a 302 to `TenantNotFound.html`) fails.

### Kula

- Any page of the board will do. Reads the RSS feed `careers.kula.ai/<slug>/feed`, because the page has its jobs only in the data of Next.js. One request brings each job with employment type, remote or on-site, offices and base salary (`job:`).
- Some employers list a job once for each office. Those become one job, with every office in `location`. A job links to `careers.kula.ai/<slug>/<id>`, which Kula sends on to its page.
- Salary is read for YEARLY, QUARTERLY, MONTHLY, WEEKLY, DAILY and HOURLY, when the figures look like pay for that time. BI_WEEKLY and SEMI_MONTHLY are left out, because employers put yearly amounts there.
- Fails: an answer that is no RSS feed, a feed in which nothing links to this board, and an unknown name (404). A feed of more than 20,000 items is cut, and is partial.

### Lever

- Reads the public postings API. A job whose `workplaceType` is `remote` gets `Remote` added to its place, as in `Oslo; Remote`, unless it says so already. So a `location_filter` with Remote in `allow` can keep it. A `block` or `block_hard` that matches still wins, because both come before `allow`. Hybrid and on-site jobs keep only the city.
- `categories.commitment` is the employment type. Each employer writes it in its own words, and `Permanent` counts as unknown.

### Manatal

- Reads `api.manatal.com/open/v3/career-page/<slug>/jobs/`, 100 jobs a page. Pages: 50. `<slug>.careers-page.com` is not recognised.
- The employment type is in the list, a date is not. A job with `is_remote` gets `Remote` added to its place.

### MyNextHire

- Employers in India such as ShareChat, Amagi and Angel One use it. One request, the same as the page makes (a POST to `/employer/careers/reqlist/get`), brings every open job. The date is the day the opening was approved.
- An employer that does not exist (417) or has left (402) fails.

### Oracle Recruiting Cloud (ORC)

- BNY Mellon and American Express use it. Reads the REST API `recruitingCEJobRequisitions` up to the `TotalJobsCount` of the board. Pages: 100, about 20,000 jobs, or 25, about 5,000, when the board gives no total. `max_pages` changes either.
- Where to stop comes from the length of the list and the total. `hasMore` is not used, because some boards always say `false`.
- An employer that has it only on its own domain, such as Dell (`enterpriseplatform.dell.com`), is not recognised. Name that host in `oracle_host:`: one bare host name, https only, and private addresses are refused.

### Paycom

- Any page under the portal will do, also a job. Or `provider: paycom` with `client_key`.
- Takes the token that the page gives to everybody, then asks the job search of the portal for up to 200 jobs in one request, and warns when an employer has more.
- The place is the text of the job. What the API calls a description is only its beginning, so none is kept. No date is read (looked at on two employers in 2026-11).

### Personio

- Reads the list in the careers page, which says in which languages each job is written. When an employer has none there it reads the XML feed, and when that is switched off the links to jobs on the page. It warns when the page links jobs that are not in its list, because the page has changed then.
- A job comes in its own first language, with `?language=<code>` in its link. `?language=<code>` in `careers_url` asks for that language wherever a job has it.
- When the page of a company only shows Personio in a frame, name it: `personio: <slug>`.
- The employment type comes from `employment_type_slug` and `schedule_slug` of the page, or `<employmentType>` and `<schedule>` of the feed, which are the same values. (The words beside the slugs are translated, the slugs are not.) A type that names no hours, such as `permanent` or `working_student`, leaves it to the schedule. `trainee`, an apprenticeship, and `full-or-part-time` give no type. Jobs from the links have none.

### Phenom People

- Every employer has it on a domain of its own, such as `careers.allianz.com`, so it is never recognised by its address. Reads `/widgets` on that host, 100 jobs a page. Pages: 20, at most 300, with a warning when there was more.

### Platsbanken (JobTech)

The job board of the Swedish employment service, from its open data: `https://jobsearch.api.jobtechdev.se/search`.

- `field:` is the id of a field of work. Without it, data and IT. The first scan goes back 21 days. Pages: 20 with 100 ads each, because the service gives no more of one search.
- Many ads link to an empty application form. Only a link to the post itself is taken. Every other job links to its ad, and its text comes from the API, with where to apply.

### Polymer

- Reads the public jobs API with `?page=N`. Pages: 20, at most 100. The site ignores `per_page`, `meta.total` can say 1 on a board with more jobs, and a page after the end can still say that another one follows (`is_last` is false, and `next_page` is set). So it stops at an empty page, at one it has seen, at `is_last: true`, or when `meta.count` is reached.
- A job links to `jobs.polymer.co`. The list has no description, and `salary_pretty` is free text, so no salary is read. An unknown name is a 422 and fails.

### Recruitee

- Reads the offers of the employer. The list has the text (`description` and `requirements`), the date and the salary, so no job is asked for by itself. A salary is turned into a yearly one, and left out when its period is missing.
- A job comes in its first language with `?lang=<code>` in its link, or without a language when none of its translations matches. `?lang=<code>` in `careers_url` asks for that language wherever a job has it.
- `employment_type_code` is the employment type. A fixed term counts as temporary.

### Remote (remote.com)

The company Remote and its own jobs. Not RemoteOK, Remotive or Remotli, which are boards of remote work.

- Reads `https://apply.remote.com/api/public/jobs`, which the page itself uses and nobody has documented. One request brings the whole board. A job that takes no applications (`accepting_applications: false` or `status: closed`) is left out.
- The place keeps the regions of Remote and spells out the known ones: `EMEA, NORAM` becomes `Remote · EMEA (Europe, Middle East & Africa) / NORAM (North America)`. So a `location_filter` can use either.
- The date is `opened_at`. `salary` comes from `pay.rows`, for a year, when a job has exactly one row. With a row for each region it has none, because the right one depends on where you live.
- No description: the list has only the first paragraph.

### SAP SuccessFactors

- Reads careers sites of Recruiting Marketing (RMK), also under a name of their own such as `jobs.zf.com` and `jobs.schaeffler.com`, through `/tile-search-results/?startrow=N`. A site with its own name does not say SuccessFactors anywhere, so it needs `provider: successfactors`, and its address in `api:`.
- That list has only the jobs in the first language of the employer. So every language in the switch of the `/search/` page is read too (`&locale=xx_XX`), and a job found twice counts once.
- RMK: 40 pages for each of those reads. `max_pages` can raise it to 400, and a lower number changes nothing.
- CSB (Career Site Builder), the newer kind: read when RMK has no jobs, or at once with `sfVariant: csb`. 100 pages for each language, at most 500, and a lower number counts. Each language is read up to twice, so `max_pages: 5` can mean 10 requests for a language.
- `max_jobs` is for the whole board: 1000, at most 10000. When a limit ends the read before the board does, a warning names the entry, and for CSB how many of how many jobs were read in each language.
- The host has to be an https name. One with a user name or a port, a bare address (IPv6 too), and names such as `localhost` or `.internal` are refused before anything is asked. That looks at the name only. A name that leads to a private address is stopped by the guard that all readers share, which `CALLBACK_NO_DNS_CACHE=1` switches off.

### Sitemap (employer careers site)

For an employer without a public API, or whose API closes itself to software, such as Arm and Zalando. It reads the list of pages that the site publishes for search engines, a [sitemap](https://www.sitemaps.org/protocol.html) (`<urlset>` or `<sitemapindex>`).

- `sitemap: { url, job_path }`. `job_path` is a regular expression for the path of each `<loc>`. It needs the group `(?<slug>)`, which becomes the title. `(?<posting_id>)` is optional: two addresses with the same one are one job. So is `(?<req_id>)`, which becomes `requisitionId`.
- The `robots.txt` of the site is asked before each sitemap (RFC 9309, `engine/robots-check.mjs`). A closed one fails.
- Sitemaps and jobs have to be on the host of the first one. An index is followed one level deep: `max_sitemaps` is 50, at most 1000, and `index_filter` chooses the ones with jobs. A file can have 50,000 addresses and 50 MB, as the protocol says. Every limit that leaves something out gives a warning with the name of its setting.
- The pages of the jobs are not read, so a job has no place. `<lastmod>` is not taken for its date. Packed sitemaps (gzip) cannot be read.
- Fails: an empty answer or one that is no sitemap, a sitemap in which nothing matches `job_path`, and an index without one sitemap that can be used and read, also when it lists none.

### softgarden

- Reads `<tenant>.softgarden.io/<lang>/widgets/jobs`, one page with every job.

### Stapply (open job index)

- One index of the boards of more than 100 hiring systems, built again every day and free for everybody (CC0, `kalil0321/ats-scrapers`).
- `systems:` chooses among them. Without it, the 37 with software and AI jobs are read.
- Of each `storage.stapply.ai/jobs/v1/<system>/jobs.parquet` only the columns with title, place and date are read, about 100 MB in all. In a few countries more systems of the same index are read, up to 5 MB: see [agent/sources.yml](../agent/sources.yml). A job stays when its title is wanted and its date is in the days the scan looks at (60 when there are none). One without a date is left out, unless it is on SuccessFactors, which hardly ever gives one. One marked as old is always left out.
- A job links to the page of the employer. A system that cannot be read, or whose file is more than two days old, makes the board partial.
- When the index or one of its systems is away, Callback reads the employers that the index showed this person before on their own boards, up to 400, once a day (`agent/found-boards.mjs`).

### Taleez

- A French system. Reads `/api/careez`, whose `jobs` are all published jobs. A job links to `taleez.com/apply/<slug>`.
- The country code is spelled out (`FR` becomes `France`), and `Remote` is added when a job says so.
- The date is `creationDate`, which is also what the page of the job says. `publishDate` changes each time a job is published again.

### TalentLink (Lumesse / Cornerstone)

- Any page of the site will do. A page of the employer that shows the list inside itself needs `provider: talentlink`.
- Reads the id of the site from the page, then the public jobs API it uses, 100 jobs a request. Pages: 20.
- A link to an application form names the id itself: `<tenant>.recruitmentplatform.com/syndicated/...?id=<site id>` or `.../apply-app/...?jobId=<site id>-<n>`. It is recognised too, no page is read, and jobs link to the form. The older list for other sites (syndicated) cannot be read.

### Taleo Enterprise Edition

- Asks what the search page asks without a sign-in, a POST to `/careersection/rest/jobboard/searchjobs`. It copes with columns that differ between employers, and needs no browser and no Claude. Pages: 100, and more makes it partial.
- Taleo Business Edition (`tre.taleo.net`) works in another way and cannot be read.

### Teamtailor

- Reads `/jobs.rss`, 100 jobs a request, with `?offset=` until a short page. Pages: 20, at most 100. For a careers page on its own domain, `provider: teamtailor` reads `/jobs.rss` there.
- Partial, with a warning: a board with more pages than that, a later page that fails or is no whole RSS feed, a site that ignores `?offset=`, and a read that takes too long. That time is 4 minutes, and less when `CALLBACK_HTTP_TIMEOUT_MS` is above its usual 10 seconds. Near its end nothing is tried twice, so it is over before the 5 minutes a scan gives one board, and what was read is not lost.
- Fails: a first page that fails or is no whole RSS feed.
- A job can link to the employer's own domain. Its place is every `tt:city` and `tt:country` it lists, each once, with ` · ` between them. `Remote` is added when `remoteStatus` is `fully` or `temporary`, so a remote job without a place says `Remote`.

### Trakstar Hire

- Reads `https://jsapi.recruiterbox.com/v1/openings?client_name=<client>`, 100 jobs a page with `limit` and `offset`. Pages: 20, at most 50. It stops at a short or empty page, at one it has seen, or at `meta.total` (also `total_count`).
- An unknown employer is a 400 and fails. The description is taken from the list when it is there. A job has no date: `close_date` is another day, and the list has no `created_on`. It links to the board of the employer.

### UKG Pro / UltiPro Recruiting

- UKG has several hosts: `recruiting.ultipro.ca`, `recruiting.ultipro.com`, `recruiting2.ultipro.com`, `recruiting3.ultipro.com`. Each is recognised by its pattern, and the one of the employer is kept.
- Asks `JobBoardView/LoadSearchResults`, 50 jobs a page with `Top` and `Skip`. Pages: 100. It stops at `totalCount`, or at a short or empty page. The limit of pages does not depend on `totalCount`, and a board it cuts is partial.

### UKG Ready

- Once called Kronos Workforce Ready. Anything after the `?` is fine, also `?ShowJob=<id>`.
- Reads what the page loads, `/ta/rest/ui/recruitment/companies/%7C<company>/job-requisitions`, 100 jobs a page. Pages: 20, at most 100. `offset` is the number of the page there, from 1. It stops at a short or empty page, or at one it has seen. `_paging.total` does not end it, so a board whose last page is full costs one request more.
- When the limit of pages ends on a full page the board is partial. That means "maybe not all", and not that jobs were missed. There is no date. An unknown company is a 410 and fails.

### Varbi

- Reads the feed `/what:rssfeed/` in one request. Its title gives the name of the employer when it has one. A job has its own page there, and its date when that is valid.
- The feed has no place. A strict location filter therefore leaves these jobs out.

### Workable

- Reads `/api/v1/widget/accounts/<slug>?details=true`, all jobs in one request. If that fails it reads the older list `/<slug>/jobs.md`, which ends at 30 jobs. A refusal (401, 403, 429) ends the read at once.
- A fault of the server is tried again after a pause, and only one request at a time goes to this host.
- The employment type is `employment_type`, or the column Type of the older list. Workable writes an internship into `experience`, so there that field decides. The older list does not have it. `Other` and an empty value count as unknown.

### Workday

- Reads the public jobs address of the site (CXS). Pages: 100, with a warning when an employer has more. An employer that refuses, or answers with a bot check, counts as not read and is not asked again in that run.

### Zoho Recruit

- `<tld>` can be `com`, `ca`, `eu`, `in`, `com.au`, `jp`, `sa` or `com.cn`. Whatever page the address names, the whole board is read from `/jobs/Careers` in one request.
- A board on the employer's own domain, such as `careers.example.com`, needs `provider: zoho-recruit`.
- A job that the site shows as filled is left out. An employer that has only the older `/recruit/Portal.na` fails.

## Evaluated, not supported

These boards carry software jobs, and Callback may not or cannot read them, or gains too little from it.
Recorded here so that nobody repeats the same investigation from scratch.

| Board | Reason | Evaluated |
| --- | --- | --- |
| Lagou (拉勾网) | `robots.txt` disallows `/*?*` for `User-agent: *`, and every usable `/wn/zhaopin` request needs query parameters. The site also answers with an Aliyun WAF page and a slider CAPTCHA. | 2026-08-26, re-measured 2026-12-02 |
| hiring.cafe (`hiringcafe.com`, global) | Three requests were tested: the home page, the `/jobs` listing and the `/api/search-jobs` endpoint the site's search calls. Each answered HTTP 403 with `cf-mitigated: challenge`. | 2026-11-08 |
| Glassdoor (global) | Reading this board requires Playwright **plus `playwright-stealth`** (active bot-detection evasion) to get any content — out of scope on both technical and ethical grounds, independent of `robots.txt`. | 2026-08-26 |
| Dice (global) | Same failure mode as Glassdoor: reading it needs stealth-mode browser automation despite Dice's own docs describing it as static HTML. | 2026-08-26 |
| Arbeitnow (Germany, UK, France, Switzerland, Netherlands) | Its API is open to programs, with a link back. Of 591 software and data jobs, 524 were in the open job index and 26 were from agencies, other boards or other work. It dates all within a week, also 178 that the index dates over 60 days back. | 2026-12-30 |

A board stays out when it carries no jobs for software or AI engineers, when it
adds fewer than 50 to those of the open job index, when a login, a CAPTCHA or a
bot check is in the way, when its operator asks Callback not to read it, and
when its `robots.txt` closes the listing to everyone.

## Refused by name

Callback also keeps one list of places whose rules keep software out: `refused:` in
[agent/sources.yml](../agent/sources.yml). It is checked before the app or a scan opens a link, also
when you start the scan by hand, and a provider for a place on it is not accepted. These are the
ones on it that a provider could otherwise be written for. The same list also names single employers, and sites such as
LinkedIn, Naukri and Indeed.

| Place | Provider | Reason |
| --- | --- | --- |
| Getro | `getro` | robots.txt on api.getro.com closes every address, and the terms forbid crawling by hand or by machine. Read the companies on their own boards. |
| Consider | `consider` | Terms, 1.5 (l): no robot or other automated means without written permission. Read the companies on their own boards. |
| Instahyre | `instahyre` | Its terms forbid software that crawls or copies the site. |
| Wellfound | `wellfound` | Its terms forbid automated collection. |
| Y Combinator | `ycombinator` | The terms of its job pages forbid robots and scraping. Hacker News is open. |
| Welcome to the Jungle | `wttj` | Its terms forbid robots. |
| Remotive | `remotive` | robots.txt closes /api and its terms forbid automated reading. |
| TurboHire | `turbohire` | robots.txt closes the whole site. Flipkart, Navi and others use it. |
| Pinpoint | `pinpoint` | robots.txt closes the whole site. |
| SmartRecruiters | `smartrecruiters` | robots.txt on api.smartrecruiters.com closes every address. |
| iCIMS | `icims` | Its terms of use forbid any robot, spider or other automatic device. |
| BambooHR | `bamboohr` | Its terms forbid copying content with any robot, spider or other automated device. |
| Paycor | `paycor` | Its terms of use forbid any robot, spider or other automatic device. |
| Gupy | `gupy` | Its terms forbid to collect, copy or repeat any part of it, and to link to its jobs. |
| CATS | `catsone` | Its terms forbid to crawl, scrape or spider any page, by hand or by machine. |
| Apple | `apple` | The site's terms forbid robots. |
| Amazon | `amazon` | Amazon's terms forbid robots and data mining. |
| Meta | `meta` | robots.txt forbids automated collection without written permission. |
| Rippling | `rippling` | Its job boards answer software with a bot check. |
| Uber | `uber` | robots.txt closes the address its careers page reads. |
| Goldman Sachs | `goldman` | robots.txt closes the careers site. |

When adding a new provider, add a new non-helper module under `engine/providers/` and
add its row to the table above in the same change, with a part under Details when there is more to say. See
[Adding a provider](../engine/providers/ADDING_A_PROVIDER.md) for the full
requirements.
