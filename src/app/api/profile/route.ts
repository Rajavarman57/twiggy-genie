import { NextResponse } from "next/server";
import { z } from "zod";
import { DIETS } from "@/domain/diet";
import { errorResponse, verifyCsrfForCookie } from "@/lib/http";
import { resolveUser } from "@/services/auth";
import { getProfileWithConstraints, updateProfile } from "@/services/profile";

const updateProfileSchema = z.object({
  diet: z.enum(DIETS).optional(),
  allergens: z.array(z.string()).optional(),
  city: z.string().min(1).optional(),
  address: z.string().min(1).max(300).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  defaultBudget: z.number().int().positive().nullable().optional(),
});

export async function GET(request: Request) {
  try {
    const auth = await resolveUser(request);
    const profile = await getProfileWithConstraints(auth.userId);
    return NextResponse.json({ profile });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const auth = await resolveUser(request);
    verifyCsrfForCookie(request, auth.authMethod);
    const body = updateProfileSchema.parse(await request.json());
    const profile = await updateProfile(auth.userId, body);
    return NextResponse.json({ profile });
  } catch (err) {
    return errorResponse(err);
  }
}
