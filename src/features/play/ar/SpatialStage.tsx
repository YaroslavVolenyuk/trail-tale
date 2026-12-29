import { useEffect, useRef, type ReactNode } from 'react';
import { cameraPose, headingOf, placeObject, type Direction } from './orientation';

/** Where the object is for the player. 'silent' = the sensors send no data. */
export type Tracking = 'waiting' | 'silent' | 'inView' | Direction;

interface SpatialStageProps {
  children: ReactNode;
  /** Called only when the value changes. Must be stable between renders. */
  onTracking: (tracking: Tracking) => void;
}

// How far to the side the object starts, so the player has to look around
const START_OFFSET = (60 * Math.PI) / 180;
const SENSOR_TIMEOUT_MS = 3000;
// Typical phone camera: about 65° of vertical field of view in portrait
const FOCAL_RATIO = 0.5 / Math.tan((65 / 2) * (Math.PI / 180));

export function SpatialStage({ children, onTracking }: SpatialStageProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const objectRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let azimuth: number | null = null;
    let last: Tracking = 'waiting';
    const report = (next: Tracking) => {
      if (next === last) return;
      last = next;
      onTracking(next);
    };
    // Keeps listening afterwards: late data brings the object back by itself
    const timeout = setTimeout(() => report('silent'), SENSOR_TIMEOUT_MS);

    const handleOrientation = (e: DeviceOrientationEvent) => {
      const stage = stageRef.current;
      const object = objectRef.current;
      // Desktop browsers fire one event with nulls
      if (!stage || !object || e.alpha === null || e.beta === null || e.gamma === null) return;
      clearTimeout(timeout);

      const pose = cameraPose(e.alpha, e.beta, e.gamma, screen.orientation?.angle ?? 0);
      azimuth ??= headingOf(pose) + START_OFFSET;

      const { clientWidth: width, clientHeight: height } = stage;
      const focal = height * FOCAL_RATIO;
      const { transform, inView, direction } = placeObject(pose, azimuth, width, height, focal);

      // Written directly: this runs up to 60 times a second
      stage.style.perspective = `${focal}px`;
      object.style.transform = transform;
      object.style.visibility = 'visible';

      report(inView ? 'inView' : direction);
    };

    window.addEventListener('deviceorientation', handleOrientation);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener('deviceorientation', handleOrientation);
      report('waiting');
    };
  }, [onTracking]);

  return (
    <div ref={stageRef} className="absolute inset-0 overflow-hidden">
      <div
        ref={objectRef}
        className="absolute left-1/2 top-1/2 h-0 w-0 [transform-style:preserve-3d]"
        style={{ visibility: 'hidden' }}
      >
        {children}
      </div>
    </div>
  );
}
