import {
  normalizeAllergen,
  normalizeAllergens,
  type Allergen,
} from "./allergens";
import {
  isDishCompatibleWithDiet,
  stricterDiet,
  type Diet,
  type VegType,
} from "./diet";
import type { PolicyViolation } from "./errors";
import {
  getNow,
  isWithinOpenHours,
  type RestaurantHoursInfo,
} from "./hours";

export interface ProfileConstraints {
  diet: Diet;
  allergens: readonly string[];
  defaultBudget: number | null;
  maxTotal?: number | null;
}

export interface SessionConstraintsInput {
  diet?: Diet | null;
  allergens?: readonly string[];
  maxTotal?: number | null;
}

export interface EffectiveConstraints {
  diet: Diet;
  allergens: Allergen[];
  defaultBudget: number | null;
  maxTotal: number | null;
}

export interface DishPolicyInput {
  name?: string;
  veg_type: VegType;
  jain_friendly: boolean;
  allergens: readonly string[];
}

export interface DishPolicyResult {
  allowed: boolean;
  violations: PolicyViolation[];
}

function minNullable(
  a: number | null | undefined,
  b: number | null | undefined,
): number | null {
  const hasA = a !== null && a !== undefined;
  const hasB = b !== null && b !== undefined;
  if (hasA && hasB) return Math.min(a, b);
  if (hasA) return a;
  if (hasB) return b;
  return null;
}

/**
 * Merges profile and session constraints so session rules may ONLY tighten:
 * - allergens: union of profile + session
 * - diet: stricter of profile and session
 * - maxTotal: minimum of defined profile/session hard limits
 * - defaultBudget: preserved from profile (soft limit requiring ack)
 */
export function effectiveConstraints(
  profile: ProfileConstraints,
  session?: SessionConstraintsInput | null,
): EffectiveConstraints {
  const mergedAllergens = normalizeAllergens([
    ...profile.allergens,
    ...(session?.allergens ?? []),
  ]);
  const diet = session?.diet
    ? stricterDiet(profile.diet, session.diet)
    : profile.diet;
  const maxTotal = minNullable(profile.maxTotal, session?.maxTotal);

  return {
    diet,
    allergens: mergedAllergens,
    defaultBudget: profile.defaultBudget,
    maxTotal,
  };
}

/**
 * Checks a dish and its restaurant against effective constraints and current time.
 * Collects ALL violations instead of stopping at the first failure.
 * Fail-closed on unknown allergens, missing/invalid open_hours, or is_open !== true.
 */
export function checkDish(
  dish: DishPolicyInput,
  restaurant: RestaurantHoursInfo,
  constraints: EffectiveConstraints,
  now?: Date,
): DishPolicyResult {
  const violations: PolicyViolation[] = [];
  const currentTime = now ?? getNow();

  if (restaurant.is_open !== true) {
    violations.push({
      code: "RESTAURANT_CLOSED",
      message: "Restaurant is currently marked closed.",
    });
  }

  try {
    if (!isWithinOpenHours(restaurant.open_hours, currentTime)) {
      violations.push({
        code: "OUTSIDE_OPEN_HOURS",
        message: `Restaurant is outside its open hours (${restaurant.open_hours}, Asia/Kolkata).`,
        details: { open_hours: restaurant.open_hours },
      });
    }
  } catch {
    violations.push({
      code: "INVALID_OPEN_HOURS",
      message: `Restaurant has invalid open hours (${restaurant.open_hours}).`,
      details: { open_hours: restaurant.open_hours },
    });
  }

  if (!isDishCompatibleWithDiet(dish, constraints.diet)) {
    violations.push({
      code: "DIET_CONFLICT",
      message: `Dish is not compatible with diet "${constraints.diet}".`,
      details: {
        diet: constraints.diet,
        veg_type: dish.veg_type,
        jain_friendly: dish.jain_friendly,
      },
    });
  }

  const forbidden = new Set<Allergen>(
    normalizeAllergens(constraints.allergens),
  );
  const dishAllergens = new Set<Allergen>();
  const unknownAllergens: string[] = [];

  for (const raw of dish.allergens) {
    try {
      for (const normalized of normalizeAllergen(raw)) {
        dishAllergens.add(normalized);
      }
    } catch {
      unknownAllergens.push(raw);
    }
  }

  if (unknownAllergens.length > 0) {
    violations.push({
      code: "UNKNOWN_ALLERGEN",
      message: `Dish contains unrecognised allergen metadata: ${unknownAllergens.join(", ")}.`,
      details: { unknownAllergens },
    });
  }

  const conflictingAllergens = [...dishAllergens].filter((a) =>
    forbidden.has(a),
  );
  if (conflictingAllergens.length > 0) {
    violations.push({
      code: "ALLERGEN_CONFLICT",
      message: `Dish contains restricted allergen(s): ${conflictingAllergens.join(", ")}.`,
      details: { allergens: conflictingAllergens },
    });
  }

  return {
    allowed: violations.length === 0,
    violations,
  };
}
