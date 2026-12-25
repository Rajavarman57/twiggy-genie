import { NextResponse } from "next/server";
import { errorResponse, verifyCsrfForCookie } from "@/lib/http";
import { resolveUser } from "@/services/auth";
import { cancelOrder } from "@/services/orders";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await resolveUser(request);
    verifyCsrfForCookie(request, auth.authMethod);
    const { id } = await context.params;
    const order = await cancelOrder(auth.userId, id);
    return NextResponse.json({ order });
  } catch (err) {
    return errorResponse(err);
  }
}
