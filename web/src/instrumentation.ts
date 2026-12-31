import type { Instrumentation } from "next";

/** When the app starts, the agent carries on with work that a crash or a restart left behind. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { resumeWork } = await import("./lib/agent/resume");
  await resumeWork();
  // Asked now, the first page need not wait for it.
  void import("./lib/agent/claude-account").then(({ claudeNow }) => claudeNow()).catch(() => {});
  if (process.env.NODE_ENV === "production") void openFirst();
}

/** The first look at a page loads its code and reads their files, so I take that look and not they. Not at Today, which writes down when they were last here. */
async function openFirst() {
  for (const page of ["/jobs", "/applications"]) {
    await fetch(`http://127.0.0.1:${process.env.PORT}${page}`, { redirect: "manual" }).then((answer) => answer.text()).catch(() => {}); // they get it when they open it
  }
}

/** A page that failed, for `agent/report.mjs`. What the error says can hold their words, so only its kind is written down. */
export const onRequestError: Instrumentation.onRequestError = async (error, _request, { routePath }) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { noteFailure } = await import("./lib/agent/resume");
  await noteFailure(routePath, error);
};
