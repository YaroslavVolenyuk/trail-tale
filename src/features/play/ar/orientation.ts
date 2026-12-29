// Turns device-orientation angles into a CSS transform that keeps an element in
// a fixed direction around the player. Rotation only: walking is not tracked.
//
// World axes: x east, y north, z up. "North" is wherever the sensor started, not
// true north, which is fine because the object is placed relative to the player's
// first heading. That avoids the compass, unreliable near trams and cars.

/** Camera axes in world coordinates. The camera looks along -back. */
export interface CameraPose {
  right: Vec3;
  up: Vec3;
  back: Vec3;
}

type Vec3 = [number, number, number];

const RAD = Math.PI / 180;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Angles in degrees, as in DeviceOrientationEvent and screen.orientation.angle. */
export function cameraPose(
  alpha: number,
  beta: number,
  gamma: number,
  screenAngle: number,
): CameraPose {
  const [cA, sA] = [Math.cos(alpha * RAD), Math.sin(alpha * RAD)];
  const [cB, sB] = [Math.cos(beta * RAD), Math.sin(beta * RAD)];
  const [cG, sG] = [Math.cos(gamma * RAD), Math.sin(gamma * RAD)];

  // Columns of Rz(alpha)·Rx(beta)·Ry(gamma): the device axes
  const x: Vec3 = [cA * cG - sA * sB * sG, sA * cG + cA * sB * sG, -cB * sG];
  const y: Vec3 = [-sA * cB, cA * cB, sB];
  const z: Vec3 = [cA * sG + sA * sB * cG, sA * sG - cA * sB * cG, cB * cG];

  // Undo the screen rotation so "up" is up on the screen in landscape too
  const [cS, sS] = [Math.cos(screenAngle * RAD), Math.sin(screenAngle * RAD)];
  const mix = (a: number, b: number): Vec3 => [
    a * x[0] + b * y[0],
    a * x[1] + b * y[1],
    a * x[2] + b * y[2],
  ];
  return { right: mix(cS, -sS), up: mix(sS, cS), back: z };
}

/** Clockwise angle from north in radians. Stable when looking at the floor or the sky. */
export function headingOf({ up, back }: CameraPose): number {
  const east = -back[0] + back[2] * up[0];
  const north = -back[1] + back[2] * up[1];
  return Math.atan2(east, north);
}

export type Direction = 'left' | 'right' | 'up' | 'down';

export interface Placement {
  transform: string;
  /** The object's centre is comfortably on screen. */
  inView: boolean;
  /** Which way to turn the phone to bring the object to the centre. */
  direction: Direction;
}

/**
 * Transform for an element centred in a container of the given size whose CSS
 * perspective is `focal` px. The object stands on the horizon at `azimuth`,
 * facing the player, at its natural size.
 */
export function placeObject(
  pose: CameraPose,
  azimuth: number,
  width: number,
  height: number,
  focal: number,
): Placement {
  const [s, c] = [Math.sin(azimuth), Math.cos(azimuth)];
  const toCamera = (v: Vec3): Vec3 => [dot(pose.right, v), dot(pose.up, v), dot(pose.back, v)];

  const right = toCamera([c, -s, 0]);
  const up = toCamera([0, 0, 1]);
  const normal = toCamera([-s, -c, 0]);
  const center = toCamera([s * focal, c * focal, 0]);

  // CSS y points down, hence the flipped signs. CSS puts the viewer at z = focal.
  // prettier-ignore
  const matrix = [
    right[0], -right[1], right[2], 0,
    -up[0], up[1], -up[2], 0,
    normal[0], -normal[1], normal[2], 0,
    center[0], -center[1], center[2] + focal, 1,
  ];

  const depth = -center[2];
  const inView =
    depth > 0 &&
    Math.abs((center[0] / depth) * focal) < width * 0.35 &&
    Math.abs((center[1] / depth) * focal) < height * 0.35;

  const [x, y] = center;
  const direction = Math.abs(x) >= Math.abs(y) ? (x < 0 ? 'left' : 'right') : y < 0 ? 'down' : 'up';

  return { transform: `matrix3d(${matrix.map((n) => n.toFixed(5)).join(',')})`, inView, direction };
}

/**
 * Must be called synchronously from a tap: iOS shows a permission prompt and
 * rejects requests made outside a user gesture.
 */
export async function requestOrientationAccess(): Promise<boolean> {
  if (typeof DeviceOrientationEvent === 'undefined') return false;
  const { requestPermission } = DeviceOrientationEvent as unknown as {
    requestPermission?: () => Promise<PermissionState>;
  };
  if (!requestPermission) return true;
  try {
    return (await requestPermission.call(DeviceOrientationEvent)) === 'granted';
  } catch {
    return false;
  }
}
