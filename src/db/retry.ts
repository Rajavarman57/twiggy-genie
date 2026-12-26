const TRANSIENT_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EPIPE",
  "ENOTFOUND",
  "08001",
  "08003",
  "08006",
  "57P01",
  "57P03",
]);

const TRANSIENT_MESSAGES = [
  "connection terminated unexpectedly",
  "connection terminated due to connection timeout",
  "socket hang up",
  "the database system is starting up",
  "econnreset",
  "econnrefused",
  "etimedout",
];

/**
 * Checks whether an error (or its nested `cause`, as Drizzle wraps pg errors)
 * is strictly a transient database connection error.
 * Never returns true for constraint violations, DomainErrors, or logic bugs.
 */
export function isTransientDbConnectionError(err: unknown): boolean {
  let current: unknown = err;
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth++) {
    const e = current as { code?: unknown; message?: unknown; cause?: unknown };
    if (typeof e.code === "string" && TRANSIENT_CODES.has(e.code)) {
      return true;
    }
    if (typeof e.message === "string") {
      const msg = e.message.toLowerCase();
      if (TRANSIENT_MESSAGES.some((pattern) => msg.includes(pattern))) {
        return true;
      }
    }
    current = e.cause;
  }
  return false;
}

/**
 * Bounded retry for READ-ONLY database queries to survive Neon cold starts.
 * NEVER wrap orders, cart mutations, or any other write with this helper.
 */
export async function withDbReadRetry<T>(
  fn: () => Promise<T>,
  options?: { maxAttempts?: number; baseDelayMs?: number },
): Promise<T> {
  const maxAttempts = options?.maxAttempts ?? 3;
  const baseDelayMs = options?.baseDelayMs ?? 250;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (!isTransientDbConnectionError(err) || attempt === maxAttempts) {
        break;
      }
      const jitter = Math.floor(Math.random() * 100);
      const delay = baseDelayMs * attempt + jitter;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  throw lastError;
}
