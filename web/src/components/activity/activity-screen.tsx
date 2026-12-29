"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "@/lib/use-router";
import { askAgent, stopWork, useBlocked, useWork } from "@/components/job-list/use-work";
import { SwitchAccount } from "@/components/settings/claude";
import { Button, buttonVariants } from "@/components/ui/button";
import { Press } from "@/components/ui/press";
import { KeepPlace } from "@/components/ui/keep-place";
import { Empty, Note, Said } from "@/components/ui/note";
import { Page, Section } from "@/components/ui/page";
import { cn } from "@/lib/cn";
import type { Work } from "@/lib/agent/types";
import { clockAt } from "@/lib/applications.mjs";
import { STOPPED } from "@/lib/stopped";
import { whenBack } from "@/lib/when-back.mjs";
import { nameOf, resultOf, worthSaying } from "@/lib/work-result.mjs";
import { dayName, dayOf, howLong } from "./run-days.mjs";

type Day = { day: string; did: string };
/** What the 7 o'clock run wrote down. */
export type Morning = { at: string; found: number; good: number; closed: number; /** The places that stopped giving me jobs, pages they added that I read only in part, old settings in their files, and rows of applications.md that cannot be read. */ quiet?: string[]; problems: string[] };

const posts = (n: number) => `${n.toLocaleString("en-IN")} new ${n === 1 ? "post" : "posts"}`;

const ROWS_AT_FIRST = 6;
const DAYS_AT_FIRST = 7;
/** Longer than any one piece of work takes, retries included. The computer slept or restarted in the middle. */
const STUCK_AFTER_MS = 90 * 60_000;

const keyOf = (item: Work) => `${item.id} ${item.addedAt}`;
const lastAt = (item: Work) => item.endedAt ?? item.addedAt;
const link = "inline-flex min-h-11 items-center link";
const QUIET = "inline-flex min-h-11 items-center text-quiet press -mx-2 rounded-lg px-2 hover:bg-fill hover:text-ink";

