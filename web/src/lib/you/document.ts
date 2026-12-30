import "server-only";
import { cvUploadError, MAX_CV_SOURCE_CHARS, MAX_CV_UPLOAD_BYTES, TOO_LARGE, TOO_LONG } from "@/lib/cv/upload.mjs";
import { fileText } from "@/lib/cv/file-text.mjs";
import { readBytesUpTo } from "@/lib/json-body";
import { TOLD } from "./start.mjs";

/** `typed`: the part of it that they wrote, which stands first. `did`: what a job asks for, when they say they have done it. Those words are the post's, not theirs. */
type Given = { given: string; typed: string; from: string; did?: string; /** What else the page sent with it. */ form: FormData } | { error: string };

const MAX_DID = 200;

/** A form sends every line end as "\r\n", and an editor on Windows saves them so. Everything here looks for "\n". */
export const plain = (words: string) => words.replace(/\r\n/g, "\n").trim();

/** The words the user gave, typed or in a file. The file is read on this computer and never kept. */
export async function readGiven(req: Request): Promise<Given> {
  // Room for the form's own lines around the largest file allowed.
  const bytes = await readBytesUpTo(req, MAX_CV_UPLOAD_BYTES + 64 * 1024);
  if (!bytes) return { error: TOO_LARGE };
  let form: FormData;
  try {
    form = await new Response(bytes as BodyInit, { headers: { "content-type": req.headers.get("content-type") ?? "" } }).formData();
  } catch {
    return { error: "Only part of it arrived. Try again." };
  }
  const typed = plain(String(form.get("text") ?? ""));
  const file = form.get("file");
  let given = typed;
  if (file instanceof File && file.size) {
    const problem = cvUploadError(file);
    if (problem) return { error: problem };
    try {
      given = [typed, plain(await fileText(new Uint8Array(await file.arrayBuffer()), file.name))].filter(Boolean).join("\n\n");
    } catch (err) {
      return { error: err instanceof TypeError ? "I could not read that file. Paste the text instead." : err instanceof Error ? err.message : "That file could not be read." };
    }
  }
  if (given.includes("\0")) return { error: "I could not read that file. Paste the text instead." };
  if (given.length > MAX_CV_SOURCE_CHARS) return { error: TOO_LONG };
  const did = String(form.get("did") ?? "").replace(/[<>\s]+/g, " ").trim().slice(0, MAX_DID);
  return { given, typed, ...(did && { did }), from: file instanceof File && file.size ? file.name : form.get("told") ? TOLD : "what they typed", form };
}

