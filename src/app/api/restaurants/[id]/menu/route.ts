import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/http";
import { resolveUser } from "@/services/auth";
import { getRestaurantMenu } from "@/services/catalog";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await resolveUser(request);
    const { id } = await context.params;
    const menu = await getRestaurantMenu(auth.userId, id);
    return NextResponse.json(menu);
  } catch (err) {
    return errorResponse(err);
  }
}
