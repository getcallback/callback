import { NextResponse } from "next/server";
import { tooLong } from "@/lib/cv/upload.mjs";
import { readJsonObject } from "@/lib/json-body";
import { movedOn } from "@/lib/kept-words.mjs";
import { readPay, sayMoney, tellsOtherPay, tidyPay } from "@/lib/money.mjs";
import { ADDRESS, DETAILS, KEYS, LISTS, noSuchDay, startWhen, yearsOf } from "@/lib/you/notes.mjs";
import { tooLoose } from "@/lib/you/search.mjs";
import { followWish, listBusy, payCurrency, readPerson, readPortals, saveDetail, saveNote, savePicked } from "@/lib/you/server";
import { isEmail, isLinkedIn, tidyLink, yearsShown } from "@/lib/you/start.mjs";
import type { DetailKey, NoteKey, Notes, SearchWas } from "@/lib/you/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** I read each of these with every job, so a line of them stays short. */
const LONGEST = 500, MOST = 30;
const line = (value: unknown) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");
const no = (error: string) => NextResponse.json({ error }, { status: 400 });

const isLink = (value: string) => /^\S+\.\S+$/.test(value) && URL.canParse(/^https?:/.test(value) ? value : `https://${value}`);

/** What is wrong with a contact detail, or null. A phone and the links may be left out. */
function wrongDetail(key: DetailKey, value: string): string | null {
  if (key === "name" || key === "location") return value ? null : "Write something first.";
  if (key === "email") return isEmail(value) ? null : "That email address does not look right.";
  if (!value) return null;
  if (key === "phone") return /^\+?[\d\s().-]+$/.test(value) && value.replace(/\D/g, "").length >= 7 ? null : "That phone number does not look right.";
  if (key === "linkedin" && !isLinkedIn(value)) return "That is not a LinkedIn link. It looks like linkedin.com/in/your-name.";
  return isLink(value) ? null : "That does not look like a web address.";
}

/** What is wrong with a pay figure, or null. */
function wrongPay(key: "goal" | "floor" | "happy" | "current", value: string, now: Notes): string | null {
  const read = (words: string) => readPay(words, { home: payCurrency(), own: true });
  const said = read(value);
  if (!said) return `Write it as a number, such as ${payCurrency() === "INR" ? "₹40 lakh" : sayMoney(80_000, payCurrency() ?? "USD")} a year.`;
  if (!said.low) return "I cannot tell what that comes to in a year before tax. Write the pay before tax with its currency, and add “a month” if it is for a month.";
  // This goes on forms as it stands, so a second amount, such as what they earn now, would go with it.
  const own = key === "happy" || key === "current";
  if (!own && tellsOtherPay(said.rest)) return "Write one amount. I put it on forms in your words, so leave out what you earn now.";
  const [ask, least] = [key === "goal" ? value : now.goal, key === "floor" ? value : now.floor];
  const [most, lowest] = [read(ask), read(least)];
  if (own || !most?.low || !lowest?.low || most.currency !== lowest.currency || most.high >= lowest.low) return null;
  return key === "goal" ? `That is less than the lowest you would take, ${least}. Change that one first.` : `That is more than you ask for, ${ask}. Change that one first.`;
}

/** Save the titles or the places they want, and change what the search looks for with them. The search goes first: when it is busy, nothing is saved, and they can try the same again. */
async function saveWish(now: Notes, change: { roles: string[] } | { places: string }, back?: SearchWas) {
  try {
    const searched = await followWish(now, change, back);
    const [[key, value]] = Object.entries(change);
    const picked = "places" in change ? await savePicked(now.places, change.places, back) : {};
    return NextResponse.json({ ...(await saveNote(key as NoteKey, value)), searched: searched && { ...searched, was: { ...searched.was, ...picked } } });
  } catch (err) {
    if (listBusy(err)) return NextResponse.json({ error: listBusy(err) }, { status: 503 });
    throw err;
  }
}

