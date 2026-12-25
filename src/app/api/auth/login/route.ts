import { NextResponse } from "next/server";
import { z } from "zod";
import { attachSessionCookie, errorResponse } from "@/lib/http";
import { login } from "@/services/auth";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function POST(request: Request) {
  try {
    const body = loginSchema.parse(await request.json());
    const result = await login(body);
    const response = NextResponse.json({ user: result.user });
    attachSessionCookie(response, result.sessionToken);
    return response;
  } catch (err) {
    return errorResponse(err);
  }
}
