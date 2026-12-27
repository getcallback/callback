/** The states of the tracker, in the user's words. @type {[string, string][]} */
export const STATUSES = [["Evaluated", "Not applied yet"], ["Applied", "Applied"], ["Responded", "They replied"], ["Assessment", "Their test"], ["Interview", "Interviewing"], ["Offer", "Offer"], ["Hired", "Signed"], ["Rejected", "They said no"], ["Discarded", "I closed it"], ["SKIP", "Not for me"]];

/** @param {unknown} status @param {boolean} [keeps] they stay where they work, and nobody signs for a new job */
export const statusName = (status, keeps = false) => (keeps && status === "Hired" ? "I am staying" : null) ?? STATUSES.find(([id]) => id.toLowerCase() === String(status).toLowerCase())?.[1] ?? String(status);