/** The lists of the search as they were before a change, which the page got with it and sends to take the change back. */
function listsIn(value: unknown): SearchWas | undefined {
  const lists = ["titles", "block", "places", "city", "work_in", "taken_out"].flatMap((name) => { const list = (value as Record<string, unknown> | null)?.[name]; return Array.isArray(list) ? [[name, [...new Set(list.map(line).filter(Boolean))].slice(0, 200)]] : []; });
  const back = Object.fromEntries(lists) as SearchWas;
  // An empty list would let every job through.
  return (back.titles ?? back.places)?.length ? back : undefined;
}

/** Change one thing the agent knows about the user. `from`: what their window showed when they began. */
export async function POST(req: Request) {
  const body = await readJsonObject<{ key?: unknown; value?: unknown; from?: unknown; back?: unknown }>(req);
  const key = body?.key as NoteKey;
  if (!KEYS.includes(key)) return no("I do not keep a note like that.");
  const now = await readPerson();
  if (!now) return NextResponse.json({ error: "Set up your profile first, on the start page." }, { status: 409 });
  // The forms and the search follow what is saved here. With a search I cannot read, the change would stop halfway.
  const search = await readPortals();
  if (search && "error" in search) return NextResponse.json({ error: search.error }, { status: 409 });
  const long = [body?.value].flat().map((value) => tooLong(line(value), LONGEST)).find(Boolean);
  if (long) return no(long);
  const years = key === "years" ? yearsOf(line(body?.value)) : null;
  const other = key === "years" ? movedOn(body?.from, yearsShown(now.years), yearsShown(years)) : movedOn(body?.from, now[key], body?.value);
  if (other) return NextResponse.json(other, { status: 409 });
  if (key === "years") {
    if (years === null) return no("Give your years of experience as a number.");
    return NextResponse.json(await saveNote(key, years));
  }
  if (key === "pages") return body?.value === 1 || body?.value === 2 ? NextResponse.json(await saveNote(key, body.value)) : no("A CV is one page or two.");
  if (key === "notice") {
    const said = line(body?.value);
    if (startWhen(said) === null) return no(noSuchDay(said) || "Write when you can start, such as now or June 2027. If you have a job to leave, write your notice, such as 60 days or 2 months.");
    return NextResponse.json(await saveNote(key, said));
  }
  if (LISTS.includes(key)) {
    const list = Array.isArray(body?.value) ? [...new Set(body.value.map(line).flatMap((text) => (key === "roles" ? text.split(/\s*[,;]\s*/) : text)).filter(Boolean))] : null;
    if (!list || (!list.length && key === "roles")) return no("Keep at least one, so I know what to look for.");
    if (list.length > MOST) return no(`That is more than I can go by. Keep the ${MOST} that matter most.`);
    if (key !== "roles") return NextResponse.json(await saveNote(key, list));
    const loose = tooLoose(list);
    return loose ? no(`I cannot search for “${loose}”. Write the whole job title.`) : saveWish(now, { roles: list }, listsIn(body?.back));
  }
  const value = tidyLink(line(body?.value), key);
  if (DETAILS.includes(key)) {
    const wrong = wrongDetail(key as DetailKey, value);
    return wrong ? no(wrong) : NextResponse.json(await saveDetail(key as DetailKey, value));
  }
  if (!value && key === "current") return NextResponse.json(await saveNote(key, value)); // they would rather not say
  if ((ADDRESS as readonly string[]).includes(key)) return key === "postcode" && value && !/\d/.test(value) ? no("That postcode does not look right.") : NextResponse.json(await saveNote(key, value));
  if (!value) return no("Write something first.");
  if (key === "places") return saveWish(now, { places: value }, listsIn(body?.back));
  if (key === "goal" || key === "floor" || key === "happy" || key === "current") {
    const wrong = wrongPay(key, value, now);
    if (wrong) return no(wrong);
    return NextResponse.json(await saveNote(key, tidyPay(value, { home: payCurrency(), own: true })));
  }
  return NextResponse.json(await saveNote(key, value));
}
