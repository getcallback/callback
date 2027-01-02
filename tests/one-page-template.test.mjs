// The one-page template bundles a font. Variable fonts make extractors split words, so the text
// is read back from a real PDF to show that these static files do not.
import { execFileSync } from 'child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { pass, fail, warn, NODE, ROOT, toolUnavailable } from './helpers.mjs';

console.log('\nOne-page template — clean text, one page, and the line check');

const { onOneRow, paint, spread } = await import('../web/src/lib/cv-page/one-row.mjs');
const { findLineProblems, layOutAsPrinted, injectPrintPageCss, inlineLocalFonts, measurePageFill, normalizeTextForATS } =
  await import(pathToFileURL(join(ROOT, 'engine/generate-pdf.mjs')).href);
const { letterHtml } = await import('../agent/letter.mjs');
const TEMPLATE = join(ROOT, 'templates', 'one-page', 'cv-template.one-page.html');

const check = (ok, name, detail) => (ok ? pass(name) : fail(`${name}: ${JSON.stringify(detail)}`));

const BULLET = 'Rebuilt the **ingestion verification service** in Go, a workflow that reconciles every shipment file against its official '
  + 'certificate, cutting failed deliveries **from 12% to 0.4%** across 38 warehouses; findings in a [published paper](https://example.com/paper).';
const PAYLOAD = {
  lang: 'en',
  candidate: {
    name: 'Jane Smith', title: 'Staff Platform Engineer', phone: '+1 555 0100', email: 'jane@example.com',
    linkedin: { url: 'https://linkedin.com/in/janesmith', display: 'linkedin.com/in/janesmith' }, location: 'Toronto, Canada',
  },
  sections: { awards: 'Publications' },
  experience: [
    { company: 'Example Logistics', role: 'Staff Engineer', dates: 'Mar 2023 - Present', context: 'Freight platform used by 400 carriers.', bullets: Array(6).fill(BULLET) },
    { company: 'Sample Works', role: 'Software Engineer', location: 'Remote', dates: 'Jul 2020 - Feb 2023', bullets: Array(4).fill(BULLET) },
  ],
  projects: Array.from({ length: 4 }, (_, i) => ({ name: `[Tool ${i}](https://example.com/tool): Stock Counts`, badge: '2025', description: BULLET })),
  education: [{ title: 'BSc Computer Science', org: 'Example University', year: '2016 - 2020', description: 'Graduated **with honours**.' }],
  certifications: [{ title: 'Example Certificate', url: 'https://example.com/c' }, { title: 'Sample Certificate' }],
  awards: [{ title: 'Efficient verification of official records', org: 'Example Journal', url: 'https://example.com/paper' }],
  skills: [{ category: 'Languages', items: 'Go | Python | TypeScript' }, { category: 'Platform', items: ['Kafka', 'Kubernetes', 'PostgreSQL'] }],
};

