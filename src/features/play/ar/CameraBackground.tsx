import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

type CameraError = 'denied' | 'unavailable';

/**
 * Rear camera as a visual background. Without a camera it shows a plain backdrop
 * and a note, so the checkpoint stays playable. Tracks are stopped on unmount and
 * while the page is hidden.
 */
export function CameraBackground() {
  const { t } = useTranslation('play');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [error, setError] = useState<CameraError | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let run = 0; // invalidates a pending request when stopped or restarted
    let stream: MediaStream | null = null;

    const stop = () => {
      run++;
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
    };

    const start = async () => {
      stop();
      const current = run;
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
        const next = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (current !== run) {
          next.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = next;
        setError(null);
        const video = videoRef.current;
        if (video) {
          video.srcObject = next;
          // Rejects if the source changes meanwhile; autoPlay covers the rest
          await video.play().catch(() => undefined);
        }
      } catch (e) {
        if (current !== run) return;
        const denied = e instanceof DOMException && e.name === 'NotAllowedError';
        setError(denied ? 'denied' : 'unavailable');
      }
    };

    const handleVisibility = () => {
      if (document.hidden) stop();
      else void start();
    };

    if (!document.hidden) void start();
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      stop();
    };
  }, [attempt]);

  return (
    <>
      <div className="absolute inset-0 bg-gradient-to-b from-surface-raised to-bg" />
      <video
        ref={videoRef}
        className={`absolute inset-0 h-full w-full object-cover ${error ? 'hidden' : ''}`}
        autoPlay
        playsInline
        muted
        aria-hidden="true"
      />
      {error && (
        <div className="absolute inset-x-6 top-[max(calc(env(safe-area-inset-top)+64px),80px)] z-10 rounded-card bg-black/60 p-4 text-center text-[13px] text-white">
          <p>{t(error === 'denied' ? 'ar.cameraDenied' : 'ar.cameraUnavailable')}</p>
          <button
            type="button"
            onClick={() => setAttempt((n) => n + 1)}
            className="mt-2 font-semibold text-accent"
          >
            {t('ar.retry')}
          </button>
        </div>
      )}
    </>
  );
}
