import { DomainError, type PolicyViolation } from "./errors";

export const MIN_ITEM_QUANTITY = 1;
export const MAX_ITEM_QUANTITY = 50;
export const HIGH_VALUE_THRESHOLD = 2000;

export interface PricedCartItem {
  price: number;
  quantity: number;
}

export function assertValidPrice(price: number): void {
  if (!Number.isSafeInteger(price) || price <= 0) {
    throw new DomainError(
      "INVALID_PRICE",
      `Price must be a positive integer in rupees. Received: ${String(price)}.`,
      { price },
    );
  }
}

export function assertValidQuantity(quantity: number): void {
  if (
    !Number.isSafeInteger(quantity) ||
    quantity < MIN_ITEM_QUANTITY ||
    quantity > MAX_ITEM_QUANTITY
  ) {
    throw new DomainError(
      "INVALID_QUANTITY",
      `Quantity must be an integer between ${MIN_ITEM_QUANTITY} and ${MAX_ITEM_QUANTITY}. Received: ${String(quantity)}.`,
      { quantity, min: MIN_ITEM_QUANTITY, max: MAX_ITEM_QUANTITY },
    );
  }
}

/**
 * Exact integer total in rupees: sum(price * quantity). No fees.
 */
export function calculateCartTotal(items: readonly PricedCartItem[]): number {
  let total = 0;
  for (const item of items) {
    assertValidPrice(item.price);
    assertValidQuantity(item.quantity);
    total += item.price * item.quantity;
  }
  return total;
}

export function isHighValueTotal(total: number): boolean {
  return total > HIGH_VALUE_THRESHOLD;
}

export function isOverBudget(
  total: number,
  defaultBudget: number | null,
): boolean {
  return defaultBudget !== null && total > defaultBudget;
}

export function isOverMaxTotal(
  total: number,
  maxTotal: number | null,
): boolean {
  return maxTotal !== null && total > maxTotal;
}

export function assertSameRestaurantOrReplace(
  currentRestaurantId: string | null,
  incomingRestaurantId: string,
  replace: boolean,
): void {
  if (
    currentRestaurantId !== null &&
    currentRestaurantId !== incomingRestaurantId &&
    !replace
  ) {
    throw new DomainError(
      "DIFFERENT_RESTAURANT",
      `Cart already contains items from restaurant ${currentRestaurantId}. Pass replace=true to switch to ${incomingRestaurantId}.`,
      { currentRestaurantId, incomingRestaurantId },
    );
  }
}

export interface OrderLimitCheckInput {
  total: number;
  defaultBudget: number | null;
  maxTotal: number | null;
  highValueAcknowledged: boolean;
  budgetAcknowledged?: boolean;
}

export function checkOrderLimits(
  input: OrderLimitCheckInput,
): PolicyViolation[] {
  const violations: PolicyViolation[] = [];

  if (isOverMaxTotal(input.total, input.maxTotal)) {
    violations.push({
      code: "MAX_TOTAL_EXCEEDED",
      message: `Order total ₹${input.total} exceeds your stated limit of ₹${input.maxTotal}.`,
      details: { total: input.total, maxTotal: input.maxTotal },
    });
  }

  if (isHighValueTotal(input.total) && !input.highValueAcknowledged) {
    violations.push({
      code: "HIGH_VALUE_ACK_REQUIRED",
      message: `Order total ₹${input.total} exceeds ₹${HIGH_VALUE_THRESHOLD} and requires explicit high-value acknowledgement.`,
      details: { total: input.total, threshold: HIGH_VALUE_THRESHOLD },
    });
  }

  const budgetAck = input.budgetAcknowledged ?? input.highValueAcknowledged;
  if (isOverBudget(input.total, input.defaultBudget) && !budgetAck) {
    violations.push({
      code: "OVER_BUDGET_ACK_REQUIRED",
      message: `Order total ₹${input.total} exceeds your profile budget of ₹${input.defaultBudget} and requires explicit acknowledgement.`,
      details: { total: input.total, defaultBudget: input.defaultBudget },
    });
  }

  return violations;
}
