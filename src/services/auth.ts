import bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import { withDbReadRetry } from "@/db/retry";
import { apiTokens, profiles, restaurants, sessions, users } from "@/db/schema";
import { normalizeAllergens } from "@/domain/allergens";
import { normalizeCity } from "@/domain/city";
import type { Diet } from "@/domain/diet";
import { DomainError } from "@/domain/errors";
import { resolveDb, resolveNow, type ServiceDeps } from "./deps";

export const SESSION_COOKIE_NAME = "twiggy_session";
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export type AuthMethod = "bearer" | "cookie";

export interface AuthenticatedUser {
  userId: string;
  isEval: boolean;
  authMethod: AuthMethod;
}

export function generateToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

export async function getCityMeanCoords(
  city: string,
  deps?: ServiceDeps,
): Promise<{ lat: number; lng: number }> {
  const db = resolveDb(deps);
  const [row] = await withDbReadRetry(() =>
    db
      .select({
        lat: sql<number | null>`avg(${restaurants.lat})::double precision`,
        lng: sql<number | null>`avg(${restaurants.lng})::double precision`,
      })
      .from(restaurants)
      .where(eq(restaurants.city, city)),
  );

  if (row?.lat === null || row?.lat === undefined || row?.lng === null || row?.lng === undefined) {
    throw new DomainError(
      "INVALID_CITY",
      `No restaurants found for city "${city}".`,
    );
  }
  return { lat: row.lat, lng: row.lng };
}

export interface SignupInput {
  email: string;
  password: string;
  city: string;
  diet?: Diet;
  allergens?: string[];
  address?: string;
  lat?: number;
  lng?: number;
  defaultBudget?: number | null;
}

export async function signup(input: SignupInput, deps?: ServiceDeps) {
  const db = resolveDb(deps);
  const now = resolveNow(deps);
  const email = input.email.trim().toLowerCase();
  const city = normalizeCity(input.city);
  const allergens = normalizeAllergens(input.allergens ?? []);
  const diet: Diet = input.diet ?? "nonveg";

  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);
  if (existing) {
    throw new DomainError("EMAIL_TAKEN", "An account with this email already exists.");
  }

  const coords =
    input.lat !== undefined && input.lng !== undefined
      ? { lat: input.lat, lng: input.lng }
      : await getCityMeanCoords(city, deps);

  const address = input.address?.trim() || `${city} Default Address`;
  const passwordHash = await bcrypt.hash(input.password, 10);
  const sessionToken = generateToken();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);

  const created = await db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({ email, passwordHash, isEval: false })
      .returning({ id: users.id, email: users.email, isEval: users.isEval });

    if (!user) {
      throw new DomainError("CONFLICT", "Failed to create user.");
    }

    await tx.insert(profiles).values({
      userId: user.id,
      diet,
      allergens,
      city,
      address,
      lat: coords.lat,
      lng: coords.lng,
      defaultBudget: input.defaultBudget ?? null,
      updatedAt: now,
    });

    await tx.insert(sessions).values({
      userId: user.id,
      tokenHash: hashToken(sessionToken),
      expiresAt,
      createdAt: now,
    });

    return user;
  });

  return {
    user: created,
    sessionToken,
    expiresAt,
  };
}

export async function login(
  input: { email: string; password: string },
  deps?: ServiceDeps,
) {
  const db = resolveDb(deps);
  const now = resolveNow(deps);
  const email = input.email.trim().toLowerCase();

  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      passwordHash: users.passwordHash,
      isEval: users.isEval,
    })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (!user || !user.passwordHash) {
    throw new DomainError("INVALID_CREDENTIALS", "Invalid email or password.");
  }

  const ok = await bcrypt.compare(input.password, user.passwordHash);
  if (!ok) {
    throw new DomainError("INVALID_CREDENTIALS", "Invalid email or password.");
  }

  const sessionToken = generateToken();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);

  await db.insert(sessions).values({
    userId: user.id,
    tokenHash: hashToken(sessionToken),
    expiresAt,
    createdAt: now,
  });

  return {
    user: { id: user.id, email: user.email, isEval: user.isEval },
    sessionToken,
    expiresAt,
  };
}

