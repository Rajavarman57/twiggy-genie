import { DomainError } from "./errors";

export const KOLKATA_TIMEZONE = "Asia/Kolkata";

export interface ParsedOpenHours {
  startMinutes: number;
  endMinutes: number;
}

export interface RestaurantHoursInfo {
  is_open: boolean;
  open_hours: string;
}

const OPEN_HOURS_PATTERN = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/;

const kolkataTimeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: KOLKATA_TIMEZONE,
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/**
 * Injectable clock honouring FIXED_NOW env var for deterministic tests/evals.
 * FIXED_NOW is ignored when NODE_ENV === "production".
 */
export function getNow(clock?: () => Date): Date {
  if (clock) {
    const value = clock();
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
      throw new DomainError("INVALID_CLOCK", "Clock returned an invalid Date.");
    }
    return value;
  }
  const fixedNow =
    process.env.NODE_ENV === "production"
      ? undefined
      : process.env.FIXED_NOW?.trim();
  if (fixedNow) {
    const parsed = new Date(fixedNow);
    if (Number.isNaN(parsed.getTime())) {
      throw new DomainError(
        "INVALID_CLOCK",
        `FIXED_NOW is not a valid ISO-8601 timestamp: "${fixedNow}".`,
      );
    }
    return parsed;
  }
  return new Date();
}

export function parseOpenHours(openHours: string): ParsedOpenHours {
  const match = OPEN_HOURS_PATTERN.exec(openHours.trim());
  if (!match) {
    throw new DomainError(
      "INVALID_OPEN_HOURS",
      `Invalid open_hours format: "${openHours}". Expected HH:MM-HH:MM.`,
    );
  }
  const sh = Number(match[1]);
  const sm = Number(match[2]);
  const eh = Number(match[3]);
  const em = Number(match[4]);

  if (
    sh < 0 ||
    sh > 23 ||
    sm < 0 ||
    sm > 59 ||
    eh < 0 ||
    eh > 23 ||
    em < 0 ||
    em > 59
  ) {
    throw new DomainError(
      "INVALID_OPEN_HOURS",
      `Out-of-range time in open_hours: "${openHours}".`,
    );
  }

  return {
    startMinutes: sh * 60 + sm,
    endMinutes: eh * 60 + em,
  };
}

export function minutesSinceMidnightInKolkata(now: Date): number {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new DomainError("INVALID_CLOCK", "Provided timestamp is invalid.");
  }
  const parts = kolkataTimeFormatter.formatToParts(now);
  const hourPart = parts.find((p) => p.type === "hour")?.value;
  const minutePart = parts.find((p) => p.type === "minute")?.value;
  if (hourPart === undefined || minutePart === undefined) {
    throw new DomainError(
      "INVALID_CLOCK",
      "Unable to extract Asia/Kolkata time parts.",
    );
  }
  const hour = Number(hourPart) === 24 ? 0 : Number(hourPart);
  const minute = Number(minutePart);
  return hour * 60 + minute;
}

/**
 * Checks whether `now` falls inside `openHours` in Asia/Kolkata.
 * Supports overnight ranges (e.g. 18:00-02:00). Start inclusive, end exclusive.
 * Returns false on equal start/end (ambiguous zero-length range).
 */
export function isWithinOpenHours(openHours: string, now: Date): boolean {
  const { startMinutes, endMinutes } = parseOpenHours(openHours);
  const current = minutesSinceMidnightInKolkata(now);

  if (startMinutes === endMinutes) {
    return false;
  }
  if (startMinutes < endMinutes) {
    return current >= startMinutes && current < endMinutes;
  }
  // Overnight range, e.g. 18:00-02:00
  return current >= startMinutes || current < endMinutes;
}

/**
 * Fail-closed restaurant availability check.
 * is_open must be strictly true AND current Asia/Kolkata time must be inside open_hours.
 */
export function isOpenNow(
  restaurant: RestaurantHoursInfo,
  now?: Date,
): boolean {
  if (restaurant.is_open !== true) {
    return false;
  }
  const currentTime = now ?? getNow();
  try {
    return isWithinOpenHours(restaurant.open_hours, currentTime);
  } catch {
    return false;
  }
}
