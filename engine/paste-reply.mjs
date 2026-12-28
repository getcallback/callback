// What an email program writes over a mail, in English, German, French, Spanish, Portuguese, Italian and Dutch.
const headline = (names) => new RegExp(`^[*_]*(?:${names})[*_]*\\s?:[*_]*\\s*(.*)$`, 'i');
const SUBJECT = headline('Subject|Betreff|Objet|Asunto|Assunto|Oggetto|Onderwerp');
const FROM = headline('From|Von|De|Da|Van');
const REST = headline('To|An|À|A|Para|Aan|B?Cc|Reply-To|Date|Sent|Datum|Gesendet|Envoyé|Fecha|Enviad[oa]|Data|Inviato|Verzonden');

/**
 * Reads a reply the person pastes. The lines of its head ("From:", "Betreff:") are optional, and the first other line ends them.
 * What the reply means is for classifyReply() in reply-matcher.mjs.
 */

export function parseFileInput(raw) {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  let subject = '';
  let from = '';
  let i = 0;
  while (i < lines.length) {
    const [subjMatch, fromMatch] = [SUBJECT.exec(lines[i]), FROM.exec(lines[i])];
    if (subjMatch) subject = subjMatch[1].trim();
    else if (fromMatch) from = fromMatch[1].trim();
    // Without a sender above it, "Date: Thursday" can be what they wrote.
    else if (!(from && REST.test(lines[i]))) break;
    i++;
  }
  if (lines[i] === '') i++; // skip a single blank header/body separator
  const body = lines.slice(i).join('\n').trim();
  return { subject, from, body };
}

// A pasted mail has no id. The random part keeps two pastes in the same millisecond apart.
function nextMessageId() {
  return `pasted-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** The shape that reply-matcher.mjs reads. */
export function normalizeCandidate({ subject, from, body }) {
  return {
    message_id: nextMessageId(),
    from: from || '',
    subject: subject || '',
    body_snippet: body || '',
    signal: null,
  };
}
