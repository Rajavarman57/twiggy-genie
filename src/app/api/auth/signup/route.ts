import { NextResponse } from "next/server";
import { z } from "zod";
import { DIETS } from "@/domain/diet";
import { attachSessionCookie, errorResponse } from "@/lib/http";
import { signup } from "@/services/auth";

const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
  city: z.string().min(1),
  diet: z.enum(DIETS).optional(),
  allergens: z.array(z.string()).optional(),
  address: z.string().min(1).max(300).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  defaultBudget: z.number().int().positive().nullable().optional(),
});

export async function POST(request: Request) {
  try {
    const body = signupSchema.parse(await request.json());
    const result = await signup(body);
    const response = NextResponse.json({ user: result.user }, { status: 201 });
    attachSessionCookie(response, result.sessionToken);
    return response;
  } catch (err) {
    return errorResponse(err);
  }
}
