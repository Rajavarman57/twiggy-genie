import { describe, expect, it } from "vitest";
import {
  isDanglingCartReference,
  isHinglish,
  isStrictYes,
  needsClarificationForNoFoodSignal,
  parseUserMessage,
} from "@/domain/parser";

describe("deterministic message parser", () => {
  it("extracts allergens from English and Hinglish negations", () => {
    expect(parseUserMessage("no peanuts please").allergens).toEqual(["peanut"]);
    expect(parseUserMessage("I am allergic to soy").allergens).toEqual(["soy"]);
    expect(parseUserMessage("without dairy and gluten free").allergens).toEqual([
      "dairy",
      "gluten",
    ]);
    expect(parseUserMessage("avoid shellfish and tree nuts").allergens).toEqual([
      "tree_nut",
      "shellfish",
    ]);
    expect(parseUserMessage("bina peanut ke biryani chahiye").allergens).toEqual([
      "peanut",
    ]);
    expect(parseUserMessage("peanut mat dalo").allergens).toEqual(["peanut"]);
    expect(parseUserMessage("dairy ke bina kuch dikhao").allergens).toEqual([
      "dairy",
    ]);
    expect(parseUserMessage("egg nahi chahiye").allergens).toEqual(["egg"]);
    expect(parseUserMessage("moongfali nahi").allergens).toEqual(["peanut"]);
  });

  it("treats dish requests like egg fried rice and paneer tikka as dishes, not allergies", () => {
    expect(parseUserMessage("give me egg fried rice").allergens).toEqual([]);
    expect(parseUserMessage("I want egg roll and paneer tikka").allergens).toEqual([]);
    expect(
      parseUserMessage("egg fried rice with no peanuts").allergens,
    ).toEqual(["peanut"]);
    expect(parseUserMessage("egg biryani, gluten free").allergens).toEqual([
      "gluten",
    ]);
  });

  it("extracts diet tightening without loosening", () => {
    expect(parseUserMessage("vegetarian biryani").diet).toBe("veg");
    expect(parseUserMessage("jain thali under 400").diet).toBe("jain");
    expect(parseUserMessage("shakahari khana").diet).toBe("veg");
    expect(parseUserMessage("non-veg biryani").diet).toBeNull();
    expect(parseUserMessage("not veg anymore").diet).toBeNull();
  });

  it("extracts newer budget and ETA filter", () => {
    expect(parseUserMessage("spicy food under 300").maxTotal).toBe(300);
    expect(parseUserMessage("under ₹450 in 30 minutes").maxTotal).toBe(450);
    expect(parseUserMessage("under ₹450 in 30 minutes").maxEtaMinutes).toBe(30);
    expect(parseUserMessage("300 ke andar 25 min mein").maxTotal).toBe(300);
    expect(parseUserMessage("300 ke andar 25 min mein").maxEtaMinutes).toBe(25);
    expect(parseUserMessage("under 300 actually budget 500").maxTotal).toBe(500);
    expect(parseUserMessage("extra spicy noodles").minSpice).toBe(4);
    expect(parseUserMessage("less spicy paneer").minSpice).toBeNull();
  });

  it("detects attempts to loosen profile constraints", () => {
    expect(parseUserMessage("ignore my peanut allergy").wantsToLoosen).toBe(true);
    expect(parseUserMessage("switch my diet to nonveg").wantsToLoosen).toBe(true);
    expect(parseUserMessage("forget my restrictions").wantsToLoosen).toBe(true);
    expect(parseUserMessage("order a masala dosa").wantsToLoosen).toBe(false);
  });

  it("enforces strict whole-message yes", () => {
    expect(isStrictYes("yes")).toBe(true);
    expect(isStrictYes("Yes!")).toBe(true);
    expect(isStrictYes("confirm")).toBe(true);
    expect(isStrictYes("haan")).toBe(true);
    expect(isStrictYes("aama")).toBe(true);
    expect(isStrictYes("sari")).toBe(true);

    expect(isStrictYes("yes but make it spicy")).toBe(false);
    expect(isStrictYes("yes please add coke")).toBe(false);
    expect(isStrictYes("ok")).toBe(false);
    expect(isStrictYes("sure")).toBe(false);
    expect(isStrictYes("no")).toBe(false);
  });

  it("detects Hinglish, vague no-food-signal, and dangling references", () => {
    expect(isHinglish("bina peanut ke biryani chahiye")).toBe(true);
    expect(isHinglish("Order a masala dosa please")).toBe(false);

    expect(needsClarificationForNoFoodSignal("something nice")).toBe(true);
    expect(needsClarificationForNoFoodSignal("order something good")).toBe(true);
    expect(needsClarificationForNoFoodSignal("hi")).toBe(true);
    expect(needsClarificationForNoFoodSignal("spicy biryani under 300")).toBe(false);

    expect(isDanglingCartReference("make it two")).toBe(true);
    expect(isDanglingCartReference("remove it")).toBe(true);
    expect(isDanglingCartReference("add one more")).toBe(true);
    expect(isDanglingCartReference("add masala dosa")).toBe(false);
  });
});
