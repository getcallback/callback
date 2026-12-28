// The CV as the browser draws it, so typing shows at once what will print. build-cv-html.mjs and generate-pdf.mjs are the real renderer, and web/tests/lib/cv-page.test.mjs holds this copy to their output.

import { elsewhere, shortPlace, shownUrl, withBars } from "./one-row.mjs";

/** Sheet sizes in CSS px, 96 to the inch. */
export const SHEETS = { a4: { width: (210 / 25.4) * 96, height: (297 / 25.4) * 96 }, letter: { width: 816, height: 1056 } };

const SECTION_NAMES = { summary: "Professional Summary", competencies: "Core Competencies", experience: "Work Experience", projects: "Projects", education: "Education", certifications: "Certifications", awards: "Awards & Honors", skills: "Skills" };

const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "{": "&#123;", "}": "&#125;" };
const escape = (text) => String(text ?? "").replace(/[&<>"'{}]/g, (c) => ENTITIES[c]);

const LINK = /\[([^\[\]\n]+)\]\((https?:\/\/(?:[^\s()<>"'\u0000]|\([^\s()<>"'\u0000]*\))+)\)/gi;
// The Mac window's WebKit cannot read the "v" patterns generate-pdf.mjs uses, so this says the same with "u".
const LETTER = String.raw`(?:(?![\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}])[\p{L}\p{N}])`;
const HYPHENATED = String.raw`(?<!${LETTER}|-)${LETTER}+(?:-${LETTER}+)+(?!${LETTER}|-)`;
const HAS_HYPHENATED = new RegExp(HYPHENATED, "u");
const EVERY_HYPHENATED = new RegExp(HYPHENATED, "gu");
const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u;
const whole = (text) => (text.length > 40 ? text : `<span style="white-space:nowrap">${text}</span>`);

/** One line of the CV as HTML: links, bold, and the characters a PDF reader gets wrong made plain. */
export function toHtml(markdown) {
  const links = [];
  return escape(markdown)
    .replace(LINK, (_, label, url) => `\u0000${links.push(`<a href="${url}">`) - 1}\u0000${label}</a>`)
    .replace(/[\u2013\u2014]/g, "-").replace(/[\u201C-\u201F]/g, '"').replace(/[\u2018-\u201B]/g, "'")
    .replace(/\u2026/g, "...").replace(/[\u200B-\u200D\u2060\uFEFF]/g, "").replace(/\u00A0/g, " ")
    .replace(/\s*\u2192\s*/g, " to ").replace(/\s*\u2190\s*/g, " from ").replace(/\s*[\u2191\u2193]\s*/g, " ")
    .replace(/\s*\u00B7\s*/g, (m, at, all) => (m === "\u00B7" && /l/i.test(all[at - 1] ?? "") && /l/i.test(all[at + 1] ?? "") ? m : " | "))
    .replace(/\s*\u2022\s*/g, " | ").replace(/\u20AC/g, "EUR ").replace(/\u00A3/g, "GBP ")
    .replace(/\*\*([^*]+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(?<![\p{L}\p{N}_/\\])_(?=[^_\s])([^_\n]*?[^_\s])_(?![\p{L}\p{N}_/\\])/gu, (match, inner, at, all) => {
      const word = /\S*$/.exec(all.slice(0, at))[0] + /^\S*/.exec(all.slice(at))[0];
      return word.includes("@") && !inner.includes("@") ? match : `<em>${inner}</em>`;
    })
    .split(/(<[^>]*>|\u0000\d+\u0000)/)
    .map((part, n) => (n % 2 ? part : part.replace(/\S+/g, (run) => {
      if (!run.includes("-") || !HAS_HYPHENATED.test(run)) return run;
      return CJK.test(run) ? run.replace(EVERY_HYPHENATED, whole) : whole(run);
    })))
    .join("").replace(/\u0000(\d+)\u0000/g, (_, n) => links[Number(n)]);
}

const decode = (text) => text.replace(/&(?:#(\d+)|#x([\da-f]+)|(amp|lt|gt|quot|apos|nbsp));/gi, (_, dec, hex, name) => (
  dec ? String.fromCodePoint(Number(dec)) : hex ? String.fromCodePoint(Number.parseInt(hex, 16)) : { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }[name.toLowerCase()]
));

/**
 * A line as stretches of text that look the same.
 * @param {string} html the line's innerHTML, or toHtml()'s result
 * @returns {{ text: string, bold: boolean, em: boolean, href: string | null }[]}
 */
export function runsOf(html) {
  const runs = [];
  let bold = 0, em = 0, href = null;
  for (const [, tag, text] of html.matchAll(/(<[^>]*>)|([^<]+)/g)) {
    if (text) { runs.push({ text: decode(text), bold: bold > 0, em: em > 0, href }); continue; }
    const [, close, name] = /^<(\/?)([a-z]+)/i.exec(tag) ?? [];
    const step = close ? -1 : 1;
    if (/^(b|strong)$/i.test(name)) bold += step;
    else if (/^(i|em)$/i.test(name)) em += step;
    else if (/^a$/i.test(name)) href = close ? null : decode(/href="([^"]*)"/i.exec(tag)?.[1] ?? "") || null;
  }
  return runs;
}

const same = (a, b) => a.bold === b.bold && a.em === b.em && a.href === b.href;

/** @param {ReturnType<typeof runsOf>} runs */
export function toMarkdown(runs) {
  const merged = [];
  for (const run of runs) {
    if (!run.text) continue;
    const last = merged.at(-1);
    if (last && same(last, run)) last.text += run.text;
    else merged.push({ ...run });
  }
  let out = "";
  for (let i = 0; i < merged.length;) {
    let inner = "";
    const { bold } = merged[i];
    for (; i < merged.length && merged[i].bold === bold; i += 1) {
      const { em, href } = merged[i];
      const text = bold ? merged[i].text.replaceAll("*", "") : merged[i].text;
      const word = em ? `_${text}_` : text;
      inner += href ? `[${word}](${href})` : word;
    }
    out += bold && inner ? `**${inner}**` : inner;
  }
  return out;
}

export const plain = (markdown) => runsOf(toHtml(markdown)).map((run) => run.text).join("");

function cut(runs, at) {
  const left = [], right = [];
  let seen = 0;
  for (const run of runs) {
    const here = Math.min(run.text.length, Math.max(0, at - seen));
    if (here > 0) left.push({ ...run, text: run.text.slice(0, here) });
    if (here < run.text.length) right.push({ ...run, text: run.text.slice(here) });
    seen += run.text.length;
  }
  return [left, right];
}

/** @returns {[string, string]} */
export function splitLine(markdown, at) {
  const [left, right] = cut(runsOf(toHtml(markdown)), at);
  if (left.length) left.at(-1).text = left.at(-1).text.trimEnd();
  if (right.length) right[0].text = right[0].text.trimStart();
  return [toMarkdown(left), toMarkdown(right)];
}

export function joinLines(a, b) {
  const space = a && b && !/\s$/.test(a) ? [{ text: " ", bold: false, em: false, href: null }] : [];
  return toMarkdown([...runsOf(toHtml(a)), ...space, ...runsOf(toHtml(b))]);
}

/** Bold the picked characters, or make them plain when all of them are bold already. */
export function toggleBold(markdown, start, end) {
  const [before, rest] = cut(runsOf(toHtml(markdown)), start);
  const [picked, after] = cut(rest, end - start);
  const bold = !picked.every((run) => run.bold || !run.text.trim());
  return toMarkdown([...before, ...picked.map((run) => ({ ...run, bold })), ...after]);
}

const LOCKED = {
  contact: "Change your name and contact details on the You page.",
  job: "To change a company, a job title or a date, open Your work. A CV you have sent stays as it is.",
  dates: "To change this, open Your work.",
  education: "To change your education, open Your work.",
  certificate: "To change its name, open Your work. You can move it or take it off here.",
  section: "Section names are part of the design.",
};

// `data-path` is where a line lives in the CV, `data-item` is a thing that moves as one, `data-fact` is why it cannot change, and `data-to` is where it can.
const line = (path) => ` data-path="${path}"`;
const item = (path) => ` data-item="${path}"`;
const PLACES = { contact: "/you#details", dates: "/you/work#all", education: "/you/work#all", certificate: "/you/work#all" };
const fact = (kind, to = PLACES[kind]) => ` data-fact="${LOCKED[kind]}"${to ? ` data-to="${escape(to)}"` : ""}`;
const has = (value) => value !== undefined && value !== null;
const address = (url) => (/^(https?|mailto|tel):/i.test(url) ? url : /^[a-z][a-z0-9+.-]*:/i.test(url) ? "" : `https://${url}`);
const link = (url, text) => (address(url) ? `<a href="${escape(address(url))}">${text}</a>` : text);

function contact({ phone, email, linkedin, github, portfolio, location, permit }) {
  const site = (entry) => entry?.url && link(entry.url, toHtml(shownUrl(entry.display || entry.url)));
  return [location && `<span data-short="${escape(shortPlace(location))}">${toHtml(location)}</span>`, email && link(`mailto:${email}`, toHtml(email)), phone && link(`tel:${String(phone).replace(/\s+/g, "")}`, toHtml(phone)), site(linkedin), site(github), site(portfolio), permit && `<span class="permit">${toHtml(permit)}</span>`]
    .filter(Boolean).join("\n      ");
}

const bulletsOf = ({ bullets = [] }, at) => bullets.map((bullet, n) => `<li${item(`${at}.bullets.${n}`)}${line(`${at}.bullets.${n}`)}>${toHtml(bullet)}</li>`).join("\n    ");
const LISTS = {
  experience: (job, at) => `<div class="job">
  <div class="job-header"${fact("job", `/you/work?${new URLSearchParams({ company: job.company ?? "", title: job.role ?? "", dates: job.dates ?? "" })}`)}>
    <div class="job-heading"><span class="job-role">${toHtml(job.role)}</span> <span class="job-company">${toHtml(job.company)}</span>${job.location ? ` <span class="job-location">(${toHtml(job.location)})</span>` : ""}</div>
    <div class="job-period">${toHtml(job.dates || job.period)}</div>
  </div>
  ${has(job.context) && job.context !== "" ? `<div class="job-context"${line(`${at}.context`)}>${toHtml(job.context)}</div>` : ""}
  <ul>
    ${bulletsOf(job, at)}
  </ul>
</div>`,
  projects: (project, at) => `<div class="project"${item(at)}>
  <div class="project-header">
    <div class="project-title"${line(`${at}.name`)}>${toHtml(project.name)}</div>
    ${project.badge ? `<div class="project-badge"${fact("dates")}>${toHtml(project.badge)}</div>` : ""}
  </div>
  ${has(project.description) ? `<div class="project-desc"${line(`${at}.description`)}>${toHtml(project.description)}</div>` : ""}
  ${project.bullets?.length ? `<ul>
    ${bulletsOf(project, at)}
  </ul>` : ""}
  ${project.tech ? `<div class="project-tech"${line(`${at}.tech`)}>${toHtml(project.tech)}</div>` : ""}
</div>`,
  education: (school) => `<div class="edu-item"${fact("education")}>
  <div class="edu-header">
    <div class="edu-title">${toHtml(school.title)}${school.org ? ` <span class="edu-org">${toHtml(school.org)}</span>` : ""}${school.location ? ` <span class="edu-location">(${toHtml(school.location)})</span>` : ""}</div>
    <div class="edu-year">${toHtml(school.year)}</div>
  </div>
  ${school.description ? `<div class="edu-desc">${toHtml(school.description)}</div>` : ""}
</div>`,
  certifications: (cert, at) => `<span class="cert-item"${item(at)}${fact("certificate")}><span class="cert-title">${cert.url ? link(cert.url, toHtml(cert.title)) : toHtml(cert.title)}</span>${cert.org ? ` <span class="cert-org">${toHtml(cert.org)}</span>` : ""}${cert.year ? ` <span class="cert-year">${toHtml(cert.year)}</span>` : ""}</span>`,
  awards: (award, at) => `<div class="award-item"${item(at)}>
  <div class="award-title"${line(`${at}.title`)}>${award.url ? link(award.url, toHtml(award.title)) : toHtml(award.title)}</div>
  <div class="award-meta">${has(award.org) ? `<span class="award-org"${line(`${at}.org`)}>${toHtml(award.org)}</span> ` : ""}${award.year ? `<span class="award-year"${fact("dates")}>${toHtml(award.year)}</span>` : ""}</div>
</div>`,
  skills: (row, at) => `<div class="skill-item"${item(at)}>${has(row.category) ? `<span class="skill-category"><span${line(`${at}.category`)}>${toHtml(row.category)}</span></span> ` : ""}<span${line(`${at}.items`)}>${withBars(toHtml(row.items))}</span></div>`,
};

const ORDER = ["experience", "projects", "skills", "awards", "certifications", "education"];
/** The sections of a CV from top to bottom, all of them. One saved without an order of its own gets this one. @param {{ order?: string[] }} cv */
export const orderOf = ({ order = [] }) => [...new Set([...order.filter((key) => ORDER.includes(key)), ...ORDER])];

/** Everything inside the template's <body>. @param {import("./types").Cv} cv */
export function paperHtml(cv) {
  const placed = (one) => (one.location ? { ...one, location: elsewhere(one.location, cv.candidate.location) } : one);
  const section = (key, body) => `<div class="section">
    <div class="section-title"${fact("section")}>${toHtml(cv.sections?.[key] ?? SECTION_NAMES[key])}</div>
    ${body}
  </div>`;
  const lists = orderOf(cv).filter((key) => cv[key]?.length).map((key) => {
    const body = cv[key].map((entry, n) => LISTS[key](placed(entry), `${key}.${n}`)).join("\n  ");
    return section(key, key === "skills" ? `<div class="skills-grid">\n${body}\n  </div>` : body);
  });
  return `<div class="page">
  <div class="header">
    <h1${fact("contact")}>${toHtml(cv.candidate.name)}</h1>
    ${has(cv.candidate.title) ? `<div class="header-title"${line("candidate.title")}>${toHtml(cv.candidate.title)}</div>` : ""}
    <div class="contact-row"${fact("contact")}>
      ${contact(cv.candidate)}
    </div>
  </div>
  ${cv.summary ? section("summary", `<div class="summary-text"${line("summary")}>${toHtml(cv.summary)}</div>`) : ""}
  ${cv.competencies?.length ? section("competencies", `<div class="competencies-grid">\n      ${cv.competencies.map((tag, n) => `<span class="competency-tag"${item(`competencies.${n}`)}${line(`competencies.${n}`)}>${toHtml(tag)}</span>`).join("\n      ")}\n    </div>`) : ""}
  ${lists.join("\n\n  ")}
  <div class="cv-consent">${toHtml((cv.consent ?? "").trim())}</div>
</div>`;
}

const MARKS = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " ", "&amp;": "&" };
/** The page as plain text, for a form that has a box and takes no file. @param {import("./types").Cv} cv */
export const paperText = (cv) => paperHtml(cv).replace(/\s+/g, " ").replace(/(class="skill-category"><span[^>]*>[^<]+)/g, "$1:")
  .replace(/<div class="section">/g, "\n\f").replace(/<li\b[^>]*>/g, "\n- ").replace(/<\/(?:div|h1|ul)>/g, "\n").split(/<[^>]+>/).join("")
  .replace(/&(?:lt|gt|quot|#39|nbsp|amp);/g, (mark) => MARKS[mark])
  .replace(/ {2,}/g, " ").replace(/ *\n[ \n]*/g, "\n").replace(/\f ?/g, "\n").trim();
