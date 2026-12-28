import { describe, expect, it } from 'vitest';
import { distanceMeters, evaluateFix, MAX_ACCURACY_M } from './geo';

const target = { lat: 48.2082, lng: 16.3738, radius: 20 };
const at = (metresNorth: number, accuracy: number) => ({
  lat: target.lat + metresNorth / 111_195,
  lng: target.lng,
  accuracy,
});

describe('distanceMeters', () => {
  it('is zero at the same point', () => {
    expect(distanceMeters(target, target)).toBe(0);
  });

  it('matches a known distance (Vienna Stephansplatz to Karlsplatz, about 960 m)', () => {
    const d = distanceMeters({ lat: 48.2085, lng: 16.3731 }, { lat: 48.2, lng: 16.37 });
    expect(d).toBeGreaterThan(950);
    expect(d).toBeLessThan(985);
  });
});

describe('evaluateFix', () => {
  it('accepts a fix inside the radius', () => {
    expect(evaluateFix(at(15, 10), target)).toBe('inside');
  });

  it('rejects a fix outside the radius', () => {
    expect(evaluateFix(at(25, 10), target)).toBe('too_far');
  });

  it('accepts accuracy exactly at the limit and nothing worse', () => {
    expect(evaluateFix(at(0, MAX_ACCURACY_M), target)).toBe('inside');
    expect(evaluateFix(at(0, MAX_ACCURACY_M + 1), target)).toBe('inaccurate');
  });

  it('says "too far" for a poor fix only when it cannot be the place', () => {
    expect(evaluateFix(at(100, 200), target)).toBe('inaccurate');
    expect(evaluateFix(at(5000, 200), target)).toBe('too_far');
  });
});
