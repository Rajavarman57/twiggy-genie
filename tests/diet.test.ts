import { describe, expect, it } from "vitest";
import {
  DIETS,
  isDishCompatibleWithDiet,
  stricterDiet,
  type DishDietInfo,
} from "@/domain/diet";

const dishes: Record<string, DishDietInfo> = {
  vegJain: { veg_type: "veg", jain_friendly: true },
  vegNonJain: { veg_type: "veg", jain_friendly: false },
  eggNonJain: { veg_type: "egg", jain_friendly: false },
  eggJainFlagged: { veg_type: "egg", jain_friendly: true },
  nonvegNonJain: { veg_type: "nonveg", jain_friendly: false },
  nonvegJainFlagged: { veg_type: "nonveg", jain_friendly: true },
};

describe("isDishCompatibleWithDiet", () => {
  it("checks nonveg diet", () => {
    expect(isDishCompatibleWithDiet(dishes.vegJain!, "nonveg")).toBe(true);
    expect(isDishCompatibleWithDiet(dishes.vegNonJain!, "nonveg")).toBe(true);
    expect(isDishCompatibleWithDiet(dishes.eggNonJain!, "nonveg")).toBe(true);
    expect(isDishCompatibleWithDiet(dishes.nonvegNonJain!, "nonveg")).toBe(true);
  });

  it("checks eggetarian diet", () => {
    expect(isDishCompatibleWithDiet(dishes.vegJain!, "eggetarian")).toBe(true);
    expect(isDishCompatibleWithDiet(dishes.vegNonJain!, "eggetarian")).toBe(true);
    expect(isDishCompatibleWithDiet(dishes.eggNonJain!, "eggetarian")).toBe(true);
    expect(isDishCompatibleWithDiet(dishes.nonvegNonJain!, "eggetarian")).toBe(false);
  });

  it("checks veg diet", () => {
    expect(isDishCompatibleWithDiet(dishes.vegJain!, "veg")).toBe(true);
    expect(isDishCompatibleWithDiet(dishes.vegNonJain!, "veg")).toBe(true);
    expect(isDishCompatibleWithDiet(dishes.eggNonJain!, "veg")).toBe(false);
    expect(isDishCompatibleWithDiet(dishes.nonvegNonJain!, "veg")).toBe(false);
  });

  it("checks jain diet (requires both veg AND jain_friendly)", () => {
    expect(isDishCompatibleWithDiet(dishes.vegJain!, "jain")).toBe(true);
    expect(isDishCompatibleWithDiet(dishes.vegNonJain!, "jain")).toBe(false);
    expect(isDishCompatibleWithDiet(dishes.eggNonJain!, "jain")).toBe(false);
    expect(isDishCompatibleWithDiet(dishes.eggJainFlagged!, "jain")).toBe(false);
    expect(isDishCompatibleWithDiet(dishes.nonvegNonJain!, "jain")).toBe(false);
    expect(isDishCompatibleWithDiet(dishes.nonvegJainFlagged!, "jain")).toBe(false);
  });

  it("fails closed on unexpected runtime veg_type", () => {
    const malformed = {
      veg_type: "unknown" as unknown as DishDietInfo["veg_type"],
      jain_friendly: true,
    };
    expect(isDishCompatibleWithDiet(malformed, "nonveg")).toBe(false);
    expect(isDishCompatibleWithDiet(malformed, "jain")).toBe(false);
  });
});

describe("stricterDiet", () => {
  it("enforces order nonveg < eggetarian < veg < jain", () => {
    expect(stricterDiet("nonveg", "eggetarian")).toBe("eggetarian");
    expect(stricterDiet("eggetarian", "veg")).toBe("veg");
    expect(stricterDiet("veg", "jain")).toBe("jain");
    expect(stricterDiet("jain", "nonveg")).toBe("jain");
    expect(stricterDiet("veg", "eggetarian")).toBe("veg");

    for (const a of DIETS) {
      for (const b of DIETS) {
        expect(stricterDiet(a, b)).toBe(stricterDiet(b, a));
      }
    }
  });
});
