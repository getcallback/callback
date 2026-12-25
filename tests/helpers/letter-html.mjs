/** A plain letter page, for the tests of verify-cv-facts.mjs. */
export const letterHtml = ({ candidate, letter }) => `<html><body><div class="name">${candidate.name}</div>
<div class="role-title">Cover Letter: ${letter.role_title}</div>
<p>Dear Hiring Team,</p>
<p>${letter.opening}</p>
<p>${letter.profile_intro}</p>
<p>Sincerely,<br>${candidate.name}</p></body></html>`;
