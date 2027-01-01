/** From a signed offer to the first three months: when to resign, the letters, the papers, and a plan for the start. All of it is a draft that the person sends, and the page says which official page each rule came from. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePeriod } from '../engine/cv-experience-order.mjs';
import { localToday } from '../engine/lib/local-today.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { hasWholeWord } from '../engine/providers/_country.mjs';
import { locationNameVariants } from '../engine/providers/_location-names.mjs';
import { loadApplications } from './applications.mjs';
import { askClaude } from './claude.mjs';
import { sameCompany, whoHires } from './companies.mjs';
import { goesOn } from './cv-text.mjs';
import { bannedPhrase, inventedNumber, leakedPay, plainPauses, problems } from './grounding.mjs';
import { listSessions, ROUNDS } from './interview.mjs';
import { loadReads } from './job-reads.mjs';
import { loadKit, readJson, saveKit, seeKit } from './kits.mjs';
import { BLUE_CARD, leavingRules, ruleCountry, RULED, startingRules } from './leaving-rules.mjs';
import { papersLeftOut } from './offer-papers.mjs';
import { approvedCv, isBreak, privatePay, readProfile, wherePerson } from './person.mjs';
import { knownOf, theirWords } from './told.mjs';
import { shape } from './schema.mjs';
import { countryOf, permitAtHome, visaAnswers } from './sponsor.mjs';
import { howFar } from './stuck.mjs';
import { countriesOf, daysFrom, isDayOff, plus, workingDayAfter } from './timeline.mjs';
import { restWork, wakeWork } from './work.mjs';
import { overLimit, payFor, paysNotice } from '../web/src/lib/offers.mjs';
import { isDay } from '../web/src/lib/you/start.mjs';

const PROMPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'prompts', 'first-days.md');
const DAY = 86_400_000;
const utc = (day) => new Date(`${day}T00:00Z`);
const iso = (date) => date.toISOString().slice(0, 10);
const monthEnd = (day, months = 0) => { const d = utc(day); return iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months + 1, 0))); };
/** The same day of the month some months on, or the last one that month has. */
const monthsOn = (day, months) => [monthEnd(day, months), `${monthEnd(day, months).slice(0, 8)}${day.slice(8)}`].sort()[0];
const fullDay = (day, locale = 'en-GB') => utc(day).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** The job they leave: the first on their CV that has no end. What the CV says in brackets after the name is no part of it: "Kitebird Labs (maps)". */
export function jobNow(cv) {
  const job = cv?.experience?.find(({ role, dates }) => !isBreak({ role }) && goesOn(dates));
  return job ? { company: job.company.replace(/(?<=\S)\s*\([^()]*\)$/, ''), role: job.role, dates: job.dates } : null;
}
/** The month their last job ended in, "2027-07". Null while one goes on, and when the CV names no month. */
export function lastMonth(cv) {
  const ends = jobNow(cv) ? [] : (cv?.experience ?? []).filter((job) => !isBreak(job)).map(({ dates }) => parsePeriod(dates)?.end).filter((end) => end?.month);
  return ends.map(({ year, month }) => `${year}-${String(month).padStart(2, '0')}`).sort().at(-1) ?? null;
}
/** They come from their studies and not from a job: no job on their CV but those beside the studies, or none that ended in a later year or in the last six months. In the same year nothing else says which came last. */
export function fromStudies(cv, today = localToday()) {
  const lastYear = (all) => Math.max(...all.map((dates) => parsePeriod(dates)?.end.year ?? -Infinity));
  const jobs = (cv?.experience ?? []).filter(({ role }) => !isBreak({ role }) && !/\bintern(?:ship)?\b|\btrainee\b|\b(?:working |werk)student|\bstudent\b/i.test(role));
  if (daysFrom(`${lastMonth({ experience: jobs }) ?? '1970-01'}-01`, today) < 184) return false;
  return Boolean(cv) && lastYear((cv.education ?? []).map(({ org, year }) => String(year || org || ''))) >= lastYear(jobs.map(({ dates }) => dates));
}
/** Whole years since "Mar 2024 - Now" began, or null. */
function yearsThere({ dates }, today) {
  const from = Date.parse(`1 ${dates.replace(/^\W*since\s+/i, '').split(/\s*[-–—]\s*/)[0]} UTC`);
  return Number.isNaN(from) ? null : (Date.parse(today) - from) / (365.25 * DAY);
}

