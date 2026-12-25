import { NextResponse } from "next/server";
import {
  clearSessionCookie,
  errorResponse,
  readCookieFromRequest,
  verifyCsrfForCookie,
} from "@/lib/http";
import { logout, SESSION_COOKIE_NAME } from "@/services/auth";

export async function POST(request: Request) {
  try {
    const rawSession = readCookieFromRequest(request, SESSION_COOKIE_NAME);
    if (rawSession) {
      verifyCsrfForCookie(request, "cookie");
      await logout(rawSession);
    }
    const response = NextResponse.json({ ok: true });
    clearSessionCookie(response);
    return response;
  } catch (err) {
    return errorResponse(err);
  }
}
