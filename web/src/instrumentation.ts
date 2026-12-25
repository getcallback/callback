/** When the app starts, the agent carries on with work that a crash or a restart left behind. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { resumeWork } = await import("./lib/agent/resume");
  await resumeWork();
}
