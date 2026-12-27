import React, { useEffect } from 'react';

export interface CountdownOverlayProps {
  value: number | null;
  onCancel: () => void;
  onSkip: () => void;
}

export function CountdownOverlay({ value, onCancel, onSkip }: CountdownOverlayProps) {
  useEffect(() => {
    if (value === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onSkip();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [value, onCancel, onSkip]);

  if (value === null) return null;

  return (
    <div
      data-testid="countdown-overlay"
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-md flex flex-col items-center justify-center gap-6 select-none"
      role="status"
      aria-live="assertive"
    >
      <div className="w-32 h-32 rounded-full bg-indigo-500/20 border border-indigo-400/45 shadow-[0_0_60px_rgba(99,102,241,0.45)] flex items-center justify-center">
        <span className="text-6xl font-bold tabular-nums tracking-tight text-white">
          {value}
        </span>
      </div>
      <div className="text-center space-y-1">
        <p className="text-sm font-medium text-zinc-100">Get ready to speak…</p>
        <p className="text-xs text-zinc-400">Look at your camera or teleprompter</p>
      </div>
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={onSkip}
          className="px-4 py-1.5 rounded-full bg-white text-zinc-950 text-xs font-semibold hover:bg-zinc-200 transition-colors"
        >
          Start Now
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="px-4 py-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] border border-white/15 text-xs font-medium text-zinc-200 transition-colors"
        >
          Cancel (Esc)
        </button>
      </div>
    </div>
  );
}
