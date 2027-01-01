/**
 * What a person has in their hand when they paste or drop something: a link, a job post, a job alert, what a company wrote, an offer, their notes of a call, or work of their own.
 * Fixed rules decide it on this computer, so nobody waits and no model reads it. It only says which box of the app is for it: nothing here keeps, sends or starts anything.
 */
import { boardOfPosting } from '../engine/confirm-at-employer.mjs';
import { normalizeCandidate, parseFileInput } from '../engine/paste-reply.mjs';
import { checkCompanyMatch, classifyReply, parseFromHeader } from '../engine/reply-matcher.mjs';
import { getCallbackRoot } from '../engine/path-resolver.mjs';
import { HIRING_MAIL, namedIn, siteIn, unnamed } from '../web/src/lib/applications.mjs';
import { holdsOffer } from '../web/src/lib/money.mjs';
import { readPasted } from '../web/src/lib/pasted.mjs';
import { looksLikeAlert } from './alert.mjs';
import { siteNames } from './boards.mjs';
import { sameCompany } from './companies.mjs';
import { mailWords } from './email.mjs';
import { jobId } from './job-reads.mjs';
import { seeKit } from './kits.mjs';
import { refusedJobSite, refusesSoftware } from '../engine/lib/refused.mjs';
import { fromWhereTheyWork, onlyAWord, whoWrote } from './reply.mjs';
import { isFreeMail } from './signs.mjs';
import { HIRING_SYSTEMS, isJobBoard, loadKnown, ownPage } from './trust.mjs';

const hostOf = (url) => new URL(url).hostname.replace(/^www\./, '');
const on = (hosts) => (url) => hosts.test(hostOf(url));
const isMeeting = on(/(?:^|\.)(?:zoom\.us|meet\.google\.com|teams\.(?:microsoft|live)\.com|webex\.com|whereby\.com|calendly\.com|cal\.com|calendar\.app\.google|goodtime\.io)$/);
const isTheirWork = on(/(?:^|\.)(?:github\.com|gist\.github\.com|github\.io|gitlab\.com|bitbucket\.org|huggingface\.co|kaggle\.com|arxiv\.org|medium\.com|substack\.com|behance\.net|dribbble\.com|figma\.com|youtube\.com|youtu\.be|npmjs\.com|pypi\.org)$/);
const NAMES_A_JOB = /job|career|vacanc|position|opening|hiring|recruit|stelle|karriere|emploi|empleo|vaga/i;
const isJob = (url) => Boolean(refusedJobSite(url) || isJobBoard(url) || boardOfPosting(url) || HIRING_SYSTEMS.test(hostOf(url)) || NAMES_A_JOB.test(url));

