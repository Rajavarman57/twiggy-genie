import { NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, verifyCsrfForCookie } from "@/lib/http";
import { resolveUser } from "@/services/auth";
import { setCartItemQuantity } from "@/services/cart";

const setQtySchema = z.object({
  quantity: z.number().int().min(0).max(50),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ dishId: string }> },
) {
  try {
    const auth = await resolveUser(request);
    verifyCsrfForCookie(request, auth.authMethod);
    const { dishId } = await context.params;
    const body = setQtySchema.parse(await request.json());
    const cart = await setCartItemQuantity(auth.userId, {
      dishId,
      quantity: body.quantity,
    });
    return NextResponse.json({ cart });
  } catch (err) {
    return errorResponse(err);
  }
}
