import { describe, expect, it } from "vitest";
import { checkDish, effectiveConstraints } from "@/domain/policy";

const openAtNoon = new Date("2026-12-25T12:00:00+05:30");

describe("effectiveConstraints", () => {
  it("never lets session constraints loosen the profile", () => {
    const merged = effectiveConstraints(
      {
        diet: "veg",
        allergens: ["peanut"],
        defaultBudget: 600,
        maxTotal: 500,
      },
      {
        diet: "nonveg", // attempts to loosen
        allergens: ["milk"], // adds dairy
        maxTotal: 900, // attempts to loosen maxTotal
      },
    );

    expect(merged.diet).toBe("veg");
    expect(merged.allergens).toEqual(["peanut", "dairy"]);
    expect(merged.maxTotal).toBe(500);
    expect(merged.defaultBudget).toBe(600);
  });

  it("allows session constraints to tighten profile", () => {
    const merged = effectiveConstraints(
      {
        diet: "eggetarian",
        allergens: ["dairy"],
        defaultBudget: 1000,
        maxTotal: 800,
      },
      {
        diet: "jain",
        allergens: ["nuts"],
        maxTotal: 450,
      },
    );

    expect(merged.diet).toBe("jain");
    expect(merged.allergens).toEqual(["peanut", "tree_nut", "dairy"]);
    expect(merged.maxTotal).toBe(450);
  });
});

describe("checkDish", () => {
  it("returns ALL violations instead of stopping at the first one", () => {
    const result = checkDish(
      {
        name: "Prawn Butter Curry",
        veg_type: "nonveg",
        jain_friendly: false,
        allergens: ["shellfish", "dairy", "mystery_spice"],
      },
      { is_open: false, open_hours: "18:00-23:00" },
      {
        diet: "jain",
        allergens: ["dairy"],
        defaultBudget: null,
        maxTotal: null,
      },
      openAtNoon,
    );

    expect(result.allowed).toBe(false);
    const codes = result.violations.map((v) => v.code);
    expect(codes).toContain("RESTAURANT_CLOSED");
    expect(codes).toContain("OUTSIDE_OPEN_HOURS");
    expect(codes).toContain("DIET_CONFLICT");
    expect(codes).toContain("UNKNOWN_ALLERGEN");
    expect(codes).toContain("ALLERGEN_CONFLICT");
  });

  it("allows a clean compliant dish at an open restaurant", () => {
    const result = checkDish(
      {
        veg_type: "veg",
        jain_friendly: true,
        allergens: [],
      },
      { is_open: true, open_hours: "10:00-23:00" },
      {
        diet: "jain",
        allergens: ["peanut", "dairy"],
        defaultBudget: null,
        maxTotal: null,
      },
      openAtNoon,
    );

    expect(result.allowed).toBe(true);
    expect(result.violations).toEqual([]);
  });

  it("fails closed with INVALID_OPEN_HOURS on malformed open_hours", () => {
    const result = checkDish(
      { veg_type: "veg", jain_friendly: true, allergens: [] },
      { is_open: true, open_hours: "invalid" },
      { diet: "veg", allergens: [], defaultBudget: null, maxTotal: null },
      openAtNoon,
    );
    expect(result.allowed).toBe(false);
    expect(result.violations.map((v) => v.code)).toEqual(["INVALID_OPEN_HOURS"]);
  });

  it("catches synonym allergens on dish metadata against canonical profile allergen", () => {
    const result = checkDish(
      { veg_type: "veg", jain_friendly: true, allergens: ["nuts"] },
      { is_open: true, open_hours: "10:00-23:00" },
      { diet: "veg", allergens: ["peanut"], defaultBudget: null, maxTotal: null },
      openAtNoon,
    );
    expect(result.allowed).toBe(false);
    expect(result.violations.map((v) => v.code)).toEqual(["ALLERGEN_CONFLICT"]);
  });
});
