import { NextResponse } from "next/server";
import { z } from "zod";
import { DIETS } from "@/domain/diet";
import { errorResponse, getClientIp } from "@/lib/http";
import { createEvalToken } from "@/services/auth";
import { checkRateLimit } from "@/services/rate-limit";

const evalTokenSchema = z.object({
  diet: z.enum(DIETS),
  allergens: z.array(z.string()),
  city: z.string().min(1),
  budget: z.number().int().positive().optional(),
});

export async function POST(request: Request) {
  try {
    checkRateLimit(`eval:${getClientIp(request)}`, 120);
    const body = evalTokenSchema.parse(await request.json());
    const { token } = await createEvalToken(body);
    return NextResponse.json({ token }, { status: 201 });
  } catch (err) {
    return errorResponse(err);
  }
}
