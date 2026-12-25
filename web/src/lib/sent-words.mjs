/**
 * What becomes of words that started some work. `sent` is what was there when it began. The words go when that work is done and nobody wrote on since.
 * @param {string | undefined} status of the work, undefined until I have heard of it @param {string} words @param {string | null} sent
 * @returns {{ sent: string | null, spent: boolean }}
 */
export function sentWords(status, words, sent) {
  if (!status) return { sent, spent: false };
  if (["queued", "running", "waiting"].includes(status)) return { sent: sent ?? words, spent: false };
  return { sent: null, spent: status === "done" && sent !== null && words === sent };
}
