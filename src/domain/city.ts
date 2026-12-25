import { DomainError } from "./errors";

export const CANONICAL_CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;

export type City = (typeof CANONICAL_CITIES)[number];

const CITY_ALIASES: Record<string, City> = {
  bengaluru: "Bengaluru",
  bangalore: "Bengaluru",
  mumbai: "Mumbai",
  bombay: "Mumbai",
  delhi: "Delhi",
  "new delhi": "Delhi",
  hyderabad: "Hyderabad",
  chennai: "Chennai",
  madras: "Chennai",
  pune: "Pune",
};

export function normalizeCity(raw: string): City {
  const key = raw.trim().toLowerCase().replace(/\s+/g, " ");
  const city = CITY_ALIASES[key];
  if (!city) {
    throw new DomainError(
      "INVALID_CITY",
      `Unsupported city: "${raw.trim()}". Available cities: ${CANONICAL_CITIES.join(", ")}.`,
      { city: raw },
    );
  }
  return city;
}