/** `past`: what was done and has been asked for again since. */
export function ActivityScreen({ loaded, past, full, runs, morning, loadedAt }: { loaded: Work[]; past: Work[]; /** Why nothing could be saved when the page was made. */ full: string | null; runs: Day[]; morning: Morning | null; loadedAt: number }) {
  const router = useRouter();
  const live = useWork();
  const blocked = useBlocked(full);
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState<string | null>(null);
  const all = live.length ? live : loaded;
  const work = useMemo(() => worthSaying([...all, ...past]).filter((item) => !removed.has(keyOf(item))).sort((a, b) => lastAt(b).localeCompare(lastAt(a))), [all, past, removed]);

  const [now, setNow] = useState(loadedAt);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  // The sentences for each day are made on the server, so they are read again when more work ends.
  const ended = worthSaying(all).filter((item) => item.endedAt).map(keyOf).join();
  const seen = useRef(ended);
  useEffect(() => {
    if (seen.current === ended) return;
    seen.current = ended;
    router.refresh();
  }, [ended, router]);

  const [stopping, setStopping] = useState<string | null>(null);
  const end = async (item: Work) => {
    setStopping(keyOf(item));
    const wrong = await stopWork(item.id);
    setStopping(null);
    return wrong;
  };
  const stop = async (item: Work) => setProblem(await end(item));
  /** What still counts as running has to end first, because the queue takes no second request for it. */
  const restart = async (item: Work) => (item.status === "running" ? await end(item) : null) ?? (await askAgent(item.kind, item.subject, item.label, item.input));
  const again = async (...items: Work[]) => {
    let wrong: string | null = null;
    for (const item of items) wrong = (await restart(item)) ?? wrong;
    setProblem(wrong);
  };
  const remove = async (items: Work[]) => {
    setProblem(null);
    setRemoved((before) => new Set([...before, ...items.map(keyOf)]));
    const kept: Work[] = [];
    let gone = false;
    for (const item of items) {
      const res = await fetch(`/api/work?id=${encodeURIComponent(item.id)}`, { method: "DELETE" }).catch(() => null);
      if (!res?.ok) kept.push(item);
      gone ||= !res;
    }
    if (!kept.length) return;
    setRemoved((before) => new Set([...before].filter((key) => !kept.some((item) => keyOf(item) === key))));
    setProblem(gone ? STOPPED : kept.length === 1 ? `"${nameOf(kept[0])}" has started, so it is still on the list.` : `${kept.length} of them have started, so they are still on the list.`);
  };

  const by = (status: Work["status"]) => work.filter((item) => item.status === status);
  const [running, queued, waiting, failed, finished] = [by("running"), by("queued").reverse(), by("waiting"), by("failed"), by("done")];
  const retry = failed.filter((item) => !item.final);
  const days = [...new Set([...(morning ? [dayOf(morning.at)] : []), ...runs.map((run) => run.day), ...finished.map((item) => dayOf(lastAt(item)))])].sort().reverse();
  const [allDays, setAllDays] = useState(false);

  return (
    <Page title="Activity">
      <KeepPlace />
      {blocked && <Note kind="problem" title={blocked} className="mb-6">As soon as I can save again, I go on by myself. Everything I saved before is still here.</Note>}
      {problem && <Note kind="problem" title={problem} className="mb-6" />}
      {!work.length && !days.length && (
        <Empty title="I have not done anything yet." action={<Link href="/jobs" className={buttonVariants({})}>See the jobs</Link>}>Ask me to get an application ready or to research a company, and you can follow it here.</Empty>
      )}

      {running.length + queued.length > 0 && (
        <Section title="Right now">
          <ul className="rows">
            {running.map((item) => {
              const took = now - Date.parse(item.startedAt ?? item.addedAt);
              const stuck = took > STUCK_AFTER_MS;
              return (
                <Row key={keyOf(item)} title={nameOf(item)} actions={<>
                  {stuck && <Press type="button" className={link} disabled={stopping !== null} onClick={() => again(item)}>Start it again</Press>}
                  <Press type="button" aria-label={`Stop: ${nameOf(item)}`} disabled={stopping !== null} className={cn(QUIET, "aria-disabled:opacity-60")} onClick={() => stop(item)}>{stopping === keyOf(item) ? "Stopping" : "Stop"}</Press>
                </>}>
                  {stuck ? `This started ${howLong(took)} ago and should be done by now. It may have stopped when your computer slept.` : `${item.step ? `${item.step}. ` : ""}${took < 60_000 ? "Just started" : `Started ${howLong(took)} ago`}.`}
                </Row>
              );
            })}
          </ul>
          {queued.length > 0 && (
            <details className="border-t border-line">
              <summary className="text-sm font-semibold">{queued.length} waiting to start</summary>
              <ul className="rows pl-5">{queued.map((item) => <Row key={keyOf(item)} title={nameOf(item)} actions={<Remove item={item} onRemove={remove} />} />)}</ul>
            </details>
          )}
        </Section>
      )}

      {waiting.length > 0 && (
        <Section title="Waiting for Claude">
          {[...new Set(waiting.map((item) => item.error!))].map((why) => {
            const items = waiting.filter((item) => item.error === why);
            return (
              <div key={why} className="[&+&]:mt-6">
                <Note title={why}>
                  {items.length === 1 ? "This waits" : `These ${items.length} wait`} for it. I continue by myself {whenBack(why)}.
                  <span className="my-2 flex flex-wrap gap-3">
                    <Button size="sm" variant="secondary" onClick={() => again(items[0])}>Try now</Button>
                    <SwitchAccount />
                  </span>
                </Note>
                <Rows items={items} render={(item) => <Row key={keyOf(item)} title={nameOf(item)} actions={<Remove item={item} onRemove={remove} />} />} />
              </div>
            );
          })}
        </Section>
      )}

      {failed.length > 0 && (
        <Section
          title="Did not finish"
          action={failed.length > 1 && <span className="flex flex-wrap gap-2">{retry.length > 1 && <Button size="sm" variant="secondary" onClick={() => again(...retry)}>Try {retry.length === failed.length ? "all " : ""}{retry.length} again</Button>}<Button size="sm" variant="ghost" onClick={() => remove(failed)}>Clear these {failed.length}</Button></span>}
        >
          <Rows items={failed} render={(item) => (
            <Row key={keyOf(item)} title={nameOf(item)} actions={<>{!item.final ? <Press type="button" className={link} onClick={() => again(item)}>Try again</Press> : resultOf(item) && <Link href={resultOf(item)![0]} className={link}>Open it</Link>}<Remove item={item} onRemove={remove} /></>}>
              <span className="line-clamp-3 break-words"><Said>{item.error ?? "It stopped without saying why."}</Said></span>
            </Row>
          )} />
        </Section>
      )}

      <div className="divide-y divide-line [section+&]:border-t [section+&]:border-line [section+&]:pt-10">{(allDays ? days : days.slice(0, DAYS_AT_FIRST)).map((day) => {
        const run = runs.find((entry) => entry.day === day);
        const items = finished.filter((item) => dayOf(lastAt(item)) === day);
        return (
          <section key={day} className="grid gap-x-6 gap-y-3 py-6 first:pt-0 lg:grid-cols-names">
            <h2 className="text-lg font-semibold">{dayName(day, now).replace(/ (?=\p{L}+$)/u, "\u00a0")}</h2>
            <div className="min-w-0">
              {morning && dayOf(morning.at) === day && (
                <div className="mb-3">
                  <p className="text-lg">I looked for jobs at {clockAt(morning.at)} and found {morning.found ? `${posts(morning.found)}, ${morning.good || "none"} of them worth your time` : "nothing new"}.{morning.closed > 0 && ` ${morning.closed} on your list had closed.`}</p>
                  {morning.quiet?.map((text) => <p key={text} className="mt-1 text-sm text-quiet">{text}</p>)}
                  {morning.problems.length > 0 && <Note className="mt-3" kind="problem" title={`${morning.problems.length === 1 ? "One part" : `${morning.problems.length} parts`} of that did not work.`}><ul>{morning.problems.map((text) => <li key={text}>{text}</li>)}</ul></Note>}
                </div>
              )}
              {run?.did && <p>{run.did}</p>}
              {items.length > 0 && (
                <div className={cn(run && "mt-4")}>
                  <Rows items={items} render={(item) => {
                    const result = resultOf(item);
                    return (
                      <Row key={keyOf(item)} title={nameOf(item)} actions={result && <Link href={result[0]} className={link}>{result[1]}<span className="sr-only">: {nameOf(item)}</span></Link>}>
                        {item.result?.stopped === "ask" ? "I studied it and stopped, because there is something to ask them first. The application says what. " : item.result?.stopped ? "I studied it and stopped, because I would not send this one. The application says why. " : ""}
                        {item.endedAt && <>Done at {clockAt(item.endedAt)}{item.startedAt && `, after ${howLong(Date.parse(item.endedAt) - Date.parse(item.startedAt))}`}.</>}
                      </Row>
                    );
                  }} />
                </div>
              )}
            </div>
          </section>
        );
      })}</div>
      {!allDays && days.length > DAYS_AT_FIRST && <Button variant="secondary" onClick={() => setAllDays(true)}>Show earlier days</Button>}
    </Page>
  );
}

function Row({ title, actions, children }: { title: string; actions?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-6 text-sm">
      <div className="min-w-0 flex-1 basis-64">
        <p className="break-words font-semibold">{title}</p>
        {children && <div className="text-quiet">{children}</div>}
      </div>
      {actions && <div className="flex max-w-full shrink-0 flex-wrap gap-x-6">{actions}</div>}
    </li>
  );
}

function Remove({ item, onRemove }: { item: Work; onRemove: (items: Work[]) => void }) {
  return <button type="button" aria-label={`Remove ${nameOf(item)}`} className={QUIET} onClick={() => onRemove([item])}>Remove</button>;
}

/** A long list starts short, so the days under it stay in reach. */
function Rows({ items, render }: { items: Work[]; render: (item: Work) => React.ReactNode }) {
  const [all, setAll] = useState(false);
  return (
    <>
      <ul className="rows">{(all ? items : items.slice(0, ROWS_AT_FIRST)).map(render)}</ul>
      {!all && items.length > ROWS_AT_FIRST && <button type="button" className={cn(link, "mr-6 text-sm")} onClick={() => setAll(true)}>Show all {items.length}</button>}
    </>
  );
}
