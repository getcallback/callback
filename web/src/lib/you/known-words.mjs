/** Who they know at a company, in one line: "You know Noor Ashby and 2 more there". The one who can help most is first. @param {string[]} names */
export const youKnow = ([first, ...more]) => `You know ${first}${more.length === 1 ? ` and ${more[0]}` : more.length ? ` and ${more.length} more` : ""} there`;
/** @param {{ from: number | null, to: number | null }} years */
export const workedThere = ({ from, to }) => (to === null ? "You worked there before" : from === to ? `You worked there in ${from}` : `You worked there from ${from} to ${to}`);
