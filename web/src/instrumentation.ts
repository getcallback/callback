import type { Instrumentation } from "next";

/** When the app starts, the agent carries on with work that a crash or a restart left behind. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { resumeWork } = await import("./lib/agent/resume");
  await resumeWork();
}

/** A page that failed, for `agent/report.mjs`. What the error says can hold their words, so only its kind is written down. */
export const onRequestError: Instrumentation.onRequestError = async (error, _request, { routePath }) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { noteFailure } = await import("./lib/agent/resume");
  noteFailure(routePath, error);
};
