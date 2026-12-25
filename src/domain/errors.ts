export type DomainErrorCode =
  | "UNKNOWN_ALLERGEN"
  | "ALLERGEN_CONFLICT"
  | "DIET_CONFLICT"
  | "RESTAURANT_CLOSED"
  | "OUTSIDE_OPEN_HOURS"
  | "INVALID_OPEN_HOURS"
  | "INVALID_CLOCK"
  | "INVALID_QUANTITY"
  | "INVALID_PRICE"
  | "DIFFERENT_RESTAURANT"
  | "HIGH_VALUE_ACK_REQUIRED"
  | "OVER_BUDGET_ACK_REQUIRED"
  | "MAX_TOTAL_EXCEEDED";

export interface PolicyViolation {
  code: DomainErrorCode;
  message: string;
  details?: Record<string, unknown>;
}

export class DomainError extends Error {
  readonly code: DomainErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(
    code: DomainErrorCode,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.details = details;
  }
}
