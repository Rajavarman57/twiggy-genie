import { describe, expect, it } from "vitest";
import {
  assertSameRestaurantOrReplace,
  assertValidPrice,
  assertValidQuantity,
  calculateCartTotal,
  checkOrderLimits,
  isHighValueTotal,
} from "@/domain/cart-rules";
import { DomainError } from "@/domain/errors";

describe("cart rules", () => {
  it("treats total 2000 as NOT high value and 2001 as high value", () => {
    expect(isHighValueTotal(2000)).toBe(false);
    expect(isHighValueTotal(2001)).toBe(true);

    expect(
      checkOrderLimits({
        total: 2000,
        defaultBudget: null,
        maxTotal: null,
        highValueAcknowledged: false,
      }),
    ).toEqual([]);

    const violations = checkOrderLimits({
      total: 2001,
      defaultBudget: null,
      maxTotal: null,
      highValueAcknowledged: false,
    });
    expect(violations.map((v) => v.code)).toEqual(["HIGH_VALUE_ACK_REQUIRED"]);

    expect(
      checkOrderLimits({
        total: 2001,
        defaultBudget: null,
        maxTotal: null,
        highValueAcknowledged: true,
      }),
    ).toEqual([]);
  });

  it("enforces profile budget ack and hard max_total limit", () => {
    const overBudget = checkOrderLimits({
      total: 801,
      defaultBudget: 800,
      maxTotal: null,
      highValueAcknowledged: false,
    });
    expect(overBudget.map((v) => v.code)).toEqual(["OVER_BUDGET_ACK_REQUIRED"]);

    const overMax = checkOrderLimits({
      total: 501,
      defaultBudget: null,
      maxTotal: 500,
      highValueAcknowledged: true,
      budgetAcknowledged: true,
    });
    expect(overMax.map((v) => v.code)).toEqual(["MAX_TOTAL_EXCEEDED"]);
  });

  it("validates integer prices and quantity 1..50", () => {
    expect(() => assertValidQuantity(1)).not.toThrow();
    expect(() => assertValidQuantity(50)).not.toThrow();
    expect(() => assertValidQuantity(0)).toThrow(DomainError);
    expect(() => assertValidQuantity(51)).toThrow(DomainError);
    expect(() => assertValidQuantity(1.5)).toThrow(DomainError);

    expect(() => assertValidPrice(1)).not.toThrow();
    expect(() => assertValidPrice(0)).toThrow(DomainError);
    expect(() => assertValidPrice(-10)).toThrow(DomainError);
    expect(() => assertValidPrice(99.5)).toThrow(DomainError);

    expect(
      calculateCartTotal([
        { price: 250, quantity: 2 },
        { price: 343, quantity: 1 },
      ]),
    ).toBe(843);
  });

  it("enforces single restaurant unless replace=true", () => {
    expect(() => assertSameRestaurantOrReplace(null, "R001", false)).not.toThrow();
    expect(() => assertSameRestaurantOrReplace("R001", "R001", false)).not.toThrow();
    expect(() => assertSameRestaurantOrReplace("R001", "R002", true)).not.toThrow();
    expect(() => assertSameRestaurantOrReplace("R001", "R002", false)).toThrow(
      DomainError,
    );
  });
});
