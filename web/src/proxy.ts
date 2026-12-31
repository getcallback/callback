import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  checkRequest,
  parseAllowedHosts,
  parseAllowedOrigins,
} from "@/lib/origin-guard.mjs";
import { noticeZone } from "@/lib/notice-zone.mjs";
import { callbackRoot } from "@/lib/callback";
import { resolveCodeRoot } from "@/lib/core/code-root.mjs";
import { isThere, notTherePage, whyNotSaved } from "@/lib/their-folder.mjs";
import { pageMeanwhile, wayBack } from "@/lib/updating.mjs";
import { FOLDER_HEADER } from "@/lib/whose.mjs";

const codeRoot = () => resolveCodeRoot(process.cwd(), process.env);

// Every request passes the guard before it reaches a route, which may start a program or write the person's files, or a page,
// which shows them. origin-guard.mjs says why, and what the two variables below open.
export function proxy(req: NextRequest) {
  noticeZone();
  const back = wayBack(codeRoot(), req.nextUrl.pathname);
  const decision = checkRequest({
    secFetchSite: back ? null : req.headers.get("sec-fetch-site"),
    origin: req.headers.get("origin"),
    host: req.headers.get("host"),
    allowedHosts: parseAllowedHosts(process.env.CALLBACK_WEB_ALLOWED_HOSTS),
    allowedOrigins: parseAllowedOrigins(process.env.CALLBACK_ALLOWED_ORIGINS),
  });
  if (!decision.ok) {
    return NextResponse.json({ error: decision.reason }, { status: decision.status });
  }
  if (back) return new NextResponse(back, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  // Only what passed the guard learns which copy of Callback this is.
  const answer = answerTo(req);
  if (process.env.CALLBACK_FOLDER_MARK) answer.headers.set(FOLDER_HEADER, process.env.CALLBACK_FOLDER_MARK);
  return answer;
}

/** These work without a save: filling in a form, looking something up, signing in and drawing a page. A round of practice looks itself, because trying their code saves nothing. */
const SAVES_NOTHING = /^\/api\/(?:apply\/|goto$|account$|start\/picture$|interviews\/\d[^/]*$)/;

/** When their folder is not there, every page says so (with a 404, because the window of the Mac takes a 503 for an app that has not started), and nothing makes a new one in its place. A save that cannot work says why, once here and not in every route. */
function answerTo(req: NextRequest) {
  const [{ pathname, search }, root] = [req.nextUrl, callbackRoot()];
  // Only a page that somebody opens: setup.mjs asks for each page too, to learn which of them work.
  const meanwhile = req.headers.get("sec-fetch-dest") === "document" ? pageMeanwhile(codeRoot()) : null;
  if (meanwhile) return NextResponse.redirect(`${meanwhile}?to=${encodeURIComponent(pathname + search)}`);
  const there = isThere(root);
  // The app's own pictures are not theirs, and the menu asks for one to learn whether Callback runs.
  if (!pathname.startsWith("/api/")) return there || /\.\w+$/.test(pathname) ? NextResponse.next() : new NextResponse(notTherePage(root), { status: 404, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  const why = there && (/^(?:GET|HEAD)$/.test(req.method) || SAVES_NOTHING.test(pathname)) ? null : whyNotSaved(root);
  return why ? NextResponse.json({ error: why }, { status: 507 }) : NextResponse.next();
}

// Everything except build assets, which carry nothing of the person's. The pages count as much as /api: a page that points its
// own domain at 127.0.0.1 (DNS rebinding) reads them as same-origin, and only the guard sees the wrong Host. An address that
// leads nowhere counts too, such as /favicon.ico: Next answers it with a page, and each page names companies they look at.
export const config = { matcher: "/((?!_next/static/).*)" };
