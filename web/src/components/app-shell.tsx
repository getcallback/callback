import fs from "node:fs";
import path from "node:path";
import { AddJob } from "@/components/job-list/add-job";
import { Menu } from "@/components/shell/menu";
import { Page } from "@/components/ui/page";
import { callbackRoot } from "@/lib/callback";
import { getProfilePath } from "@/lib/core/profile-path.mjs";
import { resolveUserFileWriteTarget } from "@/lib/core/safe-write";
import { readUser } from "@/lib/you/server";

/** Every page reads the profile, and it is a file they can change by hand. With a mistake in it no page can load, so I say where the mistake is. */
function readProfile() {
  try {
    return { newHere: readUser() === null };
  } catch (err) {
    if ((err as Error).name !== "YAMLException") throw err;
    const file = resolveUserFileWriteTarget(getProfilePath(callbackRoot()));
    const mistake = String(err).replace(/^YAMLException: /, ""); // with the lines around it, which its message leaves out for the logs
    return { newHere: false, mistake, older: fs.readdirSync(path.dirname(file)).some((name) => name.startsWith(`${path.basename(file)}.bak-`)) };
  }
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { newHere, mistake, older } = readProfile();
  return (
    <>
      <a href="#main-content" className="sr-only rounded-xl bg-action px-4 py-3 text-sm font-medium text-action-ink focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50">Skip to the page</a>
      <div className="flex min-h-dvh max-md:flex-col">
        <Menu />
        <main id="main-content" tabIndex={-1} className="sheet min-w-0 flex-1 focus:outline-none">
          {mistake ? (
            <Page title="I cannot read one of your files" intro={`Nothing is lost. There is a mistake in ${getProfilePath(callbackRoot())}. Open that file in a text editor, correct the place below, save it, and load this page again.`}>
              <pre tabIndex={0} aria-label="Where the mistake is" className="code max-w-reading overflow-x-auto rounded-2xl bg-soft px-5 py-4">{mistake}</pre>
              {older && <p className="mt-4">Older versions are beside it. Their names start with profile.yml.bak.</p>}
            </Page>
          ) : children}
        </main>
      </div>
      <AddJob newHere={newHere} />
    </>
  );
}
