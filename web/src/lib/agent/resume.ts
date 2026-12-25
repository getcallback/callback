import { pathToFileURL } from "node:url";
import { callbackRoot, rootScript } from "@/lib/callback";

const load = (name: string) => import(/* webpackIgnore: true */ /* turbopackIgnore: true */ pathToFileURL(rootScript(name)).href);

export async function resumeWork() {
  try {
    await load("agent/keep-out"); // holds this process, and the browser it opens forms in, to the sites that let software in
    const work = (await load("agent/work")) as { resumeWork(root: string): void };
    work.resumeWork(callbackRoot());
  } catch (err) {
    console.error("The agent’s work did not resume:", err); // the app still opens without it
  }
}
