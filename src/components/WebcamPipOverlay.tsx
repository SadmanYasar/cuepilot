import React, { useEffect, useRef, useState } from 'react';
import { Circle, Square, X } from 'lucide-react';

export interface WebcamPipOverlayProps {
  enabled: boolean;
  onClose: () => void;
  onError?: (msg: string) => void;
}

type PipCorner = 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';

const CORNER_POS: Record<PipCorner, string> = {
  'bottom-left': 'bottom-4 left-4',
  'bottom-right': 'bottom-4 right-4',
  'top-left': 'top-4 left-4',
  'top-right': 'top-4 right-4',
};

const CORNERS: PipCorner[] = ['bottom-left', 'bottom-right', 'top-right', 'top-left'];

export function WebcamPipOverlay({ enabled, onClose, onError }: WebcamPipOverlayProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [shape, setShape] = useState<'circle' | 'rounded'>('circle');
  const [corner, setCorner] = useState<PipCorner>('bottom-left');
  const [sizePx, setSizePx] = useState<number>(136);

  useEffect(() => {
    if (!enabled) {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      return;
    }

    let cancelled = false;
    const startCamera = async () => {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        onError?.('Webcam API unavailable in this environment.');
        onClose();
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 640 }, facingMode: 'user' },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : String(err);
          onError?.(`Camera unavailable: ${msg}`);
          onClose();
        }
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [enabled, onClose, onError]);

  if (!enabled) return null;

  const cycleCorner = () => {
    const idx = CORNERS.indexOf(corner);
    setCorner(CORNERS[(idx + 1) % CORNERS.length]);
  };

  const cycleSize = () => {
    setSizePx((prev) => (prev === 112 ? 136 : prev === 136 ? 172 : 112));
  };

  const isTopCorner = corner === 'top-left' || corner === 'top-right';

  return (
    <div
      data-testid="webcam-pip-overlay"
      className={['group absolute z-30 flex flex-col items-center', CORNER_POS[corner]].join(' ')}
    >
      {/* Clipped video bubble */}
      <div
        style={{ width: `${sizePx}px`, height: `${sizePx}px` }}
        className={[
          'overflow-hidden border-2 border-white/25 shadow-[0_14px_40px_rgba(0,0,0,0.65)] bg-black transition-all duration-200',
          shape === 'circle' ? 'rounded-full' : 'rounded-2xl',
        ].join(' ')}
      >
        <video
          ref={videoRef}
          muted
          playsInline
          className="w-full h-full object-cover scale-x-[-1]"
        />
      </div>

      {/* Unclipped floating pill toolbar outside the circular mask (with hover bridge) */}
      <div
        className={[
          'opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity absolute left-1/2 -translate-x-1/2',
          isTopCorner ? 'top-full pt-2' : 'bottom-full pb-2',
        ].join(' ')}
      >
        <div className="flex items-center gap-1 px-2 py-1 rounded-full bg-[#141418]/95 backdrop-blur-md border border-white/15 shadow-xl whitespace-nowrap">
          <button
            type="button"
            onClick={() => setShape((s) => (s === 'circle' ? 'rounded' : 'circle'))}
            className="p-1 rounded-full hover:bg-white/15 text-zinc-200 hover:text-white transition-colors"
            title="Toggle circle / rounded shape"
            aria-label="Toggle camera shape"
          >
            {shape === 'circle' ? <Square className="w-3 h-3" /> : <Circle className="w-3 h-3" />}
          </button>
          <button
            type="button"
            onClick={cycleCorner}
            className="px-2 py-0.5 rounded-full hover:bg-white/15 text-[10px] font-medium text-zinc-200 hover:text-white transition-colors"
            title="Move to next corner"
          >
            Move
          </button>
          <button
            type="button"
            onClick={cycleSize}
            className="px-2 py-0.5 rounded-full hover:bg-white/15 text-[10px] font-medium text-zinc-200 hover:text-white transition-colors"
            title="Resize bubble"
          >
            Size
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-full hover:bg-red-500/80 text-zinc-300 hover:text-white transition-colors"
            title="Turn off camera"
            aria-label="Turn off camera"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      </div>
    </div>
  );
}
