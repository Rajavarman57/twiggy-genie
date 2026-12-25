import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { profiles, sessionConstraints } from "@/db/schema";
import { normalizeAllergens, type Allergen } from "@/domain/allergens";
import { normalizeCity } from "@/domain/city";
import { stricterDiet, type Diet } from "@/domain/diet";
import { DomainError } from "@/domain/errors";
import type { AuthenticatedUser } from "./auth";
import { getCityMeanCoords } from "./auth";
import { resolveDb, resolveNow, type ServiceDeps } from "./deps";

export const SESSION_CONSTRAINTS_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

export interface ProfileSnapshot {
  userId: string;
  diet: Diet;
  allergens: string[];
  city: string;
  address: string;
  lat: number;
  lng: number;
  defaultBudget: number | null;
}

export function hashProfileSnapshot(p: ProfileSnapshot): string {
  const payload = JSON.stringify({
    diet: p.diet,
    allergens: [...p.allergens].sort(),
    city: p.city,
    address: p.address,
    lat: p.lat,
    lng: p.lng,
    defaultBudget: p.defaultBudget,
  });
  return createHash("sha256").update(payload).digest("hex");
}

export async function getActiveSessionConstraints(
  userId: string,
  deps?: ServiceDeps,
): Promise<{
  allergens: Allergen[];
  diet: Diet | null;
  maxTotal: number | null;
  expiresAt: Date;
} | null> {
  const db = resolveDb(deps);
  const now = resolveNow(deps);

  const [row] = await db
    .select()
    .from(sessionConstraints)
    .where(eq(sessionConstraints.userId, userId))
    .limit(1);

  if (!row || row.expiresAt.getTime() <= now.getTime()) {
    return null;
  }

  return {
    allergens: normalizeAllergens(row.allergens),
    diet: row.diet,
    maxTotal: row.maxTotal,
    expiresAt: row.expiresAt,
  };
}

export async function tightenSessionConstraints(
  userId: string,
  input: {
    allergens?: string[];
    diet?: Diet | null;
    maxTotal?: number | null;
  },
  deps?: ServiceDeps,
) {
  const db = resolveDb(deps);
  const now = resolveNow(deps);
  const expiresAt = new Date(now.getTime() + SESSION_CONSTRAINTS_TTL_MS);

  const existing = await getActiveSessionConstraints(userId, deps);
  const nextAllergens = normalizeAllergens([
    ...(existing?.allergens ?? []),
    ...(input.allergens ?? []),
  ]);

  let nextDiet: Diet | null = existing?.diet ?? null;
  if (input.diet) {
    nextDiet = nextDiet ? stricterDiet(nextDiet, input.diet) : input.diet;
  }

  let nextMaxTotal: number | null = existing?.maxTotal ?? null;
  if (input.maxTotal !== undefined && input.maxTotal !== null) {
    if (!Number.isSafeInteger(input.maxTotal) || input.maxTotal <= 0) {
      throw new DomainError(
        "VALIDATION_ERROR",
        "max_total must be a positive integer.",
      );
    }
    nextMaxTotal =
      nextMaxTotal !== null
        ? Math.min(nextMaxTotal, input.maxTotal)
        : input.maxTotal;
  }

  await db
    .insert(sessionConstraints)
    .values({
      userId,
      allergens: nextAllergens,
      diet: nextDiet,
      maxTotal: nextMaxTotal,
      expiresAt,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: sessionConstraints.userId,
      set: {
        allergens: nextAllergens,
        diet: nextDiet,
        maxTotal: nextMaxTotal,
        expiresAt,
        updatedAt: now,
      },
    });

  return {
    allergens: nextAllergens,
    diet: nextDiet,
    maxTotal: nextMaxTotal,
    expiresAt,
  };
}

/**
 * Replaces the user's chat max_total budget with a newer budget stated in chat.
 * Internal Genie app code ONLY — never exposed over MCP or bearer REST routes.
 * Allergens and diet remain strictly tighten-only.
 */
