import { NextResponse } from "next/server";
import { z } from "zod";
import { errorResponse } from "@/lib/http";
import { resolveUser } from "@/services/auth";
import { searchRestaurantsAndDishes } from "@/services/catalog";

const searchQuerySchema = z.object({
  cuisine: z.string().optional(),
  q: z.string().optional(),
  vegOnly: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  minRating: z.coerce.number().min(0).max(5).optional(),
  maxPrice: z.coerce.number().int().positive().optional(),
  maxEta: z.coerce.number().int().positive().optional(),
  minSpice: z.coerce.number().int().min(0).max(5).optional(),
  excludeAllergens: z.string().optional(),
  openNow: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  limit: z.coerce.number().int().min(1).max(25).optional(),
});

export async function GET(request: Request) {
  try {
    const auth = await resolveUser(request);
    const url = new URL(request.url);
    const raw = Object.fromEntries(url.searchParams.entries());
    const parsed = searchQuerySchema.parse(raw);

    const excludeAllergens = parsed.excludeAllergens
      ? parsed.excludeAllergens
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;

    const result = await searchRestaurantsAndDishes(auth.userId, {
      cuisine: parsed.cuisine,
      q: parsed.q,
      vegOnly: parsed.vegOnly,
      minRating: parsed.minRating,
      maxPrice: parsed.maxPrice,
      maxEta: parsed.maxEta,
      minSpice: parsed.minSpice,
      excludeAllergens,
      openNow: parsed.openNow,
      limit: parsed.limit,
    });
    return NextResponse.json(result);
  } catch (err) {
    return errorResponse(err);
  }
}
