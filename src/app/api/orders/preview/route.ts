import { NextResponse } from "next/server";
import { errorResponse, verifyCsrfForCookie } from "@/lib/http";
import { resolveUser } from "@/services/auth";
import { previewOrder } from "@/services/orders";

export async function POST(request: Request) {
  try {
    const auth = await resolveUser(request);
    verifyCsrfForCookie(request, auth.authMethod);
    const preview = await previewOrder(auth.userId);
    return NextResponse.json(preview);
  } catch (err) {
    return errorResponse(err);
  }
}