export async function setChatMaxTotal(
  userId: string,
  maxTotal: number,
  deps?: ServiceDeps,
) {
  if (!Number.isSafeInteger(maxTotal) || maxTotal <= 0) {
    throw new DomainError(
      "VALIDATION_ERROR",
      "max_total must be a positive integer.",
    );
  }
  const db = resolveDb(deps);
  const now = resolveNow(deps);
  const expiresAt = new Date(now.getTime() + SESSION_CONSTRAINTS_TTL_MS);
  const existing = await getActiveSessionConstraints(userId, deps);
  const nextAllergens = existing?.allergens ?? [];
  const nextDiet = existing?.diet ?? null;

  await db
    .insert(sessionConstraints)
    .values({
      userId,
      allergens: nextAllergens,
      diet: nextDiet,
      maxTotal,
      expiresAt,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: sessionConstraints.userId,
      set: {
        maxTotal,
        expiresAt,
        updatedAt: now,
      },
    });

  return {
    allergens: nextAllergens,
    diet: nextDiet,
    maxTotal,
    expiresAt,
  };
}

export async function resetSessionConstraints(
  auth: AuthenticatedUser,
  deps?: ServiceDeps,
): Promise<void> {
  if (auth.authMethod !== "cookie") {
    throw new DomainError(
      "FORBIDDEN",
      "Session constraints can only be reset from a browser session (cookie), never via bearer token.",
    );
  }
  const db = resolveDb(deps);
  await db
    .delete(sessionConstraints)
    .where(eq(sessionConstraints.userId, auth.userId));
}

export async function getProfileRow(
  userId: string,
  deps?: ServiceDeps,
): Promise<ProfileSnapshot> {
  const db = resolveDb(deps);
  const [profile] = await db
    .select({
      userId: profiles.userId,
      diet: profiles.diet,
      allergens: profiles.allergens,
      city: profiles.city,
      address: profiles.address,
      lat: profiles.lat,
      lng: profiles.lng,
      defaultBudget: profiles.defaultBudget,
    })
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .limit(1);

  if (!profile) {
    throw new DomainError("NOT_FOUND", "User profile not found.");
  }
  return profile;
}

export async function getProfileWithConstraints(
  userId: string,
  deps?: ServiceDeps,
) {
  const profile = await getProfileRow(userId, deps);
  const activeSession = await getActiveSessionConstraints(userId, deps);
  return {
    ...profile,
    sessionConstraints: activeSession,
  };
}

export interface UpdateProfileInput {
  diet?: Diet;
  allergens?: string[];
  city?: string;
  address?: string;
  lat?: number;
  lng?: number;
  defaultBudget?: number | null;
}

export async function updateProfile(
  userId: string,
  input: UpdateProfileInput,
  deps?: ServiceDeps,
) {
  const db = resolveDb(deps);
  const now = resolveNow(deps);
  const current = await getProfileRow(userId, deps);

  const city = input.city !== undefined ? normalizeCity(input.city) : current.city;
  const allergens =
    input.allergens !== undefined
      ? normalizeAllergens(input.allergens)
      : current.allergens;

  let lat = input.lat ?? current.lat;
  let lng = input.lng ?? current.lng;
  if (
    input.city !== undefined &&
    city !== current.city &&
    input.lat === undefined &&
    input.lng === undefined
  ) {
    const coords = await getCityMeanCoords(city, deps);
    lat = coords.lat;
    lng = coords.lng;
  }

  const next = {
    diet: input.diet ?? current.diet,
    allergens,
    city,
    address: input.address !== undefined ? input.address.trim() : current.address,
    lat,
    lng,
    defaultBudget:
      input.defaultBudget !== undefined
        ? input.defaultBudget
        : current.defaultBudget,
    updatedAt: now,
  };

  if (!next.address) {
    throw new DomainError("VALIDATION_ERROR", "Address cannot be empty.");
  }
  if (
    next.defaultBudget !== null &&
    (!Number.isSafeInteger(next.defaultBudget) || next.defaultBudget <= 0)
  ) {
    throw new DomainError(
      "VALIDATION_ERROR",
      "default_budget must be a positive integer or null.",
    );
  }

  await db.update(profiles).set(next).where(eq(profiles.userId, userId));

  return getProfileWithConstraints(userId, deps);
}
