import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CANONICAL_ALLERGENS, type Allergen } from "@/domain/allergens";
import {
  DIETS,
  isDishCompatibleWithDiet,
  type VegType,
} from "@/domain/diet";
import { isOpenNow } from "@/domain/hours";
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

  it("ensures no allowed dish breaks any diet, allergen, or open-hours rule across all 3000 dishes", () => {
    const noonIst = new Date("2026-12-25T12:00:00+05:30");
    const openByRestaurant = new Map(
      restaurants.map((r) => [r.id, isOpenNow(r, noonIst)]),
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

          if (result.allowed) {
            expect(openByRestaurant.get(restaurant.id)).toBe(true);
            expect(isDishCompatibleWithDiet(dish, diet)).toBe(true);
            for (const a of dish.allergens) {
              expect(forbidden.has(a)).toBe(false);
            }
          }
        }
      }
    }
  }, 30_000);
});