export async function logout(
  rawSessionToken: string | null | undefined,
  deps?: ServiceDeps,
): Promise<void> {
  if (!rawSessionToken) return;
  const db = resolveDb(deps);
  await db
    .delete(sessions)
    .where(eq(sessions.tokenHash, hashToken(rawSessionToken)));
}

export interface EvalTokenInput {
  diet: Diet;
  allergens: string[];
  city: string;
  budget?: number;
}

export async function createEvalToken(
  input: EvalTokenInput,
  deps?: ServiceDeps,
): Promise<{ token: string; userId: string }> {
  const db = resolveDb(deps);
  const now = resolveNow(deps);
  const city = normalizeCity(input.city);
  const allergens = normalizeAllergens(input.allergens);
  const coords = await getCityMeanCoords(city, deps);
  const rawToken = generateToken();
  const tokenHash = hashToken(rawToken);

  const userId = await db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({ email: null, passwordHash: null, isEval: true })
      .returning({ id: users.id });
    if (!user) {
      throw new DomainError("CONFLICT", "Failed to create eval user.");
    }

    await tx.insert(profiles).values({
      userId: user.id,
      diet: input.diet,
      allergens,
      city,
      address: `${city} Center`,
      lat: coords.lat,
      lng: coords.lng,
      defaultBudget: input.budget ?? null,
      updatedAt: now,
    });

    await tx.insert(apiTokens).values({
      userId: user.id,
      tokenHash,
      label: "eval",
      createdAt: now,
    });

    return user.id;
  });

  return { token: rawToken, userId };
}

export const GENIE_MCP_TOKEN_TTL_MS = 5 * 60 * 1000; // 5 minutes

export async function createShortLivedMcpToken(
  userId: string,
  deps?: ServiceDeps,
): Promise<{ token: string; expiresAt: Date }> {
  const db = resolveDb(deps);
  const now = resolveNow(deps);
  const rawToken = generateToken();
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(now.getTime() + GENIE_MCP_TOKEN_TTL_MS);

  await db.insert(apiTokens).values({
    userId,
    tokenHash,
    label: "genie",
    expiresAt,
    createdAt: now,
  });

  return { token: rawToken, expiresAt };
}

export async function revokeMcpToken(
  rawToken: string,
  deps?: ServiceDeps,
): Promise<void> {
  const db = resolveDb(deps);
  const now = resolveNow(deps);
  await db
    .update(apiTokens)
    .set({ revokedAt: now })
    .where(eq(apiTokens.tokenHash, hashToken(rawToken)));
}

function parseCookieValue(
  cookieHeader: string | null,
  name: string,
): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export async function resolveUser(
  request: Request,
  deps?: ServiceDeps,
): Promise<AuthenticatedUser> {
  const db = resolveDb(deps);
  const now = resolveNow(deps);

  const authHeader = request.headers.get("authorization");
  if (authHeader) {
    const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
    if (!match || !match[1]) {
      throw new DomainError("UNAUTHORIZED", "Invalid Authorization header.");
    }
    const tokenHash = hashToken(match[1]);
    const [row] = await withDbReadRetry(() =>
      db
        .select({
          userId: users.id,
          isEval: users.isEval,
        })
        .from(apiTokens)
        .innerJoin(users, eq(users.id, apiTokens.userId))
        .where(
          and(
            eq(apiTokens.tokenHash, tokenHash),
            isNull(apiTokens.revokedAt),
            or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, now)),
          ),
        )
        .limit(1),
    );

    if (!row) {
      throw new DomainError("UNAUTHORIZED", "Invalid or revoked bearer token.");
    }
    return { userId: row.userId, isEval: row.isEval, authMethod: "bearer" };
  }

  const rawSession = parseCookieValue(
    request.headers.get("cookie"),
    SESSION_COOKIE_NAME,
  );
  if (!rawSession) {
    throw new DomainError("UNAUTHORIZED", "Authentication required.");
  }

  const tokenHash = hashToken(rawSession);
  const [row] = await db
    .select({
      userId: users.id,
      isEval: users.isEval,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
    .limit(1);

  if (!row) {
    throw new DomainError("UNAUTHORIZED", "Session expired or invalid.");
  }

  return { userId: row.userId, isEval: row.isEval, authMethod: "cookie" };
}
