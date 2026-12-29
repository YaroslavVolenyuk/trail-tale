import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Button } from '@/shared/ui';
import type { ARObjectType, CheckResult } from '@/shared/lib/queries';
import { CameraBackground, type CameraStatus } from './CameraBackground';
import { SpatialStage, type Tracking } from './SpatialStage';
import { VirtualObject } from './VirtualObject';
import { requestOrientationAccess } from './orientation';
import { useGeofence } from './useGeofence';
import type { GeoFix, GeofenceTarget } from './geo';

// The player searches alone first, then an arrow shows where to turn
const ARROW_DELAY_MS = 10_000;
const ARROWS = { left: '←', right: '→', up: '↑', down: '↓' };

export interface ARCheckpointProps {
  target: GeofenceTarget;
  objectType: ARObjectType;
  content: string;
  imageUrl: string | null;
  buttonLabel: string;
  /** Resolves to null when the request itself failed. */
  onConfirm: (fix: GeoFix) => Promise<CheckResult | null>;
}

/** Button in the clue dock that opens the full-screen checkpoint. */
export function ARCheckpoint(props: ARCheckpointProps) {
  const { t } = useTranslation('play');
  const [open, setOpen] = useState(false);
  // null = the iOS motion prompt has not been answered yet
  const [sensors, setSensors] = useState<boolean | null>(null);

  // Must run inside a tap, see requestOrientationAccess
  const requestSensors = () => {
    setSensors(null);
    void requestOrientationAccess().then(setSensors);
  };

  const handleOpen = () => {
    requestSensors();
    setOpen(true);
  };

  return (
    <>
      <Button onClick={handleOpen}>{t('ar.open')}</Button>
      {open &&
        createPortal(
          <ARSession
            {...props}
            sensors={sensors}
            onRetrySensors={requestSensors}
            onClose={() => setOpen(false)}
          />,
          document.body,
        )}
    </>
  );
}

function ARSession({
  target,
  objectType,
  content,
  imageUrl,
  buttonLabel,
  onConfirm,
  sensors,
  onRetrySensors,
  onClose,
}: ARCheckpointProps & {
  sensors: boolean | null;
  onRetrySensors: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('play');
  const { status, fix, retry } = useGeofence(target);
  const [camera, setCamera] = useState<CameraStatus>('starting');
  const [tracking, setTracking] = useState<Tracking>('waiting');
  const [cameraAttempt, setCameraAttempt] = useState(0);
  const [arrowReady, setArrowReady] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const inside = status === 'inside';
  const searching = inside && camera === 'ready' && tracking !== 'waiting' && tracking !== 'silent';
  // No way around it: a working camera, live sensors and the object on screen
  const canConfirm = searching && tracking === 'inView';

  useEffect(() => {
    if (!searching) return;
    const timer = setTimeout(() => setArrowReady(true), ARROW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [searching]);

  let problem:
    | 'cameraDenied'
    | 'cameraUnavailable'
    | 'motion'
    | Exclude<typeof status, 'inside'>
    | null = null;
  if (status !== 'inside') problem = status;
  else if (camera === 'denied') problem = 'cameraDenied';
  else if (camera === 'unavailable') problem = 'cameraUnavailable';
  else if (sensors === false || tracking === 'silent') problem = 'motion';

  const handleRetry = () => {
    if (!inside) retry();
    else if (problem === 'motion') onRetrySensors();
    else setCameraAttempt((n) => n + 1);
  };

  const handleConfirm = async () => {
    if (!fix || submitting || !canConfirm) return;
    setSubmitting(true);
    setError(null);
    const result = await onConfirm(fix);
    setSubmitting(false);
    // The parent refetches the session and shows what is next
    if (result?.correct || result?.error === 'already_completed') {
      onClose();
      return;
    }

    switch (result?.error) {
      case 'too_far':
      case 'low_accuracy':
      case 'invalid_location':
        retry(); // the location panel explains what is wrong
        break;
      case 'session_not_found':
      case 'session_finished':
      case 'not_allowed':
        setError(t('ar.sessionExpired'));
        break;
      case 'rate_limited':
        setError(t('rateLimited', { seconds: result.retry_after ?? 30 }));
        break;
      default:
        setError(t(result ? 'ar.verifyFailed' : 'ar.networkError'));
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 overflow-hidden bg-bg font-sans text-white"
      role="dialog"
      aria-modal="true"
      aria-label={t('ar.title')}
    >
      {inside && (
        <>
          <CameraBackground key={cameraAttempt} onStatus={setCamera} />
          {sensors && (
            <SpatialStage onTracking={setTracking}>
              <VirtualObject
                type={objectType}
                content={content}
                imageUrl={imageUrl}
                label={buttonLabel}
                disabled={submitting || !canConfirm}
                onTap={() => void handleConfirm()}
              />
            </SpatialStage>
          )}
          {searching && tracking !== 'inView' && arrowReady && (
            <div
              className="pointer-events-none absolute left-1/2 top-1/2 grid h-20 w-20 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/60 text-[40px]"
              role="img"
              aria-label={t(`ar.turn.${tracking as keyof typeof ARROWS}`)}
            >
              {ARROWS[tracking as keyof typeof ARROWS]}
            </div>
          )}
          <div className="pointer-events-none absolute inset-x-4 bottom-[max(env(safe-area-inset-bottom),24px)] rounded-card bg-black/60 p-4 text-center">
            <div aria-live="polite">
              {canConfirm && <p className="text-[17px] font-bold">{buttonLabel}</p>}
              <p className="text-[17px] font-medium">
                {t(canConfirm ? 'ar.tapObject' : searching ? 'ar.lookAround' : 'ar.starting')}
              </p>
            </div>
            {error && (
              <p className="mt-2 text-[14px] text-danger" role="alert">
                {error}
              </p>
            )}
          </div>
        </>
      )}
      {problem && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-bg px-8 text-center">
          {(problem === 'checking' || problem === 'inaccurate') && (
            <div className="mb-6 h-8 w-8 animate-spin rounded-full border-2 border-accent border-t-transparent" />
          )}
          <div aria-live="polite">
            <h2 className="mb-2 text-[22px] font-bold">{t(`ar.${problem}.title`)}</h2>
            <p className="text-[15px] leading-relaxed text-text-body">{t(`ar.${problem}.body`)}</p>
          </div>
          {problem !== 'checking' && problem !== 'unsupported' && (
            <Button className="mt-6" onClick={handleRetry}>
              {t('ar.retry')}
            </Button>
          )}
        </div>
      )}

      <button
        type="button"
        onClick={onClose}
        aria-label={t('close')}
        className="absolute right-4 top-[max(env(safe-area-inset-top),16px)] z-20 grid h-11 w-11 place-items-center rounded-full bg-black/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
      >
        <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <path
            d="M2 2L16 16M2 16L16 2"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      </button>
    </div>
  );
}
