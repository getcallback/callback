/** Who they know at a company, in one line: "You know Noor Ashby and 2 more there". The one who can help most is first. @param {string[]} names */
export const youKnow = ([first, ...more]) => `You know ${first}${more.length === 1 ? ` and ${more[0]}` : more.length ? ` and ${more.length} more` : ""} there`;
