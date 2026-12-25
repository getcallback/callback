import { NextResponse } from "next/server";
import { lastLook } from "@/lib/agent/server";
import { readRows } from "./load";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = async () => NextResponse.json({ rows: await readRows(), looked: await lastLook() });
