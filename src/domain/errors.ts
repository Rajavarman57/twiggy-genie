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
  | "MAX_TOTAL_EXCEEDED"
  | "VALIDATION_ERROR"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "EMAIL_TAKEN"
  | "INVALID_CREDENTIALS"
  | "INVALID_CITY"
  | "RESTAURANT_OUT_OF_CITY"
  | "EMPTY_CART"
  | "CONFIRMATION_INVALID"
  | "CONFIRMATION_EXPIRED"
  | "CONFIRMATION_USED"
  | "CART_CHANGED"
  | "PROFILE_CHANGED"
  | "ORDER_CANNOT_CANCEL"
  | "CSRF_REJECTED";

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
