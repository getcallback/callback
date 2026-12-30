/**
 * sensitive-questions.mjs: the questions this system never answers for the user (legal, visa, salary, demographic).
 *
 * Checked wherever a generated answer could reach a field, because a prompt alone cannot hold the planner to it. Callers
 * must not write a check of their own. The list is wide on purpose: a false positive costs one answer, a false negative
 * sends the employer an invented one.
 */

import { addressPart } from "./address.mjs";
import { questionKey } from "./past-fields.mjs";

/**
 * @typedef {"address" | "visa" | "work-authorization" | "salary" | "demographic" | "legal" | "consent"} SensitiveCategory
 */

/** A permit to work, in the languages that pay is read in. "Visto" alone is also "seen", and "Sponsoring" a job in marketing. */
const PERMIT_ABROAD = new RegExp(String.raw`(?<!\p{L})(?:visum|arbeits(?:erlaubnis|genehmigung|berechtig\p{L}*)|aufenthalts\p{L}+|staats(?:angehörigkeit|bürgerschaft)|permis de travail|(?:eu|staats)-?bürger(?:in)?|droit de travailler|autorisée? à travailler|derecho a trabajar|arbeiten dürfen|dürfen sie[^?]{0,40} arbeiten|titre de séjour|nationalité|visado|permiso de (?:trabajo|residencia)|nacionalidad|(?:um|o|de|com|sem|con|senza|un|il|di) visto|visto (?:de|di|per|para) (?:trabalho|residência|lavoro|trabalhar|lavorare)|permissão de trabalho|título de residência|nacionalidade|permesso di (?:soggiorno|lavoro)|cittadinanza|nazionalità|(?:werk|verblijfs|tewerkstellings)vergunning|nationaliteit|(?:arbets|uppehålls)tillstånd|medborgarskap|(?:arbejds|opholds)tilladelse|(?:arbeids|oppholds)tillatelse|statsborgersk[ae][bp]|wiz(?:a|y|ę)|(?:pozwoleni|zezwoleni)[ea] na (?:pracę|pobyt)|kart[aęy] pobytu|obywatelstw\p{L}*|auto(?:ris|riz)\p{L}*[^.?!]{0,20} (?:travail|trabaj|trabalh|lavor)\p{L}*)(?!\p{L})`, "iu");

/** What the English list leaves out: what forms in India ask, and the same questions elsewhere in Europe. "Behindert" alone is also "hinders". */
const PERSONAL_MORE = new RegExp(String.raw`(?<!\p{L})(?:dob|d\.o\.b|castes?|sc ?/ ?st|obc|transgender|lgbt\p{L}*|differently[- ]abled|married|blood group|salutation|mr\.? ?/ ?m(?:r?s|x)|geschlecht|geburts(?:datum|tag|ort|jahr)|familienstand|schwerbehinder\p{L}*|behinderung|konfession|anrede|date de naissance|situation (?:familiale|matrimoniale)|fecha de nacimiento|estado civil|género|gênero|data de nascimento|data di nascita|stato civile|geboorte(?:datum|plaats)|geslacht|burgerlijke staat|födelsedatum|fødselsdato|data urodzenia|płeć)(?!\p{L})|^\W*age\W*$`, "iu");

/** To agree, to declare and to have read it, as forms say it in German, French, Spanish, Portuguese, Italian, Dutch and Polish. */
const CONSENT_ABROAD = new RegExp(String.raw`(?<!\p{L})(?:${[
  "ich (?:akzeptiere|erlaube|gestatte)", "ich habe [^.?!]{0,120}(?:gelesen|zur kenntnis genommen)", "(?:^\\W*|ich bin (?:\\p{L}+ ){0,2})einverstanden", "einverständniserklärung", "meine[rn]? (?:personenbezogenen |persönlichen )?daten", "verarbeitung (?:meiner|ihrer|deiner|der|von|personenbezogener) (?:\\p{L}+ )?daten", "allgemeinen? geschäftsbedingungen",
  "j['’] ?(?:consens|ai (?:bien )?(?:lu|pris connaissance))", "je (?:consens|reconnais|donne mon (?:accord|consentement)|suis d['’]accord|m['’]engage)", "(?:politique|charte) de confidentialité", "(?:traitement|conservation|utilisation|collecte) (?:de (?:mes|vos|ces|leurs)|des) données", "données à caractère personnel", "conditions générales", "rgpd",
  "(?:acepto|consiento|autorizo|(?:doy|otorgo|presto) mi consentimiento|he leído|estoy de acuerdo|manifiesto que)", "(?:política|aviso) de privacidad", "protección de datos", "(?:tratamiento de (?:los |mis |sus )?|mis )datos", "términos y (?:las )?condiciones",
  "(?:aceito|consinto|li e (?:aceito|concordo|compreendi)|dou (?:o )?meu consentimento)", "política de privacidade", "(?:tratamento d(?:e|os) (?:meus |seus )?|meus )dados", "termos e condições", "lgpd",
  "(?:acconsento|autorizzo|accetto|dichiaro|(?:presto|do|esprimo|fornisco) il (?:mio )?consenso|ho (?:letto|preso visione)|sono d['’]accordo)", "consenso al", "informativa (?:sulla |sul |per la )?(?:privacy|trattamento|protezione)", "trattamento dei (?:miei |tuoi |suoi |propri )?dati", "termini e (?:le )?condizioni",
  "ik (?:accepteer|geef (?:\\p{L}+ ){0,2}toestemming|stem (?:\\p{L}+ ){0,2}in|ga (?:\\p{L}+ )?akkoord|heb [^.?!]{0,120}gelezen)", "^\\W*akkoord", "privacy ?(?:verklaring|beleid)", "algemene voorwaarden", "(?:mijn|uw|je|jouw|van) persoonsgegevens", "verwerking van (?:mijn|uw|je|jouw) gegevens",
  "wyraża(?:m|nie) (?:\\p{L}+ )?zgod[ęy]", "zgoda na", "zgadzam się", "(?:akceptuję|oświadczam|potwierdzam)", "zapozna(?:łem|łam)", "danych osobowych", "polityk[aęią] prywatności", "rodo", "regulamin(?:u|em)?",
].join("|")})(?!\p{L})`, "iu");

