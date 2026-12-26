import { LEAVES, LEAVES_NOTES } from "@/lib/leaves.mjs";

/** `remove`: the line that uninstalls, and where it is typed. */
export function Leaves({ remove, place }: { remove: string; place: string }) {
  return (
    <>
      <dl className="rows border-y border-line">
        {LEAVES.map(([who, what]) => (
          <div key={who} className="grid items-baseline gap-x-6 gap-y-1 sm:grid-cols-names"><dt className="text-sm font-medium">{who}</dt><dd>{what}</dd></div>
        ))}
      </dl>
      {LEAVES_NOTES.map((note) => <p key={note} className="mt-3">{note}</p>)}
      <p className="mt-3">To delete everything, run <code className="break-words">{remove}</code> in {place}, and say no when it asks whether to keep your files. The older versions I keep of your CV and profile go with them.</p>
    </>
  );
}
