import fs from "node:fs";
import path from "node:path";
import { Suspense } from "react";
import { AllKeys } from "@/components/goto/all-keys";
import { Goto } from "@/components/goto/goto";
import { OverToday } from "@/components/goto/goto-field";
import { AddJob } from "@/components/job-list/add-job";
import { Menu } from "@/components/shell/menu";
import { Page } from "@/components/ui/page";
import { callbackRoot } from "@/lib/callback";
import { getProfilePath } from "@/lib/core/profile-path.mjs";
import { resolveUserFileWriteTarget } from "@/lib/core/safe-write";
import { loadYaml } from "@/lib/core/yaml-document.mjs";
import { portalsConfigPath } from "@/lib/portals-config.mjs";
import { readUser } from "@/lib/you/server";

/** Every page reads the profile and the companies I watch, and both are files they can change by hand. With a mistake in one no page can load, so I say where the mistake is. */
function readTheirs(): { newHere: boolean; wrong?: { file: string; mistake: string; older: boolean } } {
  const portals = portalsConfigPath(callbackRoot());
  let [newHere, file] = [false, getProfilePath(callbackRoot())];
  try {
    newHere = readUser() === null;
    file = portals;
    if (fs.existsSync(portals)) loadYaml(fs.readFileSync(portals, "utf8"));
    return { newHere };
  } catch (err) {
    if ((err as Error).name !== "YAMLException") throw err;
    const target = resolveUserFileWriteTarget(file);
    const mistake = String(err).replace(/^YAMLException: /, ""); // with the lines around it, which its message leaves out for the logs
    return { newHere, wrong: { file, mistake, older: fs.readdirSync(path.dirname(target)).some((name) => name.startsWith(`${path.basename(target)}.bak-`)) } };
  }
}

/** `inWindow`: the window of the Mac has the menu, and draws it itself. */
export function AppShell({ inWindow, children }: { inWindow: boolean; children: React.ReactNode }) {
  const { newHere, wrong } = readTheirs();
  return (
    <>
      <a href="#main-content" className="sr-only rounded-xl bg-action text-sm font-medium text-action-ink focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:px-4 focus:py-3">Skip to the page</a>
      <div className="flex min-h-dvh max-strip:flex-col">
        <Menu drawn={!inWindow} />
        <main id="main-content" tabIndex={-1} className="sheet min-w-0 flex-1 focus:outline-none">
          {wrong ? (
            <Page title="I cannot read one of your files" intro={`Nothing is lost. There is a mistake in ${wrong.file}. Open that file in a text editor, correct the place below, save it, and load this page again.`}>
              <pre tabIndex={0} aria-label="Where the mistake is" className="code max-w-reading overflow-x-auto rounded-2xl bg-soft px-5 py-4">{wrong.mistake}</pre>
              {wrong.older && <p className="mt-4">Older versions are beside it. Their names start with {path.basename(wrong.file)}.bak.</p>}
            </Page>
          ) : <>{!inWindow && !newHere && <OverToday />}{children}</>}
        </main>
      </div>
      <AddJob newHere={newHere} />
      <Suspense fallback={null}><Goto inWindow={inWindow} /></Suspense>
      <AllKeys inWindow={inWindow} />
    </>
  );
}
