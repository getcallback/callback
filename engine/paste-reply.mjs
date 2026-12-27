/**
 * paste-reply.mjs: reads a reply the person pastes, with no mail connection.
 *
 * The header lines are optional, and a blank line separates them from the body:
 *   Subject: <subject line>
 *   From: <sender email or name>
 *
 *   <body text, any number of lines>
 *
 * Without "Subject:" and "From:" lines, the whole text is the body and the
 * subject is left blank. What the reply means is for classifyReply() in
 * reply-matcher.mjs.
 */

/**
 * Parse a pasted email: optional "Subject:"/"From:" header lines,
 * an optional blank separator line, then the body (everything else).
 * Exported for direct unit testing.
 */
export function parseFileInput(raw) {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  let subject = '';
  let from = '';
  let i = 0;
  while (i < lines.length) {
    const subjMatch = /^Subject:\s*(.*)$/i.exec(lines[i]);
    const fromMatch = /^From:\s*(.*)$/i.exec(lines[i]);
    if (subjMatch) {
      subject = subjMatch[1].trim();
      i++;
      continue;
    }
    if (fromMatch) {
      from = fromMatch[1].trim();
      i++;
      continue;
    }
    break;
  }
  if (lines[i] === '') i++; // skip a single blank header/body separator
  const body = lines.slice(i).join('\n').trim();
  return { subject, from, body };
}

// No real email message ID exists on the manual path — synthesize a unique one
// from a timestamp + short random suffix so two pastes in the same millisecond
// can never collide.
function nextMessageId() {
  return `pasted-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Normalize raw {subject, from, body} into the shape reply-matcher.mjs reads. Exported for direct unit testing.
 */
export function normalizeCandidate({ subject, from, body }) {
  return {
    message_id: nextMessageId(),
    from: from || '',
    subject: subject || '',
    body_snippet: body || '',
    // What the reply means is for reply-matcher.mjs to say (see the header).
    signal: null,
  };
}
