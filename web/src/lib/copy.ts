/** Resolves to a sentence when the browser does not let me copy, or null. Safari copies only in the moment of the press, so text that is still on its way is given as a promise. */
export async function copyText(text: string | Promise<string>): Promise<string | null> {
  try {
    if (typeof text === "string") await navigator.clipboard.writeText(text);
    else await navigator.clipboard.write([new ClipboardItem({ "text/plain": text.then((words) => new Blob([words], { type: "text/plain" })) })]);
    return null;
  } catch {
    return "I could not copy it. Select the text and copy it yourself.";
  }
}
