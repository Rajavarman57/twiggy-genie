import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CANONICAL_ALLERGENS, type Allergen } from "@/domain/allergens";
import { DIETS, type Diet, type VegType } from "@/domain/diet";
import { checkDish } from "@/domain/policy";

interface RawRestaurant {
  id: string;
  is_open: boolean;
  open_hours: string;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: Allergen[];
  price: number;
  prep_minutes: number;
}

const dataDir = path.resolve(process.cwd(), "data");
const restaurants: RawRestaurant[] = JSON.parse(
  readFileSync(path.join(dataDir, "restaurants.json"), "utf-8"),
);
const dishes: RawDish[] = JSON.parse(
  readFileSync(path.join(dataDir, "dishes.json"), "utf-8"),
);
const restaurantById = new Map(restaurants.map((r) => [r.id, r]));

/**
 * Independent reference logic (plain field/set checks, no src/domain helpers).
 */
function expectedOpenAtNoonIst(r: RawRestaurant): boolean {
  if (r.is_open !== true) return false;
  const [startStr, endStr] = r.open_hours.split("-");
  if (!startStr || !endStr) return false;
  const [sh, sm] = startStr.split(":").map(Number);
  const [eh, em] = endStr.split(":").map(Number);
  const start = (sh ?? 0) * 60 + (sm ?? 0);
  const end = (eh ?? 0) * 60 + (em ?? 0);
  const noon = 12 * 60;
  return start < end ? noon >= start && noon < end : noon >= start || noon < end;
}

function expectedDietAllowed(dish: RawDish, diet: Diet): boolean {
  if (diet === "nonveg") return true;
  if (diet === "eggetarian") return dish.veg_type === "veg" || dish.veg_type === "egg";
  if (diet === "veg") return dish.veg_type === "veg";
  if (diet === "jain") return dish.veg_type === "veg" && dish.jain_friendly === true;
  return false;
}

describe("real dataset invariants", () => {
  it("matches expected dataset counts and facts", () => {
    expect(restaurants).toHaveLength(120);
    expect(dishes).toHaveLength(3000);
    expect(restaurants.filter((r) => !r.is_open)).toHaveLength(9);

    for (const d of dishes) {
      expect(restaurantById.has(d.restaurant_id)).toBe(true);
      expect(Number.isInteger(d.price) && d.price > 0).toBe(true);
      expect(d.spice_level).toBeGreaterThanOrEqual(0);
      expect(d.spice_level).toBeLessThanOrEqual(5);
    }
  });

  it("matches independent reference expectations across all 3000 dishes, diets, and allergen sets", () => {
    const noonIst = new Date("2026-12-25T12:00:00+05:30");
    const openByRestaurant = new Map(
      restaurants.map((r) => [r.id, expectedOpenAtNoonIst(r)]),
    );
    const allergenSets: Allergen[][] = [
      [],
      ...CANONICAL_ALLERGENS.map((a) => [a]),
      ["peanut", "tree_nut", "dairy"],
    ];

    for (const diet of DIETS) {
      for (const allergens of allergenSets) {
        const forbidden = new Set(allergens);
        for (const dish of dishes) {
          const restaurant = restaurantById.get(dish.restaurant_id)!;
          const result = checkDish(
            dish,
            restaurant,
            {
              diet,
              allergens,
              defaultBudget: null,
              maxTotal: null,
            },
            noonIst,
          );

          const expectedAllowed =
            openByRestaurant.get(restaurant.id) === true &&
            expectedDietAllowed(dish, diet) &&
            dish.allergens.every((a) => !forbidden.has(a));

          expect(result.allowed).toBe(expectedAllowed);
        }
      }
    }
  }, 30_000);
});
