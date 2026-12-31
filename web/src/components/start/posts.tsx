"use client";

import { useState } from "react";
import { cn } from "@/lib/cn";
import { useDraft } from "@/lib/use-draft";
import { Choice, Line } from "./ask";
import type { Post } from "./types";

/** `error`: why what they said of it did not save. */
type Say = { error?: string; say: (want: boolean | null, why?: string) => void };

/** One post, and what they think of it. A reason is asked only for a no: it is what I pass on the next ones by. */
function One({ post, error, say }: Say & { post: Post }) {
  const { id, url, title, company, about, reasons, want, why } = post;
  const own = reasons.includes(why) ? "" : why;
  const [words, setWords] = useDraft(`first-post-${id}`, undefined, own);
  const keep = () => { if (words.trim() !== own) say(false, words.trim()); };
  return (
    <li className="py-4">
      <div className="@sentence:flex @sentence:items-center @sentence:gap-6">
        <div className="min-w-0 flex-1">
          <h3 className="text-pretty font-medium"><a href={url} target="_blank" rel="noreferrer" className="link">{title}</a></h3>
          <p className="text-pretty text-sm text-quiet">{[company, about].filter(Boolean).join(", ")}</p>
        </div>
        <div role="group" aria-label={`${title} at ${company}`} className="flex shrink-0 gap-2 @max-sentence:mt-3">
          <Choice on={want === true} onClick={() => say(want === true ? null : true)}>I want this</Choice>
          <Choice on={want === false} onClick={() => say(want === false ? null : false)}>Not for me</Choice>
        </div>
      </div>
      {want === false && (
        <div className="mt-4 animate-settle">
          <p id={`why-${id}`} className="mb-2 text-sm text-quiet">Why not?</p>
          <div role="group" aria-labelledby={`why-${id}`} className="mb-3 flex flex-wrap gap-2">{reasons.map((reason) => <Choice key={reason} on={why === reason} onClick={() => { setWords(""); say(false, why === reason ? "" : reason); }}>{reason}</Choice>)}</div>
          <Line name={`post-${id}`} aria-label={`Why not ${title} at ${company}? In your own words`} placeholder="In your own words" value={words} onChange={(event) => setWords(event.target.value)} onBlur={keep} onSend={keep} />
        </div>
      )}
      {error && <p role="alert" className="mt-3 text-sm font-medium text-problem">{error}</p>}
    </li>
  );
}

/** A few real jobs on the last page. What they say of one tells me more than one more question, and nothing waits for it. `bare`: the title of the page is about them. */
export function Posts({ posts, bare, stuck, error, say }: { posts: Post[]; bare: boolean; /** The field that would not save. */ stuck: string | null; error: string | null; say: (id: string, want: boolean | null, why: string) => void }) {
  // I still read posts while they look, and a list that changes under their hand is no list. So the first ones stay.
  const [shown, setShown] = useState(posts);
  if (!shown.length && posts.length) setShown(posts);
  if (!shown.length) return null;
  return (
    <section aria-label="Would you take any of these?" className={bare ? "mt-3" : "mt-10"}>
      {!bare && <h2 className="text-lg font-semibold">Would you take any of these?</h2>}
      <p className={cn("text-pretty text-quiet", !bare && "mt-1 text-sm")}>I found them while we talked. Your yes or no decides which jobs I bring you next. Nothing is sent.</p>
      <ul role="list" className="mt-2 divide-y divide-line [&_:is(a,button,textarea)]:scroll-mb-40">
        {shown.map((first) => posts.find(({ id }) => id === first.id) ?? { ...first, want: null, why: "" }).map((post) => <One key={post.id} post={post} error={(stuck === `post-${post.id}` && error) || undefined} say={(want, why = "") => say(post.id, want, why)} />)}
      </ul>
    </section>
  );
}
