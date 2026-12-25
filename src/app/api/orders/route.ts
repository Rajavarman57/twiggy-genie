import { NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse, verifyCsrfForCookie } from "@/lib/http";
import { resolveUser } from "@/services/auth";
import { listOrders, placeOrder } from "@/services/orders";

const placeOrderSchema = z.object({
  confirmationId: z.string().min(1),
  acknowledgeHighValue: z.boolean().optional(),
  acknowledgeOverBudget: z.boolean().optional(),
});

export async function GET(request: Request) {
  try {
    const auth = await resolveUser(request);
    const orders = await listOrders(auth.userId);
    return NextResponse.json({ orders });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const auth = await resolveUser(request);
    verifyCsrfForCookie(request, auth.authMethod);
    const body = placeOrderSchema.parse(await request.json());
    const order = await placeOrder(auth.userId, body);
    return NextResponse.json({ order }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
