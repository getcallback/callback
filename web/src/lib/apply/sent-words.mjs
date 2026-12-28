/** What employers' pages say once an application has gone in, language by language, each after the words that say before it that this has not happened, or not yet. Thanks for "your interest" say nothing: a second page of a form, or a closed job, says that too. */
const SENT = [
  ["once|when|after|if|until|before|unless|not|cannot|never|no|sure|confirm|whether|(?:\\p{L}+n't)", [
    /\bthank(?:s| you)(?: very much| so much)? for (?:applying|submitting|your (?:job )?(?:application|submission))\b/i,
    /\bapplication (?:has been|was) (?:successfully )?(?:submitted|received|sent)\b/i,
    /^application (?:successfully )?(?:submitted|sent|received|complete)$/i,
    /\b(?:received|got) your (?:job )?application\b/i,
    /\byou(?:'ve| have)? successfully applied\b/i,
  ]],
  ["sobald|wenn|nachdem|falls|bevor|ob|nicht|noch|kein", [ // German
    /\bdank für (?:deine|ihre|eure|die) (?:online-?)?bewerbung/i,
    /\bbewerbung (?:ist|wurde) (?:erfolgreich )?(?:bei uns )?(?:eingegangen|übermittelt|gesendet|abgesendet|abgeschickt|versendet|versandt|eingereicht)/i,
    /\bhaben (?:deine|ihre|eure) bewerbung (?:erfolgreich )?erhalten/i,
  ]],
  ["une fois|lorsque|quand|après|si|avant|pas|dès", [ // French
    /\bmerci (?:beaucoup )?(?:pour (?:votre|ta) candidature|d'avoir postulé)/i,
    /\bcandidature (?:a (?:bien )?été (?:bien )?|est (?:bien )?)(?:envoyée|reçue|enregistrée|transmise|soumise)/i,
    /\bbien reçu (?:votre|ta) candidature/i,
  ]],
  ["una volta|quando|se|non|prima|dopo|appena", [ // Italian
    /\bgrazie per (?:esserti candidat|esser[sv]i candidat|(?:aver inviato )?la (?:tua|sua) candidatura)/i,
    /\bcandidatura è stata (?:correttamente )?(?:inviata|ricevuta|registrata)/i,
    /\bricevuto la (?:tua|sua) candidatura/i,
  ]],
  ["cuando|una vez|si|antes|después|hasta|aún|todavía|no|quando|se|não|após|depois|assim que|até|ainda", [ // Spanish and Portuguese
    /\bgracias por (?:postular|aplicar|(?:enviar )?(?:tu|su) (?:postulación|candidatura|solicitud))/i,
    /(?:postulación|candidatura|solicitud) (?:ha sido |fue |se ha )(?:enviad|recibid|registrad)[oa]/i,
    /\bhemos recibido (?:tu|su) (?:postulación|candidatura|solicitud)/i,
    /\bobrigad[oa] (?:por|pela) (?:se candidatar|(?:enviar )?(?:a )?sua candidatura)/i,
    /\bcandidatura (?:foi )?(?:enviada|recebida|registrada|concluída)/i,
    /\brecebemos (?:a )?(?:sua|tua) candidatura/i,
  ]],
  ["zodra|wanneer|als|niet|nadat|voordat|nog", [ // Dutch
    /\b(?:bedankt|dank je(?: wel)?|dank u(?: wel)?|dankjewel) voor (?:(?:je|jouw|uw) sollicitatie|(?:het|je) solliciteren)/i,
    /\bsollicitatie is (?:succesvol |goed )?(?:verzonden|verstuurd|ontvangen)/i,
    /\b(?:je|jouw|uw) sollicitatie (?:goed )?ontvangen/i,
  ]],
  ["när|om|inte|innan|efter", [ // Swedish
    /\btack för (?:din|er) ansökan/i,
    /\bansökan (?:har |är )(?:nu )?(?:skickats|skickad|mottagits|mottagen|tagits emot)/i,
  ]],
  ["når|hvis|ikke|før|etter|efter", [ // Danish and Norwegian
    /\btakk? for (?:din|jeres) (?:ansøgning|søknad)/i,
    /\b(?:ansøgning|søknad(?:en)?)(?: din)? er (?:nu |nå )?(?:sendt|modtaget|mottatt)/i,
  ]],
  ["gdy|po|jeśli|jeżeli|nie|zanim", [ // Polish
    /\bdziękujemy za (?:aplikację|(?:przesłanie|złożenie) aplikacji|(?:przesłanie )?zgłoszeni[ea])/i,
    /\baplikacja została (?:pomyślnie )?(?:wysłana|przesłana|złożona|otrzymana)/i,
  ]],
  ["(?!)", [ // Japanese says it at the end
    /応募(?:いただき|頂き)、?(?:誠に)?ありがとうございま(?:す|した)|応募(?:を受け付け|が完了し)ました(?!ら)/,
  ]],
].map(([notYet, said]) => ({ said, notYet: new RegExp(`(?<!\\p{L})(?:${notYet})(?!\\p{L})`, "iu") }));

/** The words that say it went in, or null. @param {string} text what the page shows now */
export const saysSent = (text) => {
  for (const sentence of text.replace(/[\u2018\u2019]/g, "'").split(/[\n.!?。！？]+/)) {
    const plain = sentence.replace(/\s+/g, " ").trim();
    for (const { said, notYet } of SENT) {
      const found = said.map((words) => plain.match(words)).find(Boolean);
      if (found && !notYet.test(plain.slice(0, found.index))) return found[0];
    }
  }
  return null;
};
