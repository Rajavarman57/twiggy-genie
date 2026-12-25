import { NextResponse } from "next/server";
import { errorResponse, verifyCsrfForCookie } from "@/lib/http";
import { resolveUser } from "@/services/auth";
import { resetSessionConstraints } from "@/services/profile";

export async function POST(request: Request) {
  try {
    const auth = await resolveUser(request);
    verifyCsrfForCookie(request, auth.authMethod);
    await resetSessionConstraints(auth);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
