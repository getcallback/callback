import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { callbackRoot, rootScript } from "@/lib/callback";
import { isThere } from "@/lib/their-folder.mjs";

const load = (name: string) => import(/* webpackIgnore: true */ /* turbopackIgnore: true */ pathToFileURL(rootScript(name)).href);

const HOUR_MS = 3_600_000;
/** Carry on with what a crash or a restart left behind, and see to it from then on. */
export async function resumeWork() {
  if (!isThere(callbackRoot())) return void setTimeout(resumeWork, 5_000).unref(); // a disk that is not connected yet, and nothing may make a folder in its place
  try {
    await load("engine/lib/keep-out"); // holds this process, and the browser it opens forms in, to the sites that let software in
    const work = (await load("agent/work")) as { resumeWork(root: string): void; watchWork(root: string, how: { follow(): Promise<unknown> }): void };
    work.resumeWork(callbackRoot());
    const { look } = (await load("agent/follows")) as { look(root: string, how: { app: true }): Promise<unknown> };
    work.watchWork(callbackRoot(), { follow: () => look(callbackRoot(), { app: true }) });
    const { liveAsTold } = (await load("agent/first-meeting")) as { liveAsTold(root: string): void };
    try { liveAsTold(callbackRoot()); } catch (err) { console.error("Where they live was not looked at:", err); } // such as a profile that cannot be read
    const { mendSkips } = (await load("agent/watching")) as { mendSkips(root: string): Promise<void> };
    mendSkips(callbackRoot()).catch((err) => console.error("The words to skip were not looked at:", err)); // such as a portals.yml that cannot be read
    // The morning asks too, but only of those who switched it on.
    const { askNewest } = (await load("agent/newest")) as { askNewest(root: string): Promise<void> };
    const ask = () => void askNewest(callbackRoot()).catch((err) => console.error("The newest version was not asked for:", err));
    ask();
    setInterval(ask, HOUR_MS).unref();
  } catch (err) {
    console.error("The agent’s work did not resume:", err); // the app still opens without it
  }
}

/** One line for a page that failed: when, which one, what kind of error, and where in our code. */
export async function noteFailure(page: string, error: unknown) {
  const { name = "Error", code = "", stack } = error as { name?: string; code?: string; stack?: string };
  try {
    const { placeIn } = (await load("agent/report")) as { placeIn(stack?: string): string };
    const place = placeIn(stack);
    const folder = path.join(callbackRoot(), "data", "work");
    mkdirSync(folder, { recursive: true });
    appendFileSync(path.join(folder, "app.log"), `${new Date().toISOString()} ${page} ${name} ${code}${place && ` ${place}`}\n`);
  } catch (err) {
    console.error("A page failed, and I could not write that down:", err);
  }
}
