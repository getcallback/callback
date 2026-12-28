/**
 * Where a report's own `## Machine Summary` is. The job post stands in the report word for word and can hold such a
 * heading itself, so the first one is not always the right one.
 *
 * A summary before "## Job Description" is the report's own. Without one there, it is the last in the file.
 * Before the post, a heading in a code fence is an example and is left out. After it, the last heading counts and is
 * refused when a fence is open: the post can open a fence and never close it, and hide the real heading that way.
 */

const SUMMARY_HEADING = /^##[ \t]*Machine Summary[ \t]*\r?$/i;
const JD_HEADING = /^##[ \t]+Job Description\b/i;
const FENCE_MARK = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const YAML_OPEN = /^ {0,3}(`{3,})[ \t]*(?:ya?ml[ \t]*)?\r?$/i;
const CLOSE = /^ {0,3}(`{3,})[ \t]*\r?$/;

/**
 * Where the heading starts, or -1.
 * @param {string} markdown
 * @returns {number}
 */
export function machineSummaryStart(markdown) {
  const text = String(markdown ?? '');
  let offset = 0;
  let fence = null;
  let afterArchive = false;
  let last = -1;
  let lastFenced = false;
  for (const line of text.split('\n')) {
    const mark = line.match(FENCE_MARK);
    if (afterArchive && SUMMARY_HEADING.test(line)) {
      last = offset;
      lastFenced = fence !== null;
    }
    if (fence) {
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = null;
    } else if (mark) {
      fence = mark[1];
    } else if (!afterArchive && SUMMARY_HEADING.test(line)) {
      return offset;
    } else if (JD_HEADING.test(line)) {
      afterArchive = true;
    }
    offset += line.length + 1;
  }
  return lastFenced ? -1 : last;
}

/**
 * The YAML block under that heading and its place in the text, or null. Only empty lines may stand between the two,
 * and the fence is ```yaml, ```yml or has no name. A file with CRLF keeps the last \r.
 * @param {string} markdown
 * @returns {{ body: string, start: number, end: number } | null}
 */
export function machineSummaryFence(markdown) {
  const text = String(markdown ?? '');
  const heading = machineSummaryStart(text);
  if (heading < 0) return null;
  let at = text.indexOf('\n', heading) + 1;
  let open = null;
  let start = -1;
  while (at > 0 && at <= text.length) {
    const eol = text.indexOf('\n', at);
    const line = text.slice(at, eol < 0 ? text.length : eol);
    if (open) {
      const close = line.match(CLOSE);
      if (close && close[1].length >= open.length) {
        const end = Math.max(start, at - 1);
        return { body: text.slice(start, end), start, end };
      }
    } else if (line.trim()) {
      const mark = line.match(YAML_OPEN);
      if (!mark) return null;
      open = mark[1];
      start = eol < 0 ? text.length : eol + 1;
    }
    if (eol < 0) break;
    at = eol + 1;
  }
  return null;
}
