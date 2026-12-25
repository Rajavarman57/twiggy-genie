import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/http";
import { resolveUser } from "@/services/auth";
import { getOrder } from "@/services/orders";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await resolveUser(request);
    const { id } = await context.params;
    const order = await getOrder(auth.userId, id);
    return NextResponse.json({ order });
  } catch (err) {
    return errorResponse(err);
  }
}
