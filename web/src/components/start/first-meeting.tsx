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
import { Plan } from "./plan";
import { Talk } from "./talk";
import { Sheet } from "./sheet";
import { Title } from "./title";
import type { View } from "./types";

/** Null when it did not save, and undefined when it was changed somewhere else, so that sending the same again is their choice. */
export type Act = (body: Record<string, unknown> | FormData) => Promise<View | null | undefined>;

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
  const [another, setAnother] = useState<"file" | "tell" | null>(null);
  // Kept, so adding to it does not mean typing it again.
  const [name, setName] = useDraft("first-name");
  const [words, setWords] = useDraft("first-words");
  const told = { name, words };
  const setTold = (next: typeof told) => { setName(next.name); setWords(next.words); };
  // Once the first job is here, nothing of it is typed again.
  const over = view.moment === "job";
  useEffect(() => { if (over) for (const key of Object.keys(localStorage)) if (/^callback:(draft|words):first-/.test(key)) localStorage.removeItem(key); }, [over]);
  const [back, setBack] = useState(false);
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
    if (!(await act(form))) return;
    setAnother(null);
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
  if (!("questions" in view) || another) return <Room>{copies.length > 0 && !another && <BringBack copies={copies} />}<GiveCv found={!another && "found" in view && view.found} own={"told" in view ? view.told || another === "tell" : words.trim() !== ""} busy={busy} error={error} told={told} onTold={setTold} onGive={give} onExisting={() => void act({ do: "existing" })} onCancel={another ? () => setAnother(null) : undefined} /></Room>;
  if (view.moment === "job") return <FirstJob view={view} />;
  const shared = { view, act, busy, error };
  if (view.moment === "reading") return <Room paper={paper}><Reading {...shared} onAnother={setAnother} /></Room>;
  if (view.moment === "introduction" || back) return <Room paper={paper}><Introduction {...shared} onRight={async () => { if (view.moment !== "introduction" || (await act({ do: "agree" }))) setBack(false); }} onAnother={() => setAnother("file")} /></Room>;
  if (view.moment === "talk") return <Room><Talk {...shared} onStart={() => setBack(true)} /></Room>;
  return <Room><Plan {...shared} onStart={() => setBack(true)} /></Room>;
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
