import { NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, verifyCsrfForCookie } from "@/lib/http";
import { resolveUser } from "@/services/auth";
import { addToCart } from "@/services/cart";

const addItemSchema = z.object({
  dishId: z.string().min(1),
  quantity: z.number().int().min(1).max(50),
  replace: z.boolean().optional(),
});

export async function POST(request: Request) {
  try {
    const auth = await resolveUser(request);
    verifyCsrfForCookie(request, auth.authMethod);
    const body = addItemSchema.parse(await request.json());
    const cart = await addToCart(auth.userId, body);
    return NextResponse.json({ cart });
  } catch (err) {
    return errorResponse(err);
  }
}
