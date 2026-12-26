import type { NewStory } from "@/lib/interviews/types";

const PARTS = [["situation", "The situation"], ["task", "Your job"], ["action", "What you did"], ["result", "What changed"], ["reflection", "What you learned"]] as const;

/** A story, part by part, to read before they keep it. */
export const StoryWords = ({ story }: { story: NewStory }) => <dl className="mt-3 space-y-2 text-sm">{PARTS.map(([part, name]) => <div key={part}><dt className="inline font-semibold">{name}: </dt><dd className="inline">{story[part]}</dd></div>)}</dl>;
