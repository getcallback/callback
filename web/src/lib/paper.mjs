/** The PDF behind the address of a link to it or of a picture of its first page, or null when it is something else. @param {string | null | undefined} address */
export function paperIn(address) {
  const [path, query = ""] = (address ?? "").split("?");
  if (!/^\/api\/(?:cv-page|applications\/\d+\/file)$/.test(path)) return null;
  const which = query.split("&").filter((one) => /^(?:letter|n=\d+)$/.test(one)).join("&");
  return which ? `${path}?${which}` : path;
}
