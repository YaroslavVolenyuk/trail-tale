export interface LatLng {
  lat: number;
  lng: number;
}

export interface GeoFix extends LatLng {
  accuracy: number; // metres, radius of 95% confidence
}

export interface GeofenceTarget extends LatLng {
  radius: number; // metres
}

/** Keep in sync with c_max_accuracy in check_ar_checkpoint (migration 20240117). */
export const MAX_ACCURACY_M = 50;

/** Haversine distance in metres. */
export function distanceMeters(a: LatLng, b: LatLng): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type FixVerdict = 'inside' | 'too_far' | 'inaccurate';

/** Same rule as the server, which has the final say. */
export function evaluateFix(fix: GeoFix, target: GeofenceTarget): FixVerdict {
  const distance = distanceMeters(fix, target);
  if (fix.accuracy > MAX_ACCURACY_M) {
    // Even a poor fix can prove the player is somewhere else entirely
    return distance - fix.accuracy > target.radius ? 'too_far' : 'inaccurate';
  }
  return distance <= target.radius ? 'inside' : 'too_far';
}
