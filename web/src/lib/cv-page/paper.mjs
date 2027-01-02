// The CV as the browser draws it, so typing shows at once what will print. build-cv-html.mjs and generate-pdf.mjs are the real renderer, and web/tests/lib/cv-page.test.mjs holds this copy to their output.

import { OTHER_DASH, placed, shortPlace, siteText, withBars, withCodes } from "./one-row.mjs";

/** Sheet sizes in CSS px, 96 to the inch. */
export const SHEETS = { a4: { width: (210 / 25.4) * 96, height: (297 / 25.4) * 96 }, letter: { width: 816, height: 1056 } };

const SECTION_NAMES = { summary: "Professional Summary", competencies: "Core Competencies", experience: "Work Experience", projects: "Projects", education: "Education", certifications: "Certifications", awards: "Awards & Honors", skills: "Skills" };

const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "{": "&#123;", "}": "&#125;" };
const escape = (text) => String(text ?? "").replace(/[&<>"'{}]/g, (c) => ENTITIES[c]);

const LINK = /\[([^\[\]\n]+)\]\((https?:\/\/(?:[^\s()<>"'\u0000]|\([^\s()<>"'\u0000]*\))+)\)/gi;
const ADDRESS = /^https?:\/\/(?:[^\s()<>"']|\([^\s()<>"']*\))+$/i;
// The Mac window's WebKit cannot read the "v" patterns generate-pdf.mjs uses, so this says the same with "u".
const LETTER = String.raw`(?:(?![\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}])[\p{L}\p{N}])`;
const HYPHENATED = String.raw`(?<!${LETTER}|-)${LETTER}+(?:-${LETTER}+)+(?!${LETTER}|-)`;
const HAS_HYPHENATED = new RegExp(HYPHENATED, "u");
const EVERY_HYPHENATED = new RegExp(HYPHENATED, "gu");
const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u;
const whole = (text) => (text.length > 40 ? text : `<span style="white-space:nowrap">${text}</span>`);

/** The words with the characters that a PDF reader gets wrong made plain. */
export const asPrinted = (text) => withCodes(text)
    .replace(/\u2014/g, "-").replace(OTHER_DASH, "-").replace(/[\u201C-\u201F]/g, '"').replace(/[\u2018-\u201B]/g, "'")
    .replace(/\u2026/g, "...").replace(/[\u200B-\u200D\u2060\uFEFF]|[\uE000-\uF8FF] ?/g, "").replace(/\u00A0/g, " ").replace(/[\uFB00-\uFB06]/g, (m) => m.normalize("NFKC"))
    .replace(/\s*\u2192\s*/g, " to ").replace(/\s*\u2190\s*/g, " from ").replace(/\s*[\u2191\u2193]\s*/g, " ")
    .replace(/\s*\u00B7\s*/g, (m, at, all) => (m === "\u00B7" && /l/i.test(all[at - 1] ?? "") && /l/i.test(all[at + 1] ?? "") ? m : " | "))
    .replace(/\s*\u2022\s*/g, " | ").replace(/\u20AC/g, "EUR ").replace(/\u00A3/g, "GBP ");

/** One line of the CV as HTML: links, bold, and its words as they print. */
export function toHtml(markdown) {
  const links = [];
  return asPrinted(escape(markdown).replace(LINK, (_, label, url) => `\u0000${links.push(`<a href="${url}">`) - 1}\u0000${label}</a>`))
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

/** A number that no character has stays as it was written. */
export const decode = (text) => text.replace(/&(?:#(\d+)|#x([\da-f]+)|(amp|lt|gt|quot|apos|nbsp));/gi, (all, dec, hex, name) => (
  dec || hex ? (Number(dec ?? `0x${hex}`) <= 0x10ffff ? String.fromCodePoint(Number(dec ?? `0x${hex}`)) : all) : { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }[name.toLowerCase()]
));

/**
 * A line as stretches of text that look the same. `look`: what they gave it beyond bold, italics and a link (see `paint` in one-row.mjs).
 * @param {string} html the line's innerHTML, or toHtml()'s result
 * @returns {import("./types").Run[]}
 */
export function runsOf(html) {
  const runs = [];
  const looks = []; // of the spans that are open
  let bold = 0, em = 0, href = null;
  for (const [, tag, text] of html.matchAll(/(<[^>]*>)|([^<]+)/g)) {
    if (text) { const look = Object.assign({}, ...looks); runs.push({ text: decode(text), bold: bold > 0, em: em > 0, href, look: Object.keys(look).length ? look : null }); continue; }
    const [, close, name] = /^<(\/?)([a-z]+)/i.exec(tag) ?? [];
    const step = close ? -1 : 1;
    if (/^(b|strong)$/i.test(name)) bold += step;
    else if (/^(i|em)$/i.test(name)) em += step;
    else if (/^a$/i.test(name)) href = close ? null : decode(/href="([^"]*)"/i.exec(tag)?.[1] ?? "") || null;
    else if (/^span$/i.test(name) && close) looks.pop();
    else if (/^span$/i.test(name)) looks.push(JSON.parse(decode(/data-mark="([^"]*)"/.exec(tag)?.[1] ?? "{}")));
  }
  return runs;
}

const same = (a, b) => a.bold === b.bold && a.em === b.em && a.href === b.href;

/** The address as LINK can read it: no space in it, and no bracket that is left open. */
const inMarkdown = (href) => ADDRESS.test(href) ? href : href.replace(/[\s()[\]<>"'\\]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);
/** Two stars that nothing closes would close at the next bold words, and turn all between into bold. One star is only a star. @param {string} text */
const closed = (text) => { const at = text.lastIndexOf("**"); return text.split("**").length % 2 ? text : text.slice(0, at) + text.slice(at + 1); };
/** @param {import("./types").Run[]} runs */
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
      const text = bold ? merged[i].text.replaceAll("*", "") : merged.some((run) => run.bold) ? closed(merged[i].text) : merged[i].text;
      const word = em ? text.replace(/\S(?:[^]*\S)?/, "_$&_") : text; // a space inside the marks makes them plain signs
      inner += !href || /[[\]]/.test(word) ? word : `[${word}](${inMarkdown(href)})`; // a link cannot begin on words in square brackets
    }
    out += bold && inner ? `**${inner}**` : inner;
  }
  return out;
}

/** The looks of a line, as they are kept: from which character to which, and what. @param {import("./types").Run[]} runs @returns {import("./types").Mark[]} */
export function marksOf(runs) {
  const marks = [];
  let at = 0;
  for (const { text, look } of runs) {
    const last = marks.at(-1);
    if (look && text) {
      if (last?.[1] === at && JSON.stringify(last[2]) === JSON.stringify(look)) last[1] += text.length;
      else marks.push([at, at + text.length, look]);
    }
    at += text.length;
  }
  return marks;
}

export const plain = (markdown) => runsOf(toHtml(markdown)).map((run) => run.text).join("");

/** @param {import("./types").Run[]} runs @param {number} at @returns {[import("./types").Run[], import("./types").Run[]]} */
export function cut(runs, at) {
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

/** A line with its looks laid over it. @param {string} markdown @param {import("./types").Mark[]} [marks] @returns {import("./types").Run[]} */
export function lineRuns(markdown, marks = []) {
  let runs = runsOf(toHtml(markdown));
  for (const [start, end, look] of marks) {
    const [before, rest] = cut(runs, start);
    const [picked, after] = cut(rest, end - start);
    runs = [...before, ...picked.map((run) => ({ ...run, look })), ...after];
  }
  return runs;
}

// `data-path` is where a line lives in the CV, `data-item` is a thing that moves as one, `data-fact` is why it cannot change here, and `data-to` is where it can.
const line = (path) => ` data-path="${path}"`;
const item = (path) => ` data-item="${path}"`;
const PERMIT = ' data-fact="It comes from what you told me about working in this country. To change it, open You." data-to="/you#details"';
const has = (value) => value !== undefined && value !== null;
const address = (url) => (/^(https?|mailto|tel):/i.test(url) ? url : /^[a-z][a-z0-9+.-]*:/i.test(url) ? "" : `https://${url}`);
const link = (url, text, more = "") => (address(url) ? `<a href="${escape(address(url))}"${more}>${text}</a>` : `<span${more}>${text}</span>`);
/** A small part of a line, when it is there. `was`: what a save asks for when they emptied it. A place stands in brackets, which are not part of its words, and after a comma when `before` ends in brackets itself: "IIT (BHU), Varanasi". */
const part = (css, value, path, was) => (value || was ? ` <span class="${css}"${line(path)}>${toHtml(value)}</span>` : "");
const place = (css, value, path, before) => {
  const [open, close] = before?.trim().endsWith(")") ? [`<span class="${css}">, `, ""] : [` <span class="${css}">(`, ")"];
  return value ? `${open}<span class="place"${line(path)}>${toHtml(value)}</span>${close}</span>` : "";
};

function contact({ phone, email, linkedin, github, portfolio, location, permit }) {
  const at = (field) => line(`candidate.${field}`);
  const site = (field, entry) => entry?.url && link(entry.url, toHtml(siteText(entry)), at(field));
  return [location && `<span data-short="${escape(shortPlace(location))}"${at("location")}>${toHtml(location)}</span>`, email && link(`mailto:${email}`, toHtml(email), at("email")), phone && link(`tel:${String(phone).replace(/\s+/g, "")}`, toHtml(phone), at("phone")), site("linkedin", linkedin), site("github", github), site("portfolio", portfolio), permit && `<span class="permit"${PERMIT}>${toHtml(permit)}</span>`]
    .filter(Boolean).join("\n      ");
}

const bulletsOf = ({ bullets = [] }, at) => bullets.map((bullet, n) => `<li${item(`${at}.bullets.${n}`)}${line(`${at}.bullets.${n}`)}>${toHtml(bullet)}</li>`).join("\n    ");
const LISTS = {
  experience: (job, at) => `<div class="job"${item(at)}>
  <div class="job-header">
    <div class="job-heading"><span class="job-role"${line(`${at}.role`)}>${toHtml(job.role)}</span> <span class="job-company"${line(`${at}.company`)}>${toHtml(job.company)}</span>${place("job-location", job.location, `${at}.location`, job.company)}</div>
    <div class="job-period"${line(`${at}.dates`)}>${toHtml(job.dates || job.period)}</div>
  </div>
  ${has(job.context) && job.context !== "" ? `<div class="job-context"${line(`${at}.context`)}>${toHtml(job.context)}</div>` : ""}
  <ul>
    ${bulletsOf(job, at)}
  </ul>
</div>`,
  projects: (project, at) => `<div class="project"${item(at)}>
  <div class="project-header">
    <div class="project-title"${line(`${at}.name`)}>${toHtml(project.name)}</div>
    ${has(project.badge) ? `<div class="project-badge"${line(`${at}.badge`)}>${toHtml(project.badge)}</div>` : ""}
  </div>
  ${has(project.description) ? `<div class="project-desc"${line(`${at}.description`)}>${toHtml(project.description)}</div>` : ""}
  ${project.bullets?.length ? `<ul>
    ${bulletsOf(project, at)}
  </ul>` : ""}
  ${project.tech ? `<div class="project-tech"${line(`${at}.tech`)}>${toHtml(project.tech)}</div>` : ""}
</div>`,
  education: (school, at) => `<div class="edu-item"${item(at)}>
  <div class="edu-header">
    <div class="edu-title"><span class="school"${line(`${at}.title`)}>${toHtml(school.title)}</span>${part("edu-org", school.org, `${at}.org`, school.was?.org)}${place("edu-location", school.location, `${at}.location`, school.org || school.title)}</div>
    <div class="edu-year"${line(`${at}.year`)}>${toHtml(school.year)}</div>
  </div>
  ${school.description ? `<div class="edu-desc"${line(`${at}.description`)}>${toHtml(school.description)}</div>` : ""}
</div>`,
  certifications: (cert, at) => `<span class="cert-item"${item(at)}><span class="cert-title"${line(`${at}.title`)}>${lineHtml(`${at}.title`, cert.title, cert.url)}</span>${part("cert-org", cert.org, `${at}.org`, cert.was?.org)}${part("cert-year", cert.year, `${at}.year`)}</span>`,
  awards: (award, at) => `<div class="award-item"${item(at)}>
  <div class="award-title"${line(`${at}.title`)}>${lineHtml(`${at}.title`, award.title, award.url)}</div>
  <div class="award-meta">${has(award.org) ? `<span class="award-org"${line(`${at}.org`)}>${toHtml(award.org)}</span> ` : ""}${has(award.year) ? `<span class="award-year"${line(`${at}.year`)}>${toHtml(award.year)}</span>` : ""}</div>
</div>`,
  skills: (row, at) => `<div class="skill-item"${item(at)}>${has(row.category) ? `<span class="skill-category"${line(`${at}.category`)}>${toHtml(row.category)}</span> ` : ""}<span class="skill-items"${line(`${at}.items`)}>${lineHtml(`${at}.items`, row.items)}</span></div>`,
};

/** The inside of one line, as the page has it. @param {string} path @param {string} text @param {string} [url] where the title of an award or a certificate leads */
export const lineHtml = (path, text, url) => (/^skills\.\d+\.items$/.test(path) ? withBars(toHtml(text)) : url && /\.title$/.test(path) ? link(url, toHtml(text)) : toHtml(text));

const ORDER = ["experience", "projects", "skills", "awards", "certifications", "education"];
/** Whether a section is on the page: it has something in it, and they did not hide it. @param {Partial<import("./types").Cv>} cv @param {string} key */
export const onPage = (cv, key) => !cv.hidden?.includes(key) && Boolean(cv.more?.some(({ id }) => id === key) || (Array.isArray(cv[key]) ? cv[key].length : has(cv[key])));
/** The order of a CV as it is kept: what is hidden or empty has its place there too, for when it comes back. One saved without an order of its own gets the usual one. @param {Partial<import("./types").Cv>} cv @returns {string[]} */
export const wholeOrder = (cv) => {
  const all = [...ORDER, ...(cv.more ?? []).map(({ id }) => id)];
  return [...new Set([...(cv.order ?? []).filter((key) => all.includes(key)), ...all])];
};
/** The sections of a CV from top to bottom, theirs too: first what is on the page, then the rest. @param {Partial<import("./types").Cv>} cv @returns {string[]} */
export const orderOf = (cv) => {
  const order = wholeOrder(cv);
  return [...order.filter((key) => onPage(cv, key)), ...order.filter((key) => !onPage(cv, key))];
};
/** What a section is called when they gave it no name. */
export const usualName = (key) => SECTION_NAMES[key] ?? "";

/** Everything inside the template's <body>. @param {import("./types").Cv} cv */
export function paperHtml(cv) {
  const section = (key, body, name = cv.sections?.[key] ?? SECTION_NAMES[key], path = `sections.${key}`, at = "") => `<div class="section"${at}>
    <div class="section-title"${line(path)}>${toHtml(name)}</div>
    ${body}
  </div>`;
  const order = orderOf(cv);
  const lists = order.filter((key) => onPage(cv, key)).map((key) => {
    const at = item(`order.${order.indexOf(key)}`);
    const own = cv.more?.findIndex(({ id }) => id === key) ?? -1;
    if (own >= 0) return section(key, `<ul class="own">\n    ${cv.more[own].lines.map((words, n) => `<li${item(`more.${own}.lines.${n}`)}${line(`more.${own}.lines.${n}`)}>${toHtml(words)}</li>`).join("\n    ")}\n    </ul>`, cv.more[own].name, `more.${own}.name`, at);
    const body = placed(cv[key], cv.candidate.location).map((entry, n) => LISTS[key](entry, `${key}.${n}`)).join("\n  ");
    return section(key, key === "skills" ? `<div class="skills-grid">\n${body}\n  </div>` : body, undefined, undefined, at);
  });
  return `<div class="page">
  <div class="header">
    <h1${line("candidate.name")}>${toHtml(cv.candidate.name)}</h1>
    ${has(cv.candidate.title) ? `<div class="header-title"${line("candidate.title")}>${toHtml(cv.candidate.title)}</div>` : ""}
    <div class="contact-row">
      ${contact(cv.candidate)}
    </div>
  </div>
  ${onPage(cv, "summary") ? section("summary", `<div class="summary-text"${line("summary")}>${toHtml(cv.summary)}</div>`) : ""}
  ${onPage(cv, "competencies") ? section("competencies", `<div class="competencies-grid">\n      ${cv.competencies.map((tag, n) => `<span class="competency-tag"${item(`competencies.${n}`)}${line(`competencies.${n}`)}>${toHtml(tag)}</span>`).join("\n      ")}\n    </div>`) : ""}
  ${lists.join("\n\n  ")}
  <div class="cv-consent">${toHtml((cv.consent ?? "").trim())}</div>
</div>`;
}

const MARKS = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " ", "&amp;": "&" };
/** The page as plain text, for a form that has a box and takes no file. @param {import("./types").Cv} cv */
export const paperText = (cv) => paperHtml(cv).replace(/\s+/g, " ").replace(/(class="skill-category"[^>]*>[^<]+)/g, "$1:")
  // On the page its style writes what stands between two parts, and an address is behind "linkedin/ada". A text has only its words.
  .replace(/(?<=<div class="contact-row"> ).*?(?= <\/div>)/, (row) => row.replaceAll("> <", "> | <"))
  .replace(/(?<!">)<\/span>(?= <span class="(?:job-company|edu-org|cert-org|cert-year)")/g, "</span>,")
  .replace(/<a href="https?:\/\/(?:www\.)?([^"]+?)\/?"([^>]*)>(.*?)<\/a>/g, (_, to, at, words) => (at.includes("candidate.") || words === to ? to : `${words} (${to})`))
  .replace(/<div class="section"[^>]*>/g, "\n\f").replace(/<li\b[^>]*>/g, "\n- ").replace(/<\/(?:div|h1|ul)>/g, "\n").split(/<[^>]+>/).join("")
  .replace(/&(?:lt|gt|quot|#39|nbsp|amp);/g, (mark) => MARKS[mark])
  .replace(/ {2,}/g, " ").replace(/ *\n[ \n]*/g, "\n").replace(/\f ?/g, "\n").trim();
