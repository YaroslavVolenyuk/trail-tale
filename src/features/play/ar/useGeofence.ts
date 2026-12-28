import { useCallback, useEffect, useState } from 'react';
import { evaluateFix, type FixVerdict, type GeoFix, type GeofenceTarget } from './geo';

export type GeofenceStatus = 'checking' | FixVerdict | 'denied' | 'unavailable' | 'unsupported';

interface GeofenceState {
  status: GeofenceStatus;
  fix: GeoFix | null;
}

const isSupported = () => 'geolocation' in navigator;

/**
 * Watches the position until the player is inside the radius, then stops:
 * GPS jitter must not make an available checkpoint flicker away.
 */
export function useGeofence({ lat, lng, radius }: GeofenceTarget) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<GeofenceState>(() => ({
    status: isSupported() ? 'checking' : 'unsupported',
    fix: null,
  }));

  useEffect(() => {
    if (!isSupported()) return;
    let stopped = false;
    let hasFix = false;
    let watchId: number | null = null;

    const stop = () => {
      stopped = true;
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    };

    watchId = navigator.geolocation.watchPosition(
      ({ coords }) => {
        if (stopped) return;
        hasFix = true;
        const fix = { lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy };
        const status = evaluateFix(fix, { lat, lng, radius });
        setState({ status, fix });
        if (status === 'inside') stop();
      },
      (error) => {
        if (stopped) return;
        if (error.code === error.PERMISSION_DENIED) {
          setState({ status: 'denied', fix: null });
          stop();
        } else if (error.code === error.POSITION_UNAVAILABLE || !hasFix) {
          // The watch keeps running, so a recovered signal updates the state.
          // A timeout after a fix only means the player is standing still.
          setState({ status: 'unavailable', fix: null });
        }
      },
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
    );

    return stop;
  }, [lat, lng, radius, attempt]);

  const retry = useCallback(() => {
    if (!isSupported()) return;
    setState({ status: 'checking', fix: null });
    setAttempt((n) => n + 1);
  }, []);

  return { ...state, retry };
}
