import "server-only";
import { cvUploadError, MAX_CV_SOURCE_CHARS, MAX_CV_UPLOAD_BYTES } from "@/lib/cv/upload.mjs";
import { fileText } from "@/lib/cv/file-text.mjs";
import { readBytesUpTo } from "@/lib/json-body";
import { TOLD } from "./start.mjs";

type Given = { given: string; from: string } | { error: string };

/** The words the user gave, typed or in a file. The file is read on this computer and never kept. */
export async function readGiven(req: Request): Promise<Given> {
  // Room for the form's own lines around the largest file allowed.
  const bytes = await readBytesUpTo(req, MAX_CV_UPLOAD_BYTES + 64 * 1024);
  if (!bytes) return { error: "That file is too large. Use one under 10 MB." };
  let form: FormData;
  try {
    form = await new Response(bytes as BodyInit, { headers: { "content-type": req.headers.get("content-type") ?? "" } }).formData();
  } catch {
    return { error: "Only part of it arrived. Try again." };
  }
  const typed = String(form.get("text") ?? "").trim();
  const file = form.get("file");
  let given = typed;
  if (file instanceof File && file.size) {
    const problem = cvUploadError(file);
    if (problem) return { error: problem };
    try {
      given = [typed, (await fileText(new Uint8Array(await file.arrayBuffer()), file.name)).trim()].filter(Boolean).join("\n\n");
    } catch (err) {
      return { error: err instanceof TypeError ? "I could not read that file. Paste the text instead." : err instanceof Error ? err.message : "That file could not be read." };
    }
  }
  if (given.includes("\0")) return { error: "I could not read that file. Paste the text instead." };
  if (given.length > MAX_CV_SOURCE_CHARS) return { error: "That is too much to read at once. Give me the part that matters." };
  return { given, from: file instanceof File && file.size ? file.name : form.get("told") ? TOLD : "what they typed" };
}

/** What went wrong while Claude was working, in words the user can act on. */
export function claudeProblem(err: unknown): string {
  const { name, code, resets, message } = err as { name?: string; code?: string; resets?: string | null; message?: string };
  if (code === "ENOENT") return "Claude Code is not on this computer. The Settings page says how to add it.";
  if (name === "ClaudeLimitError") return `This Claude account is used up${resets ? ` until ${resets}` : ""}. Try again then.`;
  return message ?? "Claude did not answer. Try again.";
}
