import { AddJob } from "@/components/job-list/add-job";
import { Menu } from "@/components/shell/menu";
import { Page } from "@/components/ui/page";
import { readUser } from "@/lib/you/server";

/** Every page reads the profile, and it is a file they can change by hand. With a mistake in it no page can load, so I say where the mistake is. */
function readProfile() {
  try {
    return { newHere: readUser() === null };
  } catch (err) {
    if ((err as Error).name !== "YAMLException") throw err;
    return { newHere: false, mistake: (err as Error).message };
  }
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { newHere, mistake } = readProfile();
  return (
    <>
      <a href="#main-content" className="sr-only rounded-xl bg-action px-4 py-3 text-sm font-medium text-action-ink focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50">Skip to the page</a>
      <div className="flex min-h-dvh max-md:flex-col">
        <Menu />
        <main id="main-content" tabIndex={-1} className="sheet min-w-0 flex-1 focus:outline-none">
          {mistake ? (
            <Page title="I cannot read your profile" intro="There is a mistake in config/profile.yml. Fix it, then load this page again. This is the place:">
              <pre tabIndex={0} aria-label="Where the mistake is" className="code max-w-reading overflow-x-auto rounded-2xl bg-soft px-5 py-4">{mistake}</pre>
            </Page>
          ) : children}
        </main>
      </div>
      <AddJob newHere={newHere} />
    </>
  );
}
