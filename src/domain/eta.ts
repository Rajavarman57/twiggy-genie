export interface Coordinates {
  lat: number;
  lng: number;
}

export interface EtaBreakdown {
  distanceKm: number;
  prepMinutes: number;
  travelMinutes: number;
  etaMinutes: number;
}

const EARTH_RADIUS_KM = 6371;
const AVERAGE_SPEED_KMPH = 20;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * Great-circle distance in kilometres using the Haversine formula.
 */
export function haversineKm(from: Coordinates, to: Coordinates): number {
  if (from.lat === to.lat && from.lng === to.lng) {
    return 0;
  }
  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);
  const lat1 = toRadians(from.lat);
  const lat2 = toRadians(to.lat);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

/**
 * ETA = max(prep_minutes across cart items) + ceil(haversine_km / 20 * 60).
 */
export function calculateEta(
  prepMinutesList: readonly number[],
  restaurant: Coordinates,
  customer: Coordinates,
): EtaBreakdown {
  const prepMinutes =
    prepMinutesList.length === 0 ? 0 : Math.max(...prepMinutesList);
  const distanceKm = haversineKm(restaurant, customer);
  const travelMinutes = Math.ceil((distanceKm / AVERAGE_SPEED_KMPH) * 60);
  return {
    distanceKm,
    prepMinutes,
    travelMinutes,
    etaMinutes: prepMinutes + travelMinutes,
  };
}
