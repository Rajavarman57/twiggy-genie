import { describe, expect, it } from "vitest";
import {
  CANONICAL_ALLERGENS,
  normalizeAllergen,
  normalizeAllergens,
} from "@/domain/allergens";
import { DomainError } from "@/domain/errors";

describe("normalizeAllergen", () => {
  it("keeps all canonical values", () => {
    for (const allergen of CANONICAL_ALLERGENS) {
      expect(normalizeAllergen(allergen)).toEqual([allergen]);
    }
  });

  it("maps every required synonym case-insensitively", () => {
    expect(normalizeAllergen("peanuts")).toEqual(["peanut"]);
    expect(normalizeAllergen("GROUNDNUT")).toEqual(["peanut"]);
    expect(normalizeAllergen("groundnuts")).toEqual(["peanut"]);

    expect(normalizeAllergen("nut")).toEqual(["peanut", "tree_nut"]);
    expect(normalizeAllergen("Nuts")).toEqual(["peanut", "tree_nut"]);

    expect(normalizeAllergen("cashew")).toEqual(["tree_nut"]);
    expect(normalizeAllergen("Cashews")).toEqual(["tree_nut"]);
    expect(normalizeAllergen("ALMOND")).toEqual(["tree_nut"]);
    expect(normalizeAllergen("almonds")).toEqual(["tree_nut"]);
    expect(normalizeAllergen("tree nut")).toEqual(["tree_nut"]);
    expect(normalizeAllergen("tree-nuts")).toEqual(["tree_nut"]);

    expect(normalizeAllergen("milk")).toEqual(["dairy"]);
    expect(normalizeAllergen("LACTOSE")).toEqual(["dairy"]);
    expect(normalizeAllergen("paneer")).toEqual(["dairy"]);

    expect(normalizeAllergen("wheat")).toEqual(["gluten"]);
    expect(normalizeAllergen("soya")).toEqual(["soy"]);

    expect(normalizeAllergen("prawn")).toEqual(["shellfish"]);
    expect(normalizeAllergen("Prawns")).toEqual(["shellfish"]);
    expect(normalizeAllergen("CRAB")).toEqual(["shellfish"]);
    expect(normalizeAllergen("crabs")).toEqual(["shellfish"]);
    expect(normalizeAllergen("seafood")).toEqual(["shellfish"]);

    expect(normalizeAllergen("eggs")).toEqual(["egg"]);
  });

  it("maps empty string and 'none' to []", () => {
    expect(normalizeAllergen("")).toEqual([]);
    expect(normalizeAllergen("   ")).toEqual([]);
    expect(normalizeAllergen("none")).toEqual([]);
    expect(normalizeAllergen("NONE")).toEqual([]);
  });

  it("rejects unknown allergens with typed UNKNOWN_ALLERGEN error", () => {
    for (const bad of ["sesame", "msg", "kiwi", "mystery"]) {
      try {
        normalizeAllergen(bad);
        expect.fail(`Expected UNKNOWN_ALLERGEN for "${bad}"`);
      } catch (err) {
        expect(err).toBeInstanceOf(DomainError);
        expect((err as DomainError).code).toBe("UNKNOWN_ALLERGEN");
      }
    }
  });
});

describe("normalizeAllergens", () => {
  it("deduplicates and preserves canonical order", () => {
    expect(
      normalizeAllergens(["soya", "Nuts", "peanuts", "paneer", "none", ""]),
    ).toEqual(["peanut", "tree_nut", "dairy", "soy"]);
  });

  it("rejects list if any entry is unknown", () => {
    expect(() => normalizeAllergens(["milk", "unknown_item"])).toThrow(
      DomainError,
    );
  });
});
