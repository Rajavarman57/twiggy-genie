import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { DomainError, type DomainErrorCode } from "@/domain/errors";
import { SESSION_COOKIE_NAME, SESSION_TTL_MS, type AuthMethod } from "@/services/auth";

const STATUS_MAP: Partial<Record<DomainErrorCode, number>> = {
  UNAUTHORIZED: 401,
  INVALID_CREDENTIALS: 401,
  FORBIDDEN: 403,
  CSRF_REJECTED: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  EMAIL_TAKEN: 409,
  DIFFERENT_RESTAURANT: 409,
  CART_CHANGED: 409,
  PROFILE_CHANGED: 409,
  CONFIRMATION_USED: 409,
  CONFIRMATION_EXPIRED: 409,
  ORDER_CANNOT_CANCEL: 409,
  HIGH_VALUE_ACK_REQUIRED: 409,
  OVER_BUDGET_ACK_REQUIRED: 409,
  RATE_LIMITED: 429,
};

export function errorResponse(err: unknown): NextResponse {
  if (err instanceof DomainError) {
    const status = STATUS_MAP[err.code] ?? 400;
    return NextResponse.json(
      { error: { code: err.code, message: err.message } },
      { status },
    );
  }
  if (err instanceof ZodError) {
    const message = err.issues
      .map((i) => `${i.path.join(".") || "input"}: ${i.message}`)
      .join("; ");
    return NextResponse.json(
      { error: { code: "VALIDATION_ERROR", message } },
      { status: 400 },
    );
  }
  if (err instanceof SyntaxError) {
    return NextResponse.json(
      { error: { code: "VALIDATION_ERROR", message: "Invalid JSON body." } },
      { status: 400 },
    );
  }
  console.error("Unhandled API error:", err instanceof Error ? err.message : "unknown");
  return NextResponse.json(
    { error: { code: "INTERNAL_ERROR", message: "Internal server error." } },
    { status: 500 },
  );
}

/**
 * CSRF protection for cookie-authenticated state-changing requests.
 * Bearer-token requests are not subject to browser CSRF.
 */
export function verifyCsrfForCookie(
  request: Request,
  authMethod: AuthMethod,
): void {
  if (authMethod !== "cookie") return;
  const origin = request.headers.get("origin");
  if (!origin) {
    throw new DomainError(
      "CSRF_REJECTED",
      "Missing Origin header for cookie-authenticated mutation.",
    );
  }
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    throw new DomainError("CSRF_REJECTED", "Invalid Origin header.");
  }
  const requestHost =
    request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!requestHost || originHost !== requestHost) {
    throw new DomainError(
      "CSRF_REJECTED",
      "Origin does not match request host.",
    );
  }
}

export function attachSessionCookie(
  response: NextResponse,
  sessionToken: string,
): void {
  response.cookies.set(SESSION_COOKIE_NAME, sessionToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}

export function readCookieFromRequest(
  request: Request,
  name: string,
): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0]?.trim() || "unknown";
  }
  return request.headers.get("x-real-ip")?.trim() || "local";
}