const dir = mkdtempSync(join(tmpdir(), 'one-page-'));
let browser;
try {
  const input = join(dir, 'cv.json');
  const output = join(dir, 'cv.html');
  writeFileSync(input, JSON.stringify(PAYLOAD));
  execFileSync(NODE, ['engine/build-cv-html.mjs', input, output, TEMPLATE], { cwd: ROOT, stdio: 'pipe' });
  const built = normalizeTextForATS(readFileSync(output, 'utf-8')).html;
  check(!/PROFESSIONAL SUMMARY|CORE COMPETENCIES/.test(built), 'no summary or competencies in the payload, no heading in the CV', '');

  const { chromium } = await import('playwright');
  try {
    browser = await chromium.launch({ headless: true });
  } catch (e) {
    toolUnavailable('browser', `one-page render skipped: Chromium cannot launch (${e.message.split('\n')[0]})`);
  }
  if (browser) {
    const render = async (html, format) => {
      const page = await browser.newPage();
      try {
        await page.setContent(await inlineLocalFonts(injectPrintPageCss(html, format)));
        await page.evaluate(() => document.fonts.ready);
        const fonts = await page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').length);
        const pdf = Buffer.from(await page.pdf({ printBackground: true, preferCSSPageSize: true }));
        return {
          fonts, pdf,
          pages: (pdf.toString('latin1').match(/\/Type\s*\/Page(?!s)/g) || []).length,
          fill: await measurePageFill(page, format),
          problems: await findLineProblems(page, format),
        };
      } finally {
        await page.close();
      }
    };

    // Barlow and nothing else, also for the signs it did not have (templates/fonts/letters.py), in both designs, with each mark before a line, and in a letter.
    const facesIn = (pdf) => [...new Set([...pdf.toString('latin1').matchAll(/\/BaseFont \/(?:[A-Z]{6}\+)?([^\s/>]+)/g)].map(([, face]) => face))];
    const SIGNS = 'Kept **p99 ≤ 40 μs** and ≥ 99.9% up (≈ 2× the old one, ≠ the plan), CO₂ and x₁ in Zürich, Łódź and Huế, a 24‑hour job ± 5%, ½ of 3² §4 †, 10⁶ rows, C₆H₁₂O₆, a ﬁle';
    for (const [name, template, design] of [['one-page', TEMPLATE, { bullet: 'square' }], ['one-page with dashes', TEMPLATE, { bullet: 'dash' }], ['plain', join(ROOT, 'templates', 'cv-template.html')]]) {
      writeFileSync(input, JSON.stringify({ ...PAYLOAD, design, experience: [{ ...PAYLOAD.experience[0], bullets: [SIGNS, BULLET] }] }));
      execFileSync(NODE, ['engine/build-cv-html.mjs', input, output, template], { cwd: ROOT, stdio: 'pipe' });
      const faces = facesIn((await render(normalizeTextForATS(readFileSync(output, 'utf-8')).html, 'a4')).pdf);
      check(faces.length > 1 && faces.every((face) => face.startsWith('Barlow')), `${name}: the PDF has Barlow and no other font`, faces);
    }
    const lettered = facesIn((await render(normalizeTextForATS(letterHtml({ company: 'Pine Lab', title: 'Engineer', letter: SIGNS.replaceAll('*', '') }, { full_name: 'Jane Smith', email: 'jane@example.com' })).html, 'a4')).pdf);
    check(lettered.length > 0 && lettered.every((face) => face.startsWith('Barlow')), 'letter: the PDF has Barlow and no other font', lettered);

    for (const format of ['letter', 'a4']) {
      const cv = await render(built, format);
      check(facesIn(cv.pdf).every((face) => face.startsWith('Barlow')), `${format}: the PDF has Barlow and no other font`, facesIn(cv.pdf));
      check(cv.fonts === 5, `${format}: all five Barlow weights load`, cv.fonts);
      check(cv.pages === 1 && cv.fill > 0.89, `${format}: 10 bullets and 4 projects fill one page`, { pages: cv.pages, fill: cv.fill });
      check(cv.problems.length === 0, `${format}: a clean CV gets no line warnings`, cv.problems);

      const file = join(dir, `${format}.pdf`);
      writeFileSync(file, cv.pdf);
      let text = null;
      try {
        text = execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf-8' }).replace(/\s+/g, ' ');
      } catch {
        warn(`${format}: text check skipped, pdftotext is not installed`);
      }
      if (text !== null) {
        const want = [
          'Jane Smith Staff Platform Engineer Toronto, Canada | jane@example.com | +1 555 0100 | linkedin/janesmith',
          'Staff Engineer at Example Logistics Mar 2023 - Present', 'Software Engineer at Sample Works (Remote)',
          'ingestion verification service in Go, a workflow that reconciles every shipment file against its official certificate',
          'BSc Computer Science at Example University 2016 - 2020', 'Example Certificate | Sample Certificate',
          'Efficient verification of official records Example Journal', 'Languages Go | Python | TypeScript', 'Platform Kafka, Kubernetes, PostgreSQL',
        ].filter((line) => !text.includes(line));
        check(want.length === 0, `${format}: the PDF text reads back whole and in order`, want);
        // A reader that goes by the gaps alone sees a narrow space as none.
        const words = (how) => execFileSync('pdftotext', [how, file, '-'], { encoding: 'utf-8' }).split(/\s+/).length;
        check(words('-raw') >= words('-layout') - 2, `${format}: a reader that goes by the gaps keeps the words apart`, [words('-raw'), words('-layout')]);
        const drawn = execFileSync('pdftotext', ['-raw', file, '-'], { encoding: 'utf-8' }).replace(/\s+/g, ' ').slice(0, 130);
        check(drawn.startsWith('Jane Smith Staff Platform Engineer Toronto, Canada | jane@example.com'), `${format}: a reader that goes by the order of drawing sees two names, and the contact details at the top`, drawn);
      }
    }

    // The contact details take one row, whatever is in them, and the right to work stands beside the headline.
    const header = async (candidate, design) => {
      writeFileSync(input, JSON.stringify({ ...PAYLOAD, design, candidate: { ...PAYLOAD.candidate, ...candidate } }));
      execFileSync(NODE, ['engine/build-cv-html.mjs', input, output, TEMPLATE], { cwd: ROOT, stdio: 'pipe' });
      const page = await browser.newPage();
      try {
        await page.setContent(await inlineLocalFonts(injectPrintPageCss(readFileSync(output, 'utf-8'), 'a4')));
        await page.evaluate(() => document.fonts.ready);
        await layOutAsPrinted(page, 'a4');
        // The editor measures again and again. Before its type has loaded the row can be too long, and later it fits.
        await page.evaluate(() => { document.querySelector('.contact-row').style.width = '20%'; });
        await page.evaluate(onOneRow);
        await page.evaluate(() => { document.querySelector('.contact-row').style.width = ''; });
        await page.evaluate(onOneRow);
        return await page.evaluate(() => {
          const top = (el) => Math.round(el.getBoundingClientRect().bottom);
          const [items, permit] = [[...document.querySelectorAll('.contact-row > :not(.permit, .up, .out)')], document.querySelector('.permit')];
          const [words, up] = ['.header-title', '.beside'].map((one) => { const range = document.createRange(); const el = document.querySelector(one); if (el) range.selectNodeContents(el); return range.getBoundingClientRect(); });
          const line = document.querySelector('.contact-row').getBoundingClientRect();
          return { out: [...document.querySelectorAll('.out')].map((one) => one.textContent), px: parseFloat(getComputedStyle(document.querySelector('.contact-row')).fontSize), down: parseFloat(getComputedStyle(document.querySelector('h1')).paddingTop), nameSize: parseFloat(getComputedStyle(document.querySelector('h1')).fontSize), name: Math.round(document.querySelector('h1').getBoundingClientRect().height / parseFloat(getComputedStyle(document.querySelector('h1')).fontSize)), middle: Math.abs(words.left - line.left - (line.right - up.right)) < 2, rows: new Set(items.map(top)).size, place: document.querySelector('[data-short]').textContent, beside: permit && Math.abs(top(permit) - top(document.querySelector('.header-title'))) < 6, size: document.querySelector('.contact-row').style.fontSize };
        });
      } finally {
        await page.close();
      }
    };
    const LONG = { phone: '+49 170 5550 100', email: 'jane.alexandra.smith@example.com', github: { url: 'https://github.com/janealexandrasmith' }, portfolio: { url: 'https://janealexandrasmith.example.com' }, location: 'Frankfurt am Main, Germany (moving to Berlin)' };
    const middle = await header(LONG, { top: 'center' });
    check(middle.rows === 1 && middle.middle, 'in the middle too: the place stands beside the headline, and the two of them in the middle', middle);
    const [usual, long] = [await header({ permit: 'Authorized to work in Canada' }), await header(LONG)];
    check(usual.rows === 1 && usual.place === 'Toronto, Canada' && usual.beside && !usual.size, 'a short contact row keeps its city and its type, with the permit beside the headline', usual);
    check(long.rows === 1 && long.place === LONG.location, 'a long contact row stays one row: the place moves up with its city, and the type gets smaller', long);

    const longest = await header({ ...LONG, name: 'Maximiliane Theodora Wackernagel-Hohenlohe Papadopoulos', email: 'maximiliane.wackernagel-hohenlohe@example.com', linkedin: { url: 'https://linkedin.com/in/maximiliane-wackernagel-hohenlohe' } });
    check(longest.rows === 1 && longest.name === 1 && usual.name === 1, 'the longest name and details stay on one row each', longest);
    const alone = await browser.newPage();
    await alone.setContent(await inlineLocalFonts(built));
    // A letter that the font has is as wide whatever stands behind the font.
    const strange = await alone.evaluate(async () => {
      await Promise.all([400, 500, 600, 700, 800].map((weight) => document.fonts.load(`${weight} 80px Barlow`)));
      const pen = document.createElement('canvas').getContext('2d');
      const wide = (letter, weight, behind) => { pen.font = `${weight} 80px Barlow, ${behind}`; return pen.measureText(letter).width; };
      const letters = 'ạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹđĩũàáâãèéêìíòóôõùúýăơưßäöüéèçñłśźżčřšőűşğı';
      return [...letters + letters.toUpperCase()].filter((letter) => [400, 500, 600, 700, 800].some((weight) => wide(letter, weight, 'monospace') !== wide(letter, weight, 'serif'))).join('');
    });
    await alone.close();
    check(strange === '', 'every letter of a Vietnamese and of a European name is in the font of the page, in each of its weights', strange);
    const accents = [await header({ name: 'Jane Źródłowska' }), await header({ name: 'Ấn Nguyễn' }), usual].map(({ down }) => down);
    check(accents[0] > 0 && accents[1] > 0 && accents[2] === 0, 'a name with an accent on a tall letter goes down, so the margin does not cut it off', accents);
    const site = (host) => ({ url: `https://${host}/maximiliane-theodora-wackernagel-hohenlohe` });
    const five = { ...LONG, email: 'maximiliane.theodora.wackernagel@engineering.example.com', linkedin: site('linkedin.com/in'), github: site('github.com'), portfolio: { url: 'https://maximiliane-theodora-wackernagel.example.com' } };
    const most = [await header(five), await header(five, { size: 12 }), await header(five, { size: 12, margin: 25 }), await header({ ...five, title: 'Head of Support' })];
    check(most.every(({ rows, px }) => rows === 1 && px >= 9.8), 'five long details never take a second row, and never type that nobody can read, also in a larger design', most);
    check([most[0], most[3]].map(({ out }) => out.map((one) => one.split(/[/-]/)[0]).join()).join('; ') === 'linkedin,maximiliane; github,maximiliane', 'what has no room is left out: their site, then LinkedIn for who writes code and GitHub for who does not', most.map(({ out }) => out));
    const site2 = await header({ ...LONG, portfolio: { url: 'https://janealexandrasmith.example.com/what/i/made/last/year/for/schools' } });
    check(site2.rows === 1 && site2.out.join() === '/what/i/made/last/year/for/schools', 'their own site is as true without the rest of its address', site2);
    check([usual, long, longest].every(({ px }) => px >= 9.8) && !usual.out.length && !long.out.length && longest.out.length === 1, 'and nothing is left out while there is room', [usual, long, longest]);
    // A letter has the same head, in a narrower column.
    const [page, paper] = [join(dir, 'their-letter.html'), join(dir, 'their-letter.pdf')];
    writeFileSync(page, letterHtml({ company: 'Pine Lab', letter: 'Good day.' }, { full_name: 'Maximiliane Theodora Wackernagel-Hohenlohe', email: five.email, phone: five.phone, linkedin: five.linkedin.url }));
    execFileSync(NODE, ['engine/generate-pdf.mjs', page, paper, '--kind=cover', '--skip-fact-check'], { cwd: ROOT, stdio: 'pipe', env: { ...process.env, CALLBACK_ROOT: dir } });
    let head = null;
    try { head = execFileSync('pdftotext', ['-raw', paper, '-'], { encoding: 'utf-8' }).split('\n'); } catch { warn('letter: head check skipped, pdftotext is not installed'); }
    if (head) check(head[1].startsWith(five.email) && head[2].startsWith('Hi Pine Lab'), 'the name and the contact details of a letter take one row each', head.slice(0, 4));
    const letter = await browser.newPage();
    await letter.setContent(await inlineLocalFonts(letterHtml({ company: 'Pine Lab', letter: 'Good day.' }, { full_name: 'Jane Smith', email: `${'jane.alexandra.'.repeat(5)}smith@example.com`, phone: five.phone, linkedin: five.linkedin.url })));
    await letter.evaluate(() => document.fonts.ready);
    await letter.evaluate(onOneRow);
    const reach = await letter.evaluate(() => { const row = document.querySelector('.contact'); return { gone: getComputedStyle(row.querySelector('.last')).display, high: row.getBoundingClientRect().height / parseFloat(getComputedStyle(row).fontSize), px: parseFloat(getComputedStyle(row).fontSize) }; });
    await letter.close();
    check(reach.gone === 'none' && reach.high < 2 && reach.px >= 9.8, 'in a letter the link gives way before the type gets too small', reach);
    // A name that they made larger is as tall as two rows, and still one.
    const larger = await header({ name: 'Jane Smith' }, { name: 4 });
    check(larger.nameSize > usual.nameSize * 1.4, 'a name they make larger gets larger', { larger: larger.nameSize, usual: usual.nameSize });

    // What they set in the editor is what prints, over the look in the profile.
    writeFileSync(input, JSON.stringify({ ...PAYLOAD, design: { size: 8, margin: 15, top: 'center', bullet: 'dash', dates: 'after', color: '#1d4ed8' }, marks: { 'Staff Platform Engineer': [[6, 14, { c: '#b42318', u: 1, s: 1.2 }]], 'Stock Counts': [[0, 5, { u: 1 }, 1]], 'Toronto, Canada': [[0, 7, { u: 1 }], [9, 12, { i: 1 }]] }, competencies: Array(3).fill('Stock Counts') }));
    execFileSync(NODE, ['engine/build-cv-html.mjs', input, output, TEMPLATE], { cwd: ROOT, stdio: 'pipe' });
    const designed = await browser.newPage();
    await designed.setContent(await inlineLocalFonts(injectPrintPageCss(normalizeTextForATS(readFileSync(output, 'utf-8')).html, 'a4')));
    await layOutAsPrinted(designed, 'a4');
    await designed.evaluate(paint);
    const looks = await designed.evaluate(() => {
      const [mark, title] = [document.querySelector('[data-mark]'), document.querySelector('.header-title')];
      const css = getComputedStyle(mark);
      return [mark.textContent, title.textContent, css.color, css.textDecorationLine, (parseFloat(css.fontSize) / parseFloat(getComputedStyle(title).fontSize)).toFixed(1), getComputedStyle(title).textAlign, getComputedStyle(document.querySelector('.section-title')).color, Math.round(document.body.getBoundingClientRect().width / 96 * 25.4), (parseFloat(getComputedStyle(document.body).fontSize) * 0.75).toFixed(1), getComputedStyle(document.querySelector('.job ul')).listStyleType];
    });
    const marked = await designed.evaluate(() => [...document.querySelectorAll('.competency-tag')].map((one) => one.querySelector('[data-mark]')?.textContent ?? ''));
    check(marked.join() === ',Stock,', 'of lines with the same words, only the one they gave a look has it', marked);
    const city = [];
    for (const width of ['20%', '']) {
      await designed.evaluate((width) => { document.querySelector('.contact-row').style.width = width; }, width);
      await designed.evaluate(onOneRow);
      city.push(await designed.evaluate(() => { const place = document.querySelector('[data-short]'); return [place.textContent, ...[...place.querySelectorAll('[data-mark]')].map((one) => one.textContent).filter(Boolean)].join('/'); }));
    }
    check(city.join() === 'Canada/Can,Toronto, Canada/Toronto/Can', 'the parts of the place keep their looks when the city goes and when it comes back', city);
    // The gap after larger letters, and the one before dates that stand after the role, read as one space.
    writeFileSync(join(dir, 'designed.pdf'), await designed.pdf({ printBackground: true, preferCSSPageSize: true }));
    try {
      const [drawn, usual] = [['-raw'], []].map((how) => execFileSync('pdftotext', [...how, join(dir, 'designed.pdf'), '-'], { encoding: 'utf-8' }).split('\n'));
      check(drawn.includes('Staff Platform Engineer'), 'a word that they made larger stays apart from the next one', drawn.slice(0, 4));
      check(usual.includes('Software Engineer at Sample Works (Remote) Jul 2020 - Feb 2023'), 'dates after the role are in its line for every reader', usual.filter((line) => /Engineer|20\d\d/.test(line)));
    } catch { warn('designed: text check skipped, pdftotext is not installed'); }
    await designed.close();
    check(looks.join() === 'Platform,Staff Platform Engineer,rgb(180, 35, 24),underline,1.2,center,rgb(29, 78, 216),180,8.0,"\u2013\u00a0\u00a0"', 'the design and the looks of a CV are on the printed page', looks);

    // The line of a job and of a school takes one row: first goes what the company does, then the place, and then the type gets smaller.
    const heads = async (home, jobs, schools) => {
      writeFileSync(input, JSON.stringify({ ...PAYLOAD, candidate: { ...PAYLOAD.candidate, location: home }, experience: jobs.map(([role, company, location]) => ({ role, company, location, dates: 'Mar 2020 - Apr 2024', bullets: ['Kept it going'] })), education: schools.map(([title, org]) => ({ title, org, year: '2012 - 2017' })) }));
      execFileSync(NODE, ['engine/build-cv-html.mjs', input, output, TEMPLATE], { cwd: ROOT, stdio: 'pipe' });
      const page = await browser.newPage();
      await page.setContent(await inlineLocalFonts(injectPrintPageCss(readFileSync(output, 'utf-8'), 'a4')));
      await page.evaluate(() => document.fonts.ready);
      await layOutAsPrinted(page, 'a4');
      await page.evaluate(onOneRow);
      await page.evaluate(onOneRow); // the editor measures again and again
      const seen = await page.evaluate(() => [...document.querySelectorAll('.job-heading, .edu-title')].map((one) => ({ says: one.innerText, all: one.textContent, rows: Math.round(one.getBoundingClientRect().height / parseFloat(getComputedStyle(one).lineHeight)), px: parseFloat(getComputedStyle(one).fontSize) })));
      await page.close();
      return seen;
    };
    const firm = 'Harbourfront Parcel and Letter Tracking Laboratories GmbH';
    const lines = await heads('Berlin (Mitte)', [['Senior Engineer', 'Pine Lab GmbH', 'Berlin (parcel tracking for online shops, ca. 180 people)'], ['Senior Engineer', firm, 'Berlin (parcel tracking for online shops, ca. 180 people)'], ['Web Developer', 'Olive Studio', 'Tunis (web agency, 9 people)'], ['Senior Engineer', firm, 'Tunis (web agency for hotels and shops)'], ['Senior Engineer for the Platform', `${firm} and Co`, 'Tunis']],
      [["Dipl\u00f4me National d'Ing\u00e9nieur, G\u00e9nie Logiciel, INSAT", 'Institut National des Sciences Appliqu\u00e9es et de Technologie, Tunis'], ['BSc, INSAT', 'Institut National des Sciences Appliqu\u00e9es et de Technologie'], ['BSc in Computing', 'Example University']]);
    check(lines.every(({ rows }) => rows === 1), 'the line of a job and of a school takes one row, always', lines);
    check(lines.map(({ says }) => says.match(/\(.*\)$/)?.[0] ?? '').join('; ') === '(parcel tracking for online shops, ca. 180 people); ; (Tunis, web agency, 9 people); (Tunis); ; ; ; ', 'what the company does is kept when it fits, and the place when the top of the page does not say it', lines);
    check(!lines[5].says.includes('INSAT') && lines[5].says.endsWith('Tunis') && lines[5].px > lines[7].px * 0.85 && lines[6].says.includes('INSAT') && lines[7].px === lines[0].px, 'a school that is named twice gives its short name away, and only when there is no room', lines);

    // A page with room lets its lines stand apart, and one that is full stays as it was.
    const airOf = async (jobs, design) => {
      writeFileSync(input, JSON.stringify({ ...PAYLOAD, experience: jobs, projects: [], awards: [], design }));
      execFileSync(NODE, ['engine/build-cv-html.mjs', input, output, TEMPLATE], { cwd: ROOT, stdio: 'pipe' });
      const page = await browser.newPage();
      try {
        await page.setContent(await inlineLocalFonts(injectPrintPageCss(readFileSync(output, 'utf-8'), 'a4')));
        await page.evaluate(() => document.fonts.ready);
        const height = await layOutAsPrinted(page, 'a4');
        const before = await measurePageFill(page, 'a4');
        await page.evaluate(spread, height);
        const pdf = Buffer.from(await page.pdf({ preferCSSPageSize: true }));
        return { before, after: await measurePageFill(page, 'a4'), pages: (pdf.toString('latin1').match(/\/Type\s*\/Page(?!s)/g) || []).length };
      } finally {
        await page.close();
      }
    };
    const job = (n) => ({ ...PAYLOAD.experience[0], context: '', bullets: Array(n).fill(BULLET) });
    const [little, more, full] = [await airOf([job(5)]), await airOf([job(6), job(6)]), await airOf([job(14), job(14)])];
    check(little.after > little.before * 1.2 && little.after < 0.985 && little.pages === 1, 'a page with little on it stands further apart', little);
    check(more.after > 0.95 && more.after < 0.985 && more.pages === 1, 'a page with some room ends near the foot of the paper', more);
    check(Math.abs(full.after - full.before) < 0.001, 'a full page stays as it was', full);
    const close = await airOf([job(12)], { air: 0.4 });
    check(Math.abs(close.after - close.before) < 0.001, 'the room they set themselves counts before the page is called full', close);

    // The marks of a school say one thing each, and three of them took three rows.
    const degree = { title: 'B.Tech.', org: 'North Hill Institute', year: '2016 - 2020', description: 'CGPA 8.1 of 10' };
    writeFileSync(input, JSON.stringify({ ...PAYLOAD, education: [degree, { title: 'Class 12, 2016, 88%' }, { title: 'Class 10, 2014, 90%' }] }));
    execFileSync(NODE, ['engine/build-cv-html.mjs', input, output, TEMPLATE], { cwd: ROOT, stdio: 'pipe' });
    const schools = await browser.newPage();
    await schools.setContent(await inlineLocalFonts(injectPrintPageCss(readFileSync(output, 'utf-8'), 'a4')));
    const [first, second, third] = await schools.evaluate(() => [...document.querySelectorAll('.edu-item')].map((one) => { const { top, left } = one.getBoundingClientRect(); return { top, left }; }));
    await schools.close();
    check(second.top > first.top && Math.abs(second.top - third.top) < 1 && third.left > second.left, 'the marks of two schools stand on one row under the degree', { first, second, third });
    writeFileSync(input, JSON.stringify({ ...PAYLOAD, education: [{ title: 'MSc Physics' }, { title: 'BSc Physics', description: 'First class.' }] }));
    execFileSync(NODE, ['engine/build-cv-html.mjs', input, output, TEMPLATE], { cwd: ROOT, stdio: 'pipe' });
    const lone = await browser.newPage();
    await lone.setContent(readFileSync(output, 'utf-8'));
    const bar = await lone.evaluate(() => getComputedStyle(document.querySelector('.edu-item .school'), '::after').content);
    await lone.close();
    check(!bar.includes('|'), 'no bar stands after a school with nothing beside it', { bar });
    // The page they edit keeps a place for where a talk was given, and there the year had a bar before it that no paper has.
    const talk = await browser.newPage();
    await talk.setContent(readFileSync(TEMPLATE, 'utf-8').replace('{{AWARDS}}', '<span class="award-org">Oslo</span> <span class="award-year">2024</span> <span class="award-org"></span> <span class="award-year">2025</span>'));
    const years = await talk.evaluate(() => [...document.querySelectorAll('.award-year')].map((one) => getComputedStyle(one, '::before').content));
    await talk.close();
    check(years[0].includes('|') && !years[1].includes('|'), 'a year has a bar before it only after a place', years);

    const li = (text) => `<ul><li>${text}</li></ul>`;
    const flaws = [
      ['a last line of one word', li(`${'several words '.repeat(6)}<br>end`), /ends on a line holding only a word or two/],
      ['a bullet past its limit', li('several words '.repeat(40)), /runs to [3-9] lines \(limit 2\)/],
      ['a skill row that wraps', `<div class="skill-item">${'Kubernetes, '.repeat(20)}</div>`, /runs to 2 lines \(limit 1\)/],
      ['a link without https', '<p>[paper](example.com/p)</p>', /printed as text/],
      ['a link with brackets in its label', '<p>[paper [1]](https://example.com/p)</p>', /printed as text/],
      ['a link with a space in its URL', '<p>[paper](https://example.com/a b)</p>', /printed as text/],
    ];
    for (const [name, content, want] of flaws) {
      const page = built.replace(/<body>[\s\S]*<\/body>/, `<body><div class="page"><div class="job">${content}</div></div></body>`);
      const { problems } = await render(page, 'letter');
      check(problems.length === 1 && want.test(problems[0]), `line check reports ${name}`, problems);
    }
    const clean = await render(built.replace(/<body>[\s\S]*<\/body>/, `<body><div class="page"><p>Map[K](V) and arr[0](x)</p>
      <div style="--max-lines: 2; zoom: 0.5"><p>${'several words '.repeat(30)}</p></div></div></body>`), 'letter');
    check(clean.problems.length === 0, 'code in brackets and a two-line paragraph inside a scaled block get no warning', clean.problems);
    const plain = await render(`<!doctype html><html><head></head><body>${li('several words '.repeat(60))}</body></html>`, 'letter');
    check(plain.problems.length === 0, 'a template that sets no --max-lines gets no line warnings', plain.problems);
  }
} catch (e) {
  fail(`one-page template test crashed: ${e.message}`);
} finally {
  await browser?.close();
  rmSync(dir, { recursive: true, force: true });
}
if (JSON.stringify(await findLineProblems({ evaluate: async () => 0 }, 'a4')) === '[]') pass('a page without the needed methods gives no warnings, not an error');
else fail('findLineProblems() on a bare test double did not return []');
