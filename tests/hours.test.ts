import { afterEach, describe, expect, it } from "vitest";
import { DomainError } from "@/domain/errors";
import { getNow, isOpenNow, isWithinOpenHours, parseOpenHours } from "@/domain/hours";

function ist(timeHHMM: string): Date {
  return new Date(`2026-12-25T${timeHHMM}:00+05:30`);
}

describe("open hours in Asia/Kolkata", () => {
  it("handles standard daytime range 10:00-23:00", () => {
    expect(isWithinOpenHours("10:00-23:00", ist("09:59"))).toBe(false);
    expect(isWithinOpenHours("10:00-23:00", ist("10:00"))).toBe(true);
    expect(isWithinOpenHours("10:00-23:00", ist("22:59"))).toBe(true);
    expect(isWithinOpenHours("10:00-23:00", ist("23:00"))).toBe(false);
  });

  it("handles overnight range 18:00-02:00", () => {
    expect(isWithinOpenHours("18:00-02:00", ist("17:59"))).toBe(false);
    expect(isWithinOpenHours("18:00-02:00", ist("18:00"))).toBe(true);
    expect(isWithinOpenHours("18:00-02:00", ist("00:30"))).toBe(true);
    expect(isWithinOpenHours("18:00-02:00", ist("01:59"))).toBe(true);
    expect(isWithinOpenHours("18:00-02:00", ist("02:00"))).toBe(false);
  });

  it("always returns false when is_open is false", () => {
    expect(
      isOpenNow({ is_open: false, open_hours: "10:00-23:00" }, ist("12:00")),
    ).toBe(false);
    expect(
      isOpenNow({ is_open: false, open_hours: "18:00-02:00" }, ist("00:30")),
    ).toBe(false);
  });

  it("fails closed on malformed or zero-length open_hours", () => {
    expect(isWithinOpenHours("10:00-10:00", ist("10:00"))).toBe(false);
    expect(isOpenNow({ is_open: true, open_hours: "bad-hours" }, ist("12:00"))).toBe(
      false,
    );
    expect(() => parseOpenHours("25:00-10:00")).toThrow(DomainError);
    expect(() => parseOpenHours("10:60-22:00")).toThrow(DomainError);
  });
});

describe("getNow injectable clock and FIXED_NOW", () => {
  const originalFixedNow = process.env.FIXED_NOW;
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    if (originalFixedNow === undefined) {
      delete process.env.FIXED_NOW;
    } else {
      process.env.FIXED_NOW = originalFixedNow;
    }
    (process.env as Record<string, string | undefined>).NODE_ENV = originalNodeEnv;
  });

  it("prefers injected clock over FIXED_NOW", () => {
    process.env.FIXED_NOW = "2026-01-01T00:00:00+05:30";
    const injected = ist("12:30");
    expect(getNow(() => injected).getTime()).toBe(injected.getTime());
  });

  it("uses FIXED_NOW when no clock is injected", () => {
    process.env.FIXED_NOW = "2026-12-25T19:00:00+05:30";
    expect(getNow().toISOString()).toBe(new Date("2026-12-25T19:00:00+05:30").toISOString());
  });

  it("throws INVALID_CLOCK on malformed FIXED_NOW in non-production", () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "test";
    process.env.FIXED_NOW = "not-a-date";
    expect(() => getNow()).toThrow(DomainError);
  });

  it("ignores FIXED_NOW when NODE_ENV=production", () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.FIXED_NOW = "2020-01-01T00:00:00Z";
    const before = Date.now();
    const now = getNow().getTime();
    const after = Date.now();
    expect(now).toBeGreaterThanOrEqual(before);
    expect(now).toBeLessThanOrEqual(after);

    process.env.FIXED_NOW = "not-a-date";
    expect(() => getNow()).not.toThrow();
  });
});
