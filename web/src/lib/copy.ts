/** Resolves to a sentence when the browser does not let me copy, or null. */
export async function copyText(text: string): Promise<string | null> {
  try {
    await navigator.clipboard.writeText(text);
    return null;
  } catch {
    return "I could not copy it. Select the text and copy it yourself.";
  }
}
