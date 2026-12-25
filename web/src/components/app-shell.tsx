import { AddJob } from "@/components/job-list/add-job";
import { Menu } from "@/components/shell/menu";
import { readUser } from "@/lib/you/server";

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <>
      <a href="#main-content" className="sr-only rounded-xl bg-action px-4 py-3 text-sm font-medium text-action-ink focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50">Skip to the page</a>
      <div className="min-h-dvh md:flex">
        <Menu />
        <main id="main-content" tabIndex={-1} className="sheet min-w-0 flex-1 focus:outline-none">{children}</main>
      </div>
      <AddJob newHere={readUser() === null} />
    </>
  );
}
