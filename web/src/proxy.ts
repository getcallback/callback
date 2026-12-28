import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  checkRequest,
  parseAllowedHosts,
  parseAllowedOrigins,
} from "@/lib/origin-guard.mjs";
import { noticeZone } from "@/lib/notice-zone.mjs";
import { FOLDER_HEADER } from "@/lib/whose.mjs";

// Every request passes the guard before it reaches a route, which may start a program or write the person's files, or a page,
// which shows them. origin-guard.mjs says why, and what the two variables below open.
export function proxy(req: NextRequest) {
  noticeZone();
  const decision = checkRequest({
    secFetchSite: req.headers.get("sec-fetch-site"),
    origin: req.headers.get("origin"),
    host: req.headers.get("host"),
    allowedHosts: parseAllowedHosts(process.env.CALLBACK_WEB_ALLOWED_HOSTS),
    allowedOrigins: parseAllowedOrigins(process.env.CALLBACK_ALLOWED_ORIGINS),
  });
  if (!decision.ok) {
    return NextResponse.json({ error: decision.reason }, { status: decision.status });
  }
  // Only what passed the guard learns which copy of Callback this is.
  const answer = NextResponse.next();
  if (process.env.CALLBACK_FOLDER_MARK) answer.headers.set(FOLDER_HEADER, process.env.CALLBACK_FOLDER_MARK);
  return answer;
}

// Everything except build assets, which carry nothing of the person's. The pages count as much as /api: a page that points its
// own domain at 127.0.0.1 (DNS rebinding) reads them as same-origin, and only the guard sees the wrong Host.
export const config = { matcher: "/((?!_next/static|_next/image|favicon.ico).*)" };
