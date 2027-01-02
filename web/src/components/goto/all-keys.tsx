"use client";

import { useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { keysOf } from "@/lib/commands.mjs";
import { useCommand, useCommands } from "@/lib/use-command";
import { isMac, useMac } from "@/lib/use-mac";
import { KeyCaps } from "./key-caps";
import { keysHere } from "./keys.mjs";

/** All keys on one sheet: first those of the page behind it, then the rest, and only those that work where they are, a browser or the window. */
export function AllKeys({ inWindow }: { inWindow: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [shown, setShown] = useState(false);
  const [path, commands, mac] = [usePathname(), useCommands(), useMac()];
  useCommand({ id: "keys", title: "Show all keys", key: "mod+/", run: () => { setShown(true); dialog.current?.showModal(); } });
  const close = () => dialog.current?.close();
  return (
    <dialog
      ref={dialog} aria-labelledby="keys-title"
      onClose={() => void Promise.allSettled(dialog.current!.getAnimations().map(({ finished }) => finished)).then(() => { if (!dialog.current?.open) setShown(false); })} // what is in it goes with it, and they can have opened it again
      onClick={(event) => { if (event.target === dialog.current) close(); }}
      onKeyDown={(event) => { if (event.key === "/" && (isMac() ? event.metaKey : event.ctrlKey)) { event.preventDefault(); close(); } }}
      className="m-auto w-11/12 max-w-page rounded-3xl bg-raised p-0 text-ink shadow-float backdrop:bg-black/40 focus-visible:outline-none"
    >
      {shown && (
        <div className="@container p-5 strip:p-6">
          <div className="flex items-center justify-between gap-4">
            <h2 id="keys-title" className="text-lg font-semibold">Keys</h2>
            <Button variant="ghost" size="icon" aria-label="Close" onClick={close} className="-my-2 -mr-2"><X aria-hidden className="size-5" /></Button>
          </div>
          <div className="mt-3 gap-x-12 @reading:columns-2">
            {keysHere(path, commands.map((command) => ({ does: command.title, keys: keysOf(command, inWindow) })), inWindow).map(({ id, title, lines }) => (
              <section key={id} aria-labelledby={`keys-${id}`} className="mb-6 break-inside-avoid">
                <h3 id={`keys-${id}`} className="font-semibold">{title}</h3>
                <dl className="mt-1 text-sm">
                  {lines.map(({ keys, does }) => (
                    <div key={does} className="flex min-h-9 items-center justify-between gap-4 border-b border-line py-1">
                      <dt>{does}</dt>
                      <dd className="flex shrink-0 flex-wrap justify-end gap-2">{keys.map((key) => <KeyCaps key={key} of={key} mac={mac} />)}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
        </div>
      )}
    </dialog>
  );
}
