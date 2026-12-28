import { useCallback, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Button } from '@/shared/ui';
import type { ARObjectType, CheckResult } from '@/shared/lib/queries';
import { CameraBackground } from './CameraBackground';
import { SpatialStage } from './SpatialStage';
import { VirtualObject } from './VirtualObject';
import { requestOrientationAccess } from './orientation';
import { useGeofence } from './useGeofence';
import type { GeoFix, GeofenceTarget } from './geo';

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

  const handleOpen = () => {
    void requestOrientationAccess().then(setSensors);
    setOpen(true);
  };

  return (
    <>
      <Button onClick={handleOpen}>{t('ar.open')}</Button>
      {open &&
        createPortal(
          <ARSession {...props} sensors={sensors} onClose={() => setOpen(false)} />,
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
  onClose,
}: ARCheckpointProps & { sensors: boolean | null; onClose: () => void }) {
  const { t } = useTranslation('play');
  const { status, fix, retry } = useGeofence(target);
  const [flat, setFlat] = useState(false);
  const [seen, setSeen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSeen = useCallback(() => setSeen(true), []);
  const showFlat = useCallback(() => setFlat(true), []);

  const isFlat = flat || sensors === false;
  const canConfirm = isFlat || seen;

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

  const object = (
    <VirtualObject
      type={objectType}
      content={content}
      imageUrl={imageUrl}
      label={buttonLabel}
      disabled={submitting || !canConfirm}
      onTap={() => void handleConfirm()}
    />
  );

  return (
    <div
      className="fixed inset-0 z-50 overflow-hidden bg-bg font-sans text-white"
      role="dialog"
      aria-modal="true"
      aria-label={t('ar.title')}
    >
      {status === 'inside' ? (
        <>
          <CameraBackground />
          {isFlat ? (
            <div className="absolute inset-0 overflow-hidden [perspective:900px]">
              <div className="absolute left-1/2 top-[45%] h-0 w-0 [transform-style:preserve-3d]">
                {object}
              </div>
            </div>
          ) : (
            sensors && (
              <SpatialStage onSeen={handleSeen} onUnavailable={showFlat}>
                {object}
              </SpatialStage>
            )
          )}
          <div className="absolute inset-x-4 bottom-[max(env(safe-area-inset-bottom),24px)] rounded-card bg-black/60 p-4 text-center">
            <p className="text-[17px] font-medium" aria-live="polite">
              {t(canConfirm ? 'ar.tapObject' : 'ar.lookAround')}
            </p>
            {error && (
              <p className="mt-2 text-[14px] text-danger" role="alert">
                {error}
              </p>
            )}
            {canConfirm ? (
              <Button className="mt-3" loading={submitting} onClick={() => void handleConfirm()}>
                {buttonLabel}
              </Button>
            ) : (
              <button
                type="button"
                onClick={showFlat}
                className="mt-2 text-[14px] text-white/70 underline underline-offset-2"
              >
                {t('ar.cantFind')}
              </button>
            )}
          </div>
        </>
      ) : (
        <div className="flex h-full flex-col items-center justify-center px-8 text-center">
          {(status === 'checking' || status === 'inaccurate') && (
            <div className="mb-6 h-8 w-8 animate-spin rounded-full border-2 border-accent border-t-transparent" />
          )}
          <div aria-live="polite">
            <h2 className="mb-2 text-[22px] font-bold">{t(`ar.${status}.title`)}</h2>
            <p className="text-[15px] leading-relaxed text-text-body">{t(`ar.${status}.body`)}</p>
          </div>
          {status !== 'checking' && status !== 'unsupported' && (
            <Button className="mt-6" onClick={retry}>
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
