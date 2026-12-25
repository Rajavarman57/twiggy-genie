import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/http";
import { resolveUser } from "@/services/auth";
import { getCart } from "@/services/cart";

export async function GET(request: Request) {
  try {
    const auth = await resolveUser(request);
    const cart = await getCart(auth.userId);
    return NextResponse.json({ cart });
  } catch (err) {
    return errorResponse(err);
  }
}
