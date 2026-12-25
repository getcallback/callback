// @ts-check
// One rule for "the site said no", for the board readers, the job checks and the hidden browser.
// It imports nothing, because the web app loads liveness-browser.mjs, which uses it.

/** Whether an answer was a Cloudflare bot check. Cloudflare marks it `cf-mitigated: challenge`, which fetchInContext keeps on the error. */
export function isCloudflareChallenge(answer) {
  return /\bchallenge\b/i.test(answer?.cfMitigated ?? answer?.headers?.get?.('cf-mitigated') ?? '');
}

/** Whether the site refused: 401, 403, 429 or a bot check. Callback stops there. `answer` is a Response, or the error of a failed request. */
export function isRefusal(answer) {
  return [401, 403, 429].includes(answer?.status) || isCloudflareChallenge(answer);
}
