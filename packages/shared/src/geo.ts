export const SERVICE_AREA = {
  name: 'Bengaluru',
  lat: 12.9716,
  lng: 77.5946,
  radiusKm: 35,
};

/** Koramangala. Used by the "test location" option in DEV_MODE so you can test from outside Bengaluru. */
export const DEV_TEST_LOCATION = { lat: 12.9352, lng: 77.6245 };

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

export function isInServiceArea(lat: number, lng: number): boolean {
  return haversineKm(lat, lng, SERVICE_AREA.lat, SERVICE_AREA.lng) <= SERVICE_AREA.radiusKm;
}

/** Normalises an Indian mobile number to +91XXXXXXXXXX, or returns null if invalid. */
export function normalizeIndianPhone(input: string): string | null {
  const digits = input.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : null;
}

export function mapsDirectionsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}