/** Where a notice of months ends with a month, by the pages in NOTICE of leaving-rules.mjs. */
const TO_MONTH_END = new Set(['austria', 'netherlands', 'norway', 'poland', 'switzerland']);
/** Where the law counts a notice in days, or most contracts do. Elsewhere 90 days stand for three months, because I ask for the notice in days. */
const IN_DAYS = new Set(['brazil', 'india', 'portugal']);
/**
 * The last day of a notice given on `day`. In Germany it ends on the 15th or at the end of a month, and two weeks, as in probation, on any day (BGB, section 622).
 * shortcut: a contract that counts another way is corrected by hand on the page.
 */
export function lastDay(country, day, days) {
  if (country === 'germany' && days <= 14) return plus(day, days);
  if (country === 'germany' && days <= 28) {
    const free = plus(day, 28);
    return Number(free.slice(8)) <= 15 ? `${free.slice(0, 8)}15` : monthEnd(free);
  }
  const months = Math.round(days / 30);
  // Months count from the day the company gets it (BGB, sections 187 and 188): three from 1 July are over after 1 October.
  if (country === 'germany' || (TO_MONTH_END.has(country) && days >= 28)) return monthEnd(day, months);
  if (country && !IN_DAYS.has(country) && days >= 30 && days % 30 === 0) return monthsOn(day, months);
  return plus(day, country === 'united kingdom' ? Math.max(days, 7) : days);
}

/** In Germany they register as looking for work three months before the end, or within three days of knowing the end when that is nearer (SGB III, section 38). */
const registerBy = (last, resigned) => { const by = monthsOn(last, -3); return by >= resigned ? by : plus(resigned, 3); };

/** The latest working day to resign and still be free the day before `start`. Null when that day has gone. */
function resignBy(country, start, days, today) {
  for (let day = plus(start, -1); day >= today; day = plus(day, -1)) if (!isDayOff(day, [country]) && lastDay(country, day, days) < start) return day;
  return null;
}

/** The dates, for as much as is known. `days`: their notice. `start`: the first day at the new company. */
export function dates({ country, today, days, start, resigned = null, agreed = null }) {
  if (!days && !agreed) return { last_day: null, resign_by: null, gap: null };
  const last = agreed ?? lastDay(country, resigned ?? today, days);
  const gap = start ? Math.round((Date.parse(start) - Date.parse(last)) / DAY) - 1 : null; // free days between the two jobs; below zero, the notice runs past the start
  return { last_day: last, resign_by: !resigned && start && days ? resignBy(country, start, days, today) : null, gap };
}

/** Said with every letter of resignation, because the offer to stay comes in that same talk. */
const IF_THEY_ASK = 'They may offer you more to stay. Decide before the talk what you would say, and give no answer in the room.';

/** The first line of the reply to the offer, which has the name of whoever sent it. */
const GREETING = /^(?:hi|hello|dear) [^\n,]{1,60},(?=\s*\n)/i;

/** The words of an offer that hold only while a check of their past finds nothing: "This offer is subject to satisfactory background verification". "Employment eligibility verification" is Form I-9, for the first day. */
const A_CHECK = /\b(?:background|references?|employment(?! eligibility)|criminal|pre-?employment)\b[^.\n]{0,24}\b(?:checks?|verifications?|screening|investigations?)\b|\bBGV\b|\b(?:Führungszeugnis|Referenzprüfung|Hintergrund(?:über)?prüfung)/iu;
const DEPENDS = /\b(?:subject to|conditional|contingent|conditions?|depends?|provided|satisfactory|successful|clearance|withdraw\w*|revoke\w*|vorbehaltlich|Vorbehalt|Bedingung|sofern)\b/i;
export const onACheck = (offer) => String(offer ?? '').split(/(?<=[.!?])\s+(?=\p{Lu})|\n+/u).some((line) => A_CHECK.test(line) && DEPENDS.test(line));

/** What the company asked for beside their answer when it sent the offer, such as payslips. The answer itself they have had. */
const askedWithOffer = ({ replies = [] }) => (replies.find(({ kind, scam, call }) => kind === 'offer' && !scam && !call)?.asks ?? []).filter((ask) => !/\b(?:decision|decide|accept (?:the|this|or)|if you accept|your acceptance|whether|your answer|(?:reply|respond|answer)\b[^.]{0,15}\boffer|signed (?:copy|offer|letter)|check that)\b/i.test(ask));

/** Days between today and the day they can resign: to agree on a start, and for a check that is still open. */
const TO_AGREE = 7;
const TO_CHECK = 21;
/** Days to wait for an answer about the check before I say to ask again. */
const TO_ANSWER = 7;

