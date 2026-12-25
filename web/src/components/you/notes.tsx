"use client";

import { Fragment, useEffect, useState } from "react";
import { useRouter } from "@/lib/use-router";
import type { DetailKey, NoteKey, Notes as NotesData, Searched } from "@/lib/you/types";
import { useOnce } from "@/lib/use-once";
import { Fact } from "./fact";
import { send } from "./post";

type Row = { key: Exclude<NoteKey, "years">; says: string; hint: string; secret?: boolean; long?: boolean; missing: string };
const WANTS: Row[] = [
  { key: "roles", says: "You are looking for", hint: "One job title on each line.", missing: "I do not know which jobs you want yet." },
  { key: "places", says: "You will work", hint: "In your own words: remote or not, cities, days in the office.", long: true, missing: "I do not know where you will work yet." },
  { key: "goal", says: "I ask for", hint: "The pay you want. I may say this to an employer.", missing: "I do not know what to ask for yet." },
  { key: "floor", says: "You will not take less than", hint: "I use this to warn you about low pay. I never tell an employer.", secret: true, missing: "Not told yet." },
  { key: "happy", says: "You would say yes to", hint: "I use this when we talk about an offer. I never tell an employer.", secret: true, missing: "Not told yet." },
  { key: "notice", says: "You can start", hint: "Your notice in days or months, or when you can start, such as June 2027. If you have no job now, write “not working”.", missing: "Not told yet." },
  { key: "rules", says: "Your limits", hint: "One rule on each line. A job that breaks one is scored as not a match.", missing: "No hard rules yet." },
  { key: "strengths", says: "I start with", hint: "What you do better than most, one on each line. I start letters and CVs with these.", missing: "I do not know what to start with yet." },
];

const DETAILS: (Row & { key: DetailKey })[] = [
  { key: "name", says: "Name", hint: "As it should read on your CV.", missing: "Not told yet." },
  { key: "email", says: "Email", hint: "Where employers write to you.", missing: "Not told yet." },
  { key: "phone", says: "Phone", hint: "With the country code. Leave it empty to keep it off your CV.", missing: "Not on your CV." },
  { key: "location", says: "You live in", hint: "City and country.", missing: "Not told yet." },
  { key: "linkedin", says: "LinkedIn", hint: "The link to your profile.", missing: "Not on your CV." },
  { key: "github", says: "GitHub", hint: "The link to your profile.", missing: "Not on your CV." },
  { key: "portfolio", says: "Website", hint: "Your own site or portfolio.", missing: "Not on your CV." },
];

/** `searched`: after a change to the titles or the places, what the search does from then on. Null when there is no search yet. */
type Saved = { notes: NotesData; moved: number; cvs?: number; searched?: Searched | null };
/** "India, Pune and Goa". The two words for a remote job anywhere are for the search, not for them. */
const named = (words: string[]) => new Intl.ListFormat("en-GB").format([...new Set(words.map((word) => (/^(worldwide|global)$/i.test(word) ? "anywhere remote" : word.replace(" + ", " with "))))]);
/** What I look for from now on, and what I no longer do. A place among many others is in the list further down. */
const searchWords = (key: NoteKey, { looks, stopped }: Searched) => [
  key === "roles" ? `From the next search on I look for a job title that has any of these words: ${named(looks)}.` : `From the next search on I look in ${looks.length > 12 ? `${named(looks.slice(0, 10))}, and the other places in the list below` : named(looks)}.`,
  stopped.length ? `I stopped looking ${key === "roles" ? "for" : "in"} ${named(stopped)}.` : key === "roles" ? "All I looked for before is still there." : "",
].filter(Boolean).join(" ");

/** What the user wants, or with `details` how employers reach them. `children` goes under where they will work. */
export function Notes({ notes: loaded, details = false, children }: { notes: NotesData; details?: boolean; children?: React.ReactNode }) {
  const router = useRouter();
  const [notes, setNotes] = useState(loaded);
  useEffect(() => setNotes(loaded), [loaded]);
  const [saved, setSaved] = useState<(Saved & { key: NoteKey; before: string | string[] }) | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const once = useOnce();
  const undo = () => once(async () => {
    const { data, error } = await send<Saved>("/api/you/note", { key: saved!.key, value: saved!.before, back: saved!.searched!.was });
    setProblem(error ?? null);
    if (!data) return;
    setNotes(data.notes);
    setSaved(null);
    router.refresh();
  });
  return (
    <dl className="rows">
      {(details ? DETAILS : WANTS).map(({ key, secret, ...row }) => (
        <Fragment key={key}>
          <Fact
            {...row} note={secret ? "Only you see this" : undefined} value={notes[key]} onOpen={() => { setSaved(null); setProblem(null); }}
            save={async (value, from) => {
              const { data, error, now } = await send<Saved>("/api/you/note", { key, value, from });
              if (!data) return { error, now };
              setNotes(data.notes);
              setSaved({ ...data, key, before: notes[key] });
              if (data.searched) router.refresh(); // the search is shown further down
              return null;
            }}
          >
            {saved?.key === key && (
              <p data-said className="mt-1 text-pretty text-sm">
                <span className="font-medium text-good">Saved.</span>{saved.moved > 0 && ` I changed the number in ${saved.moved} other ${saved.moved === 1 ? "place" : "places"} too.`}{saved.cvs ? ` I am putting it on ${saved.cvs === 1 ? "your CV" : `your ${saved.cvs} unsent CVs`} now.` : ""}{saved.searched && ` ${searchWords(key, saved.searched)}`}
                {saved.searched && <> <button type="button" onClick={undo} className="link min-h-8 max-md:min-h-11">Take this back</button></>}
              </p>
            )}
            {saved?.key === key && problem && <p role="alert" className="mt-1 text-sm font-medium text-problem">{problem}</p>}
          </Fact>
          {key === "places" && children}
        </Fragment>
      ))}
    </dl>
  );
}
