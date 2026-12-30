// Boards write closure notices with curly quotes and accents, so the text is normalized once and every
// pattern below is spelled the same way: ASCII quotes, no diacritics, single spaces.
// keepLineBreaks turns whitespace that held a line break into "\n" (a paragraph break into two).
function normalizeForMatch(text = '', { keepLineBreaks = false } = {}) {
  if (typeof text !== 'string') return '';
  return text
    .replace(/[‘’ʼ′´`]/g, "'")
    .replace(/[“”″]/g, '"')
    .normalize('NFD')
    // NFD also splits the voicing marks off Japanese kana, so the Japanese patterns are spelled with the unvoiced kana.
    .replace(/[̀-゙゚ͯ]/g, '')
    // A paragraph break stays visible, because a notice under one stands on its own line.
    .replace(/\s+/g, (run) => (keepLineBreaks ? (run.replace(/[^\n]/g, '').length > 1 ? '\n\n' : (run.includes('\n') ? '\n' : ' ')) : ' '));
}

// After a French closure word in the present tense, a date ("le 15 janvier", "demain") or a condition ("dès que", "si")
// announces a deadline, not a closure.
const FRENCH_DEADLINE_WORDS = 'le|au|a|des|en|dans|avant|jusqu|lorsqu|lorsque|quand|apres|si|demain|apres-demain|ce soir|d\'ici|fin|debut|mi'
  + '|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche'
  + '|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre';
const FRENCH_NOT_DEADLINE = String.raw`(?!\s*[,:;]?\s*(?:\d|(?:${FRENCH_DEADLINE_WORDS})\b|une fois))`;

const JA_CURRENT_YEAR = new Date().getFullYear();
// A notice about an earlier year is history. "2027年の募集は終了しました" about this year's cycle is a closure.
const JA_PAST_YEARS = (() => {
  const years = [];
  for (let year = 1900; year < JA_CURRENT_YEAR; year++) years.push(String(year));
  return years.join('|');
})();
// Not a question (しましたか？) and not a condition (しましたら). A bare か stays a closure: normalizeForMatch() turns が into か.
const JA_CLOSURE_BODY = '(?:この|本)?(?:求人|募集|ホシション)は?(?:既に|すてに)?(?:掲載を|募集を)?(?:終了|受付終了)(?:しました|いたしました|となりました)(?!ら|か[?？]|[?？])';

// The noun by which an English closure sentence names the job. Every closure pattern shares it.
const CLOSURE_NOUN = String.raw`(?:job|position|role|opportunity|posting|listing|opening|vacancy|advert(?:isement)?|requisition|req)`;
const CLOSURE_SUBJECT = String.raw`\b(?:this|the|that)\s+${CLOSURE_NOUN}(?:\s+(?:posting|listing|advert(?:isement)?|opening|vacancy))?(?:\s+you(?:'re| are)?\s+(?:looking|searching)\s+for)?`;
// Without "this" or "the" ("Posting no longer available.") a notice counts only at the start of a line:
// in a sentence the noun belongs to something else ("The former posting has expired").
const CLOSURE_BARE_NOUN = String.raw`(?:posting|listing|advert(?:isement)?|vacancy)`;
// "removed from Indeed" speaks of a channel, not of the job. CLOSED_ON_DATE_RE reads a closure with a date.
const CLOSURE_CHANNEL_GUARD = String.raw`(?!\s+(?:from|on|via|through)\b)`;
// "no longer available in your region", "offered remotely": about where the work is, so the job is open.
const CLOSURE_SCOPE_GUARD = String.raw`(?!\s+in\s+(?!this\s+(?:role|job|position)\b))(?!\s+(?:on|via|through|near|remotely|on[- ]?site|hybrid|in[- ]?office|in[- ]person)\b)(?!\s+at\s+(?!this\s+time\b))`;
// "closed to external candidates", "not available for agencies": about who may apply, so the job is open.
// "to new applicants" stays a closure.
const CLOSURE_GROUP_GUARD = String.raw`(?!\s+to\b(?!\s+(?:new\s+|all\s+|further\s+)?(?:applicants?|applications?|candidates?|submissions?|anyone|everyone|the\s+public)\b(?!\s+(?:outside|in|from|who|based|residing|living|located|within|except|other|without|that|with|currently|not)\b)))(?!\s+for\b(?!\s+(?:new\s+|all\s+|further\s+)?(?:applicants?|applications?|candidates?|submissions?|anyone|everyone|the\s+public)\b(?!\s+(?:outside|in|from|who|based|residing|living|located|within|except|other|without|that|with|currently|not)\b)))`;
// The end of every "no longer ..." closure. "accepting applications via LinkedIn Easy Apply" is about how to apply, so the job is open.
const CLOSURE_TAIL = String.raw`(?:(?:available|active|open)${CLOSURE_SCOPE_GUARD}${CLOSURE_GROUP_GUARD}|offered(?!\s+in\s+(?!this\s+(?:role|job|position)\b))(?!\s+(?:remotely|on[- ]?site|hybrid|full[- ]?time|part[- ]?time|at\s+this|on|via|through|by)\b)|(?:posted|listed|advertised)(?!\s+(?:on|via|through|by)\b)|vacant|hiring|exists?|(?:accepting|taking)\s+(?:new\s+)?(?:(?:job\s+)?applications?|applicants?|candidates?|submissions?)\b(?!\s+(?:(?:via|through|by|using|outside)\b(?!\s+(?:any|all|every|each)\b)|from\b(?!\s+(?:new\s+|all\s+|further\s+)?(?:candidates?|applicants?|anyone|everyone|the\s+public)\b)))|being\s+(?:accepted|considered|advertised)(?!\s+(?:on|via|through|by)\b))`;
// "filled with an internal candidate" is a closure, "filled with opportunities for candidates to learn" is not:
// the person must be the head of the phrase.
const FILLED_WORD = String.raw`(?!(?:for|of|to|in|on|with|at|from|by|who|which|that|about)\b)(?![^\s]*[.!?;:\u2026])\S+\s+`;
const FILLED_WITH_GUARD = String.raw`(?!\s+with\b(?!\s+(?:(?:a|an|the|another|one|our|their|his|her|this)\s+)?(?:${FILLED_WORD}){0,4}(?:candidates?|applicants?|hires?)\b))`;
// "Has" alone closes only with a word that takes no object: "this position has removed all travel" is an open job.
const HAS_ENDED = String.raw`(?:has|have)\s+(?:now\s+)?(?:closed${CLOSURE_CHANNEL_GUARD}${CLOSURE_GROUP_GUARD}|expired(?!\s+(?:from|via|through)\b)|filled(?=\s*(?:[.!]|$)))`;
const CLOSURE_PREDICATE = String.raw`(?:${HAS_ENDED}|(?:is|was|(?:has|have)\s+(?:now\s+)?been)\s+(?:now\s+)?(?:(?:closed|filled${FILLED_WITH_GUARD}|removed|withdrawn)${CLOSURE_CHANNEL_GUARD}${CLOSURE_GROUP_GUARD}|expired(?!\s+(?:from|via|through)\b)|(?:unavailable|not\s+available(?:\s+any\s?more)?(?!\s+any\s?more))${CLOSURE_SCOPE_GUARD}${CLOSURE_GROUP_GUARD}|no longer\s+${CLOSURE_TAIL})|no longer\s+${CLOSURE_TAIL})`;
// \b(?!-) keeps "closed-loop" and "closed-source" out.
const CLOSURE_SENTENCE = new RegExp(`(?<!\\b(?:until|till|til|once|if|when|whenever|unless|before|after|whether)\\s+(?:\\w+\\s+){0,4})${CLOSURE_SUBJECT}\\s+${CLOSURE_PREDICATE}\\b(?!-)`, 'i');
// Reads the text with its line breaks, so `^` is the start of a line.
// "Job not found" and "Job expired" count only as a line of their own: in a sentence they speak of a queue or an alert.
// The last two are all that UKG and HiBob show in place of a job that is gone.
const NOTICE_START = String.raw`^[^a-z\n]{0,12}(?:(?:(?:we're|we are) )?(?:sorry|oops|error|status)[^a-z\n]{0,12})?`;
const CLOSURE_LINE_NOTICE = new RegExp(`^[ \\t]*${CLOSURE_BARE_NOUN}\\s+${CLOSURE_PREDICATE}\\b(?!-)|(?:${NOTICE_START}|^[^\\n]{1,60}[ \\t][|–—-][ \\t]+)job(?:\\s+listing)?\\s+not\\s+found[ \\t]*(?:$|[.,:!|(–—-]|or\\b)|^[ \\t]*(?:this opportunity is currently not available|no job openings match this url)[ \\t]*(?:$|[.!])`, 'im');
// A line that ends a sentence, with or without a closing quote or bracket.
const LINE_ENDS_SENTENCE = /[.!?:;]["'”’)\]]*$/;
// A line cannot end a sentence with one of these: "If the" above "posting has expired" is a condition, not a notice.
const CONTINUING_WORDS = new Set([
  'a', 'an', 'the', 'this', 'that', 'these', 'those', 'its', 'their', 'our', 'your', 'his', 'her', 'my',
  'in', 'on', 'at', 'by', 'for', 'to', 'of', 'with', 'from', 'about', 'into', 'over', 'under', 'within',
  'without', 'via', 'through', 'near', 'per', 'as',
  'if', 'when', 'whenever', 'while', 'unless', 'since', 'because', 'after', 'before', 'until', 'till',
  'whether', 'once', 'and', 'or', 'but', 'nor', 'so', 'yet',
  'previous', 'former', 'same', 'following', 'above', 'below', 'original', 'current', 'last', 'next', 'new',
]);
// A heading is short, and does not continue into the line below it.
const HEADING_MAX_WORDS = 6;
// A longer job title is no sentence either: most of its words have a capital.
const TITLE_CAPITALISED_SHARE = 0.6;

/**
 * Whether a line reads as a title and not as a sentence.
 *
 * @param {string} line
 * @returns {boolean}
 */
function looksLikeTitle(line) {
  const words = line.split(/\s+/).filter((w) => /\p{L}/u.test(w));
  if (words.length === 0) return false;
  const capitalised = words.filter((w) => /^\P{L}*\p{Lu}/u.test(w)).length;
  return capitalised / words.length >= TITLE_CAPITALISED_SHARE;
}

/**
 * Whether the line at `index` continues the sentence above it.
 *
 * @param {string} text - With its line breaks.
 * @param {number} index - Offset of the first character of the line.
 * @returns {boolean}
 */
function continuesPreviousLine(text, index) {
  if (index === 0) return false;
  const prevLineEnd = text.lastIndexOf('\n', index - 1);
  if (prevLineEnd === -1) return false;
  const prevLineStart = text.lastIndexOf('\n', prevLineEnd - 1) + 1;
  const prev = text.slice(prevLineStart, prevLineEnd).trim();
  if (!prev) return false;
  if (LINE_ENDS_SENTENCE.test(prev)) return false;
  const words = prev.split(/\s+/);
  const lastWord = words[words.length - 1].toLowerCase().replace(/[^\p{L}\p{N}'-]/gu, '');
  // In capitals too: "IF THE" above "POSTING IS UNAVAILABLE" is a condition, not a heading.
  if (CONTINUING_WORDS.has(lastWord)) return true;
  if (looksLikeTitle(prev)) return false;
  if (words.length <= HEADING_MAX_WORDS) return false;
  return true;
}

/**
 * The first closure notice that stands on its own line.
 *
 * @param {string} text - With its line breaks.
 * @param {RegExp} [notice]
 * @returns {RegExpExecArray|null}
 */
function firstStandaloneLineNotice(text, notice = CLOSURE_LINE_NOTICE) {
  const re = new RegExp(notice.source, 'gim');
  let match;
  while ((match = re.exec(text)) !== null) {
    if (match.index === re.lastIndex) re.lastIndex += 1;
    if (!continuesPreviousLine(text, match.index)) return match;
  }
  return null;
}

// Statements that this job is closed. They win over an Apply control.
const HARD_EXPIRED_PATTERNS = [
  CLOSURE_SENTENCE,
  /(?<!\bthis\s+)job (?:is )?no longer available(?!\s+(?:in\b|on\b|via\b|through\b|near\b|remotely\b|on[- ]?site\b|hybrid\b|in[- ]office\b|in[- ]person\b|at\s+(?!this\s+time\b)|to\b(?!\s+(?:new\s+|all\s+|further\s+)?(?:applicants?|applications?|candidates?|anyone|everyone|the\s+public)\b)))/i,
  // "no longer open to relocation only" is about who may apply. "no longer open to applicants" is a closure, unless "outside Canada" narrows it.
  /\bjob\b[^.!?\n]{0,120}?\b(?:is|was) no longer open(?!\s+to\b(?!\s+(?:new\s+|all\s+|further\s+)?(?:applicants?|applications?|candidates?|submissions?|everyone|anyone|the\s+public)\b(?!\s+(?:outside|in|from|who|based|residing|living|located|within|except|other|without|that|with|currently|not)\b)))\b/i,
  // Phenom writes "the job you are trying to apply for has been filled" on a page that still has an Apply control.
  // A filled form, "filled out" and "filled through another channel" are not closures: an open job must not read as expired.
  /\b(?:job|jobs|position|role|posting|opening|vacancy|requisition|req|listing)\b[\s\S]{0,60}?(?<!\b(?:application|form)\s)has (?:now |already |since )?been filled\b(?!\s+out)(?!\s+(?:from|via|through)\b)(?!\s+on\s+(?!(?:\d|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|(?:mon|tues?|wednes|thurs?|fri|satur|sun)day\b)))/i,
  /this job has expired/i,
  /job posting has expired/i,
  // "no longer accepting applications via email" is about how to apply.
  /no longer accepting applications?\b(?!\s+(?:from\b(?!\s+(?:new\s+|all\s+|further\s+)?(?:candidates?|applicants?|anyone|everyone|the\s+public)\b)|via\b|through\b|by\b|using\b|outside\b))/i,
  // Closure words only: "This role no longer requires on-call" is an open job.
  /this (?:position|role|job) (?:is )?no longer (?:available(?!\s+(?:in\s+(?!this\s+(?:role|job|position)\b)(?:(?!(?:this\b|the\s+role\b|our\b|a\b))|\s*this\s+(?:country|region|state|city|area|market|location)\b)|near\b|remotely\b|on[- ]?site\b|hybrid\b|in[- ]office\b|in[- ]person\b|to\b(?!\s+(?:new\s+|all\s+|further\s+)?(?:applicants?|applications?|candidates?|anyone|everyone|the\s+public)\b))|\s+at\s+(?!this\s+time\b))|open(?!\s+to\b(?!\s+(?:new\s+|all\s+|further\s+)?(?:applicants?|applications?|candidates?|submissions?|everyone|anyone|the\s+public)\b(?!\s+(?:outside|in|from|who|based|residing|living|located|within|except|other|without|that|with|currently|not)\b)))|active|accepting\s+(?:new\s+)?(?:(?:job\s+)?applications?|applicants?|candidates?)\b(?!\s+(?:(?:via|through|by|using|outside)\b(?!\s+(?:any|all|every|each)\b)|from\b(?!\s+(?:new\s+|all\s+|further\s+)?(?:candidates?|applicants?|anyone|everyone|the\s+public)\b))\b)|taking\s+(?:new\s+)?(?:applications?|applicants?|candidates?|submissions?)\b(?!\s+(?:(?:via|through|by|using|outside)\b(?!\s+(?:any|all|every|each)\b)|from\b(?!\s+(?:new\s+|all\s+|further\s+)?(?:candidates?|applicants?|anyone|everyone|the\s+public)\b))\b)|being (?:accepted|considered|advertised)|exists?|offered(?![ \t]+in[ \t]+(?!the\b|this\b)[a-z])(?!\s+(?:remotely|on[- ]?site|hybrid|full|part|at this|in this)\b)|posted|listed|advertised(?!\s+(?:on|via|through|by)\b)|vacant|hiring)\b/i,
  // \b(?!-) keeps "This role is closed-loop control" out. NHS Jobs writes "This job is now closed" above the whole advert,
  // whose attachment "HOW TO APPLY.pdf" reads as an Apply control.
  // "Closed to external applicants" leaves the job open to others; "closed to new applicants" does not.
  /this (?:job|role|position)(?: listing)? is (?:now )?closed\b(?!-)(?!\s+to\b(?!\s+(?:new\s+|all\s+|further\s+)?(?:applicants?|applications?|candidates?|submissions?|everyone|anyone|the\s+public)\b(?!\s+(?:outside|in|from|who|based|residing|living|located|within|except|other|without|that|with|currently|not)\b)))/i,
  // apply-for-public-appointment.service.gov.uk keeps the whole page of a closed role, with links that read as Apply controls.
  // The heading counts only with the deadline clause after it: "you cannot apply for this appointment if you are a
  // serving civil servant" is about who may apply.
  /\byou (?:can't|cannot) apply for this appointment\W+the application deadline has passed\b/i,
  /\bthe appointment has been closed for applications\b/i,
  // Built In keeps the text and the Apply control of a removed job. "Sorry" keeps the "Job removed" badge of another job out.
  /\bsorry,? this job was removed\b/i,
  // Often the only text on the page of a closed job.
  /can't view this job because it's not available/i,
  /the page you are looking for doesn.t exist/i,
  // Eightfold shows only "The job you are looking for may have closed." The subject is part of the pattern, because "closed" alone is common.
  /\bthe job you(?:'re| are) (?:looking|searching) for (?:may |might |could )?(?:have |has )?closed\b/i,
  // With a "?" it is a question: Phenom puts "Applications closed? Do not see what you are looking for?" on every search page.
  /applications?\s+(?:for\s+(?:this|the)\s+(?:job|position|role|posting|listing|opening|vacancy)\s+)?(?:(?:have|are|is|were)\s+)?(?:now\s+)?closed(?!\s*\?)(?!\s+to\b(?!\s+(?:new\s+|all\s+|further\s+)?(?:applicants?|applications?|candidates?|submissions?|anyone|everyone|the\s+public)\b(?!\s+(?:outside|in|from|who|based|residing|living|located|within|except|other|without|that|with|currently|not)\b)))/i,
  // "Closed on <date>" is not here: CLOSED_ON_DATE_RE reads it with the line breaks, so "Our Series B round closed on May 15" is no closure.
  /(?<!\b(?:ist|sind|ob|falls|wenn|sollte|sobald)\s+)diese stelle (ist )?(nicht mehr|bereits) besetzt/i,
  // VDAB keeps the page of a closed job, with its "Solliciteer nu" button, under this banner.
  /deze vacature is niet meer gepubliceerd/i,
  // getManfred takes the Apply button away, but an FAQ button such as "Can I apply from anywhere?" reads as one.
  /\boferta cerrada el \d{1,2}\/\d{1,2}\/\d{4}/i,
  // French.
  /offre (expiree|n'est plus disponible)/i,
  /(cette )?offre n'est plus (disponible|en ligne|active)/i,
  /(offre|poste|annonce) (deja )?pourvu(e)?/i,
  /offre (cloturee|desactivee|terminee)/i,
  /ce poste n'est plus (disponible|a pourvoir|ouvert)/i,
  /recrutement (termine|cloture)/i,
  /candidatures (closes|cloturees)/i,
  // The same as sentences. A past tense is a closure, with or without a date. A present tense before a date or a condition
  // announces a deadline (FRENCH_NOT_DEADLINE). FRENCH_CONDITION_CLAUSE handles a condition in front.
  /\b(?:cette |l')(?:offre|annonce)(?: d'emploi)? a expire\b/i,
  new RegExp(String.raw`\b(?:cette |l')(?:offre|annonce)(?: d'emploi)? (?:est expiree|n'est plus (?:disponible|en ligne|active|accessible|visible))\b${FRENCH_NOT_DEADLINE}`, 'i'),
  /\b(?:ce |le |cette |l')(?:poste|offre|annonce) a (?:deja )?ete pourvue?\b/i,
  new RegExp(String.raw`\b(?:ce |le |cette |l')(?:poste|offre|annonce) est(?: deja)? pourvue?\b${FRENCH_NOT_DEADLINE}`, 'i'),
  /\b(?:cette |l')(?:offre|annonce) a ete (?:cloturee|fermee|desactivee|retiree)\b/i,
  new RegExp(String.raw`\b(?:cette |l')(?:offre|annonce) est (?:cloturee|fermee|desactivee|retiree)\b${FRENCH_NOT_DEADLINE}`, 'i'),
  /\bles candidatures ont ete (?:closes|cloturees|fermees)\b/i,
  new RegExp(String.raw`\bles candidatures sont (?:desormais |maintenant |deja )?(?:closes|cloturees|fermees)\b${FRENCH_NOT_DEADLINE}`, 'i'),
  /\ble recrutement a ete (?:termine|cloture|clos)\b/i,
  new RegExp(String.raw`\ble recrutement est (?:termine|cloture|clos)\b${FRENCH_NOT_DEADLINE}`, 'i'),
  // Polish. pracuj.pl keeps the "Aplikuj" button on an archived job. NFD does not fold ł, hence [łl].
  /og[łl]oszenie wygas[łl]o/i,
  /pracodawca zakonczy[łl] zbieranie zg[łl]oszen/i,
  /oferta (jest )?nieaktualna/i,
  /oferta archiwalna/i,
  /kandydaci nie sa juz akceptowani/i,
  // Norwegian. A closed job can keep its "Søk her" link. NFD does not fold ø, hence [øo].
  // Only the past tense: "Søknadsfristen utløper 20. november" is still to come.
  /s[øo]knadsfristen (?:er utl[øo]pt|har gatt ut)/i,
  /\b(?:stillingen|annonsen) er (?:ikke lenger (?:ledig|aktiv|tilgjengelig)|besatt|utl[øo]pt)\b/i,
  // Portuguese. ITJobs.pt answers a closed job with HTTP 200 and other open jobs below this line.
  /\bo anuncio que procura expirou\b/i,
  // The nouns that the patterns above leave out. "Removed from Indeed" speaks of a channel, so the job is open.
  /\bthis (?:posting|opening|vacancy|requisition|listing|advert(?:isement)?) (?:is|has been|was) (?:now )?(?:(?:closed|filled|removed)(?!\s+(?:from|on|via|through)\b)(?!\s+to\b(?!\s+(?:new\s+|all\s+|further\s+)?(?:applicants?|applications?|candidates?|anyone|everyone|the\s+public)\b))|expired(?!\s+(?:from|via|through)\b)|no longer (?:(?:available|active)(?!\s+(?:on|via|through|in|to)\b)|accepting applications?(?!\s+(?:from|via|through|by|using|outside)\b)))\b(?!-)/i,
  // Below, only statements about this job. "Vaga encerrada" or "Oferta cerrada" alone is also a filter or a badge on a list of open jobs.
  // German. "Ist diese Stelle bereits besetzt?" and "Falls diese Stelle besetzt ist" are no closures.
  /(?<!\b(?:ist|sind|ob|falls|wenn|sollte|sobald)\s+)\b(?:diese|die|dieses|das) (?:stellen)?(?:anzeige|ausschreibung|angebot|stelle|position|vakanz) (?:ist |wurde )?(?:leider |bereits |schon )*(?:nicht mehr (?:verfugbar|aktuell|online|aktiv|ausgeschrieben)|abgelaufen|besetzt|vergeben|geschlossen|deaktiviert)\b/i,
  /\bdie bewerbungsfrist (?:ist |war )?(?:bereits |leider )?abgelaufen\b/i,
  // Spanish. A verb must stand before "cubierta": "para la vacante cubierta el mes pasado" is no closure.
  /\b(?:esta|la) (?:oferta(?: de (?:empleo|trabajo))?|vacante|convocatoria|publicacion|posicion) (?:ya |ha sido )?(?:no esta (?:disponible|activa|vigente|abierta)|(?:ha )?(?:caducado|finalizado|expirado)|esta (?:cerrada|caducada|finalizada)|(?:fue|ha sido) cubierta|ha sido (?:cerrada|eliminada))\b/i,
  // Portuguese.
  /\b(?:esta|a) (?:vaga|oferta de emprego|oferta) (?:ja )?(?:nao esta mais (?:disponivel|ativa|aberta)|(?:foi|esta) (?:encerrada|preenchida|fechada|expirada)|expirou|encerrou)\b/i,
  // Italian.
  /\b(?:questa|questo|quest'|l'|la|il) ?(?:offerta(?: di lavoro)?|posizione|inserzione|annuncio|ricerca) (?:di lavoro )?(?:non e piu (?:disponibile|online|attiv[ao]|valid[ao]|visibile)|e (?:scadut[ao]|chius[ao]|stat[ao] (?:chius[ao]|rimoss[ao]))|risulta (?:scadut[ao]|chius[ao]))\b/i,
  // Dutch.
  /\bdeze vacature (?:is )?(?:niet meer (?:beschikbaar|online|actief|open)|vervuld|gesloten|verlopen|(?:reeds|al|inmiddels) (?:ingevuld|vervuld|gesloten))\b/i,
  // Swedish and Danish. "Om tjänsten är tillsatt" and "Når stillingen er besat" are no closures.
  /(?<!\b(?:om|nar|hvis|innan|for) )\b(?:(?:den har |denna )?(?:annonsen|tjansten|jobbannonsen|annons|tjanst) (?:ar (?:inte langre (?:aktiv|tillganglig|oppen|ledig)|(?:redan |nu )?(?:tillsatt|stangd|avslutad))|har (?:gatt ut|utgatt|stangts|tagits bort))|ansokningstiden har gatt ut)\b/i,
  /(?<!\b(?:nar|hvis|om) )\b(?:(?:stillingen|jobopslaget|opslaget|jobannoncen) er (?:ikke l(?:æ|ae)ngere (?:ledig|aktiv|aktivt|tilg(?:æ|ae)ngelig[t]?)|(?:nu |allerede )?(?:besat|udl[øo]bet|lukket))|ans[øo]gningsfristen er udl[øo]bet)\b/i,
  // Polish, beside the archive notices above. "Rekrutacja zakończona" without a verb is also a badge on the card of another job.
  /(?<!\b(?:jesli|gdy|jezeli|kiedy|czy) )\b(?:ta |ten )?(?:oferta(?: pracy)?|og[łl]oszenie|rekrutacja) (?:(?:jest|zosta[łl][ao]) (?:juz )?(?:nieaktualn[ae]|nieaktywn[ae]|zakonczon[ae]|zamkniet[ae])|(?:juz )?wygas[łl][ao])(?![\p{L}])/iu,
  // Turkish. A condition ends in "ise" or "-ırsa", so a full stop or the end has to follow.
  /(?<![\p{L}])(?:bu |is )?ilan(?:[ıi]n)?(?: basvuru)?(?: suresi)? (?:yayindan kaldirilmistir|yay[ıi]ndan kald[ıi]r[ıi]lm[ıi]st[ıi]r|dolmustur|sona ermistir|kapanm[ıi]st[ıi]r)(?=\s*(?:[.!]|$|\n))/iu,
  // Korean. NFD takes its letters apart, so the pattern is taken apart too. "마감되면" (when it closes) is no closure.
  new RegExp('(?:(?:이|본|해당) ?(?:채용 ?)?공고(?:는|가)? ?(?:이미 )?(?:마감|종료)(?:되었습니다|됐습니다)|(?:마감|종료)된 (?:채용 ?)?공고입니다)'.normalize('NFD'), 'u'),
  // Russian. "й" arrives as "и". \b knows only ASCII letters, hence the lookarounds.
  /(?<![\p{L}\p{N}])(?:данная|эта|указанная) вакансия (?:уже )?(?:закрыта|в архиве|больше не актуальна|неактуальна|снята с публикации|не актуальна)(?![\p{L}\p{N}])/iu,
  // Japanese, in unvoiced kana ("すでに" arrives as "すてに"). A notice about an earlier cycle (昨年の募集は…) is history.
  new RegExp(`(?<!昨年度?の|去年の|前年度?の|前回の|前期の|過去の|以前の|(?:${JA_PAST_YEARS})年度?の)${JA_CLOSURE_BODY}`, 'u'),
  // Chinese, simplified and traditional.
  /(?<!如果|若是|若|假如|倘若|一旦|如)(?:该|此|本)(?:职位|岗位|职缺|招聘信息)(?:已|已经)(?:下线|关闭|过期|结束|招满|停止招聘|失效)/u,
  /(?:該|此|本)(?:職位|職缺|職務|招聘信息)(?:已|已經)(?:下架|關閉|過期|結束|額滿|失效)/u,
];

const LISTING_PAGE_PATTERNS = [
  /\d\s+jobs?\s+found/i, // not \d+: a page that is one long number would be read again from each digit
  /search for jobs page is loaded/i,
];

// A weak sign: a filter or the card of another job has the same words, so an Apply control wins over it.
const SOFT_EXPIRED_NOTICE = new RegExp(`${NOTICE_START}(?:this\\s+)?job\\s+expired[ \\t]*(?:$|[.!|(–—-]|:?[ \\t]*(?:on\\b|\\d))`, 'im');

// The page of an anti-bot check is short and has no Apply control, but says nothing about the job: uncertain, never expired.
const BOT_CHALLENGE_PATTERNS = [
  /just a moment/i,
  /performing security verification/i,
  /checking your browser before/i,
  /verify you are (a |not a )?human/i,
  /enable javascript and cookies to continue/i,
  /attention required.*cloudflare/i,
  /\bray id\b/i,
  /\bcf-ray\b/i,
  /please complete the security check/i,
];

// Cloudflare gives its own pages these titles, whatever the site shows in the body. Checked only on an HTTP error:
// a check that the browser passes loads the real job under its own title.
const CLOUDFLARE_INTERSTITIAL_TITLES = [
  { re: /^just a moment\.{0,3}(?:…)?$/i, kind: 'challenge page' },
  { re: /^attention required!?\s*\|\s*cloudflare$/i, kind: 'block page' },
];

/**
 * @param {string} title - the rendered page title
 * @returns {string|null} the kind of Cloudflare page, or null
 */
export function cloudflareInterstitial(title) {
  const text = String(title ?? '').trim();
  return CLOUDFLARE_INTERSTITIAL_TITLES.find(({ re }) => re.test(text))?.kind ?? null;
}

const EXPIRED_URL_PATTERNS = [
  /[?&]error=true/i,
  /recruiting\.paylocity\.com\/recruiting\/jobs\/jobnotfound(?:\/|\?|#|$)/i,
];

const APPLY_PATTERNS = [
  /\bapply\b/i,
  /\bsolicitar\b/i,
  /\bbewerben\b/i,
  /\bpostuler\b/i,
  /submit application/i,
  /easy apply/i,
  /start application/i,
  /ich bewerbe mich/i,
  // Polish (pracuj.pl, justjoin.it, bulldogjob.pl).
  /\baplikuj\b/i,
  /panelu aplikowania/i,
  /wyslij (cv|aplikacj)/i,
  // Dutch (VDAB, Recruitee).
  /\bsollicit(?:eer|eren)\b/i,
  // Spanish (getManfred): "¡Apúntame!". Not "aplicar": closed jobs there have the FAQ button "¿Puedo aplicar si vivo fuera de España?".
  /\bapuntame\b/i,
  // Spanish (HiringRoom). Not the verb: each job links the help article "¿Cómo me postulo?".
  /\bpostularse\b/i,
  // Spanish (Computrabajo). Only at the start: "¿Cómo postularme?" is a help link.
  /^postularme\b/i,
  // Chinese (MokaHR, Feishu Jobs). The whole label only: "申请" also stands in prose, and longer labels with "投递" can show a status.
  /^申请职位$/,
  /^投递$/,
  // Vietnamese (CareerViet). NFD does not fold đ. A closed job keeps this button, so classifyLiveness() reads the deadline first.
  /\bnop [dđ]on ung tuyen\b/i,
  // Bulgarian (dev.bg, zaplata.bg, wherewework.bg). "й" can arrive as "и". \b knows only ASCII letters, hence the lookahead.
  /^кандидатства[ий](?:те)?(?![\p{L}\p{M}])/iu,
  // Bulgarian (jobtiger.bg, wherewework.bg). Only at the start: links to advice articles end with this noun.
  /^(?:външно )?кандидатстване(?![\p{L}\p{M}])/iu,
  // Norwegian (arbeidsplassen.no, Jobbnorge). "Søk" alone is the search button of every site, so only the longer labels count.
  /^(?:ga til|send) s[øo]knad(?:en)?(?![\p{L}\p{M}])/iu,
  /^s[øo]k (?:pa (?:denne |den )?(?:stillingen|jobben)|stillingen|her|na)(?![\p{L}\p{M}])/iu,
];

// CareerViet shows a passed deadline only as "Hết hạn nộp 30/11/2026", day first. The first one counts: a later one can belong to another job.
const DEADLINE_PATTERN = /\bhet han nop\s+(\d{1,2})\/(\d{1,2})\/(\d{4})\b/i;
const DEADLINE_TIME_ZONE = 'Asia/Ho_Chi_Minh';

// The day of the deadline is still open. An impossible date (31/02) says nothing: a false `expired` hides the job from every later scan.
function deadlinePassed(bodyText, now, bodyLines = bodyText) {
  const railFreeLines = cutAtRelatedRail(bodyLines).replace(/\n+/g, '\n');
  const railFreeText = railFreeLines.replace(/\n/g, ' ');
  const match = DEADLINE_PATTERN.exec(railFreeText);
  if (!match) return null;
  const [day, month, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const deadline = new Date(Date.UTC(year, month - 1, day));
  if (deadline.getUTCFullYear() !== year || deadline.getUTCMonth() !== month - 1 || deadline.getUTCDate() !== day) return null;
  // formatToParts, because the order of the fields in a formatted date differs between ICU versions.
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: DEADLINE_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const part = (type) => parts.find((p) => p.type === type).value;
  const today = `${part('year')}-${part('month')}-${part('day')}`;
  const isoDeadline = deadline.toISOString().slice(0, 10);
  return isoDeadline < today ? match[0] : null;
}

// A closing date with its label directly before it. "Deadline for relocation" and a date alone do not count.
const DEADLINE_LABEL = String.raw`(?:closing date|application deadline|applications? close(?:s|d)?(?: on)?|apply by|(?<!(?:project|thesis|submission|deliverable|milestone|relocation|completion|payment|tender|bid|proposal)\s)deadline|bewerbungsfrist|date limite(?: de candidature)?|fecha limite(?: de inscripcion)?)`;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_NAME = String.raw`(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)`;
const DATE_BODY = String.raw`(?:(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})[./](\d{1,2})[./](\d{4})|(\d{1,2})(?:st|nd|rd|th)?\s+(${MONTH_NAME})\.?,?\s+(\d{4})|(${MONTH_NAME})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4}))`;
const LABELLED_DEADLINE = new RegExp(String.raw`\b${DEADLINE_LABEL}\s*[:\-–]?\s*` + DATE_BODY + String.raw`(?!\d)`, 'gi');
// "(extended to 31 December 2026)": the new date replaces the old one. When it cannot be read, the page says nothing.
const EXT_LEAD = String.raw`^[ \t]*(?:\(|,|[-–—])?[ \t]*(?:(?:deadline|date)[ \t]+)?(?:(?:has[ \t]+)?(?:been[ \t]+)?(?:now[ \t]+)?|now[ \t]+)?(?:extended|postponed|pushed(?:[ \t]+back)?|prolong(?:ee?|ed)|verlangert|prorogad[oa]|ampliad[oa])\b`;
const EXTENDED_DEADLINE = new RegExp(EXT_LEAD + String.raw`[ \t]*(?:to|until|through|til|till|au|jusqu[' ]?au|bis|hasta|al)[ \t]+` + DATE_BODY + String.raw`(?!\d)`, 'i');
const EXTENDED_UNRESOLVED = new RegExp(EXT_LEAD, 'i');

function validDay(year, month, day) {
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? d : null;
}

// "06/10/2026" can be June 10 or 6 October. The later one counts, so the job closes only when both are past.
function latestDeadline(match) {
  if (match[1]) return validDay(Number(match[1]), Number(match[2]), Number(match[3]));
  if (match[4]) {
    const [a, b, year] = [Number(match[4]), Number(match[5]), Number(match[6])];
    const dayFirst = validDay(year, b, a);
    const monthFirst = validDay(year, a, b);
    return [dayFirst, monthFirst].filter(Boolean).sort((x, y) => y - x)[0] ?? null;
  }
  if (match[7]) return validDay(Number(match[9]), MONTHS.indexOf(match[8].slice(0, 3).toLowerCase()) + 1, Number(match[7]));
  return validDay(Number(match[12]), MONTHS.indexOf(match[10].slice(0, 3).toLowerCase()) + 1, Number(match[11]));
}

// The heading of a list of related jobs. It must stand on its own line: "Unlike similar jobs, this role closes on ..." is about this job.
const RELATED_JOBS_HEADING = /(?:^|\n)[ \t]*(?:#{1,6}[ \t]+)?(?:similar (?:jobs|roles|positions|openings|vacancies|listings)(?: (?:at|from|in|to)\b[^\n]{0,40})?|jobs similar to this(?: one)?|related (?:jobs|roles|positions|openings|vacancies|listings)|other (?:jobs|roles|positions|openings|vacancies|listings)(?: (?:at|from|in|you|like)\b[^\n]{0,40})?|you (?:might|may) also (?:like|be interested in)|more (?:jobs|roles|positions|openings|vacancies) (?:like this|(?:at|from|in)\b[^\n]{0,40})|jobs you (?:might|may) (?:also )?(?:like|be interested in)|open (?:jobs|roles|positions|vacancies) at\b[^\n]{0,40}|recommended(?: (?:jobs|roles|positions|openings|for you))?|recently viewed(?: jobs)?|people also viewed|explore (?:more|other) (?:jobs|roles|openings)|viec lam tuong tu|(?:ahnliche|andere|weitere) (?:jobs|stellen|stellenangebote|positionen)|emplois? similaires?|autres offres(?: d'emploi)?|ofertas (?:similares|relacionadas)|empleos (?:similares|relacionados)|(?:vacantes|puestos|posiciones) similares|otr(?:as ofertas|os empleos)|vagas semelhantes|offerte simili|vergelijkbare vacatures|похожие вакансии|関連(?:する)?求人|類似求人|似た求人|おすすめ(?:の)?求人)[ \t]*(?:\(\d+\))?(?:[ \t]*:[ \t]*[^\n]*)?[ \t]*(?:\n|$)/i;

// A date or a notice under that heading belongs to another job.
function cutAtRelatedRail(text) {
  const relatedAt = text.search(RELATED_JOBS_HEADING);
  return relatedAt === -1 ? text : text.slice(0, relatedAt);
}

// It must stand right before the label, with at most two words between.
const HISTORICAL_DEADLINE_PREFIX = /\b(?:last|previous|prior|past|earlier|former)\s+(?:year|cycle|round|intake|season|term|session|semester)(?:'s|s')?(?:\s+[a-z-]+){0,2}\s*[:,-]?\s*$/i;

function genericDeadlinePassed(bodyText, now, bodyLines = bodyText) {
  const scan = cutAtRelatedRail(bodyLines).replace(/\n+/g, '\n');
  const found = [];
  for (const match of scan.matchAll(LABELLED_DEADLINE)) {
    // "Last year's application deadline: ..." is about a past round.
    const lineStart = scan.lastIndexOf('\n', match.index) + 1;
    if (HISTORICAL_DEADLINE_PREFIX.test(scan.slice(lineStart, match.index))) continue;
    let date = latestDeadline(match);
    const rest = scan.slice(match.index + match[0].length, match.index + match[0].length + 80);
    const ext = EXTENDED_DEADLINE.exec(rest);
    if (ext) {
      date = latestDeadline(ext);
    } else if (EXTENDED_UNRESOLVED.test(rest)) {
      return null;
    }
    if (!date) return null;
    found.push({ date, text: match[0] });
  }
  if (!found.length) return null;
  const distinct = new Set(found.map((f) => f.date.toISOString().slice(0, 10)));
  if (distinct.size !== 1) return null;
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return found[0].date.getTime() < today.getTime() ? found[0].text : null;
}

const MIN_CONTENT_CHARS = 300;

// Most job addresses hold an id: a number (Greenhouse, Workday, Microsoft) or a UUID (Lever, Ashby).
// When the final address lost it, the browser is on another page.
const JOB_ID_TOKEN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{5,}/gi;
// Its source, for browser-extract.mjs.
export const JOB_ID_PATTERN = JOB_ID_TOKEN.source;

function jobIdToken(url = '') {
  const matches = url.match(JOB_ID_TOKEN);
  return matches ? matches[matches.length - 1].toLowerCase() : null;
}

const UUID_ONLY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NUMERIC_ID_ONLY = /^\d{5,}$/;

// A board that changes its ids redirects /careers/{uuid} to /careers/{number}/{slug}. It is the same job when host and path are the same,
// and the id changed kind (UUID to number or back) in the same place. Another job of the board keeps the kind of id.
function reissuedPostingId(requestedUrl, finalUrl, jobId = jobIdToken(requestedUrl)) {
  if (!jobId || !finalUrl) return false;
  let from;
  let to;
  try {
    from = new URL(requestedUrl);
    to = new URL(finalUrl);
  } catch {
    return false;
  }
  // Only the path or a hash route names a sign-in page: ?returnUrl=/login does not.
  const hashRoute = /^#!?\//.test(to.hash) ? to.hash.replace(/^#!?/, '').split('?')[0] : '';
  if (firstMatch(SIGN_IN_URL_PATTERNS, to.pathname) || firstMatch(SIGN_IN_URL_PATTERNS, hashRoute)) return false;
  if (from.hostname.toLowerCase() !== to.hostname.toLowerCase()) return false;
  // Paths are case-sensitive. Only the id is compared without case.
  const fromSegments = from.pathname.split('/');
  const toSegments = to.pathname.split('/');
  const at = fromSegments.findIndex((segment) => segment.toLowerCase() === jobId);
  if (at < 1 || at >= toSegments.length) return false;
  if (fromSegments.slice(0, at).join('/') !== toSegments.slice(0, at).join('/')) return false;
  const reissued = toSegments[at].toLowerCase();
  return (UUID_ONLY.test(jobId) && NUMERIC_ID_ONLY.test(reissued))
    || (NUMERIC_ID_ONLY.test(jobId) && UUID_ONLY.test(reissued));
}

function firstMatch(patterns, text = '') {
  return patterns.find((pattern) => pattern.test(text));
}

// An open job can say how it will end: "accepted until the position has been filled". So a match does not count when one of
// these words opens its clause: up to ten words back, with no punctuation and no line break between. A banner stands
// on its own line, under page text that can end in "Sign in if you already have a profile".
// Not in the list, because they are also prepositions: "for", "til" and "etter" (see ETTER_BEFORE_MATCH).
const CONDITION_MARKER =
  /(?:\b(?:until|till|once|when|whenever|after|before|unless|if|whether|as soon as|nar|etter at|inntil|hvis|dersom|sa snart|wenn|sobald|nachdem|falls|bevor|cuando|hasta que|una vez|en caso de que|en caso de|en caso|quando|fino a quando|una volta|depois|wanneer|zodra|nadat|voordat)|(?<![\p{L}\p{N}])(?:før|когда|пока|если|после))/iu;
const TIME_OR_CONDITION_CLAUSE = new RegExp(
  String.raw`${CONDITION_MARKER.source} (?:[^\s.,;:!?…|•·]+ ){0,9}[^\s.,;:!?…|•·]+$`, 'iu',
);
// Apart from the list above, because "si" is also an Italian pronoun ("si è chiusa"): each counts only for a closure in its own language.
const SPANISH_CONDITION_CLAUSE = new RegExp(
  String.raw`\b(?:si|en caso de que|en caso de|en caso) (?:[^\s.,;:!?…|•·]+ ){0,9}[^\s.,;:!?…|•·]+$`, 'iu',
);
const SPANISH_MATCH_START = /^(?:(?:esta|la) )?(?:oferta|vacante|convocatoria|publicacion|posicion)\b/i;
const FRENCH_CONDITION_CLAUSE = new RegExp(
  String.raw`\b(?:si|s'il|lorsque|lorsqu'\s*\p{L}+|quand|des que|une fois que|apres que|avant que|jusqu'a ce que|au cas ou|dans le cas ou|des lors que) (?:[^\s.,;:!?…|•·]+ ){0,9}[^\s.,;:!?…|•·]+$`, 'iu',
);
const FRENCH_MATCH_START = /^(?:(?:cette|ce|le|les) |l')?(?:offre|poste|annonce|candidatures|recrutement)\b/i;
// Not about this job today: a guess about later ("If you do not hear from us, please assume that the position has been filled")
// and an earlier seat ("the previous role has been filled"). "Consider that" can also mean "note that", so it needs its "if".
const GUESS_OR_EARLIER_SEAT = [
  /\b(?:assume|presume|davon aus, dass)(?: [^\s.,;:!?…|•·]+){1,14}$/i,
  /\b(?:if|should|si|en caso|sans)\b[^.!?;\n]*(?:\bconsider that|\b(?:asum|consider|entiend)\w+ que|(?:\bnot|n't) hear)\b[^.!?;\n]*$/i,
  // "Thank you to all previous applicants as this position has been filled" is a notice: "this" and "the" start it.
  /\b(?:previous|former)(?: (?!(?:this|that|the|our)\b)[^\s.,;:!?…|•·]+){1,9}$/i,
];
const DIRECT_CONDITION = new RegExp(String.raw`${CONDITION_MARKER.source} (?:the |this )?$`, 'iu');

// "etter" opens the clause only right before the deadline noun. "Sorter etter søknadsfrist Stillingen er besatt" is a sort
// control beside a real banner.
const ETTER_BEFORE_MATCH = /(?<![\p{L}\p{N}])etter $/iu;
const DEADLINE_NOUN_START = /^s[øo]knadsfrist/iu;

// The one line break a closure can hold: between "closed on" and its date.
const CLOSED_ON_BREAK = /\bclosed on\n\s*(?:\d|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))/i;

// A condition in front of a sentence end or a line break is not part of the notice.
const CLAUSE_SENTENCE_BREAK = /[.!?;\u2026](?=\s|$)|\n/gu;
// Unless the line holds only the French opener ("Si" / "le poste est pourvu, ...").
const FRENCH_OPENER_AT_LINE_END = new RegExp(
  String.raw`^[ \t]*(?:si|s'il|lorsque|lorsqu'|quand|des que|une fois que|apres que|avant que|jusqu'a ce que|au cas ou|dans le cas ou|des lors que)[ \t]*$`, 'iu',
);

function clauseTail(before) {
  let start = 0;
  // Each break tests only its own line, so a long text stays fast.
  let lineStart = 0;
  for (const boundary of before.matchAll(CLAUSE_SENTENCE_BREAK)) {
    if (boundary[0] === '\n' && FRENCH_OPENER_AT_LINE_END.test(before.slice(lineStart, boundary.index))) continue;
    start = boundary.index + boundary[0].length;
    lineStart = start;
  }
  return before.slice(start);
}

function opensTimeOrConditionClause(lines, match) {
  const end = match.index + match[0].length;
  // Only the break before a date is closed up. Any other break in a match stays a boundary: the filled pattern can start
  // at "job" in "Sign in if you want this job" and end in the banner on the next line.
  const before = lines.slice(0, match.index);
  const raw = lines.slice(match.index, end);
  const within = CLOSED_ON_BREAK.test(raw) ? raw.replace(/\n/g, ' ') : raw;
  const clauseText = before + within;
  if (TIME_OR_CONDITION_CLAUSE.test(clauseText) || firstMatch(GUESS_OR_EARLIER_SEAT, clauseText)) return true;
  // A paragraph break can stand inside a French condition ("Si le poste" / blank line / "est pourvu"), so its breaks are closed up.
  // Only in its own sentence: "Contactez-nous si besoin" above "Cette offre a expire" is no condition.
  if (FRENCH_MATCH_START.test(match[0])
    && FRENCH_CONDITION_CLAUSE.test((clauseTail(before) + within).replace(/\n+/g, ' '))) return true;
  if (SPANISH_MATCH_START.test(match[0]) && SPANISH_CONDITION_CLAUSE.test(clauseText)) return true;
  // "Once the" / "position has been filled": a condition that wraps right before the notice.
  if (/^(?:job|position|role|posting|opening|vacancy|requisition|req|listing) has been filled$/iu.test(match[0])) {
    const prefix = before.replace(/\n/g, ' ');
    if (DIRECT_CONDITION.test(prefix)) return true;
  }
  return DEADLINE_NOUN_START.test(match[0]) && ETTER_BEFORE_MATCH.test(lines.slice(0, match.index));
}

// Extracted text can break the line between "closed on" and its date. One break, no more, so the date stays in the clause.
const CLOSED_ON_DATE_PART = String.raw`(?:\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\s+\d{1,2}|\d{4}-\d{1,2}-\d{1,2}\b)`;
const CLOSED_ON_DATE_RE = new RegExp(
  String.raw`(?:^[ \t]*(?:[^\n]{0,30}\bposted\b[ \t]+(?:(?:\d[\w./,-]*|${MONTH_NAME}\.?,?|ago|days?|weeks?|hours?|today|yesterday|on)[ \t]+){1,6})?|\b(?:job|jobs|position|role|posting|opening|vacancy|requisition|req|listing|advert(?:isement)?|applications?)\b[^.!?\n]{0,40}?\b)(?<!\b(?:will|to|may|might|could|should|would)\s+(?:be|remain|stay)(?:\s+(?:\w+ly|kept|held))?\s+)closed on[ \t]*(?:\n[ \t]*)?${CLOSED_ON_DATE_PART}(?![^\n]{0,20}\bfor\s+(?:the\s+)?(?:holidays?|maintenance|renovations?|christmas|new\s+year))`,
  'img',
);

// The patterns read the joined text, so a banner over two lines matches. Only the clause test sees the breaks.
function firstStatedMatch(patterns, lines = '') {
  const text = lines.replace(/\n/g, ' ');
  const hard = patterns.find((pattern) => {
    for (const match of text.matchAll(new RegExp(pattern, `${pattern.flags}g`))) {
      if (!opensTimeOrConditionClause(lines, match)) return true;
    }
    return false;
  });
  if (hard) return hard;
  // With the line breaks: a heading above the text is not the subject of "closed on".
  for (const match of lines.matchAll(CLOSED_ON_DATE_RE)) {
    if (!opensTimeOrConditionClause(lines, match)) return CLOSED_ON_DATE_RE;
  }
  return undefined;
}

// Labels that mean Apply on one site only. Elsewhere "Submit Resume" can be a talent pool.
const HOST_APPLY_PATTERNS = new Map([
  // Only at the start of the label. "Résumé" arrives as "Resume".
  ['jobs.apple.com', [/^submit resume\b/i]],
]);

function hostApplyPatterns(url) {
  try {
    return HOST_APPLY_PATTERNS.get(new URL(url).hostname) ?? [];
  } catch {
    return [];
  }
}

function hasApplyControl(controls = [], url = '') {
  const patterns = [...APPLY_PATTERNS, ...hostApplyPatterns(url)];
  return controls.some((control) => patterns.some((pattern) => pattern.test(control)));
}

// A saved title can end in a location ("Engineer (Berlin)") that the page does not repeat. "Director - Engineering" keeps its department.
const LOCATION_SUFFIX = /^(?:remote|hybrid|on[- ]?site|work from home|anywhere|[^,]+,\s*[A-Za-z]{2,}\b)/i;
function roleWithoutLocationTag(normalizedTitle) {
  const bracket = normalizedTitle.search(/\s*[([]/);
  const head = bracket === -1 ? normalizedTitle : normalizedTitle.slice(0, bracket);
  const dash = /\s[-\u2013\u2014|]\s/.exec(head);
  if (dash && LOCATION_SUFFIX.test(head.slice(dash.index + dash[0].length).trim())) {
    return head.slice(0, dash.index).trim();
  }
  return head.trim();
}

function squashWords(text) {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

// True when the page names the role: the whole title, or 60% of its words, because a search result can shorten it.
function pageNamesTitle(bodyText, title) {
  const wanted = squashWords(normalizeForMatch(title));
  if (!wanted) return true;
  const haystack = ` ${squashWords(bodyText)} `;
  if (haystack.includes(` ${wanted} `)) return true;
  const role = squashWords(roleWithoutLocationTag(normalizeForMatch(title))) || wanted;
  if (role !== wanted && haystack.includes(` ${role} `)) return true;
  const words = [...new Set(role.split(' '))];
  const found = words.filter((w) => haystack.includes(` ${w} `)).length;
  return found / words.length >= 0.6;
}

const JOB_NOUN = '(?:job|position|role|posting|opening|vacancy|requisition|req|listing)';
const JOB_NAME = String.raw`((?:(?!(?:this|that|you|your|our|its|the)\b)[^\s.!?;:,]+[ \t]+){0,7}?(?!(?:this|that|you|your|our|its|the)\b)[^\s.!?;:,]+)`;
const NAMED_FILLED = new RegExp(String.raw`\b(?:the|our|an?)[ \t]+(?:${JOB_NOUN}[ \t]+(?:of|for)[ \t]+(?:(?:an?|the)[ \t]+)?${JOB_NAME}|${JOB_NAME}[ \t]+${JOB_NOUN})(?:[ \t]+(?:at|in|with)\b[^\n.!?;]{0,50}?)?[ \t]+has (?:now |already |since )?been filled\b`, 'gi');
// "The advertised position" names no job.
const SAYS_WHICH = /^(?:above|advertised|applicable|available|corresponding|current|desired|following|full|job|listed|mentioned|open|original|part|permanent|posted|previous|referenced|relevant|requested|respective|said|searched|selected|specific|temporary|time|vacant|work)$/;
// Nor does "the previously advertised position", unless the post is for a seat after it.
const ADVERTISED_BEFORE = /\b(?:previously|recently) (?=(?:advertised|announced|listed|mentioned|posted|published)\b)/g;
const NEXT_SEAT = /^[^\n]{0,20}\bthis (?:job |one |position |post |role )?is (?:an?|another|for)\b/i;

/**
 * The text without each "has been filled" that names another job: on the page of a baker, news about the data analyst says nothing.
 * Without a title, the name must also stand elsewhere on the page, unless the notice is about all there is.
 */
function withoutOtherJobs(text, title) {
  const about = ` ${squashWords(title ? normalizeForMatch(title) : text.trim().length < MIN_CONTENT_CHARS ? text : text.replace(NAMED_FILLED, ' '))} `;
  return text.replace(NAMED_FILLED, (notice, after, before, at) => {
    const named = squashWords(after ?? before);
    const name = (/^an?\s/i.test(notice) || NEXT_SEAT.test(text.slice(at + notice.length)) ? named : named.replace(ADVERTISED_BEFORE, '')).split(' ').filter((word) => !SAYS_WHICH.test(word)).join(' ');
    return !name || about.includes(` ${name} `) ? notice : ' ';
  });
}

// A sign-in page refuses the request and says nothing about the job. The text must ask for it: a "Sign in" link in a menu does not count.
const SIGN_IN_URL_PATTERNS = [
  /\/(?:log|sign)[-_]?in(?:[/?#.]|$)/i,
  /\/(?:sso|oauth2?|authorize|accounts?\/login|session\/new)(?:[/?#.]|$)/i,
];
const SIGN_IN_BODY_PATTERNS = [
  /\b(?:sign|log) in to (?:continue|view|apply|access|your)\b/i,
  /\bplease (?:sign|log) in\b/i,
  /\byou (?:must|need to) (?:be )?(?:signed|logged) in\b|\byou (?:must|need to) (?:sign|log) in\b/i,
  /\bforgot (?:your )?password\b/i,
];

export function classifyLiveness({ status = 0, requestedUrl = '', finalUrl = '', bodyText: rawBodyText = '', applyControls: rawApplyControls = null, expectedTitle = '', now = new Date() } = {}) {
  const bodyLines = normalizeForMatch(rawBodyText, { keepLineBreaks: true });
  const bodyText = bodyLines.replace(/\n+/g, ' ');
  // null: the caller never read the controls (a fetch of text only). [] is a page that offers none, and only that lets a closing date close a job.
  const controlsKnown = rawApplyControls !== null && rawApplyControls !== undefined;
  const applyControls = (Array.isArray(rawApplyControls) ? rawApplyControls : []).map((control) => normalizeForMatch(control));

  if (status === 404 || status === 410) {
    return { result: 'expired', code: 'http_gone', reason: `HTTP ${status}` };
  }

  // Before the checks on length and lists, which would read the short page of an anti-bot check as a dead job.
  const botChallenge = firstMatch(BOT_CHALLENGE_PATTERNS, bodyText);
  if (botChallenge) {
    return { result: 'uncertain', code: 'bot_challenge', reason: `anti-bot challenge: ${botChallenge.source}` };
  }
  // A refusal or a limit on requests (429) says nothing about the job.
  if (status === 403 || status === 429 || status === 503) {
    return { result: 'uncertain', code: 'access_blocked', reason: `HTTP ${status} (access blocked, likely anti-bot)` };
  }
  // 401 and 451 refuse the request: a sign-in, or a legal reason by region.
  if (status === 401 || status === 451) {
    const why = status === 401 ? 'sign-in required' : 'unavailable for legal reasons, usually by region';
    return { result: 'uncertain', code: 'access_blocked', reason: `HTTP ${status} (${why})` };
  }
  // Any other 5xx is an error of the site.
  if (status >= 500) {
    return { result: 'uncertain', code: 'server_error', reason: `HTTP ${status} (transient server error)` };
  }

  const expiredUrl = firstMatch(EXPIRED_URL_PATTERNS, finalUrl);
  if (expiredUrl) {
    return { result: 'expired', code: 'expired_url', reason: `redirect to ${finalUrl}` };
  }

  const jobId = jobIdToken(requestedUrl);
  const lostJobId = Boolean(jobId && finalUrl && !finalUrl.toLowerCase().includes(jobId));
  const reissued = lostJobId && reissuedPostingId(requestedUrl, finalUrl, jobId);
  // A sign-in address wins over the closure patterns, because that page is not about this job. Sign-in text alone does not.
  const signInUrl = firstMatch(SIGN_IN_URL_PATTERNS, finalUrl);
  const signInCopy = firstMatch(SIGN_IN_BODY_PATTERNS, bodyText);
  // Without the text about related jobs: a notice there is about another job.
  const structuralText = withoutOtherJobs(cutAtRelatedRail(bodyLines), expectedTitle);
  if (lostJobId && !reissued && (signInUrl
    || (signInCopy
      && !firstStatedMatch(HARD_EXPIRED_PATTERNS, structuralText.replace(/\n+/g, '\n'))
      && !firstStandaloneLineNotice(structuralText)))) {
    return {
      result: 'uncertain',
      code: 'sign_in_required',
      reason: `redirected to ${finalUrl} — a sign-in page, not evidence the posting closed`,
    };
  }

  // A notice on its own line needs the paragraph breaks; a sentence pattern reads each as one space.
  const sentenceText = structuralText.replace(/\n+/g, '\n');
  const bareNotice = firstStandaloneLineNotice(structuralText);
  if (bareNotice) {
    return { result: 'expired', code: 'expired_body', reason: `pattern matched: ${bareNotice[0].trim()}` };
  }
  const expiredBody = firstStatedMatch(HARD_EXPIRED_PATTERNS, sentenceText);
  if (expiredBody) {
    return { result: 'expired', code: 'expired_body', reason: `pattern matched: ${expiredBody.source}` };
  }

  // A list of jobs has Apply buttons of other jobs, so without the id they prove nothing.
  // Uncertain, because a board that moves its pages redirects open jobs too.
  if (lostJobId && !reissued) {
    // A page that never names the role is the careers home of a dead job. A moved job keeps its title.
    if (expectedTitle && bodyText.trim().length >= MIN_CONTENT_CHARS && !pageNamesTitle(bodyText, expectedTitle)) {
      return {
        result: 'expired',
        code: 'redirected_to_landing',
        reason: `redirected to ${finalUrl} — job id "${jobId}" missing from final URL and the page does not name "${expectedTitle}"`,
      };
    }
    return {
      result: 'uncertain',
      code: 'redirected_off_posting',
      reason: `redirected to ${finalUrl} — job id "${jobId}" missing from final URL`,
    };
  }
  // A sign-in page can show "Apply with LinkedIn". Only after such a redirect: an open job can hold sign-in text too.
  if (reissued && firstMatch(SIGN_IN_BODY_PATTERNS, bodyText)) {
    return {
      result: 'uncertain',
      code: 'sign_in_required',
      reason: `redirected to ${finalUrl} — a sign-in page, not evidence the posting closed`,
    };
  }

  // CareerViet keeps its Apply button after the deadline, so this comes before the check for one.
  const vietnamDeadline = deadlinePassed(bodyText, now, bodyLines);
  if (vietnamDeadline) {
    return { result: 'expired', code: 'deadline_passed', reason: `application deadline passed: ${vietnamDeadline}` };
  }

  if (hasApplyControl(applyControls, finalUrl)) {
    return { result: 'active', code: 'apply_control_visible', reason: 'visible apply control detected' };
  }

  // After the check for an Apply control: with one the job is open, and the date can belong to a related job or a past round.
  const labelledDeadline = controlsKnown ? genericDeadlinePassed(bodyText, now, bodyLines) : null;
  if (labelledDeadline) {
    return { result: 'expired', code: 'deadline_passed', reason: `application deadline passed: ${labelledDeadline}` };
  }

  const softExpired = firstStandaloneLineNotice(structuralText, SOFT_EXPIRED_NOTICE);
  if (softExpired) {
    return { result: 'expired', code: 'expired_body_soft', reason: `pattern matched: ${softExpired[0].trim()}` };
  }

  const listingPage = firstMatch(LISTING_PAGE_PATTERNS, bodyText);
  if (listingPage) {
    return { result: 'expired', code: 'listing_page', reason: `pattern matched: ${listingPage.source}` };
  }

  // A short page can be one that has not loaded yet. isUnreadableVerdict() reads this code.
  if (bodyText.trim().length < MIN_CONTENT_CHARS) {
    return { result: 'uncertain', code: 'insufficient_content', reason: 'insufficient content — likely nav/footer only, or not rendered yet' };
  }

  return { result: 'uncertain', code: 'no_apply_control', reason: controlsKnown ? 'content present but no visible apply control found' : 'apply controls were not read (text-only fetch) and no closure notice was found' };
}

/** True when the verdict means that the page could not be read, not that the job is closed. */
export function isUnreadableVerdict(verdict) {
  return verdict?.code === 'insufficient_content'
    || verdict?.code === 'workday_render_unconfirmed'
    || verdict?.code === 'workday_api_unavailable';
}

/**
 * Does this verdict prove that the job is closed? `expired` alone does not: a page that could not be read,
 * or that only looks like a list of jobs, says nothing about this one.
 *
 * @param {{result?: string, code?: string}|null|undefined} verdict
 * @returns {boolean}
 */
export function isClosureEvidence(verdict) {
  return verdict?.result === 'expired' && verdict.code !== 'listing_page' && !isUnreadableVerdict(verdict);
}
