/** The name a company's logo is saved under, whatever the spelling around it. @param {string} name */
export const logoKey = (name) => name.replace(/\s*\([^()]*\)\s*$/, "").normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
