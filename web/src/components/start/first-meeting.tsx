"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "@/lib/use-router";
import { ClaudeSetup, UseAnother, WorkAccount, type Account } from "@/components/settings/claude";
import { askAccount } from "@/components/shell/use-account";
import { BringBack } from "@/components/you/backup";
import { send } from "@/components/you/post";
import { STOPPED } from "@/lib/stopped";
import { useDraft } from "@/lib/use-draft";
import type { Copy } from "@/lib/you/types";
import { FirstJob } from "./first-job";
import { GiveCv, PROMISE, Reading } from "./give-cv";
import { Introduction } from "./introduction";
import { AskDoor, AtDoor, Coming, type Rounds } from "./door";
import { behind, here, holdOpen, isAhead, isDoor, isWay, place as pageOf, stepAt } from "./looking";
import { Plan } from "./plan";
import { Room } from "./room";
import { asRead, Desk, Picture, Text } from "./sheet";
import { Talk } from "./talk";
import { Title } from "./title";
import type { View } from "./types";

/** Null when it did not save, and undefined when it was changed somewhere else, so that sending the same again is their choice. */
export type Act = (body: Record<string, unknown> | FormData) => Promise<View | null | undefined>;

/** What the history of the browser keeps with each step: its name, the one before it, and how many lie behind it. */
type Place = { meeting?: string; before?: string; depth: number };
const placeIn = (state: Partial<Place> | null): Place => ({ meeting: state?.meeting, before: state?.before, depth: state?.depth ?? 0 });

/** How soon to look again, or null when nothing changes by itself. */
function pace(view: View): number | null {
  if (!("questions" in view)) return null;
  if (view.reading || (view.moment === "reading" && !view.problem) || view.questions.some((q) => q.pending)) return 1_000;
  if (view.planning && (view.moment === "talk" || view.moment === "plan") && view.questions.some((q) => q.id === "where" && q.answered)) return 2_000;
  // Their account is used up. I start again by myself, and this is how the page hears of it.
  if (view.problem?.limit || view.questions.some((q) => q.limit)) return 15_000;
  if (view.moment === "job") {
    const { first } = view;
    // Nothing that fits yet: the search goes on, and what it finds begins an application here.
    if (view.nothing || (first && !first.doing && !first.ready && !first.unfinished)) return 15_000;
    return first && !first.doing && first.cv && first.letter ? null : 2_000;
  }
  return view.look.stage && !["found", "ready"].includes(view.look.stage) ? 4_000 : null;
}

