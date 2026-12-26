import { describe, expect, it } from "vitest";
import { isTransientDbConnectionError, withDbReadRetry } from "@/db/retry";

describe("Neon cold-start DB read retry", () => {
  it("detects transient connection errors including Drizzle-wrapped cause", () => {
    expect(isTransientDbConnectionError(new Error("Connection terminated unexpectedly"))).toBe(true);
    expect(isTransientDbConnectionError({ code: "ECONNRESET" })).toBe(true);
    expect(isTransientDbConnectionError({ code: "57P03", message: "starting up" })).toBe(true);
    expect(
      isTransientDbConnectionError({
        message: "Failed query: select ...",
        cause: new Error("Connection terminated unexpectedly"),
      }),
    ).toBe(true);
  });

  it("never classifies constraint violations or logic errors as transient", () => {
    expect(isTransientDbConnectionError({ code: "23505", message: "duplicate key" })).toBe(false);
    expect(isTransientDbConnectionError({ code: "23514", message: "check constraint" })).toBe(false);
    expect(isTransientDbConnectionError(new Error("Invalid input"))).toBe(false);
  });

  it("retries transient read errors and succeeds on a later attempt", async () => {
    let attempts = 0;
    const result = await withDbReadRetry(
      async () => {
        attempts++;
        if (attempts === 1) {
          throw {
            message: "Failed query",
            cause: new Error("Connection terminated unexpectedly"),
          };
        }
        return { ok: true };
      },
      { maxAttempts: 3, baseDelayMs: 5 },
    );
    expect(result).toEqual({ ok: true });
    expect(attempts).toBe(2);
  });

  it("does not retry non-transient errors (e.g. constraint violations)", async () => {
    let attempts = 0;
    await expect(
      withDbReadRetry(
        async () => {
          attempts++;
          throw { code: "23505", message: "duplicate key value violates unique constraint" };
        },
        { maxAttempts: 3, baseDelayMs: 5 },
      ),
    ).rejects.toMatchObject({ code: "23505" });
    expect(attempts).toBe(1);
  });

  it("bounds retries and rethrows when transient error persists", async () => {
    let attempts = 0;
    await expect(
      withDbReadRetry(
        async () => {
          attempts++;
          throw new Error("Connection terminated unexpectedly");
        },
        { maxAttempts: 3, baseDelayMs: 5 },
      ),
    ).rejects.toThrow("Connection terminated unexpectedly");
    expect(attempts).toBe(3);
  });
});
