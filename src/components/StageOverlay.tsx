import React, { useMemo } from 'react';
import type { CursorFrame, GazeCandidate, OperatingMode } from '../types/schema';

export interface StageOverlayProps {
  mode: OperatingMode;
  cursorFrame: CursorFrame;
  ripples: Array<{ id: string; x: number; y: number; createdAt: number }>;
  gazeActive: boolean;
  showGazeHud: boolean;
  gazePoint: { x: number; y: number };
  gazeCandidates: GazeCandidate[];
  previewCamera?: { zoom: number; centerX: number; centerY: number } | null;
  isRecording: boolean;
}

const VIEW_W = 1920;
const VIEW_H = 1080;

export function StageOverlay({
  mode,
  cursorFrame,
  ripples,
  gazeActive,
  showGazeHud,
  gazePoint,
  gazeCandidates,
  previewCamera,
  isRecording,
}: StageOverlayProps) {
  const showSpotlight = mode === 'freestyle' && gazeActive && showGazeHud;
  const activeZoom = previewCamera?.zoom ?? cursorFrame.zoomLevel ?? 1;
  const focusX = previewCamera?.centerX ?? cursorFrame.focusX ?? VIEW_W / 2;
  const focusY = previewCamera?.centerY ?? cursorFrame.focusY ?? VIEW_H / 2;

  const focusPctX = useMemo(() => (focusX / VIEW_W) * 100, [focusX]);
  const focusPctY = useMemo(() => (focusY / VIEW_H) * 100, [focusY]);

  const cursorPctX = (cursorFrame.x / VIEW_W) * 100;
  const cursorPctY = (cursorFrame.y / VIEW_H) * 100;

  const primaryCandidate = gazeCandidates[0] ?? null;
  const primaryLabel = primaryCandidate
    ? (primaryCandidate.label || primaryCandidate.tag).slice(0, 26)
    : '';
  const pillWidth = Math.max(96, Math.min(280, primaryLabel.length * 8.6 + 26));
  const pillX = primaryCandidate
    ? Math.max(16, Math.min(VIEW_W - pillWidth - 16, primaryCandidate.boundingBox.x))
    : 0;
  const pillY = primaryCandidate
    ? primaryCandidate.boundingBox.y > 54
      ? primaryCandidate.boundingBox.y - 36
      : Math.min(VIEW_H - 40, primaryCandidate.boundingBox.y + primaryCandidate.boundingBox.height + 10)
    : 0;

  return (
    <div
      className="pointer-events-none absolute inset-0 overflow-hidden select-none"
      data-testid="stage-overlay"
    >
      {/* Subtle camera zoom badge (only when zoomed > 1.03x) */}
      {activeZoom > 1.03 && (
        <div
          className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-zinc-950/75 backdrop-blur-md border border-white/10 text-[11px] font-medium tabular-nums text-zinc-200 flex items-center gap-1.5"
          data-testid="stage-zoom-badge"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-indigo-400" />
          Zoom {activeZoom.toFixed(1)}×
        </div>
      )}

      {/* Subtle recording badge (live studio preview only, never baked into raw capture) */}
      {isRecording && (
        <div className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-zinc-950/75 backdrop-blur-md border border-red-500/30 text-[11px] font-medium text-red-200 flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-red-500 animate-rec-pulse" />
          Recording
        </div>
      )}

      {/* Subtle focus ring when zoomed */}
      {activeZoom > 1.03 && (
        <div
          className="absolute w-7 h-7 -translate-x-1/2 -translate-y-1/2 rounded-full border border-indigo-400/35"
          style={{ left: `${focusPctX}%`, top: `${focusPctY}%` }}
        />
      )}

      {/* Click ripple rings */}
      {ripples.map((r) => (
        <div
          key={r.id}
          className="absolute w-12 h-12 rounded-full border-2 border-indigo-400/90 bg-indigo-400/15 animate-ripple-out"
          style={{
            left: `${(r.x / VIEW_W) * 100}%`,
            top: `${(r.y / VIEW_H) * 100}%`,
          }}
        />
      ))}

      {/* Soft Apple-style Hands-Free Gaze spotlight (non-recorded) */}
      {showSpotlight && (
        <svg
          className="absolute inset-0 w-full h-full"
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          preserveAspectRatio="none"
          data-testid="gaze-spotlight-svg"
        >
          <defs>
            <radialGradient id="cuepilot-gaze-glow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="rgba(99,102,241,0.16)" />
              <stop offset="55%" stopColor="rgba(255,255,255,0.05)" />
              <stop offset="100%" stopColor="rgba(255,255,255,0)" />
            </radialGradient>
          </defs>

          {/* Soft continuous spotlight aura — no harsh dashed rings */}
          <circle
            cx={gazePoint.x}
            cy={gazePoint.y}
            r={200}
            fill="url(#cuepilot-gaze-glow)"
            stroke="rgba(255,255,255,0.22)"
            strokeWidth={1.5}
          />

          {/* Primary target focus ring & single clamped label pill */}
          {primaryCandidate && (
            <g>
              <rect
                x={primaryCandidate.boundingBox.x - 4}
                y={primaryCandidate.boundingBox.y - 4}
                width={primaryCandidate.boundingBox.width + 8}
                height={primaryCandidate.boundingBox.height + 8}
                rx={10}
                fill="rgba(99,102,241,0.09)"
                stroke="rgba(129,140,248,0.85)"
                strokeWidth={2}
              />
              <g transform={`translate(${pillX}, ${pillY})`}>
                <rect
                  x={0}
                  y={0}
                  width={pillWidth}
                  height={28}
                  rx={14}
                  fill="rgba(20,20,24,0.92)"
                  stroke="rgba(255,255,255,0.16)"
                  strokeWidth={1}
                />
                <text
                  x={13}
                  y={18.5}
                  fill="#f4f4f5"
                  fontSize="13"
                  fontFamily="-apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif"
                  fontWeight="500"
                >
                  {primaryLabel}
                </text>
              </g>
            </g>
          )}

          {/* Subtle gaze point reticle */}
          <circle
            cx={gazePoint.x}
            cy={gazePoint.y}
            r={8}
            fill="rgba(255,255,255,0.16)"
            stroke="rgba(255,255,255,0.55)"
            strokeWidth={1.5}
          />
          <circle cx={gazePoint.x} cy={gazePoint.y} r={2.5} fill="#ffffff" />
        </svg>
      )}

      {/* Smooth SVG macOS-style Bezier cursor indicator */}
      <div
        className="absolute transition-[transform] duration-75 ease-out"
        style={{
          left: `${cursorPctX}%`,
          top: `${cursorPctY}%`,
          transform: cursorFrame.clicking ? 'translate(-2px, -2px) scale(0.88)' : 'translate(-2px, -2px) scale(1)',
          filter: 'drop-shadow(0 3px 6px rgba(0,0,0,0.55))',
        }}
        data-testid="stage-cursor"
      >
        <svg width="20" height="24" viewBox="0 0 20 24" fill="none">
          <path
            d="M2.5 2L17.5 11.4L10.3 12.8L7.2 20.5L2.5 2Z"
            fill={cursorFrame.clicking ? '#818cf8' : '#ffffff'}
            stroke="#0b0b0e"
            strokeWidth="1.6"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    </div>
  );
}
