import { Button } from "./button";
import { Note } from "./note";

/** Their words are in the box and the same text was changed somewhere else, so both are there and they choose. */
export function Changed({ now, onMine, onOther }: { now: string; onMine: () => void; onOther: () => void }) {
  return (
    <Note className="mt-3" title="This was changed somewhere else after you opened it." action={<span className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" onClick={onMine}>Keep mine</Button><Button size="sm" variant="ghost" onClick={onOther}>Use the other one</Button></span>}>
      <p>Yours is in the box and is not saved yet. The other one says:</p>
      <p tabIndex={0} role="region" aria-label="The other one" className="mt-2 max-h-64 overflow-y-auto whitespace-pre-line break-words text-ink">{now || "Nothing. It is empty there."}</p>
    </Note>
  );
}