/** The questions on the page that have something of theirs: words, a tap, or the focus. */
const atWork = () => [...document.querySelectorAll<HTMLElement>("[data-asks]")].filter((part) => part.contains(document.activeElement) || part.querySelector("[aria-pressed=true]") || [...part.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")].some((box) => box.value.trim())).map((part) => part.dataset.asks!);

/** The first meeting: their CV, a short talk, and one job. Everything is saved by the app, so this only shows where it is. */
export function FirstMeeting({ initial, claude, copies, rounds }: { /** The kinds of interview, for whoever has one coming. */ rounds: Rounds; initial: View; claude: Pick<Account, "installed" | "old" | "by_hand" | "email" | "no_plan" | "refused" | "work"> | null; copies: Copy[] }) {
  const [view, setView] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Their CV as a picture, and "" while it is drawn. */
  const [paper, setPaper] = useState<string | null>(null);
  const [at, setAt] = useState(() => here(initial));
  const step = stepAt(view, at);
  if (step !== at) setAt(step);
  // Kept, so adding to it does not mean typing it again.
  const [name, setName] = useDraft("first-name");
  const [words, setWords] = useDraft("first-words");
  /** What they gave me beside their CV. It goes with it. */
  const [github, setGithub] = useDraft("first-github");
  const [ai, setAi] = useDraft("first-ai");
  const extra = { github, ai };
  const told = { name, words };
  const setTold = (next: typeof told) => { setName(next.name); setWords(next.words); };
  // Once the first job is here, nothing of it is typed again.
  const over = view.moment === "job";
  useEffect(() => { if (over) for (const key of Object.keys(localStorage)) if (/^callback:(draft|words):first-/.test(key)) localStorage.removeItem(key); }, [over]);
  // Each step is a page of its own and begins at its top, also when Back leads to it.
  useLayoutEffect(() => { window.history.scrollRestoration = "manual"; return () => { window.history.scrollRestoration = "auto"; }; }, []);
  useLayoutEffect(() => { window.scrollTo(0, 0); }, [step, over]);
  const place = useRef<Place>(null);
  // After every render, because a refresh of the page takes the name off again.
  useEffect(() => {
    place.current = { ...(place.current ?? placeIn(window.history.state)), meeting: step };
    if (window.history.state?.meeting !== step) window.history.replaceState({ ...window.history.state, ...place.current }, "");
  });
  useEffect(() => {
    // Nothing of it can be opened again, so Back leads out of it in one press.
    if (over && place.current!.depth) window.history.go(-place.current!.depth);
  }, [over]);
  useEffect(() => {
    const back = (event: PopStateEvent) => { if (!event.state?.meeting) return; place.current = placeIn(event.state); setAt(event.state.meeting); };
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  /** Each step they take is one for the browser too, so its Back does what mine does. `back`: to the step before, and never one more to go back over. */
  const go = useCallback((to: string, back = false) => {
    const { meeting, before, depth } = place.current!;
    if (meeting === to) return;
    if (back && before === to) return window.history.back();
    if (!back) window.history.pushState({ ...(place.current = { meeting: to, before: meeting, depth: depth + 1 }) }, "");
    setAt(to);
  }, []);
  const [account, setAccount] = useState<Account | null>(claude && { ...claude, limits: null, accounts: [] });
  // An older look that lands after a newer move would put the screen back a step.
  const moves = useRef(0);
  /** How often in a row the app did not answer. Once can be a restart. */
  const missed = useRef(0);

  // What stopped may have stopped because nobody is signed in any more.
  const trouble = "questions" in view && (view.problem !== null || view.questions.some((q) => q.limit) || Boolean(view.look.stopped?.limit));
  const check = useCallback(() => askAccount().then(setAccount, () => {}), []);
  useEffect(() => { askAccount(trouble).then(setAccount, () => {}); }, [trouble]);
  useEffect(() => () => { if (paper) URL.revokeObjectURL(paper); }, [paper]);
  const every = pace(view);
  useEffect(() => {
    if (!every) return;
    const timer = setInterval(async () => {
      const move = moves.current;
      const next = await fetch("/api/start", { cache: "no-store" }).then((res) => { missed.current = 0; return res.ok ? (res.json() as Promise<View>) : null; }).catch(() => { missed.current += 1; return null; });
      if (move !== moves.current) return;
      if (next) setView((before) => holdOpen(before, next, atWork()));
      setError((now) => (missed.current > 1 ? STOPPED : now === STOPPED && !missed.current ? null : now));
    }, every);
    return () => clearInterval(timer);
  }, [every]);

  // The logos come while I look, and the page around this one holds them.
  const router = useRouter();
  const known = "questions" in view && view.moment === "job" ? `${view.look.stage} ${view.first?.n}` : null;
  useEffect(() => { if (known) router.refresh(); }, [known, router]);

  // The interview is set up while they wait for it, so I take them there. Whoever comes back later chooses.
  const waited = useRef(false);
  const ready = step === "door" && view.door?.n;
  useEffect(() => {
    if (step === "reading") waited.current = true;
    else if (waited.current && ready) router.push(`/interviews?application=${ready}`);
    if (step !== "reading") waited.current = false;
  }, [step, ready, router]);

  const act: Act = useCallback(async (body) => {
    moves.current += 1;
    setBusy(true);
    setError(null);
    const { data, error: wrong, now } = await send<View>("/api/start", body);
    // What they see beside the sentence has to be what the other window left.
    const next = data ?? (now === undefined ? null : await fetch("/api/start", { cache: "no-store" }).then((res) => (res.ok ? (res.json() as Promise<View>) : null)).catch(() => null));
    moves.current += 1;
    setBusy(false);
    setError(wrong);
    if (next) setView(next);
    return data ?? (now === undefined ? null : undefined);
  }, []);
  const give = async (cv: File | string, own = false) => {
    const form = new FormData();
    form.set(typeof cv === "string" ? "text" : "file", cv);
    if (own) form.set("told", "yes");
    form.set("github", github);
    form.set("ai", ai);
    const next = await act(form);
    if (!next) return;
    go(here(next));
    const drawn = typeof cv !== "string" && /\.pdf$/i.test(cv.name);
    setPaper(drawn ? "" : null);
    if (!drawn) return;
    const picture = await fetch("/api/start/picture", { method: "POST", body: cv }).then((res) => (res.ok ? res.blob() : null)).catch(() => null);
    setPaper(picture && URL.createObjectURL(picture));
  };

  if (account && !(account.installed && account.email) && view.moment !== "job") {
    return (
      <Room>
        <Title className="text-3xl">{!account.installed ? "First, get Claude Code" : account.old ? "First, update Claude Code" : account.no_plan ? "First, a paid Claude plan" : "First, sign in to Claude"}</Title>
        {!("questions" in view) && <p className="mt-3 text-pretty text-lg text-quiet">Then your CV and a few questions. {PROMISE}</p>}
        <div className="mt-6"><ClaudeSetup account={account} onCheck={check} /></div>
      </Room>
    );
  }
  if (account?.work && view.moment === "cv") {
    return (
      <Room>
        <Title className="text-3xl">This looks like your employer&rsquo;s Claude</Title>
        <div className="mt-6"><WorkAccount email={account.email!} place={account.by_hand.place} onCheck={check} onFine={setAccount} /></div>
      </Room>
    );
  }
  /** Agree to it, or answer, and then go where that leads. */
  const on: Act = async (body) => { const next = await act(body); if (next) go(here(next)); return next; };
  const another = "questions" in view;
  // Before the doors: the one for a job they want has the same name as this moment.
  if (view.moment === "job") return <FirstJob view={view} act={act} failed={error && (error === STOPPED ? STOPPED : "I could not load the job.")} />;
  if (isDoor(step)) return <AskDoor key={step} kind={step} door={view.door} rounds={rounds} busy={busy} error={error} act={act} onNext={(next) => { if (next) go(here(next)); }} onBack={() => go(here(view), true)} />;
  if (!another || isWay(step)) return <GiveCv through={!another && account?.email?.includes("@") && <UseAnother place={account.by_hand.place} onCheck={check} className="mt-4">Your CV is saved on this computer. Only Claude gets the text, through <span className="[overflow-wrap:anywhere]">{account.email}</span>.</UseAnother>} found={!another && view.found} more={another ? undefined : view.more} extra={extra} act={act} onExtra={(next) => { setGithub(next.github); setAi(next.ai); }} door={another ? null : view.door} onDoor={another ? undefined : (kind) => go(kind)} way={isWay(step) ? step : "file"} own={!another && words.trim() !== ""} busy={busy} error={error} told={told} back={copies.length > 0 && !another ? <BringBack copies={copies} /> : undefined} onTold={setTold} onWay={go} onDraft={setAt} onGive={give} onExisting={() => void on({ do: "existing", ...extra })} onCancel={another ? () => go(here(view), true) : undefined} />;
  const shared = { view, act, busy, error };
  const anew = (way: "file" | "tell") => go(view.told ? "tell" : way);
  // Their own page as they gave it, for as long as this window has it. After that, what I read in it.
  const sheet = (
    <Desk under={`${view.told ? "Your first CV" : view.file ?? (view.intro ? "The CV I work from" : "What you pasted")}, saved on this computer`}>
      {paper !== null ? <Picture src={paper || null} label="Your CV" /> : <Text>{view.cv ? asRead(view.cv.markdown) : ""}</Text>}
    </Desk>
  );
  const before = behind(view.questions, step).at(-1) ?? "introduction";
  const nth = view.pages ? pageOf(view.questions, step, view.pages.waiting) : "";
  return (
    <Room paper={sheet} first={step !== "door" && view.door?.kind === "interview" && view.door.n && isAhead(view.door) && <Coming door={view.door} />}>
      {step === "reading" ? <Reading {...shared} onAnother={anew} />
        : step === "door" ? <AtDoor door={view.door!} busy={busy} act={act} onRest={() => go("introduction")} />
        : step === "introduction" ? <Introduction {...shared} nth={nth} onRight={() => { if (view.moment === "introduction") void on({ do: "agree" }); else go(here(view)); }} onAnother={() => anew("file")} />
        : step === "plan" ? <Plan {...shared} nth={nth} onNext={() => go(here(view))} onJob={() => go("job")} onBack={() => go(before, true)} />
        : <Talk {...shared} act={on} at={step} nth={nth} onBack={() => go(before, true)} />}
    </Room>
  );
}
