import type { CSSProperties } from 'react';
import type { ARObjectType } from '@/shared/lib/queries';

interface VirtualObjectProps {
  type: ARObjectType;
  content: string;
  imageUrl: string | null;
  label: string;
  disabled: boolean;
  onTap: () => void;
}

const LAYERS = Array.from({ length: 10 }, (_, i) => i);

/** Extruded 3D object, centred on a zero-size parent. Tapping it confirms the find. */
export function VirtualObject({
  type,
  content,
  imageUrl,
  label,
  disabled,
  onTap,
}: VirtualObjectProps) {
  const fontSize =
    type === 'number'
      ? `min(170px, ${Math.round(120 / Math.max(1, content.length))}vw)`
      : content.length > 40
        ? '26px'
        : '42px';

  // Small letters become unreadable when they are as thick as a big number
  const layerStep = type === 'text' ? 0.7 : 2.5;
  const layerStyle = (i: number): CSSProperties => ({
    transform: `translateZ(${-i * layerStep}px)`,
  });

  return (
    <div className="absolute w-max max-w-[80vw] -translate-x-1/2 -translate-y-1/2 [transform-style:preserve-3d]">
      <div className="relative [transform-style:preserve-3d] motion-safe:animate-arsway">
        {type === 'image' && imageUrl ? (
          <>
            <img
              src={imageUrl}
              alt=""
              draggable={false}
              className="block max-h-[45vh] min-h-24 min-w-24 max-w-[65vw] rounded-card border-4 border-white bg-surface object-contain"
            />
            {LAYERS.slice(1).map((i) => (
              <div
                key={i}
                className="absolute inset-0 rounded-card bg-accent"
                style={layerStyle(i)}
                aria-hidden="true"
              />
            ))}
          </>
        ) : (
          LAYERS.map((i) => (
            <div
              key={i}
              className={[
                'whitespace-pre-wrap text-center font-black leading-tight tracking-tight [overflow-wrap:anywhere]',
                i === 0 ? 'text-white' : 'absolute inset-0 text-accent',
              ].join(' ')}
              style={{ ...layerStyle(i), fontSize }}
              aria-hidden={i > 0}
            >
              {content}
            </div>
          ))
        )}
        {/* A separate button: browsers do not reliably keep 3D children inside one */}
        <button
          type="button"
          onClick={onTap}
          disabled={disabled}
          aria-label={label}
          className="absolute -inset-4 cursor-pointer rounded-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
          style={{ transform: 'translateZ(1px)' }}
        />
      </div>
    </div>
  );
}
