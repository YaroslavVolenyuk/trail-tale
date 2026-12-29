import { useEffect, useRef } from 'react';

export type CameraStatus = 'starting' | 'ready' | 'denied' | 'unavailable';

interface CameraBackgroundProps {
  /** Must be stable between renders. */
  onStatus: (status: CameraStatus) => void;
}

/**
 * Rear camera as the background. The checkpoint cannot be completed without it,
 * so every change is reported. Remount to try again. Tracks are stopped on
 * unmount and while the page is hidden.
 */
export function CameraBackground({ onStatus }: CameraBackgroundProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    let run = 0; // invalidates a pending request when stopped or restarted
    let stream: MediaStream | null = null;

    const stop = () => {
      run++;
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
      onStatus('starting');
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
        // Fires when the system takes the camera away, not on our own stop()
        next.getVideoTracks()[0]?.addEventListener('ended', () => {
          if (current === run) onStatus('unavailable');
        });
        const video = videoRef.current;
        if (video) {
          video.srcObject = next;
          // Rejects if the source changes meanwhile; autoPlay covers the rest
          await video.play().catch(() => undefined);
        }
        if (current === run) onStatus('ready');
      } catch (e) {
        if (current !== run) return;
        const denied = e instanceof DOMException && e.name === 'NotAllowedError';
        onStatus(denied ? 'denied' : 'unavailable');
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
  }, [onStatus]);

  return (
    <>
      <div className="absolute inset-0 bg-gradient-to-b from-surface-raised to-bg" />
      <video
        ref={videoRef}
        className="absolute inset-0 h-full w-full object-cover"
        autoPlay
        playsInline
        muted
        aria-hidden="true"
      />
    </>
  );
}
