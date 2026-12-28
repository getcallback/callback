/**
 * Which boxes an answer asks for. An answer that equals one option is that option, comma or not. Otherwise options are read
 * from the front, longest first: "Sales, Marketing, Engineering" can be "Sales, Marketing" and "Engineering". A piece that
 * matches nothing is kept, and the fill then reports the group as not completed.
 *
 * @param {string} value
 * @param {string[]} options
 * @returns {string[]}
 */
export function checkboxSelections(value, options) {
  const tidy = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
  const key = (text) => tidy(text).toLowerCase();
  const known = (Array.isArray(options) ? options : []).map(tidy).filter(Boolean);
  const trimmed = tidy(value);
  if (!trimmed) return [];
  const exact = known.find((option) => key(option) === key(trimmed));
  if (exact) return [exact];

  const sorted = [...known].sort((a, b) => b.length - a.length);
  const wanted = [];
  let rest = trimmed;
  while (rest) {
    const hit = sorted.find((option) => {
      const remaining = key(rest);
      const optionKey = key(option);
      return remaining === optionKey || remaining.startsWith(`${optionKey},`);
    });
    if (!hit) {
      const comma = rest.indexOf(",");
      if (comma === -1) {
        wanted.push(rest);
        break;
      }
      const piece = rest.slice(0, comma).trim();
      if (piece) wanted.push(piece);
      rest = rest.slice(comma + 1).trim();
      continue;
    }
    wanted.push(hit);
    if (key(rest) === key(hit)) break;
    const escaped = hit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const next = rest.replace(new RegExp(`^\\s*${escaped}\\s*,\\s*`, "i"), "");
    if (next === rest) {
      wanted.push(rest);
      break;
    }
    rest = tidy(next);
  }
  return wanted;
}

/**
 * The live option can end in a space where its text was cut at 160 characters. `wanted` is tidied already.
 *
 * @param {string[]} wanted
 * @param {string} option
 * @returns {boolean}
 */
export function checkboxOptionWanted(wanted, option) {
  const shown = String(option ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  return (Array.isArray(wanted) ? wanted : []).some((part) => String(part).toLowerCase() === shown);
}

/**
 * Whether the checkbox ended in the requested state. A box that cannot be read is not an unchecked box, so taking its tick
 * off does not count as done then.
 *
 * @param {(want: boolean, options: {timeout?: number, force?: boolean}) => Promise<void>} setChecked
 * @param {(options: {timeout?: number}) => Promise<boolean>} isChecked
 * @param {boolean} want
 * @returns {Promise<boolean>}
 */
export async function confirmCheckbox(setChecked, isChecked, want) {
  try {
    await setChecked(want, { timeout: 3000 });
    return true;
  } catch {
    try {
      await setChecked(want, { force: true, timeout: 1000 });
    } catch {
      // The read below decides.
    }
    let seen = null;
    try {
      seen = await isChecked({ timeout: 1000 });
    } catch {
      seen = null;
    }
    return seen === want;
  }
}
