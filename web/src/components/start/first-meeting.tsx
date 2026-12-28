"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "@/lib/use-router";
import { ClaudeSetup, type Account } from "@/components/settings/claude";
import { askAccount } from "@/components/shell/use-account";
import { Wordmark } from "@/components/shell/wordmark";
import { BringBack } from "@/components/you/backup";
import { send } from "@/components/you/post";
import { cn } from "@/lib/cn";
import { STOPPED } from "@/lib/stopped";
import { useDraft } from "@/lib/use-draft";
import type { Copy } from "@/lib/you/types";
import { FirstJob } from "./first-job";
import { GiveCv, PROMISE, Reading } from "./give-cv";
import { Introduction } from "./introduction";
import { here, isWay, stepAt } from "./looking";
import { Plan } from "./plan";
import { Talk } from "./talk";
import { Sheet } from "./sheet";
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
  if (view.reading || view.questions.some((q) => q.pending)) return 1_000;
  // Their account is used up. I start again by myself, and this is how the page hears of it.
  if (view.problem?.limit || view.questions.some((q) => q.limit)) return 15_000;
  if (view.moment === "job") {
    const { first } = view;
    if (view.nothing) return null;
    // One that was not good enough gets no papers.
    return first && !first.doing && ((first.cv && first.letter) || !(first.ready || first.unfinished)) ? null : 2_000;
  }
  return view.look.stage && !["found", "ready"].includes(view.look.stage) ? 4_000 : null;
}

/** The first meeting: their CV, a short talk, and one job. Everything is saved by the app, so this only shows where it is. */
export function FirstMeeting({ initial, claude, copies }: { initial: View; claude: Pick<Account, "installed" | "old" | "by_hand"> & { signedIn: boolean } | null; copies: Copy[] }) {
  const [view, setView] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Their CV as a picture, and "" while it is drawn, so that nothing beside it moves when it is there. */
  const [paper, setPaper] = useState<string | null>(null);
  const [at, setAt] = useState(() => here(initial));
  const step = stepAt(view, at);
  if (step !== at) setAt(step);
  // Kept, so adding to it does not mean typing it again.
  const [name, setName] = useDraft("first-name");
  const [words, setWords] = useDraft("first-words");
  const told = { name, words };
  const setTold = (next: typeof told) => { setName(next.name); setWords(next.words); };
  // Once the first job is here, nothing of it is typed again.
  const over = view.moment === "job";
  useEffect(() => { if (over) for (const key of Object.keys(localStorage)) if (/^callback:(draft|words):first-/.test(key)) localStorage.removeItem(key); }, [over]);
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
  const [account, setAccount] = useState<Account | null>(claude && { installed: claude.installed, old: claude.old, email: claude.signedIn ? "Signed in" : null, limits: null, accounts: [], by_hand: claude.by_hand });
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
      if (next) setView(next);
      setError((now) => (missed.current > 1 ? STOPPED : now === STOPPED && !missed.current ? null : now));
    }, every);
    return () => clearInterval(timer);
  }, [every]);

  // The logos come while I look, and the page around this one holds them.
  const router = useRouter();
  const known = "questions" in view && view.moment === "job" ? `${view.look.stage} ${view.first?.n}` : null;
  useEffect(() => { if (known) router.refresh(); }, [known, router]);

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
        <Title>{!account.installed ? "First, get Claude Code" : account.old ? "First, update Claude Code" : "First, sign in to Claude"}</Title>
        {!("questions" in view) && <p className="mt-3 max-w-sentence text-pretty text-lg text-quiet">Then give me your CV and answer a few questions. {PROMISE}</p>}
        <div className="mt-6"><ClaudeSetup account={account} onCheck={check} /></div>
      </Room>
    );
  }
  /** Agree to it, or answer, and then go where that leads. */
  const on: Act = async (body) => { const next = await act(body); if (next) go(here(next)); return next; };
  const another = "questions" in view;
  if (!another || isWay(step)) return <Room>{copies.length > 0 && !another && <BringBack copies={copies} />}<GiveCv found={!another && view.found} way={isWay(step) ? step : "file"} own={!another && words.trim() !== ""} busy={busy} error={error} told={told} onTold={setTold} onWay={go} onDraft={setAt} onGive={give} onExisting={() => void on({ do: "existing" })} onCancel={another ? () => go(here(view), true) : undefined} /></Room>;
  if (view.moment === "job") return <FirstJob view={view} />;
  const shared = { view, act, busy, error };
  const anew = (way: "file" | "tell") => go(view.told ? "tell" : way);
  if (step === "reading") return <Room paper={paper}><Reading {...shared} onAnother={anew} /></Room>;
  if (step === "introduction") return <Room paper={paper}><Introduction {...shared} onRight={() => { if (view.moment === "introduction") void on({ do: "agree" }); else go(here(view)); }} onAnother={() => anew("file")} /></Room>;
  if (step === "plan") return <Room><Plan {...shared} onStart={() => go("introduction", true)} /></Room>;
  return <Room><Talk {...shared} act={on} at={step} onBack={(to) => go(to, true)} /></Room>;
}

/** One quiet page with nothing beside it but, at first, their own CV. The menu comes with the first job. */
function Room({ paper, children }: { paper?: string | null; children: React.ReactNode }) {
  return (
    <div data-meeting className="page-edge page-top pb-24"><div className={cn("mx-auto max-w-sentence", paper != null && "lg:max-w-page")}>
      <header className="mb-10"><Wordmark /></header>
      <div className={cn(paper != null && "lg:grid lg:grid-cols-aside lg:gap-12")}>
        <div className="min-w-0">{children}</div>
        {paper != null && <Sheet src={paper || null} label="Your CV" className="hidden lg:block" />}
      </div>
    </div></div>
  );
}
