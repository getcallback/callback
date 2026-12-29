import { LEAVES, LEAVES_NOTES } from "@/lib/leaves.mjs";

export function Leaves() {
  return (
    <>
      <dl className="rows border-y border-line wrap-anywhere">
        {LEAVES.map(([who, what]) => (
          <div key={who} className="grid items-baseline gap-x-6 gap-y-1 @sentence:grid-cols-names"><dt className="text-sm font-medium">{who}</dt><dd>{what}</dd></div>
        ))}
      </dl>
      {LEAVES_NOTES.map((note) => <p key={note} className="mt-3">{note}</p>)}
    </>
  );
}