const HEAD = /^[*_]*(?:from|to|subject|sent|von|an|betreff|gesendet|de|à|objet|para|asunto|assunto)[*_]*\s?:/im;
// `^` holds on every line, so nothing before a word may run over the end of one: an email of empty lines would hold the app for a minute.
const GREETS = /^[^\S\n]*(?:hi|hello|hey|dear|greetings|good (?:morning|afternoon|evening)|namaste|hallo|guten tag|sehr geehrte\w*|liebe[r]?|bonjour|hola|estimad[oa]|olá|prezad[oa])\b[^\n]{0,60}$/im;
/** A short message has its greeting and its words on one line. */
const BEGINS = /^\s*(?:hi|hello|hey|dear|namaste|hallo|bonjour|hola|olá)\b/i;
const SIGNS = /^[^\S\n]*(?:(?:best|kind|warm|many)(?: regards| wishes| thanks)?|regards|thanks(?: (?:and|&) regards)?|thank you|sincerely|cheers|yours\b.*|viele grüße|mit freundlichen grüßen|cordialement|saludos|atenciosamente)[^\S\n]*(?:[,.!][^\S\n]*)?$/im;
/** Headings and turns of phrase of a post. A message has one of them at most. */
const OF_A_POST = [
  /responsibilit|what you(?:['’]ll| will) (?:do|own|build|work)|your (?:role|mission|tasks)|(?:deine|ihre) aufgaben|vos missions/i, /requirements|qualifications|what (?:we(?:['’]re| are) looking for|you(?:['’]ll)? (?:bring|need))|must[- ]haves?|(?:dein|ihr) profil|votre profil|requisitos/i,
  /about (?:the (?:role|job|team|company|position)|us)\b|job description|über uns|qui sommes[- ]nous/i, /nice to have|good to have|preferred (?:skills|qualifications)|bonus points/i,
  /years? of (?:\S+ ){0,3}experience|jahre \S*erfahrung/i, /we (?:are|['’]re) (?:looking for|hiring|seeking)|wir suchen|nous recherchons|buscamos/i, /what we offer|benefits|perks|wir bieten|equal opportunity|apply (?:now|here|by)/i,
];
const OF_AN_OFFER = /offer letter|letter of (?:offer|appointment|intent)|appointment letter|pleased to (?:offer|extend|confirm)|(?:our|your|this|job|formal) offer\b|offer of employment|employment (?:contract|agreement)|cost to company|annexure|date of joining|joining (?:date|bonus)|arbeitsvertrag|promesse d['’]embauche/i;
const OF_A_CALL = [/\b(?:called|call(?: with| from)?|phone|rang|spoke|talked)\b/i, /\b(?:(?:she|he|they|hr|recruiter) (?:said|says|asked|told|wants?|will)|told me|asked (?:me|about|for))\b/i, /\bnext (?:round|step|call|week)\b|\brounds?\b/i, /\b(?:budget|notice|ctc|salary|pay|lpa|lakhs?|fixed)\b/i];
/** Only somebody who was there tells it so. */
const RETOLD = /\b(?:she|he|they|hr|recruiter) (?:said|says|asked|told)\b|\b(?:told|asked) me\b/i;
const OF_WORK = /\b(?:I|we) (?:\w+ly )?(?:built|wrote|made|led|shipped|designed|reduced|cut|created|launched|finished|published|fixed|taught|trained|moved|automated|won|improved|developed|migrated)\b/i;
const OF_A_CV = [/^[^\w\n]*(?:work |professional )?experience[^\w\n]*$/im, /^[^\w\n]*education[^\w\n]*$/im, /^[^\w\n]*(?:technical |key )?skills[^\w\n]*$/im, /^[^\w\n]*(?:projects|certifications|summary|profile)[^\w\n]*$/im];
const count = (signs, text) => signs.filter((sign) => sign.test(text)).length;
/** Longer than this is no note that somebody took with a phone at their ear. */
const LONGEST_NOTES = 1500;

const inPlay = ({ stage }) => /^(?:applied|interview|offer)$/.test(stage);
/** Nobody writes "Oakline Health" in a note. The first word of a name counts where a name stands: at the start, after "with" or "from", or with a capital letter inside a sentence. */
function byFirstWord(text, applications) {
  const found = applications.filter(({ company }) => {
    const [first] = company.split(/[\s,.]+/);
    if (!/^[\p{L}\p{N}]{4,}$/u.test(first)) return false;
    return new RegExp(`(?:^[^\\w\\n]*|\\b(?:with|from|at|by)\\s+)${first}\\b`, 'imu').test(text) || new RegExp(`[\\p{Ll},]\\s+${first[0].toUpperCase()}${first.slice(1)}\\b`, 'u').test(text);
  });
  const now = found.filter(inPlay);
  return now.length ? now : found;
}

const tight = (words) => words.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** Many companies look for a "Data Engineer", so a title without the name of the company is no match. */
const byTitleAlone = (text) => ({ company, title }) => tight(text).includes(tight(title)) && !tight(text).includes(tight(company.split(/[\s,.]+/)[0]));

/** What a message is about, to say after the name of who wrote it. */
export function about(letter, { stage } = {}) {
  const { type } = classifyReply(letter);
  if (type === 'Offer') return '. It reads like an offer.';
  if (type === 'Interview') return stage === 'interview' ? ' about your interview.' : ' about an interview.';
  if (type === 'Rejected') return '. It reads like a no.';
  if (type === 'Auto-confirmation') return '. They say that your application arrived.';
  if (type !== 'Need Action') return '.';
  return /assessment|\btest\b|challenge|take[- ]home|assignment/i.test(`${letter.subject} ${letter.body_snippet}`) ? ' about a test.' : '. They ask you for something.';
}

const ROLES = /\b(?:careers?|jobs?|hiring|recruit(?:ing|ment|ers?)|talent|acquisition|hr|people|human resources|teams?|at|the|no-?reply|notifications?)\b/gi;
/** Whether the company of this application sent it: its name or its site stands in the sender, or that address wrote about this application before. That an email names a company proves nothing: a friend, an agency and their own letter do too. A hiring system writes for every company, so there the sender or the subject has to name this one. A private address can carry any name, so it counts only when it wrote before. */
export function isFrom({ from, subject }, { n, company }, { root, known }) {
  const { name, email } = parseFromHeader(from);
  const [site, called] = [email && `https://${email.split('@')[1]}`, siteIn(email)];
  if (site && isJobBoard(site)) return false;
  const wrote = Boolean(email) && Boolean(seeKit(n, root)?.replies?.some((reply) => !reply.scam && !reply.elsewhere && parseFromHeader(reply.from).email === email));
  if (wrote || isFreeMail(email)) return wrote;
  if (HIRING_MAIL.test(called)) return checkCompanyMatch(`${name}\n${subject}`, company) && !onlyAWord(company, `${name}\n${subject}`);
  return sameCompany(name.replace(ROLES, ' ').trim(), company)
    || Boolean(site) && (siteNames(company).some((own) => own.split('.')[0] === called.replace(/[^a-z\d]/g, '')) || ownPage(site, company, known).own);
}

/** The site a host is part of: kite.co.uk for mail.kite.co.uk. */
const siteOf = (host) => host.slice(host.lastIndexOf(`${siteIn(`x@${host}`)}.`));
/** Whether it is surely the company, and not only somebody with its name, for what changes an application before they have seen it: an address they took for the company's before, its own site, the site of the post, or the hiring system this application went through. */
export function isSurely(letter, { n, company, url }, { root, known }) {
  const { email } = parseFromHeader(letter.from);
  if (!email || !isFrom(letter, { n, company }, { root, known })) return false;
  if (seeKit(n, root)?.replies?.some((reply) => reply.kept && !reply.posed && !reply.scam && !reply.elsewhere && parseFromHeader(reply.from).email === email)) return true;
  const [host, called] = [email.split('@')[1], siteIn(email)];
  const posts = [url, url && boardOfPosting(url)].filter((one) => one && !isJobBoard(one)).map(hostOf);
  // Greenhouse writes from greenhouse-mail.io and Workday from myworkday.com, so the names differ a little and the ending does not.
  if (HIRING_MAIL.test(called)) return posts.some((post) => siteOf(post).startsWith(called.replace(/-?mail$/, '')) && siteOf(post).endsWith(siteOf(host).slice(called.length)));
  return ownPage(`https://${host}`, company, known).own || posts.some((post) => siteOf(post) === siteOf(host));
}

export const speaksOf = (company) => `This speaks of ${company}, but it does not come from them as far as I can tell.`;

const box = (to, label, text) => ({ to, label, text });
/** More than two of one company, and they choose on the list. */
const forEach = (entries, one, rest) => (entries.length > 2 ? [rest] : entries.map((entry) => ({ ...one(entry), n: entry.n, company: entry.company })));

/**
 * @param {{ text: string, html?: string, email?: boolean }} given `html`: the same words as the page or the email had them, with their links. `email`: it came as the file of one
 * @param {{ applications: { n: string, company: string, title: string, stage: string, status: string, url: string, offer?: object | null }[], jobs: { id: string, ids: string[], company: string, title: string }[], root?: string }} mine
 * @returns {{ says: string, places: { to: string, label: string, text: string, n?: string, company?: string, job?: string }[] }} One place when I am sure and two when I am not.
 */
export function whatIsIt({ text: raw, html = '', email = false }, { applications, jobs, root = getCallbackRoot() }) {
  const text = raw.replace(/\r\n?|[\u2028\u2029]/g, '\n').trim();
  const { url: link, text: under } = readPasted(text);
  const add = (label = 'Add this job') => box('add', label, text);
  const anyone = (label = 'Choose the company') => box('message', label, text);
  const call = (label = 'Put it in your notes of a call') => box('call', label, text);
  const work = (label = 'Put it with your work') => box('work', label, text);

  const id = link && jobId(link);
  const job = link && jobs.find(({ ids }) => ids.includes(id));
  const sent = link && (applications.find((entry) => entry.job_id === job?.id && job) ?? applications.find((entry) => entry.url && jobId(entry.url) === id));
  const known = sent || job;
  const matches = whoWrote(text, applications);
  // The words around one link are a message when they greet, or name a company of theirs. A job that somebody passes on is still the job.
  const greeted = BEGINS.test(text) || GREETS.test(text) || SIGNS.test(text);
  const url = !under && /\s/.test(text) && (sent ? greeted && matches.includes(sent.n) : !job && !isJob(link) && (greeted || (matches.length > 0 && !isTheirWork(link)))) ? '' : link;

  if (url && !under) {
    if (known) return { says: unnamed(`You have this job already: ${known.title} at ${known.company}.`), places: [sent ? { ...box('application', 'See your application', ''), n: sent.n } : { ...box('job', 'See the job', ''), job: job.id }] };
    if (isMeeting(url)) return { says: 'This is a link to a call or to a calendar. Paste the whole message it came in, and I can keep the day too.', places: [anyone()] };
    if (isTheirWork(url)) return { says: `This is a page on ${hostOf(url)}. Is it work of yours, or a job?`, places: [work(), add()] };
    return isJob(url) ? { says: `This is a link to a job on ${refusesSoftware(url) || hostOf(url)}.`, places: [add()] } : { says: `This is a link to ${hostOf(url)}. Is it a job?`, places: [add('It is a job'), work('It is work of mine')] };
  }

  const mail = mailWords({ html, text });
  if (looksLikeAlert(mail)) {
    const site = mail.links.map(refusesSoftware).find(Boolean);
    // The box it goes to gets words alone, and an alert without the addresses of its jobs is only a list of names.
    const whole = mail.text.replace(/\[link (\d+)\] /g, (_, at) => `${mail.links[at - 1]} `);
    return { says: `This is a job alert${site ? ` from ${site}` : ''}.`, places: [box('add', 'Look for its jobs', URL.canParse(whole.split('\n')[0].trim()) ? `Job alert\n${whole}` : whole)] };
  }

  const letter = normalizeCandidate(parseFileInput(text));
  const invite = text.includes('BEGIN:VCALENDAR');
  const headed = email || HEAD.test(text.slice(0, 600));
  const greets = headed || invite || greeted;
  const post = count(OF_A_POST, text);
  const offer = OF_AN_OFFER.test(text) && holdsOffer(text) && post < 3;
  if (url || (post > 2 && !greets)) return { says: 'This is a job post.', places: [add()] };

  const matched = matches.map((n) => applications.find((entry) => entry.n === n)).filter((entry) => entry && !byTitleAlone(text)(entry));
  const theirs = matched.length ? matched : byFirstWord(text, applications);
  // A sentence about work can name any company, so only one company at a time is a match.
  const one = new Set(theirs.map(({ company }) => company)).size === 1 ? theirs : [];
  const who = one[0] && unnamed(one[0].company);
  const to = (entry) => (one.length > 1 ? `Put it with ${entry.title}` : 'Put it with your application');
  const theirBox = forEach(one, (entry) => (offer && entry.stage === 'offer' && !entry.offer ? box('offer', one.length > 1 ? to(entry) : 'Put it with your offer', text) : box('message', to(entry), text)), anyone('Choose which one'));
  const several = one.length > 1 ? ` You have ${one.length} applications there.` : '';

  if (offer) return who ? { says: `This is an offer from ${who}.${several}`, places: theirBox } : { says: 'This is an offer. I do not know which company it is from.', places: [anyone()] };
  if (count(OF_A_CV, text) > 2) return { says: 'This is a CV. I can look for what is new in it.', places: [work()] };

  if (!greets && text.length < LONGEST_NOTES && (RETOLD.test(text) || count(OF_A_CALL, text) > 1)) return { says: who ? `These are notes of a call with ${who}.` : 'These are notes of a call.', places: one.length ? forEach(one, (entry) => box('call', one.length > 1 ? `It was about ${entry.title}` : call().label, text), call()) : [call()] };

  if (greets || /^(?:Rejected|Auto-confirmation|Offer|Interview)$/.test(classifyReply(letter).type)) {
    const what = invite ? 'an invite' : headed ? 'an email' : 'a message';
    if (who && letter.from && !invite && !one.some((entry) => isFrom(letter, entry, { root, known: loadKnown(root) }))) return { says: `${speaksOf(who)}${several}`, places: theirBox };
    if (who) return { says: `This is ${what} from ${who}${invite ? '.' : about(letter, one[0])}${several}`, places: theirBox };
    const now = fromWhereTheyWork(text, root);
    if (now) return { says: `This is ${what} from ${now.company}, where you work now.`, places: [anyone('Put it with your applications')] };
    if (post > 2) return { says: `This is ${what} with a job in it.`, places: [add(), anyone('Find out what they want')] };
    const from = theirs.length ? '' : namedIn(text).company;
    return { says: from ? `This is ${what} from ${from}. You have no application there with me.` : `This is ${what}. I cannot tell which company it is from.`, places: [anyone('Find out what it means')] };
  }

  if (OF_WORK.test(text) && !matched.length) return { says: 'This is about work of yours.', places: [work()] };
  if (who) return { says: `This is about ${who}. Did they write it, or did they say it on the phone?`, places: [{ ...box('message', 'They wrote it', text), ...(one.length === 1 && { n: one[0].n, company: one[0].company }) }, { ...box('call', 'They said it', text), ...(one.length === 1 && { n: one[0].n }) }] };
  if (post > 1) return { says: 'This could be a job post.', places: [add(), anyone('A company wrote it')] };
  return { says: 'I do not know what this is. Did a company write it, or is it a job?', places: [anyone('A company wrote it'), add('It is a job')] };
}