/** The letters, in plain templates: nothing in them can be made up, and none says where they are going. */
function letters({ country, now, company, name, dates: { last_day: last, gap }, start, resigned, hello, there, today, days, check, asked, pays }) {
  const manager = '[your manager’s name]';
  const german = country === 'germany';
  const india = country === 'india';
  // The one thing I know of their time there that is true in any case.
  const began = parsePeriod(now.dates)?.start;
  const since = began?.month && new Date(Date.UTC(began.year, began.month - 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const free = start ? plus(start, -1) : null;
  const late = gap !== null && gap < 0;
  const hi = hello ?? 'Hi [the person who sent your offer],';
  // They have not resigned, so no notice runs yet, and a date that needs them to resign today is no help.
  const spare = check ? TO_CHECK : TO_AGREE;
  const begin = late && fullDay(workingDayAfter(resigned || !days ? last : lastDay(country, plus(today, spare), days), there));
  const papers = india ? 'my relieving letter, my experience letter and the full and final settlement' : 'anything else you need from me';
  return [
    late && pays && !resigned && {
      id: 'start', to: company, name: pays.by === 'phone' ? `Ask ${company} to write down ${pays.most ? 'what' : 'that'} they pay` : `Ask ${company} what happens if you have to stay longer`, subject: 'My notice and my start date', note: 'Send this one before you resign, so you know where you stand if your company says no.',
      body: `${hi}\n\nI am looking forward to joining on ${fullDay(start)}. My notice where I am now is ${days} days, so I will ask to leave by ${fullDay(free)}.\n\n${pays.by === 'phone' ? `You told me that ${company} pays ${payFor(pays, 'the rest of my notice')}. Could you confirm that in writing?` : `Your letter says that you pay ${payFor(pays, 'the rest of my notice')}. What do you need from me for that?`}\n\nIf they need me for all of it, could I start on ${begin} instead? I resign once I have your answer${check ? ' and the background check is done' : ''}.\n\n${name}`,
    },
    late && !(pays && !resigned) && {
      id: 'start', to: company, name: `Ask ${company} for a later start`, subject: `My start date`, note: resigned ? 'Send it today, so they know the day you can come.' : `Send this one before you resign, so the new date is agreed first. The day in it leaves you ${spare / 7 === 1 ? 'a week' : 'three weeks'} to ${check ? 'hear about the check and resign' : 'agree and resign'}.`,
      body: `${hi}\n\nI am looking forward to joining. ${resigned || !days ? `My notice where I am now runs until ${fullDay(last)}` : `My notice where I am now is ${days} days, and I resign once we have agreed on the date${check ? ' and the background check is done' : ''}`}, so I cannot be with you on ${fullDay(start)}.\n\nCould we move my start to ${begin}? I will also ask to leave earlier, and tell you as soon as I know.\n\n${name}`,
    },
    check && !late && {
      id: 'check', to: company, name: `Ask ${company} about the check`, subject: 'The background check', note: 'If they say that they check only after you start, ask for that in writing.',
      body: `${hi}\n\nThank you for the offer. It depends on the background check, so I would like to resign once that is done. Could you tell me when you expect the result?\n\n${asked.some((ask) => /resign/i.test(ask)) ? 'You asked for the email that accepts my resignation. I will send it to you after that.\n\n' : ''}${name}`,
    },
    !resigned && {
      id: 'resign', to: now.company, name: 'Your resignation', subject: german ? null : `Resignation, ${name}`,
      note: `${german ? 'Tell your manager in person first, then hand this in. ' : 'Tell your manager in person first, then send this. '}${last ? 'The last day in it counts from today, so copy it on the day you send it. ' : ''}${german ? `Print it and sign it by hand. German law does not accept a resignation by email. It says you resign on time, asks them to confirm the date, and asks for a full reference. ${IF_THEY_ASK}` : `It does not say where you are going or why. You do not owe them either. ${IF_THEY_ASK}`}`,
      body: german
        ? `${name}\n[Ihre Adresse]\n\n${now.company}\n[Adresse der Firma]\n\n[Ort], [Datum]\n\nKündigung meines Arbeitsverhältnisses\n\nSehr geehrte Damen und Herren,\n\nhiermit kündige ich mein Arbeitsverhältnis fristgerecht zum ${last ? fullDay(last, 'de-DE') : '[Datum]'}, hilfsweise zum nächstmöglichen Termin.\n\nBitte bestätigen Sie mir den Erhalt dieses Schreibens und das Datum meines letzten Arbeitstags schriftlich. Außerdem bitte ich um ein qualifiziertes Arbeitszeugnis.\n\nVielen Dank für die gute Zusammenarbeit.\n\nMit freundlichen Grüßen\n\n\n${name}`
        : `Hi ${manager},\n\nI am resigning from my role as ${now.role}. ${last ? `Going by my notice period, my last working day is ${fullDay(last)}.` : 'Please tell me what my last working day will be, going by my notice period.'}\n\nI will hand my work over properly before then. Tell me who should take over what, and I will start with that.\n\nCould you ask HR to confirm the date in writing, and to tell me how and when I will get ${papers}?\n\nThank you for your trust${since ? ` since ${since}` : ''}. I learned a lot here, and I am glad that I was part of it.\n\n${name}`,
    },
    late && {
      id: 'early', to: now.company, name: `Ask ${now.company} to let you go earlier`, subject: 'My last working day',
      note: `${india ? 'Many contracts let you pay for the days you do not serve. ' : ''}${pays?.by === 'letter' ? `${company} pays ${payFor(pays, 'them')}, by its letter.${overLimit(pays)} Ask ${company} what they need from you before you agree.` : pays ? `${company} told you that they pay ${payFor(pays, 'them')}.${overLimit(pays)} Have that in writing before you agree.` : `If it costs you something, ask ${company} whether they will cover it before you agree.`}`,
      body: `Hi ${manager},\n\nMy notice runs until ${fullDay(last)}. Could my last working day be ${fullDay(free)} instead? I will finish the handover by then.\n\nIf the days in between cannot be waived, please tell me what my contract asks me to pay for them, so I can decide.\n\n${name}`,
    },
  ].filter(Boolean);
}

/** The country the new job is in, as the rules name it: the offer says it best, then my study, then the post. '' when none of them does. */
function jobCountry(kit, home, root) {
  const studied = (kit.evaluation?.where?.countries ?? []).map(ruleCountry);
  // They can look for work in a city abroad too, so one of their cities is no home when my study names another country.
  const cities = studied.length && !studied.includes(home) ? [] : wherePerson(root).cities;
  const words = (country) => [...locationNameVariants(country), ...(country === home ? cities : [])];
  const inPlace = (place) => {
    const found = place ? [...new Set([home, ...RULED])].filter((country) => country && (ruleCountry(countryOf(place)?.name) === country || words(country).some((word) => hasWholeWord(place, word)))) : [];
    return found.length === 1 ? found[0] : null;
  };
  const post = kit.job_id ? loadReads(root).get(kit.job_id) : null;
  return inPlace(kit.offer?.package?.place?.says) ?? (studied.includes(home) ? home : studied.length === 1 ? studied[0] : null) ?? inPlace(post?.read?.city) ?? inPlace(post?.place) ?? '';
}

/** Every CV would leave out the job they have, or had last, since they signed for it here. The month they began, or null. */
export function notOnCv({ n, company }, root = getCallbackRoot(), today = localToday()) {
  const kit = loadKit(n, root);
  const start = kit?.settle?.start_on ?? kit?.offer?.package?.start_on;
  const cv = approvedCv(root);
  return cv && start <= today && !cv.experience?.some((job) => sameCompany(job.company, company)) ? utc(start).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : null;
}

/**
 * Everything the page shows once they have signed. `company`: from their list, because a job they added by hand has nothing prepared for it. `keeps`: they stay where they work, so there is no first day, no notice and no paper to get.
 * `stage`: 'resign' before they told their employer, 'notice' until their last day, 'start' after it or when they leave no job: none on their CV, or no notice to serve. Also from the first day on when they never told me that they resigned.
 */
export function settling(n, company, root = getCallbackRoot(), today = localToday()) {
  const kit = loadKit(n, root) ?? {};
  if (kit.keeps) return { company, keeps: true, stage: 'start', now: null, start_on: null, gap: null, papers: [], done: [], plan: null, looking: kit.settle?.looking === true };
  const profile = readProfile(root);
  const cv = approvedCv(root);
  const saved = kit.settle ?? {};
  const place = String(profile.location?.country ?? '').trim();
  const country = ruleCountry(place);
  const told = profile.cover_letter?.notice_period_days;
  // shortcut: someone employed who may leave without notice gets no letters either. Ask them apart when that comes up.
  // Once the new job is on the CV, it is not the one they leave.
  const now = told === 0 ? null : jobNow({ experience: cv?.experience?.filter((job) => !sameCompany(job.company, company)) });
  const start = saved.start_on ?? kit.offer?.package?.start_on ?? null;
  const days = Number(told) || null;
  const when = now ? dates({ country, today, days, start, resigned: saved.resigned_on, agreed: saved.last_day }) : { last_day: null, resign_by: null, gap: null };
  const begun = Boolean(start && start <= today);
  const stage = !now ? 'start' : !saved.resigned_on ? (begun ? 'start' : 'resign') : when.last_day && when.last_day < today ? 'start' : 'notice';
  const name = cv?.candidate?.name ?? profile.candidate?.full_name ?? '';
  const rules = leavingRules(country, { company, now, years: now && yearsThere(now, today), city: profile.location?.city, register_by: saved.resigned_on && when.last_day ? registerBy(when.last_day, saved.resigned_on) : null });
  const there = jobCountry(kit, country, root);
  // Their own words about a permit. Nothing here guesses that somebody needs one.
  const visa = visaAnswers(profile.location).find(({ name, needs }) => needs && ruleCountry(name) === there)?.where ?? null;
  const months = kit.offer?.package?.probation?.months;
  const check = Boolean(now) && stage === 'resign' && !saved.checked_on && onACheck(kit.offer?.text);
  const asked_on = check && saved.check_asked_on && plus(saved.check_asked_on, TO_ANSWER) > today ? saved.check_asked_on : null;
  const asked = askedWithOffer(kit);
  const pays = paysNotice(kit);
  return {
    company, now, country: place, start_on: start, notice_days: days, stage, ...when, pays, resigned_on: saved.resigned_on ?? null, looking: saved.looking === true, done: saved.done ?? [], plan: saved.plan ?? null,
    letters: now && stage !== 'start' ? letters({ country, now, company, name, dates: begun ? { ...when, gap: null } : when, start, resigned: saved.resigned_on, hello: kit.offer?.reply?.match(GREETING)?.[0], there: countriesOf(kit), today, days, check, asked, pays }) : [], // nobody asks for a later start once that day has come
    // No day to resign holds while one of these can still fall through. A yes on the phone is not signed either.
    wait: check && !visa ? `Their offer depends on a background check, so do not resign before it is done.${when.resign_by ? ` To start on ${dayOf(start)} you have to resign by ${dayOf(when.resign_by)}. If the check takes longer, ask for a later start.` : ''}`
      : `Do not resign while a signature${saved.checked_on ? '' : ', a background check'} or ${visa ? 'your' : 'a'} visa is still open.${when.resign_by ? ` If that takes longer${visa ? ` than ${dayOf(when.resign_by)}` : ''}, ask ${company} for a later start.` : ''}`, visa, check, check_asked: asked_on,
    probation_ends: start && months ? monthsOn(start, months) : null,
    papers: [...(kit.promised ?? []).flatMap((one, i) => (one.done ? [] : [{ id: `promise-${i + 1}`, when: 'new', what: one.what.replace(/[.!]$/, ''), why: `You promised ${company} this.`, link: null, ...(one.by && { by: one.by }) }])),
      ...asked.map((ask, i) => ({ id: `asked-${i + 1}`, when: 'new', what: ask, why: `${company} asked for it with the offer.`, link: null })), ...papersLeftOut(kit.offer).map((name) => ({ id: name, when: 'new', what: `${name} of your offer`, why: `The offer points to it, and I have not seen it. If you do not have it, ask ${whoHires(company)} for it, and keep it with your contract.`, link: null })), ...(now ? rules.papers.filter(({ when: at }) => at !== 'new') : []),
      // Who has a job to leave reads about the permit beside the day to resign.
      ...(visa && !now && !begun ? [{ id: 'permit', when: 'new', what: `Your permit to work in ${visa}`, why: `You told me that you need one for a new job. Ask ${company} who applies for it and when, and do not start before you have it.`, link: null }] : []),
      ...(!visa && !now && !begun && there === 'germany' && country === there && permitAtHome(profile.location) ? [{ id: 'permit', when: 'new', what: 'Tell the immigration office about the new job', why: `${BLUE_CARD} With another permit for work, ask it before you start.`, link: { name: 'AufenthG, section 18g', url: 'https://www.gesetze-im-internet.de/aufenthg_2004/__18g.html' } }] : []), ...startingRules(there, country, { company, now, years: null })],
    careful: now ? [...(visa && there !== country ? [{ what: `You told me that you need a visa to work in ${visa}. Ask ${company} on which day you will have it, and resign after that.`, link: null }] : []), ...rules.careful] : [], checked: rules.checked,
    interviews: listSessions(root).filter((session) => session.kind === 'real' && session.job?.n === String(Number(n)) && session.debrief).length,
  };
}

const monthOf = ({ year, month }) => year * 12 + month;
const EMPTY_MONTHS = 2; // a move that takes a few weeks is no gap
/**
 * The jobs on the CV this company got, as a background check reads them: each with its dates, and what in them somebody may ask about. Nothing here is called wrong, because only their papers can say. Null when there is no job to check.
 * @returns {{ sent: boolean, papers: string, jobs: { company: string, role: string, dates: string, ask: string[] }[], left_out: string[] } | null} `left_out`: jobs on their own CV that this company did not see
 */
export function datesToCheck(n, company, root = getCallbackRoot()) {
  const cv = approvedCv(root);
  const kept = loadKit(n, root)?.cv?.json;
  const sent = kept ? readJson(path.join(root, kept)) : null;
  const page = sent?.experience?.length ? sent : cv;
  const real = (list) => (list ?? []).filter((job) => !isBreak(job) && !sameCompany(job.company, company));
  const own = real(cv?.experience);
  const jobs = real(page?.experience).map((job) => ({ ...job, period: parsePeriod(job.dates), ask: [] }));
  if (!jobs.length) return null;
  // A break or a degree in those years says already what they did.
  const others = [...(page.experience ?? []).filter(isBreak).map(({ dates }) => dates), ...(page.education ?? []).map(({ year }) => String(year ?? ''))].map(parsePeriod).filter(Boolean);
  for (const job of jobs) {
    const now = own.find((one) => sameCompany(one.company, job.company) && one.role === job.role);
    if (now && now.dates !== job.dates) job.ask.push(`Your own CV now says ${now.dates}. Find out which of the two is on the paper.`);
    else if (!job.period) job.ask.push('I cannot read a first and a last month here. Look them up, in case their form asks.');
    else if ([job.period.start, job.period.end].some(({ year, month }) => month === null && year !== Infinity)) job.ask.push('One of these dates is only a year. Look up the month and the day, in case their form asks.');
  }
  const dated = jobs.filter(({ period }) => period?.start.month && (period.end.month || period.end.year === Infinity)).sort((a, b) => monthOf(a.period.start) - monthOf(b.period.start));
  dated.forEach((job, i) => {
    const before = dated.slice(0, i).sort((a, b) => monthOf(b.period.end) - monthOf(a.period.end))[0];
    if (!before) return;
    const empty = monthOf(job.period.start) - monthOf(before.period.end) - 1;
    if (empty < -1) job.ask.push(`It begins before ${before.company} ends. If you did both at once, say so on their form.`);
    else if (empty >= EMPTY_MONTHS && !others.some(({ start, end }) => start.year <= job.period.start.year && end.year >= before.period.end.year)) job.ask.push(`${empty} months lie between ${before.company} and this job. Have one true sentence ready about them.`);
  });
  const country = ruleCountry(wherePerson(root).country);
  return {
    sent: page === sent, papers: leavingRules(country, { company, now: null, years: null }).papers.find(({ id }) => id === 'check').why,
    jobs: jobs.map(({ company: at, role, dates, ask }) => ({ company: at, role, dates, ask })),
    left_out: page === sent ? own.filter((one) => !jobs.some((job) => sameCompany(job.company, one.company))).map(({ company: at, dates }) => `${at}, ${dates}`) : [],
  };
}

/** They resigned for a job, and that one was taken back or came to nothing. What is left of it is leaving the old job: its last day and its papers. Null when they can stay there, or when none of this is so. `agreed`: they told me the last day themselves. */
export function leavesAnyway({ n, company, status }, root = getCallbackRoot(), today = localToday()) {
  if (!/^(rejected|discarded)$/i.test(status)) return null;
  const { keeps, settle } = seeKit(n, root) ?? {};
  if (keeps || !settle?.resigned_on) return null;
  const s = settling(n, company, root, today);
  return s.now && s.last_day ? { ...s, off: true, stage: 'notice', agreed: Boolean(settle.last_day), start_on: null, gap: null, probation_ends: null, plan: null, letters: [], papers: s.papers.filter(({ when }) => when !== 'new') } : null;
}

/** The job they signed for, the newest when there are two. The search rests from then on, until they say they are looking again. */
export const signedFor = (applications, root = getCallbackRoot()) => applications.find((a) => /^hired$/i.test(a.status) && !a.signed_with && !seeKit(a.n, root)?.settle?.looking) ?? null;

/** Of what a new company asks for, the papers that are the person's own, whoever asks: a degree, payslips, a passport, a tax number. */
const THEIR_OWN = /^(?:check|ids|work|payroll|exit)$/;
/** Bring the work under way in line with that: it rests, or it goes on. `row`: the tracker row they have just changed. Returns whether the search rests now. Null: they have signed, and I could not stop what is running. */
export async function followSigning(root = getCallbackRoot(), { row = null, ...how } = {}) {
  const applications = loadApplications(root);
  // Signing anew ends a search they had started again before.
  const fresh = applications.find((a) => String(a.row) === String(row) && /^hired$/i.test(a.status));
  if (fresh && loadKit(fresh.n, root)?.settle?.looking) saveSettle(fresh.n, { looking: false }, root);
  // What they told me when they signed for another one before this, about the job they leave and about their own papers, holds here too.
  const kit = fresh && seeKit(fresh.n, root);
  if (fresh && !kit?.keeps && !kit?.settle?.resigned_on && !kit?.settle?.done) {
    const here = settling(fresh.n, fresh.company, root);
    const settled = (a) => { const { resigned_on: resigned, done } = seeKit(a.n, root)?.settle ?? {}; return resigned || done?.length; };
    const before = applications.find((a) => a.n && a.n !== fresh.n && !a.keeps && settled(a) && settling(a.n, a.company, root).now?.company === here.now?.company);
    if (before) {
      const { resigned_on, last_day, done = [] } = seeKit(before.n, root).settle;
      // One whose last day is over was for another time: they stayed, or came back, and have to resign anew.
      if (here.now && settling(before.n, before.company, root).last_day >= localToday()) saveSettle(fresh.n, { resigned_on, last_day }, root);
      const same = settling(before.n, before.company, root).papers.filter(({ id, when, what }) => (when !== 'new' || THEIR_OWN.test(id)) && here.papers.some((one) => one.id === id && one.what === what)).map(({ id }) => id);
      for (const id of done.filter((id) => same.includes(id))) saveSettle(fresh.n, { done: { id, on: true } }, root);
    }
  }
  if (signedFor(applications, root)) return await restWork(root, how) || null;
  wakeWork(root, how);
  return false;
}

/** The interviews one company booked with them and that have been. One they moved to another day is the same round. */
const metOnce = (n, root) => new Set((seeKit(n, root)?.replies ?? []).filter(({ kept, interview }) => kept && interview?.on <= localToday()).map(({ interview }) => interview.round)).size;

/** Their calls that nobody had planned, one for each day. A call on the day of a booked interview, or of one they told me about, is that one. */
const rangOnce = (n, told, root) => {
  const kept = (seeKit(n, root)?.replies ?? []).filter((reply) => reply.kept && !reply.scam && !reply.elsewhere);
  const planned = [...kept.map(({ interview }) => interview?.on), ...told.map(({ date }) => date)];
  return new Set(kept.filter(({ call }) => call).map(({ at }) => localToday(new Date(at))).filter((day) => !planned.includes(day))).size;
};

/** What the search took, for the moment they sign: how many went out, and how many times they met. Null when a company met them and I know of no round, because then the count is wrong. */
export function itTook(applications, root = getCallbackRoot()) {
  const rounds = listSessions(root).filter((session) => session.kind === 'real' && session.debrief);
  const told = (n) => rounds.filter(({ job }) => String(Number(job?.n)) === n);
  const untold = (n) => Math.max(0, metOnce(n, root) - told(n).length) + rangOnce(n, told(n), root);
  const missing = applications.some((a) => !a.keeps && /^(interview|offer|hired)$/i.test(a.status) && !told(a.n).length && !untold(a.n));
  return missing ? null : { applications: howFar(root).length, conversations: applications.reduce((sum, a) => sum + untold(a.n), rounds.length) };
}

/** @param {{ resigned_on?: string | null, last_day?: string | null, start_on?: string | null, looking?: boolean, done?: { id: string, on: boolean } }} change */
export function saveSettle(n, change, root = getCallbackRoot()) {
  return saveKit(n, (kit) => {
    const settle = { ...kit.settle };
    for (const key of ['resigned_on', 'last_day', 'start_on', 'checked_on', 'check_asked_on']) {
      if (change[key] === undefined) continue;
      if (change[key] !== null && !isDay(change[key])) throw new Error('Give the day as a date.');
      settle[key] = change[key];
    }
    if (change.resigned_on === null) settle.last_day = null;
    if (change.looking !== undefined) settle.looking = change.looking;
    if (change.done) settle.done = [...new Set([...(settle.done ?? []).filter((id) => id !== change.done.id), ...(change.done.on ? [String(change.done.id).slice(0, 40)] : [])])];
    return { settle };
  }, root);
}

const text = (description) => ({ type: 'string', description });
const PARTS = ['Before the first day', 'Days 1 to 30', 'Days 31 to 60', 'Days 61 to 90'];
const FIRST_DAYS_SCHEMA = shape({
  proof: text('What would make them glad they hired this person by day 90, in one sentence'),
  parts: { type: 'array', minItems: 4, maxItems: 4, items: shape({
    when: { enum: PARTS }, goal: text('What is true at the end of it, in one sentence'),
    steps: { type: 'array', minItems: 2, maxItems: 4, items: shape({ do: text('One thing with an end, starting with a verb'), from: { type: ['integer', 'null'], description: 'The number of the note it comes from. Null when it comes from none' } }) },
  }) },
  ask: { type: 'array', minItems: 2, maxItems: 4, items: text('A question for their manager in the first week') },
});

const dayOf = (day) => fullDay(day).replace(/ \d{4}$/, '');
/** The clauses of an offer that say what the work will be. Pay, holiday and what holds after they leave are no help on the first day. */
const ON_THE_WORK = /\b(?:role|duties|responsib\w*|teams?|reports?|manager|on[- ]?call|hours|place|travel|title|(?:your|the) work)\b/i;
const AFTERWARDS = /\b(?:after|leav\w*|owns?|pay\w*)\b/i;
/** What the company showed them, one numbered note each: their interviews first, then the offer they signed and the study of the job. */
function notesOnThem(kit, sessions) {
  const heard = sessions.flatMap(({ round, date, debrief }) => {
    const from = `Your ${round !== 'full' && ROUNDS[round] ? `${ROUNDS[round].name.toLowerCase().replace(/^your /, '')} interview`.replace(/(call|interview) interview$/, '$1') : 'interview'} on ${dayOf(date)}`;
    return [
      ...(debrief.they_care_about ?? []).map(({ what, quote }) => ({ from, note: what, quote })),
      ...(debrief.about_them ?? []).map(({ sign, quote }) => ({ from, note: sign, quote })),
      ...(debrief.questions ?? []).filter(({ missing }) => missing).map(({ question, missing }) => ({ from, note: `They asked: ${question} Missing from the answer: ${missing}`, quote: null })),
    ];
  });
  const { needs = [], gaps = [], role } = kit.evaluation ?? {};
  return [
    ...heard,
    ...(kit.offer?.promised ?? []).filter(({ state }) => state !== 'in the offer').map(({ promise }) => ({ from: 'What they promised you', note: `${promise}. The offer does not repeat it`, quote: null })),
    ...(kit.offer?.clauses ?? []).filter(({ about }) => ON_THE_WORK.test(about) && !AFTERWARDS.test(about)).map(({ about, says, quote }) => ({ from: 'Your offer', note: `${about}: ${says}`, quote })),
    ...(kit.offer?.package?.probation ? [{ from: 'Your offer', note: `Probation: ${kit.offer.package.probation.says}`, quote: kit.offer.package.probation.quote }] : []),
    ...needs.filter(({ importance }) => importance === 'must').map(({ need, quote, match }) => ({ from: 'The job post', note: `${need}${match === 'strong' ? '' : ' (their CV does not fully show this)'}`, quote })),
    ...gaps.map(({ gap }) => ({ from: 'A gap I found', note: gap, quote: null })),
    ...(role?.team ? [{ from: 'The team', note: role.team, quote: null }] : []),
  ].slice(0, 40);
}

export async function planFirstDays(n, { root = getCallbackRoot(), ask = askClaude } = {}) {
  const kit = loadKit(n, root) ?? {};
  const notes = notesOnThem(kit, listSessions(root).filter((session) => session.kind === 'real' && session.job?.n === String(Number(n)) && session.debrief));
  if (!notes.length) throw new Error('I have nothing on this job yet. Tell me about your interviews, and I will plan from those.');
  const about = knownOf(root);
  const facts = theirWords(about);
  const prompt = `${kit.title} at ${whoHires(kit.company)}.\n\n<notes>\n${notes.map(({ from, note, quote }, i) => `${i + 1}. [${from}] ${note}${quote ? ` "${quote}"` : ''}`).join('\n')}\n</notes>`;
  const made = await ask({
    task: 'interview', schema: FIRST_DAYS_SCHEMA, prompt, system: `${readFileSync(PROMPT, 'utf8')}\n\n<engineer>\n${about}\n</engineer>`,
    check(plan) {
      const steps = plan.parts.flatMap((part) => part.steps);
      const words = [plan.proof, ...plan.parts.map((part) => part.goal), ...steps.map((step) => step.do), ...plan.ask].join('\n');
      return problems(
        plan.parts.some((part, i) => part.when !== PARTS[i]) && `give the four parts once each, in this order: ${PARTS.join(', ')}.`,
        steps.some(({ from }) => from !== null && !(from >= 1 && from <= notes.length)) && `use only the note numbers 1 to ${notes.length}.`,
        steps.filter(({ from }) => from !== null).length < steps.length / 2 && 'most steps should come from a note, because a step that fits any job helps nobody.',
        inventedNumber({ 'the plan': words }, `${facts}\n${prompt}\n${PARTS.join(' ')} 30 60 90 1 2 3 4 5`), leakedPay(words, privatePay(root)), bannedPhrase(words, ['quick win', 'hit the ground running', 'low-hanging']),
      );
    },
  });
  const plan = JSON.parse(plainPauses(JSON.stringify(made)));
  const told = notes.some(({ from }) => from.startsWith('Your ') && from !== 'Your offer');
  return { ...plan, at: new Date().toISOString(), from_interviews: told, parts: plan.parts.map((part) => ({ ...part, steps: part.steps.map(({ do: what, from }) => ({ do: what, from: from ? notes[from - 1] : null })) })) };
}
