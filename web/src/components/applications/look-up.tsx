import { Fold } from "@/components/ui/fold";

/** `state`: what is left for them in it. `about`: a fact worth seeing before it is opened. */
export type Part = { id: string; name: string; state?: string; about?: string | null; open?: boolean; body: React.ReactNode };

/** The words of its title, laid out by the line they stand in: the name, a heading to go to, and what matters about it at the far end. */
const Named = ({ part: { name, state, about } }: { part: Part }) => <><h2>{name}</h2>{(state || about) && <span className="flex flex-wrap gap-x-3 text-sm font-normal text-quiet">{state && <span className="text-careful">{state}</span>}{about && <span>{about}</span>}</span>}</>;

/** A part to look up: its name, and the rest when they open it. */
export const LookUp = ({ part }: { part: Part }) => (
  <Fold open={part.open} title={<Named part={part} />}><div id={part.id} className="scroll-mt-24">{part.body}</div></Fold>
);
