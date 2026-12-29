import { describe, expect, it } from 'vitest';
import { cameraPose, headingOf, placeObject } from './orientation';

const DEG = 180 / Math.PI;
const [W, H, F] = [390, 844, 660];

/** Phone upright in portrait, turned clockwise by `turn` degrees. Alpha grows counter-clockwise. */
const upright = (turn: number) => cameraPose(360 - turn, 90, 0, 0);
const place = (turn: number, azimuthDeg: number) =>
  placeObject(upright(turn), azimuthDeg / DEG, W, H, F);
const translation = (transform: string) =>
  transform.slice('matrix3d('.length, -1).split(',').map(Number).slice(12, 15);

describe('headingOf', () => {
  it('follows the player turning', () => {
    expect(headingOf(upright(0)) * DEG).toBeCloseTo(0);
    expect(headingOf(upright(90)) * DEG).toBeCloseTo(90);
    expect(headingOf(upright(-45)) * DEG).toBeCloseTo(-45);
  });

  it('stays the same while the phone is tilted from the floor to the sky', () => {
    for (const beta of [5, 45, 89, 91, 135, 170]) {
      expect(headingOf(cameraPose(330, beta, 0, 0)) * DEG).toBeCloseTo(30);
    }
  });

  it('is unaffected by screen rotation', () => {
    // Landscape: device rolled a quarter turn, screen rotated to compensate
    expect(headingOf(cameraPose(0, 0, -90, 90)) * DEG).toBeCloseTo(
      headingOf(cameraPose(0, 0, -90, 270)) * DEG,
    );
  });
});

describe('placeObject', () => {
  it('draws an object straight ahead centred, unrotated and at natural size', () => {
    const { transform, inView } = place(30, 30);
    expect(inView).toBe(true);
    const m = transform.slice('matrix3d('.length, -1).split(',').map(Number);
    [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1].forEach((v, i) =>
      expect(m[i]).toBeCloseTo(v, 3),
    );
  });

  it('moves left on screen as the player turns right', () => {
    const [x] = translation(place(10, 0).transform);
    expect(x).toBeLessThan(0);
  });

  it('moves down on screen as the player looks up', () => {
    const { transform } = placeObject(cameraPose(0, 100, 0, 0), 0, W, H, F);
    expect(translation(transform)[1]).toBeGreaterThan(0); // CSS y points down
  });

  it('starts out of view to the side and is hidden behind the player', () => {
    expect(place(0, 60).inView).toBe(false);
    expect(place(0, 180).inView).toBe(false);
    // Behind the viewer, so the browser clips it
    expect(translation(place(0, 180).transform)[2]).toBeGreaterThan(F);
  });

  it('tells which way to turn', () => {
    expect(place(0, 60).direction).toBe('right');
    expect(place(0, -60).direction).toBe('left');
    // Phone pointing at the floor, then at the sky
    expect(placeObject(cameraPose(0, 20, 0, 0), 0, W, H, F).direction).toBe('up');
    expect(placeObject(cameraPose(0, 150, 0, 0), 0, W, H, F).direction).toBe('down');
  });
});
