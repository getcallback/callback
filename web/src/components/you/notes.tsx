"use client";

import { Fragment, useEffect, useState } from "react";
import { useRouter } from "@/lib/use-router";
import type { DetailKey, FormChanged, NoteKey, Notes as NotesData, Searched } from "@/lib/you/types";
import { MoreTitles } from "@/components/settings/more-titles";
import { Fact, type Refused } from "./fact";
import { send } from "./post";
import { alsoSays, placeName, yearsShown } from "@/lib/you/start.mjs";
import { Press } from "@/components/ui/press";

type Row = { key: Exclude<NoteKey, "pages">; says: string; hint: string; secret?: boolean; long?: boolean; names?: boolean; missing: string };
const WANTS: { title: string; rows: Row[] }[] = [
  { title: "What you look for", rows: [
    { key: "roles", says: "Job titles", hint: "One on each line. I search for these, and for other names companies give the same job.", names: true, missing: "I do not know which jobs you want yet." },
    { key: "rules", says: "Your limits", hint: "One on each line. A job that breaks one goes down the list or to Not for me, and says which.", missing: "None yet." },
  ] },
  { title: "What you need", rows: [
    { key: "goal", says: "Pay to ask for", hint: "For a year, before tax. I write this when an application asks what you expect.", missing: "I do not know what to ask for yet." },
    { key: "floor", says: "Lowest you would take", hint: "I use this to warn you about low pay. I never tell an employer.", secret: true, missing: "Not told yet." },
    { key: "happy", says: "You would be happy with", hint: "I use this when we talk about an offer. I never tell an employer.", secret: true, missing: "Not told yet." },
    { key: "current", says: "What you earn now", hint: "Or what you earned last. I hold an offer against it, and never tell an employer. Leave it empty to keep it to yourself.", secret: true, missing: "Not told yet." },
    { key: "notice", says: "When you can start", hint: "Now, or a month such as June 2027. If you have a job to leave, your notice in days or months.", missing: "Not told yet." },
    { key: "places", says: "Where you will work", hint: "In your own words: remote or not, cities, days in the office.", long: true, missing: "I do not know where you will work yet." },
  ] },
  { title: "Your work", rows: [
    { key: "years", says: "Your experience", hint: "In years or months. A job that asks for a lot more goes under Harder to get.", missing: "Not told yet." },
    { key: "strengths", says: "What you do best", hint: "One on each line. I start letters and CVs with these.", missing: "I do not know what to start with yet." },
  ] },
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

/** For forms alone, so they stand folded under the place they live in. */
const ADDRESS: Row[] = [
  { key: "street", says: "Street", hint: "With the house number. Leave it empty to keep it to yourself.", missing: "Not told yet." },
  { key: "postcode", says: "Postcode", hint: "A ZIP or PIN code goes here too.", missing: "Not told yet." },
  { key: "state", says: "State", hint: "Or the province or county. Leave it empty where nobody uses one.", missing: "Not told yet." },
];
const addressIn = (notes: NotesData) => [notes.street, notes.postcode, notes.state].filter(Boolean).join(", ");

/** What the place they live in now did to their country, which rules, permits and pay go by. */
const countryWords = ({ is, moved }: { is: string; moved: boolean }) => moved ? `Your country is ${placeName(is)} now. Look at “Where you will work” and your work permit too.`
  : is ? `I still have ${placeName(is)} as your country. If you moved to another one, write it after the city.` : "I do not know which country that is in. Write it after the city.";
/** `forms`: the applications that say it too now. `searched`: after a change to the titles or the places, what the search does from then on. Null when there is no search yet. */
type Saved = { notes: NotesData; forms: FormChanged[]; cvs?: number; searched?: Searched | null; /** After a change to where they live: another country, or none that I can tell. */ country?: { is: string; moved: boolean } | null };
const LONG_LIST = 12;
/** "India, Pune and Goa". The two words for a remote job anywhere are for the search, not for them. */
const named = (words: string[]) => new Intl.ListFormat("en-GB").format([...new Set(words.map((word) => (/^(worldwide|global)$/i.test(word) ? "anywhere remote" : word)))]);
/** The places I look in from now on, so that they see if I read them wrong. The words I made of a title are for the search, not for them. */
const searchWords = (key: NoteKey, { looks, stopped }: Searched) => key === "roles" ? "I look for these from now on."
  : `From now on I look in ${looks.length > LONG_LIST ? named([...looks.slice(0, 10), `${looks.length - 10} more`]) : named(looks)}.${stopped.length ? ` I stopped looking in ${named(stopped)}. Jobs I found there before stay in your list.` : ""}`;

/** Each value as it is shown and typed over. */
const shown = (notes: NotesData, key: Row["key"]) => key === "years" ? yearsShown(notes.years) : notes[key];

/** What the user wants, or with `details` how employers reach them. `after`: what else belongs under one of the rows. */
export function Notes({ notes: loaded, details = false, after = {} }: { notes: NotesData; details?: boolean; after?: Partial<Record<NoteKey, React.ReactNode>> }) {
  const router = useRouter();
  const [notes, setNotes] = useState(loaded);
  useEffect(() => setNotes(loaded), [loaded]);
  const [saved, setSaved] = useState<(Saved & { key: NoteKey; before: string | string[]; /** The street of the last city went with it. */ left: boolean }) | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const undo = async () => {
    const { data, error } = await send<Saved>("/api/you/note", { key: saved!.key, value: saved!.before, back: saved!.searched!.was });
    setProblem(error);
    if (!data) return;
    setNotes(data.notes);
    setSaved(null);
    router.refresh();
  };
  const save = (key: Row["key"]) => async (value: string | string[], from?: string): Promise<Refused> => {
    const { data, error, now } = await send<Saved>("/api/you/note", { key, value, from });
    if (!data) return { error, now };
    setNotes(data.notes);
    setSaved({ ...data, key, before: shown(notes, key), left: key === "location" && Boolean(addressIn(notes)) && !addressIn(data.notes) });
    if (data.searched || data.country?.moved) router.refresh(); // the search and the permits are shown further down
    return null;
  };
  /** Added to the titles as they are now, whatever this window still shows. */
  const addTitle = async (title: string, titles = notes.roles): Promise<string | null> => {
    const refused = await save("roles")([...titles, title], titles.join("\n"));
    return refused?.now !== undefined ? addTitle(title, refused.now.split("\n")) : refused?.error ?? null;
  };
  const list = (rows: Row[]) => (
    <dl className="rows">
      {rows.filter(({ key }) => key !== "happy" || notes.happy).map(({ key, secret, ...row }) => (
        <Fragment key={key}>
          <Fact {...row} note={secret ? "Private" : key === "years" && notes.doctorate ? "Your doctorate is counted in it" : undefined} value={shown(notes, key)} onOpen={() => { setSaved(null); setProblem(null); }} save={save(key)}>
            {saved?.key === key && (
              <p data-said className="mt-1 text-pretty text-sm">
                <span className="font-medium text-good">Saved.</span>{saved.cvs ? ` I am ${shown(saved.notes, key).length ? "putting it on" : "taking it off"} ${saved.cvs === 1 ? "your CV" : `your ${saved.cvs} unsent CVs`} now.` : ""}{saved.forms.length > 0 && ` ${alsoSays(saved.forms)}`}{saved.searched && ` ${searchWords(key, saved.searched)}`}{saved.country && ` ${countryWords(saved.country)}`}{saved.left && " I took out your old address. Tell me the new one below, if you want it on forms."}
                {saved.searched && <> <Press type="button" onClick={undo} className="link min-h-8 finger:min-h-11">Undo</Press></>}
              </p>
            )}
            {saved?.key === key && problem && <p role="alert" className="mt-1 text-sm font-medium text-problem">{problem}</p>}
            {key === "roles" && <MoreTitles has={notes.roles} onAdd={addTitle} />}
          </Fact>
          {key === "location" && (
            <div className="group grid items-baseline gap-x-6 gap-y-1 @sentence:grid-cols-names">
              <dt className="text-sm text-quiet">Address</dt>
              <dd className="min-w-0">
                <details>
                  <summary className="wrap-anywhere">{addressIn(notes) || <span className="text-quiet">Not told yet.</span>}</summary>
                  <p className="mt-1 text-pretty text-sm text-quiet">Only forms ask for this. I never put it on a CV or in a letter.</p>
                  {list(ADDRESS)}
                </details>
              </dd>
            </div>
          )}
          {after[key]}
        </Fragment>
      ))}
    </dl>
  );
  if (details) return list(DETAILS);
  return <div className="space-y-10">{WANTS.map(({ title, rows }) => <section key={title}><h2 className="text-lg font-semibold">{title}</h2>{list(rows)}</section>)}</div>;
}
