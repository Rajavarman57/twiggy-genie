import { describe, expect, it } from "vitest";
import { calculateEta, haversineKm } from "@/domain/eta";

describe("eta", () => {
  it("returns 0 distance and 0 travel time for identical coordinates", () => {
    const point = { lat: 12.9716, lng: 77.5946 };
    expect(haversineKm(point, point)).toBe(0);
    expect(calculateEta([15, 25, 10], point, point)).toEqual({
      distanceKm: 0,
      prepMinutes: 25,
      travelMinutes: 0,
      etaMinutes: 25,
    });
  });

  it("uses max prep time + ceil(haversine_km / 20 * 60)", () => {
    const r = { lat: 12.9716, lng: 77.5946 };
    const c = { lat: 13.04221, lng: 77.61355 };
    const km = haversineKm(r, c);
    expect(km).toBeGreaterThan(7);
    expect(km).toBeLessThan(9);

    const eta = calculateEta([10, 22, 18], r, c);
    expect(eta.prepMinutes).toBe(22);
    expect(eta.travelMinutes).toBe(Math.ceil((km / 20) * 60));
    expect(eta.etaMinutes).toBe(22 + eta.travelMinutes);
  });

  it("handles empty prep list", () => {
    const p = { lat: 12.9716, lng: 77.5946 };
    expect(calculateEta([], p, p).etaMinutes).toBe(0);
  });
});