/**
 * Category patterns, in the order they are tried. Never with a `g` flag: it keeps `lastIndex` between `.test()` calls,
 * and the pattern would miss every other question.
 *
 * @type {Array<{category: SensitiveCategory, pattern: RegExp}>}
 */
export const SENSITIVE_PATTERNS = [
  {
    // "sponsor" is for "will you now or in the future require sponsorship for employment".
    category: "visa",
    pattern:
      /\b(visas?|sponsorship|sponsor|immigration|work permits?|h-?1-?b|tn visa|green card|blue card|ead|stem opt|(?:on|under) (?:opt|cpt)|(?:opt|cpt) ?(?:or|and|\/) ?(?:opt|cpt)|indefinite leave|leave to remain|settled status|citizenship|citizens? of|(?:u\.?s\.?|american|eu|british|canadian|australian|indian|german) (?:citizens?|persons?)|(?:a|or|and) citizens?|citizens? or|nationality|residency status|permanent residents?)\b/i,
  },
  { category: "visa", pattern: PERMIT_ABROAD },
  {
    // Prefixes, because forms spell it a dozen ways ("authorised", "authorization").
    category: "work-authorization",
    pattern:
      /(\bwork authoris|\bwork authoriz|\bemployment authoris|\bemployment authoriz|\bauthoris(?:ed|ation) to work|\bauthoriz(?:ed|ation) to work|\blegally (?:able|entitled|authoris|authoriz)|\bright to work\b|\beligib(?:le|ility) to work)/i,
  },
  {
    // Pay. "compensation" also catches a question about designing a pay plan, which the candidate can answer. Each
    // compound takes an optional plural: with the trailing \b, the singular alone misses "pay expectations".
    category: "salary",
    pattern:
      /\b(salary|salaries|compensation|remuneration|current pay|expected pay|desired pay|salary expectations?|pay expectations?|pay range|expected rate|desired rate|rate expectations?|hourly rate|day rate|ctc|cost to company|equity expectations?|bonus expectations?)\b/i,
  },
  {
    // Protected characteristics, with accommodation and medical questions.
    category: "demographic",
    pattern:
      /\b(gender|sex|race|racial|ethnicity|ethnic|disabilit(?:y|ies)|veterans?|sexual orientation|pronouns|marital status|religion|religious|date of birth|birth ?date|your age|age range|age group|how old are you|eeoc?|equal (?:employment )?opportunity|protected (?:veteran|class)|self-?identif|reasonable accommodation|adjustments? (?:we can|to (?:assist|help|support)|(?:for|during) (?:the|your|an?) (?:interview|hiring|application))|medical condition|pregnan)/i,
  },
  { category: "demographic", pattern: PERSONAL_MORE },
  {
    category: "legal",
    pattern:
      /\b(aadhaa?r|pan (?:card|no|number)|passport (?:no|number)|social security|ssn|vorstrafen?|vorbestraft|führungszeugnis|criminal|convicted|convictions?|felony|felonies|misdemeanou?rs?|background check|drug (?:test|screen)|security clearance|clearance level|non-?compete|non-?disclosure|nda|terminated for cause|arrested|lawsuits?|litigation)\b/i,
  },
  {
    // Accepting is for the person. A checkbox can be labelled only "Terms *", so the bare word counts, but not in "In
    // terms of impact, what are you proudest of?".
    category: "consent",
    pattern:
      /\b(datenschutz(?:erklärung|bestimmungen|hinweise?|richtlinien?|informationen)|einwilligung|ich (?:stimme|willige)|willige ich|i (?:have )?read|i agree|i consent|i accept|consent to|(?:be|being) recorded|privacy (?:notice|policy|statement)|(?<!\bin )terms\b|gdpr|data protection|personal (?:information|data) (?:policy|protection)|processing of (?:my |your )?personal (?:data|information))\b/i,
  },
  {
    // To sign is theirs, also where a form takes their typed name for it. "What is your signature project?" is an ordinary question.
    category: "consent",
    pattern:
      /(?<!\b(?:contract|deal) )\bsignature\b(?! (?!below|here|of)\p{L})|\bunterschrift\b|\b(?:typ|writ|enter)\w* (?:in )?(?:your|my) (?:\p{L}+ ){0,3}name\b[^?]{0,80}\b(?:sign|certif|agree|confirm|declar|attest|acknowledg)|\bname\b[^?]{0,20}\bto sign\b/iu,
  },
  {
    // What they declare to be true. "How do you confirm a fix?" is an ordinary question.
    category: "consent",
    pattern:
      /\bi (?:hereby |fully |also )*(?:certify|confirm|declare|attest|acknowledge|understand)\b|\bdo you (?:hereby )?(?:certify|attest|acknowledge)\b|\bby [^.?]{3,60}\byou (?:agree|confirm|certify|acknowledge)\b|^\W*(?:acknowledge?ment|declaration)\b|(?<!\p{L})(?:(?:ich|hiermit) (?:bestätige|versichere|erkläre)|je (?:certifie|confirme|déclare)|j['’](?:accepte|atteste|autorise)|(?:declaro|acepto|aceito|concordo|confirmo) (?:que|la|las|los|el|os?|as?|com)|ik (?:ga akkoord|verklaar|bevestig))(?!\p{L})/iu,
  },
  { category: "consent", pattern: CONSENT_ABROAD },
  {
    // A choice between yes and no can ask it too: "Data consent", "Can you confirm that everything in this application is true?"
    category: "consent",
    pattern:
      /^\W*(?:(?:data|privacy|marketing|candidate|applicant|gdpr|e-?mail|sms) )*consent\W*$|\bconfirm (?:that )?(?:everything|(?:all )?(?:(?:of )?(?:the|my|your) )?(?:information|answers?|details|statements?))\b[^.?!]{0,80}\b(?:true|correct|accurate|complete)\b/i,
  },
];

/** To let them write about other things: news, other jobs, a list of people. As somebody says it of themselves, so "Newsletter" as a way they heard of the job is none. */
const LET_THEM_WRITE = [
  "(?:keep|contact|e-?mail|text|call|notify|inform) me (?:about|up to date|updated|informed|posted|in mind|when|if|via|by|with|for|on)", "send me (?:\\p{L}+ ){0,3}(?:news|updates?|offers?|information|e-?mails?|messages?|alerts?|jobs|newsletters?)",
  "(?:can|may|might) (?:contact|write to|e-?mail|call|text) me", "(?:can|may) we (?:contact|keep|e-?mail) you [^.?!]{0,40}(?:future|other|news)", "(?:keep|store|retain|save|share) my (?:\\p{L}+ ){0,3}(?:cv|resume|résumé|data|details|profile|application|information)",
  "i(?:['’]d| would)? (?:also |only )?(?:like|love|want|wish) to (?:receive|be (?:contacted|notified|informed|considered|added|kept)|hear|subscribe|stay|join|get|opt)", "(?:subscribe|sign (?:me )?up|opt[- ]?in|add me) (?:to|for) (?:our|the|your|news|e-?mail|marketing|job alerts|updates|receive|get)", "(?:receive|get) (?:\\p{L}+ ){0,3}(?:newsletters?|marketing|promotional|job alerts)", "marketing (?:e-?mails?|messages?|communications?|purposes|materials?)", "unsubscribe", "(?:check|tick) (?:this|the) box to",
  "(?:ich möchte|möchte ich) [^.?!]{0,80}(?:erhalten|informiert|kontaktiert|aufgenommen)", "newsletter (?:abonnieren|erhalten|bestellen)", "mich [^.?!]{0,60}(?:auf dem laufenden|kontaktier\\p{L}*|informier\\p{L}*)", "auf dem laufenden (?:halten|bleiben)",
  "je (?:souhaite|veux|voudrais|désire) (?:\\p{L}+ )?(?:recevoir|être (?:contacté|informé|recontacté))", "(?:me (?:re)?contacter|tenez-moi|m['’]abonner?|m['’]inscri[rs]e?)", "(?:deseo|quiero|me gustaría) (?:recibir|ser (?:contactad|informad)|que me)", "(?:contactarme|mantenedme|mantenerme informad)", "(?:quero|desejo|gostaria de) (?:receber|ser (?:contactad|contatad|informad))",
  "(?:desidero|voglio|vorrei) (?:ricevere|essere (?:contattat|informat|ricontattat))", "(?:contattarmi|ricontattarmi|tenetemi|iscrivermi)", "ik wil (?:graag )?[^.?!]{0,60}(?:ontvangen|op de hoogte)", "(?:houd|hou) (?:mij|me) op de hoogte", "mij [^.?!]{0,60}(?:benaderen|contacteren|op de hoogte)", "chc(?:ę|iał(?:a|e)?bym) (?:otrzymywać|dostawać|być informowan)", "(?:kontakt|kontaktować|kontaktowanie) (?:się )?ze mną",
];
/** Who asks how, which or when, or asks to be told something, asks for no yes. */
const NO_YES = String.raw`\W*(?:please )?(?:(?:give|share|send|add)(?! (?:me|my|us (?:your )?(?:permission|consent)|permission|consent)(?!\p{L}))|let us know|provide|enter|link|how|when|what|which|where|who(?:se)?|why|describe|tell|explain|list|name|wie|wann|was|welche[rsnm]?|wo|warum|wer|beschreiben|erklären|nennen|comment|quand|quel(?:le)?s?|où|pourquoi|qui|décrivez|parlez|partagez|indiquez|c[óo]mo|cu[áa](?:ndo|l|les|ntos?|ntas?)|qu[ée]|d[óo]nde|quién|por qu[eê]|compart[ae]|indi(?:ca|que)|quando|qua(?:l|is|nt\p{L}+)|onde|quem|descreva|(?:com)?partilhe|come|quale|quali|dove|chi|perché|descriva|condivid[ia]|hoe|wanneer|wat|welke?|waar(?:om)?|wie|beschrijf|vertel|jak(?:i|a|ie|ich)?|kiedy|co|gdzie|skąd|który|dlaczego|opisz)(?!\p{L})`;
/** Their own work: "Have you written a newsletter?" */
const THEY_DO = String.raw`\W*(?:(?:did|had|has)(?!\p{L})|(?:have|do|can|could|would|are|were) you(?!\p{L})(?! (?:\p{L}+ )?(?:want|wish|happy|ok|okay|willing|comfortable|fine|interested|open|like|mind|let|allow))|(?:haben|hatten|können|arbeiten) sie|(?:hast|kannst) du|(?:avez|pouvez|savez)-vous|(?:has|ha|puedes|sabes?|tienes?|já|tem|hai|puoi) |(?:heb|kun|kunt|kan|hebt|werk) (?:je|jij|u) |czy (?:masz|możesz|umiesz|pracował\p{L}*) )`;
/** To say yes, in all the ways forms have for it. "Do you agree that tests save time?" is an opinion, and "¿Aceptas viajar?" or "Do you agree to travel?" is about the work. */
const TO_AGREE = [
  "(?:agree|consent)(?=\\W*$| to(?! (?:work|travel|relocate|start|a (?:paid |short )?(?:trial|test))(?!\\p{L}))(?!\\p{L})| with (?:our|the|these|this)(?!\\p{L}))", "accept(?=\\W*$| (?:our|the|these|this|all|being)(?!\\p{L})(?! (?:pay|salary|range|offer)))", "(?:your|give(?: us)?) (?:permission|consent)(?!\\p{L})", "(?:allow|permit|let|authori[sz]e) (?:us|our|the company)(?!\\p{L})", "opt(?:ing)?[- ](?:in|out)(?!\\p{L})", "(?:certify|declare|acknowledge) (?:that|all)(?!\\p{L})", "(?:confirm|certify|declare|acknowledge) (?:that )?(?:all|everything|you have (?:read|understood|seen)|(?:the|this|your|my) (?:\\p{L}+ )?(?:above|answers?|information|statements?|application))(?!\\p{L})",
  "(?:everything|(?:your|the|all) (?:\\p{L}+ )?(?:answers?|statements?|information|details))(?!\\p{L})[^.?!]*(?:true|correct|accurate|complete)(?!\\p{L})", "(?:read|seen|reviewed|understood) (?:\\p{L}+ ){0,4}(?:privacy|polic(?:y|ies)|terms|conditions|code of conduct)(?!\\p{L})",
  "(?<! mit (?!daten|speicher|verarbeit)\\p{L}+ )einverstanden(?!\\p{L})", "einwillig\\p{L}*", "willig(?:en|st)(?!\\p{L})", "zustimm(?:en|ung)(?!\\p{L})", "stimm(?:en|st)(?!\\p{L})[^.?!]*(?<!\\p{L})zu(?!\\p{L})", "akzeptier(?:en|st)(?!\\p{L})", "(?:erlauben|gestatten) sie(?!\\p{L})", "(?:erlaubst|gestattest) du(?!\\p{L})", "agb(?!\\p{L})", "bestätig(?:en sie|st du)(?!\\p{L})", "(?:angaben|antworten)(?!\\p{L})[^.?!]*(?:wahr|richtig|korrekt|vollständig)", "in ordnung, wenn (?:wir|\\p{L}+ (?:ihr|dein))",
  "accept(?:ez-vous|es-tu)(?=\\W*$| (?:que|le traitement|la|les (?:conditions|termes)|nos|notre|votre|de recevoir|d['’]être)(?!\\p{L}))", "(?:consent|autoris|certifi|attest|déclar|confirm)(?:ez-vous|es-tu)(?!\\p{L})", "d['’]accord(?! (?:avec (?:cette|l['’])|pour (?!que|rejoindre|recevoir|être)))", "votre accord(?!\\p{L})",
  "acept(?:as?|an)(?=\\W*$| (?:que|el|la|los|las|nuestr\\p{L}+|recibir)(?!\\p{L}))", "(?:autoriz|consient|certific|declar)(?:as?|es?)(?!\\p{L})", "confirmas? que(?!\\p{L})", "consentimiento(?!\\p{L})", "de acuerdo(?! en )", "permites?(?!\\p{L})",
  "aceitas?(?=\\W*$| (?:que|os?|as?|noss\\p{L}+|receber)(?!\\p{L}))", "concordas?(?!\\p{L})", "consentimento(?!\\p{L})", "confirmas? que(?!\\p{L})",
  "accett[ai](?=\\W*$| (?:che|il|la|le|i|gli|l['’]|nostr\\p{L}+|di (?:ricevere|essere)))", "(?:autorizz[ai]|acconsent[ei]|dichiar[ai])(?!\\p{L})", "conferm[ai] che(?!\\p{L})", "consenso(?!\\p{L})", "d['’]accordo(?!\\p{L})", "permett[ei](?!\\p{L})",
  "akkoord(?!\\p{L})(?! met (?!de |het |onze |dit |deze |dat |\\p{L}*(?:verwerk|gegevens|voorwaarden))\\p{L}+)", "toestemming(?!\\p{L})", "accepteert? (?:je|jij|u)(?!\\p{L})", "bevestigt? (?:je|jij|u) dat(?!\\p{L})", "goed als (?:we|wij)(?!\\p{L})", "ermee eens(?!\\p{L})",
  "zgod[ęyaą](?!\\p{L})", "zgadza(?:sz)? się(?=\\W*$| (?:na|z)(?!\\p{L}))", "akceptuje(?:sz)?(?!\\p{L})", "potwierdza(?:sz)?(?!\\p{L})", "pozwala(?:sz)?(?!\\p{L})",
];
const KEEP = "(?:keep|kept|stor|retain|sav|hold|held|shar|us(?:e|ed|ing)(?!\\p{L})|process|pass|forward|transfer|collect)", PAPERS = "(?:cv|resume|résumé|data|details|application|profile|information|references?)(?!\\p{L})";
/** What is theirs is kept or passed on, or somebody writes to them: about other jobs, with news. */
const LETS_THEM = [
  `${KEEP}\\p{L}* (?:on |back )?(?:\\p{L}+ )?(?:your|my|this) (?:\\p{L}+ )?${PAPERS}`, `(?:your|my) (?:\\p{L}+ )?${PAPERS}[^.?!]*(?<!\\p{L})(?:kept|stored|retained|saved|held|shared|used|processed|passed|forwarded|transferred)(?!\\p{L})`, "record (?:the|this|your|our) (?:interview|call|conversation)(?!\\p{L})", "(?<!(?:way|time|number|method|hours?|days?|where|how|address) (?:to|(?:so )?(?:we|us) (?:can|may|should)|(?:for us )?to) )(?:contact|e-?mail|text|notify|inform|message|write to)(?:ing)? (?:you|me|your references?)(?!\\p{L})", "call you (?=about|for|when|if|again)", "let (?:you|me) know(?!\\p{L})", "(?:consider (?:me|my|you|your)|be considered)(?!\\p{L})(?! for (?:this|the) (?:\\p{L}+ )?(?:job|role|position|opening|vacancy)(?!\\p{L}))", "be (?:contacted|notified|informed|updated)(?!\\p{L})",
  "newsletters?(?!\\p{L})", "mailing list", "job alerts?(?!\\p{L})", "talent (?:pool|community|network|circle|bank)(?!\\p{L})", "(?:hear|updates|news)(?!\\p{L})[^.?!]*(?:from|about|on) (?:\\p{L}+ ){0,2}(?:us|jobs?|roles?|openings?|vacanc(?:y|ies)|opportunit(?:y|ies)|events?|offers?|news)(?!\\p{L})", "receive (?:\\p{L}+ )?(?:updates|news|e-?mails|messages|alerts|offers)(?!\\p{L})", "(?:interested in|receive|hear about) (?:\\p{L}+ )?(?:future|other|new|similar) (?:jobs?|roles?|openings?|vacanc(?:y|ies)|positions?|opportunit(?:y|ies))(?!\\p{L})(?! (?:in|on) (?:this|the) team)",
  "(?:ihre[nrm]?|deine[nrm]?|meine[nrm]?|sie|ihnen|dich|dir|mich)(?!\\p{L})[^.?!]*(?:aufbewahr|speicher|behalten|kontaktier|anschreib|benachrichtig|informier|weiterleit|weitergeb|verarbeit|berücksichtig|aufzeichn)", "weitergabe (?:ihrer|deiner|meiner)(?!\\p{L})", "talent ?pool", "bewerberpool", "in kontakt(?!\\p{L})", "auf dem laufenden",
  "(?:conserv|gard|stock|partag|transm|utilis|enregistr|trait)\\p{L}* (?:de )?(?:votre|vos|mes|mon|ma|ton|ta|tes)(?!\\p{L})", "(?:re)?contact(?:er|ée?)(?!\\p{L})", "infolettre", "vivier", "en contact(?!\\p{L})", "recevoir (?:nos|notre|des|les)(?!\\p{L})",
  "(?:guard|conserv|almacen|compart|utiliz|usar|trat|grab)\\p{L}* (?:\\p{L}+ )?(?:tus?|sus?|mis?)(?!\\p{L})", "(?:contact|avis|inform|llam)(?:arte|arle|emos)(?!\\p{L})", "bolet[ií]n", "bolsa de (?:talentos?|trabajo|empleo)", "recibir (?:nuestr\\p{L}+|noticias|novedades|ofertas|alertas)",
  "(?:guard|conserv|mant|armazen|partilh|compartilh|utiliz|usar|trat|grav)\\p{L}* (?:\\p{L}+ )?(?:teus?|tuas?|seus?|suas?|meus?|minhas?)(?!\\p{L})", "(?:conta(?:c)?t|avis|inform)(?:á-l[oa]|ar-te)(?!\\p{L})", "banco de talentos", "receber (?:\\p{L}+ )?(?:nossas?|nossos?|novidades|notícias|ofertas|alertas)(?!\\p{L})",
  "(?:conserv|ten|condivid|utilizz|usare|tratt|registr)\\p{L}* (?:\\p{L}+ )?(?:tuo|tuoi|tua|tue|suo|suoi|sua|sue|mio|miei|mia|mie)(?!\\p{L})", "(?:ri)?contatt(?:arti|arla|at[oa])(?!\\p{L})", "in contatto(?!\\p{L})", "ricevere (?:\\p{L}+ )?(?:nostr\\p{L}+|novità|notizie|offerte|aggiornamenti)(?!\\p{L})",
  "(?:je|jouw|uw|mijn) (?:\\p{L}+ )?(?:cv|gegevens|sollicitatie|profiel)(?!\\p{L})[^.?!]*(?:bewaren|delen|gebruiken|verwerken|opslaan|houden|doorgeven)", "(?:je|jou|u|mij)(?!\\p{L})[^.?!]*(?:benader|contacter|informer|geïnformeer|mailen|bellen)", "nieuwsbrief", "op de hoogte",
  "może(?:my)?(?!\\p{L})[^.?!]*(?:zachow|przechow|udostępni|przetwarza|wykorzyst|nagr|kontaktować|dzwoni|wysyłać|wysłać|informować)", "newsletter\\p{L}*", "baz\\p{L}* talentów",
];
/** To agree or to let them, asked in any words: "May we keep your CV?", "Do you agree to ...?", "Interested in our newsletter?" */
export const ASKS_A_YES = new RegExp(String.raw`^(?!${NO_YES})(?:[^]*?(?<!\p{L})(?:${TO_AGREE.join("|")})|(?!${THEY_DO})[^]*?(?<!\p{L})(?:${[...LET_THEM_WRITE, ...LETS_THEM].join("|")}))`, "iu");
/** What a box says that stands alone, with nothing to choose between. */
const A_LIST = /(?<!\p{L})(?:newsletters?|infolettre|bolet[ií]n|talent ?(?:pool|community|network)|job alerts?)(?!\p{L})/iu;
/** The same as a title over choices, where nothing else is said. "Newsletters you have run" is work. */
const TITLE_ALONE = new RegExp(String.raw`^\W*(?:(?:our|the|your|join(?: our| the)?|aufnahme in (?:den|unseren)|e-?mail) )*(?:${[
  "newsletters?|mailing list|talent ?(?:pool|community|network|circle|bank)|job alerts?|consent|permission|authori[sz]ation|privacy|gdpr", "(?:data|cv|resume|résumé) (?:retention|storage|processing|sharing|protection|privacy|use)", "(?:marketing|communication|e-?mail|sms|text|whatsapp|notification|newsletter|privacy)(?: (?:and|&) \\p{L}+)? (?:preferences?|settings|choices?|updates?|permissions?|opt[- ]?in|communications?|alerts?|messages?)", "(?:stay|keep) (?:in touch|connected|informed|up to date)|(?:future|other) (?:jobs|roles|openings|vacancies|positions|opportunities)",
  "einverständnis|einwilligung|zustimmung(?: zu[rm]? \\p{L}+)?|datenverarbeitung|datenspeicherung|datenschutz|bewerberpool|marketing", "consentement|vivier(?: de (?:talents|candidats))?|infolettre|confidentialité|communications? (?:commerciales?|marketing)|(?:traitement|conservation) des données",
  "consentimiento|autorización|bolsa de (?:talentos?|empleo|trabajo)|bolet[ií]n|comunicaciones (?:comerciales|de marketing)|privacidad", "consentimento|autorização|banco de (?:talentos|currículos)|comunicações (?:comerciais|de marketing)|privacidade", "consenso|autorizzazione|comunicazioni (?:commerciali|di marketing)|banca dati(?: dei)? talenti|riservatezza",
  "toestemming|akkoord|nieuwsbrief|gegevensverwerking", "zgod[ay](?: marketingow[ae])?|baza talentów|przetwarzanie danych|prywatność",
].join("|")})\W*$`, "iu");
/** Two choices of which one agrees: "Agree" and "Disagree", "Opt in" and "Opt out", "Yes, keep me posted" and "No thanks". With more of them it is a scale. */
const A_YES = new RegExp(String.raw`^\W*(?:(?:yes|ja|oui|sí|sim|sì|si|tak)(?!\p{L})\W*)?(?:(?:please|i|we|ich|je|ik|gerne|graag) |j['’])*(?:${[
  "agreed?|accept(?:ed)?|consent|allow|permit|approve|authori[sz]e|opt(?:ed)?[- ]?in|subscribe|(?:give|grant) (?:\\p{L}+ )?(?:consent|permission)|(?:contact|keep|e-?mail|text|send|notify|inform|add) me|keep my", "zustimmen|stimme (?:\\p{L}+ )?zu|einverstanden|akzeptieren?|erlauben?|informieren|kontaktieren", "accepter?|consentir|autoriser?|(?:suis )?d['’]accord",
  "acept(?:o|ar)|autoriz(?:o|ar)|consiento|(?:estoy )?de acuerdo|doy mi consentimiento", "aceit(?:o|ar)|concord(?:o|ar)|consinto|de acordo", "accett(?:o|are)|acconsento|autorizz(?:o|are)|(?:sono )?d['’]accordo|(?:do|presto) il consenso", "(?:ga )?akkoord|accepte(?:ren|er)|toestaan|geef toestemming", "zgadzam się|akceptuj(?:ę|e)|wyrażam zgodę|zgoda",
].join("|")})(?!\p{L})`, "iu");
/** "Your choice" over them says nothing, and who agrees to that agrees to anything. */
const SAYS_NOTHING = /^\W*(?:(?:your|please|make|choose|select|pick|an?|one|the) ?)*(?:choice|answer|response|reply|selection|option|one)?\W*$/i;

const TO_CONSENT = SENSITIVE_PATTERNS.filter(({ category }) => category === "consent").map(({ pattern }) => pattern);
/** What says that somebody agrees, declares or lets themselves be written to. extract.ts gets it too: what runs in the page cannot import it. */
export const CONSENT = [...TO_CONSENT, new RegExp(`(?<!\\p{L})(?:${LET_THEM_WRITE.join("|")})`, "iu")];

/** Whether to tick this, or to choose it, is to agree to something. That is theirs, whatever else the words are about. @param {string} text */
export const asksConsent = (text) => { const said = String(text ?? "").normalize("NFC"); return CONSENT.some((way) => way.test(said)); };

/**
 * Whether to answer this is to agree to something, by the question and by its choices. In doubt it is.
 * @param {{ type?: string, label?: string, options?: string[] }} field
 */
export function asksToAgree({ type = "", label = "", options = [] }) {
  const said = String(label).normalize("NFC");
  // In a box to write in, "Best number to contact you" asks for a number, and only a question for a yes.
  if (!/^(?:checkbox|radio|select)$/.test(type)) return said.includes("?") && ASKS_A_YES.test(said);
  if (ASKS_A_YES.test(said)) return true;
  if (type === "checkbox" && !options.length) return asksConsent(said) || A_LIST.test(said);
  if ([...TO_CONSENT, TITLE_ALONE].some((way) => way.test(said)) || options.some(asksConsent)) return true;
  return options.length === 2 && ((said && SAYS_NOTHING.test(said)) || options.some((option) => A_YES.test(option.normalize("NFC"))));
}

const PAY = String.raw`(?:salar(?:y|ies)|ctc|cost to company|compensation|remuneration|wages?|lpa|stipend|day rate|hourly rate)`;
/** Words that mean pay only beside "current", or with "at your last job". */
const PART_OF_PAY = String.raw`(?:package|fixed|variable|base|basic|bonus|gross|net|comp|tc|ote|rate|pay|income|earnings|equity|esops?|allowances?|hike|increment)`;
const IN_HAND = String.raw`(?:in[- ]?hand|take[- ]?home)\b(?! (?:test|task|assign|exerc|project|challenge|cod|interview|work))`;
const NOW = String.raw`(?:current(?:ly)?|curr|present(?:ly)?|existing|previous(?:ly)?|prior|former(?:ly)?|latest|last|past|(?:most )?recent(?:ly)?)`;
/** What pay is called in the other languages it is read in. "Lohnbuchhaltung" is a job, and "lönsam" is profitable. */
const PAY_ABROAD = String.raw`(?:gehalt(?!en)|gehält|vergütung|verdien(?:en|st(?!e))|(?<!be)lohn(?!t|en|abr|buch|steuer)|salaire|salari(?:al|o|s)|salário|sueldo|(?<!datas? de |prazo de )vencimento(?! d[ao] (?:fatura|contrato|boleto|prazo))|r[ée]mun[ée]ra|retribu(?:ci|zi|iç)|stipendi(?!u|e)|(?<!\p{L})ral(?!\p{L})|(?<!bal|sa)loon(?!\p{L})|l[öø]nn?(?!som|sam|n)|wynagrodze|zarob|pensj[aeiąę]|oczekiwania finansowe)`;
/** The same as what somebody has, so without "expectativas salariales" and "löneanspråk". */
const HAD_ABROAD = String.raw`(?<!(?:expectativas?|pretensi[oó]n(?:es)?|pretens(?:ão|ões)|aspiraci[oó]n(?:es)?|pr[ée]tentions?|attentes?|exigences?|aspettativ[ae]|pretese|richiest[ae]) )(?!oczekiwania|verdienen)${PAY_ABROAD}(?!\p{L}*(?:indicat|wens|verwacht|eis|anspr|förv|forv|krav|önsk|ønsk))`;
const NOW_ABROAD = String.raw`(?<!\p{L})(?:actual(?:es|mente)?|atual(?:mente)?|atuais|actuel(?:le)?s?|actuellement|attual(?:e|i|mente)|[úu]ltim[oa]s?|derni[eè]re?s?|anterior(?:es)?|pr[ée]c[ée]dent\p{L}*|percibid\p{L}*|percepit\p{L}*|perçue?s?|huidige?|laatst\p{L}*|vorige?|momenteel|nuvarande|nuværende|nåværende|senaste|seneste|siste|tidigare|tidligere|forrige|obecn\p{L}*|aktualn\p{L}*|ostatni\p{L}*|poprzedni\p{L}*|hoy|ahora|hoje|agora|oggi|adesso|aujourd'hui|maintenant|nu|nå|i ?dag|teraz)(?!\p{L})`;
/** "Current salary expectations" is about the pay they want. */
const WANTED_NOW = new RegExp(String.raw`\b(?:current|present) (?:(?:${PAY}|pay|package|rate) )?(?=(?:expectation|requirement)s?\b)`, "g");
/** What they want to earn is another question. */
const WANTED = /\b(?:expect\w*|desire[ds]?|want|target\w*|ideal|prefer\w*|hop(?:e|ing)|looking|seeking|ask(?:ing)?|requir\w*|minimum|range|accept\w*|negotiab\w*|proposed|offer(?:s|ed|ing)?|would|like)\b/;
const THEY_GET = String.raw`(?: money)? (?:do|did|are|were|have) you (?:(?:currently|presently|now|actually|usually|being|been|get|getting|take|taking) )*`;
const EACH_TIME = String.raw`(?:(?:there|for|in|per|an?|the|that|this|each|every|last|past|full|whole|\d+|one|two|three) )*(?:hour|day|week|month|year|annual|yearly|monthly)`;
/** What follows "What did you make" when it asks for work: "or change", "better", "that others still use". "What do you make a year?" and "make there now" are pay, and so is whatever I am not sure of. */
const MADE_THINGS = String.raw` (?!${EACH_TIME})(?:(?:of|use|sure|with|from|for|an?|the|better|faster|easier|simpler|safer|clearer|possible|public|yourself|together|happen|work|(?:and|or)(?! (?:how much|what(?:'s| (?:do|are|is|would|(?:was|were) your))|your|earn|get|take|draw|lose|want|expect|hope|would)\b)|(?<!\b(?:do|are|were) you [^.?!]*)there(?! (?:now|then|before|at)\b))\b|[^.?!,]*\bthat (?:\w+ ){1,3}us(?:e|ed|es|ing)\b)`;
const PAY_NOW = [
  new RegExp(String.raw`\b${PAY}\b[^]*\b(?:${NOW}|now|today|at (?:the|this) moment|history|draw(?:n|ing)|drew|(?<!\b(?:to|would) )earn\w*|making)\b|\b(?:${NOW}|now|today|at (?:the|this) moment|draw(?:n|ing)|drew|(?<!\b(?:to|would) )earn\w*|making)\b[^]*\b${PAY}\b`),
  new RegExp(String.raw`\b${NOW}[\s(&/]+(?:(?:expected|drawn|annual|yearly|monthly|total|average|cash|job|and|fixed|variable|base|basic|gross|net)[\s(+&/-]+)*${PART_OF_PAY}\b(?=\s*(?:$|[^\w\s]|(?:and|or|in|per|with|at|before|after|including|excluding|components?|amount|figure|structure|pay|percent\w*|package|is|was|from|for|as)\b))`),
  new RegExp(String.raw`\b${NOW} (?:(?:monthly|annual|net|fixed) )*${IN_HAND}`),
  /\b(?:package|fixed|pay|income|bonus|earnings|comp)\b[^.?!]{0,20}(?:\b(?:now|currently|today|at (?:the|this) moment|at present|history)\b|\((?:current|present|last|existing)\)|\b(?:at|in|from|with) your (?:current|present|last|previous|prior|existing|most recent) (?:\w+ )?(?:job|role|employer|company|position|organi[sz]ation|work)\b)/,
  new RegExp(String.raw`\b(?:how much${THEY_GET}ma(?:k(?:e|ing)|de)(?! (?:of|use|sure)\b)|(?:how much|what)${THEY_GET}(?:earn(?:ed|ing)?|ma(?:k(?:e|ing)|de)(?!${MADE_THINGS})|paid|draw(?:n|ing)?|drew|home|on (?:now|today|currently|at (?:the|this) moment)))\b|\bwhat are you (?:currently|presently|now) on\b`),
  new RegExp(String.raw`\b(?:what|how much) you(?:'re| are| were)? (?:(?:currently|presently|now|being) )*(?:earn(?:ed|ing)?|paid|draw(?:n|ing)?|make(?! (?!${EACH_TIME})\w))\b`),
  /\b(?:currently|presently|now) (?:earn(?:ing)?|drawing|(?:being |getting )?paid|making(?=\s*(?:$|[^\w\s]|per\b)))/,
  /\blast drawn\b|\bcctc\b|\b(?:pay|salary|wage) ?(?:slips?|stubs?)\b|\bunvested\b/,
  // What they are paid in Germany, where the word for it is part of a longer one.
  /(?:aktuell|derzeit|jetzig|bisherig|letzt|momentan|gegenwärtig|heutig|zuletzt|vorherig|früher)[^]*(?:gehalt|vergütung|einkommen|lohn|bezüge|verdienst)(?![\p{L}])|(?:gehalt|vergütung|einkommen|lohn|bezüge|verdienst)(?![\p{L}])[^]*(?:aktuell|derzeit|bisherig|letzt|momentan|gegenwärtig|zuletzt)|\b(?:was|wie ?viel)\b(?![^.?!]*(?:möcht|woll|würd))[^.?!]{0,20}\bverdien/u,
  new RegExp(`${HAD_ABROAD}[^.?!]{0,60}${NOW_ABROAD}|${NOW_ABROAD}[^.?!]{0,60}${HAD_ABROAD}`, "u"),
  // "Quanto guadagna?" is what they earn, and "Quanto vorrebbe guadagnare?" what they want.
  /(?<!\p{L})(?:cu[áa]nto|quanto|combien|hoeveel|wat|vad|hur mycket|hvad?|hvor m(?:eget|ye)|ile)(?!\p{L})[^.?!]{0,30}(?<!\p{L})(?:gana(?!r)|ganha(?!r)|gagn(?!er)|guadagn(?!are)|verdien(?!en)|tjän(?:ar|ade)|tjen(?:er|te)|zarabia(?!ć))/u,
];
/** The pay they want, asked without the word salary: "What package are you looking for?", "How much do you hope to earn?" */
const PAY_WANTED = [
  /\b(?:expected|desired|target|minimum|preferred|proposed|asking) (?:(?:annual|yearly|monthly|total|fixed|gross|net|base|hourly|daily|new) )*(?:pay|package|income|earnings|in[- ]?hand|take[- ]?home)\b/,
  /\b(?:expected|desired|target|minimum|preferred) (?:annual|yearly|monthly) (?:gross|net)\W*(?:\([^)]*\)\W*)?$/, // and nothing behind it: "target monthly gross margin" is work
  /\b(?:pay|financial|income|wage|package|monetary|money) (?:expectations?|requirements?|demands?)\b/,
  /\b(?:pay|income|earnings|rate|money)\b (?:(?:do|would|are|did|will) )?you (?:(?:be|have) )?(?:expect|want|like|accept|look|hop|need|seek|ask|charg|in mind|prefer)/,
  /\b(?:what|which) (?:(?:annual|yearly|monthly|total|salary) )*package (?:do|would|are) you (?:expect|want|look|hop|seek|ask)/,
  /\b(?:expect|hop(?:e|ing)|like|want|need|looking) to (?:be paid|earn|get paid)\b/,
  new RegExp(PAY_ABROAD, "u"),
];
/** Asked with none of the words for what they want, these too mean the pay they have. */
const PAY_THEY_HAVE = [
  new RegExp(String.raw`\bwhat(?:'s| is| was) your (?:[\w-]+ ){0,2}(?:${PAY}|package|pay|income|earnings)\b`),
  new RegExp(String.raw`\b(?:final|ending|leaving|starting) (?:${PAY}|pay)\b`),
  /\b(?:fixed|variable) (?:and variable )?(?:pay|salary|ctc|components?|compensation|package)\b/,
  new RegExp(String.raw`(?:^\W*|\b(?:your|monthly|annual|net|fixed|salary|pay|ctc|amount|total) )${IN_HAND}`),
  /\b(?:in[- ]?hand|take[- ]?home) (?:salary|pay|ctc|amount|compensation|monthly|per month)\b/,
];

/**
 * Whether a question asks what they earn now or earned before. That is theirs to give, to one employer at a time: it goes
 * into no note and no text that I write. In every language that pay is read in.
 * @param {string} text
 */
export function asksPresentPay(text) {
  const q = String(text ?? "").normalize("NFC").toLowerCase().replace(/[’‘]/g, "'").replace(/\b(?:[a-z]\.){2,}/g, (short) => `${short.replaceAll(".", "")} `).replace(/\s+/g, " ").replace(WANTED_NOW, "");
  return PAY_NOW.some((way) => way.test(q)) || (!WANTED.test(q) && PAY_THEY_HAVE.some((way) => way.test(q)));
}

/** Whether a label asks where they live beyond the city. That goes on a form and nowhere else: Claude does not read it. @param {string} text */
export const asksAddress = (text) => addressPart(questionKey(text)) !== null;

/**
 * Which sensitive category a question or field label falls into, or null.
 *
 * @param {string} text The question or label as the employer wrote it.
 * @returns {SensitiveCategory | null}
 */
export function sensitiveCategory(text) {
  const s = String(text ?? "").normalize("NFC");
  if (!s.trim()) return null;
  for (const { category, pattern } of SENSITIVE_PATTERNS) {
    if (pattern.test(s)) return category;
  }
  if (asksAddress(s)) return "address";
  return PAY_WANTED.some((way) => way.test(s.toLowerCase())) || asksPresentPay(s) ? "salary" : null;
}

/** Words that can mean pay. Too wide to say who answers: "Which package did you write?" is here too. */
const NAMES_PAY = /(?<!\p{L})(?:pay|paid|earn|wages?|package|gross|brut\p{L}*)(?!\p{L})/u;
/**
 * Whether a question is about pay at all, what they want or what they have, whatever else it asks. For the check that keeps their pay private.
 * @param {string} text
 */
export function aboutPay(text) {
  const s = String(text ?? "").normalize("NFC").toLowerCase();
  return NAMES_PAY.test(s) || SENSITIVE_PATTERNS.some(({ category, pattern }) => category === "salary" && pattern.test(s)) || PAY_WANTED.some((way) => way.test(s)) || asksPresentPay(s);
}

/**
 * Whether this question or field must never be auto-answered.
 *
 * @param {string} text The question or label as the employer wrote it.
 * @returns {boolean}
 */
export function isSensitiveQuestion(text) {
  return sensitiveCategory(text) !== null;
}
