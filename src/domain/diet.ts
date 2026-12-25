export const DIETS = ["nonveg", "eggetarian", "veg", "jain"] as const;
export type Diet = (typeof DIETS)[number];

export const VEG_TYPES = ["veg", "egg", "nonveg"] as const;
export type VegType = (typeof VEG_TYPES)[number];

/**
 * Strictness order from least restrictive (0) to most restrictive (3).
 * nonveg < eggetarian < veg < jain
 */
export const DIET_STRICTNESS: Readonly<Record<Diet, number>> = {
  nonveg: 0,
  eggetarian: 1,
  veg: 2,
  jain: 3,
};

export interface DishDietInfo {
  veg_type: VegType;
  jain_friendly: boolean;
}

export function isDishCompatibleWithDiet(
  dish: DishDietInfo,
  diet: Diet,
): boolean {
  switch (diet) {
    case "nonveg":
      return (
        dish.veg_type === "veg" ||
        dish.veg_type === "egg" ||
        dish.veg_type === "nonveg"
      );
    case "eggetarian":
      return dish.veg_type === "veg" || dish.veg_type === "egg";
    case "veg":
      return dish.veg_type === "veg";
    case "jain":
      return dish.veg_type === "veg" && dish.jain_friendly === true;
    default:
      return false;
  }
}

/**
 * Returns the stricter of two diets so session constraints can only tighten a profile.
 */
export function stricterDiet(a: Diet, b: Diet): Diet {
  return DIET_STRICTNESS[a] >= DIET_STRICTNESS[b] ? a : b;
}
