const WITH_SCHEME = /^https?:\/\/\S+$/i;
const WITHOUT = /^(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:\/\S*)?$/i;
/** Fewer words than this around a link are a message about the job, and not its post. */
const SHORTEST_POST = 200;

/**
 * What they pasted: a link, the words of a post, or a link with the words under it. A link copied without
 * its https:// is one too. Above other words it must look like more than "Node.js". A friend's short message
 * counts as the one link in it.
 * @param {string} pasted
 */
export function readPasted(pasted) {
  const [top, ...rest] = pasted.trim().split("\n");
  const [first, text] = [top.trim(), rest.join("\n").trim()];
  const bare = WITHOUT.test(first) && (!text || /^www\.|\/.*\d/i.test(first));
  const url = WITH_SCHEME.test(first) ? first : bare ? `https://${first}` : "";
  if (URL.canParse(url)) return { url, text };
  const [link, another] = new Set(pasted.match(/https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]']/gi));
  const message = link && !another && pasted.length - link.length < SHORTEST_POST && URL.canParse(link);
  return message ? { url: link, text: "" } : { url: "", text: pasted.trim() };
}

const NAME_AT_MOST = 60;
/** What a job is called until I have read it: its link without the https://, or its first words. Three in a row must not look the same. @param {string} url @param {string} text */
export function shortName(url, text) {
  const name = url ? url.replace(/^https?:\/\/(?:www\.)?|\/?(?:[?#].*)?$/gi, "") : text.trim().split("\n")[0].trim();
  const cut = name.length > NAME_AT_MOST ? `${name.slice(0, NAME_AT_MOST).trimEnd()}…` : name;
  return url ? cut : `“${cut}”`;
}
