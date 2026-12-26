/** A story for an interview: its parts, and whether it says only what they told. */
import { problems, saysMore, sentences } from './grounding.mjs';
import { shape } from './schema.mjs';

const text = { type: 'string' };
export const STORY = shape({ theme: text, title: text, situation: text, task: text, action: text, result: text, reflection: text, good_for: { ...text, description: 'Two or three topics it answers, such as failure, ownership' } });

const TOLD = ['situation', 'task', 'action', 'result', 'reflection'];
export const storyWords = (story) => (story ? Object.values(story).join('\n') : '');
/** What a new story says beyond what they told. Once it is saved, every later answer may rest on it. */
const addedTo = (story, told) => (story ? TOLD.flatMap((part) => sentences(story[part])).filter((says) => saysMore(says, told)) : []);
/** The story without those sentences. A part with nothing left is theirs to add. */
export const onlyTold = (story, told) => {
  const added = addedTo(story, told);
  return story && { ...story, ...Object.fromEntries(TOLD.map((part) => [part, sentences(story[part]).filter((says) => !added.includes(says)).join(' ') || 'Yours to add'])) };
};
export const storyProblem = (story, told) => {
  const added = addedTo(story, told);
  return added.length ? `the new story says ${added.map((says) => `"${says}"`).join(' and ')}, which they did not tell. Keep to what they said, or write exactly "Yours to add" for that part.` : null;
};
export const storyProblems = (stories, told) => problems(...stories.map((story) => storyProblem(story, told)));
