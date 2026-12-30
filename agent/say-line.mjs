/** Other ways to say one line of a CV that is open in the editor. None is offered that the page could not be saved with. */
import { askClaude } from './claude.mjs';
import { otherWays, swapLine, wanted } from './cv-lines.mjs';
import { buildCv, draftFiles, longHeadline, unproven, writerRules } from './cv.mjs';
import { leakedPay, opensAsDuty } from './grounding.mjs';
import { approvedCv, privatePay } from './person.mjs';
import { ownPermit } from './sponsor.mjs';
import { knownOf, theirWords } from './told.mjs';

/**
 * @param {{ page: object, line: string, how: 'stronger' | 'shorter' | 'other', row: { rows: number, last: number }, post?: string, ask?: typeof askClaude }} input `page`: the CV as it is on the screen. `row`: how the line is printed there
 * @returns {Promise<{ text: string, unsure: boolean }[]>} `unsure`: true as far as I can tell, and theirs to check
 */
export async function waysToSay({ page, line, how, row, post = '', ask = askClaude }) {
  const kind = line === page.candidate.title ? 'headline' : line === page.summary ? 'summary' : 'line';
  // A version is put in the place of the line. Without that place nothing would be checked.
  if (kind === 'line' && ![...page.experience.flatMap((job) => job.bullets), ...(page.projects ?? []).flatMap((one) => [one.description, ...(one.bullets ?? [])])].includes(line)) return [];
  const known = knownOf();
  const [ways] = await otherWays([{ line, want: wanted(how, kind, line, row) }], { page, post, known, rules: writerRules(), task: 'say_line', ask });
  const [approved, facts] = [approvedCv(), theirWords(known)];
  // Alone on the page, so that what they are still working on is not held against this line.
  const mine = (bullets) => bullets?.filter((own) => own === line);
  const bare = {
    ...page, candidate: { ...page.candidate, title: approved.candidate.title }, summary: undefined, skills: approved.skills ?? [], awards: [], certifications: [],
    experience: page.experience.map((job) => ({ ...job, bullets: mine(job.bullets) })), projects: (page.projects ?? []).filter((one) => one.description === line || mine(one.bullets)?.length).map((one) => ({ ...one, bullets: mine(one.bullets) })),
  };
  const put = { headline: (text) => ({ ...bare, candidate: { ...bare.candidate, title: text } }), summary: (text) => ({ ...bare, summary: text }), line: (text) => swapLine(bare, line, text) }[kind];
  const checked = await Promise.all(ways.map(async (way) => {
    const text = kind === 'headline' ? way.replaceAll('**', '') : way;
    const only = put(text);
    const { wrong, fresh } = unproven(only, approved, facts, post);
    if (wrong || leakedPay(text, privatePay()) || ownPermit(text) || (kind === 'line' && opensAsDuty([text])) || (kind === 'headline' && longHeadline(text, approved))) return null;
    const draft = draftFiles();
    try {
      const built = await buildCv(only, draft, 0);
      return built.wrong ? null : { text, unsure: fresh.length + built.unsure.length > 0 };
    } finally {
      draft.clear();
    }
  }));
  return checked.filter(Boolean);
}
