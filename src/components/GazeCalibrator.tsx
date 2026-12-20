import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, CheckCircle2, Crosshair, Loader2, RotateCcw, Sparkles, X } from 'lucide-react';
import { useStudioStore } from '../store/studio-store';
import {
  fitRidgeCalibration,
  getLatestLiveGazeSnapshot,
  synthesizeFeaturesForPoint,
} from '../core/gaze-tracker';
import type { CalibrationSample } from '../types/schema';

const GRID_POINTS: Array<{ id: number; xPct: number; yPct: number; label: string }> = [
  { id: 0, xPct: 12, yPct: 14, label: 'Top Left' },
  { id: 1, xPct: 50, yPct: 14, label: 'Top Center' },
  { id: 2, xPct: 88, yPct: 14, label: 'Top Right' },
  { id: 3, xPct: 12, yPct: 50, label: 'Mid Left' },
  { id: 4, xPct: 50, yPct: 50, label: 'Center' },
  { id: 5, xPct: 88, yPct: 50, label: 'Mid Right' },
  { id: 6, xPct: 12, yPct: 86, label: 'Bottom Left' },
  { id: 7, xPct: 50, yPct: 86, label: 'Bottom Center' },
  { id: 8, xPct: 88, yPct: 86, label: 'Bottom Right' },
];

/** Build synthetic deterministic 13-feature iris+head vector matching screen coordinates */
function makeSyntheticFeatures(screenX: number, screenY: number, jitterSeed: number): number[] {
  const base = synthesizeFeaturesForPoint(screenX, screenY, 1920, 1080);
  return base.map((val, idx) =>
    idx === base.length - 1 ? 1 : val + Math.sin(jitterSeed * 13.37 + idx * 1.91) * 0.0025,
  );
}

/** Trim the farthest outlier feature vectors relative to the coordinate-wise median */
function trimOutlierFeatures(vectors: number[][], trimFraction = 0.2): number[][] {
  if (vectors.length <= 4) return vectors;
  const dim = vectors[0].length;
  const median = new Array<number>(dim).fill(0);
  for (let d = 0; d < dim; d++) {
    const col = vectors.map((v) => v[d]).sort((a, b) => a - b);
    const mid = Math.floor(col.length / 2);
    median[d] = col.length % 2 === 0 ? (col[mid - 1] + col[mid]) / 2 : col[mid];
  }
  const scored = vectors.map((v) => {
    let distSq = 0;
    for (let d = 0; d < dim; d++) {
      const diff = v[d] - median[d];
      distSq += diff * diff;
    }
    return { v, distSq };
  });
  scored.sort((a, b) => a.distSq - b.distSq);
  const keepCount = Math.max(3, Math.round(scored.length * (1 - trimFraction)));
  return scored.slice(0, keepCount).map((entry) => entry.v);
}

export function GazeCalibrator() {
  const open = useStudioStore((s) => s.calibratorOpen);
  const setOpen = useStudioStore((s) => s.setCalibratorOpen);
  const calibrationProfile = useStudioStore((s) => s.calibrationProfile);
  const setCalibrationProfile = useStudioStore((s) => s.setCalibrationProfile);
  const showToast = useStudioStore((s) => s.showToast);

  const [samples, setSamples] = useState<CalibrationSample[]>([]);
  const [completedIds, setCompletedIds] = useState<number[]>([]);
  const [activeIdx, setActiveIdx] = useState<number>(0);
  const [capturingPointId, setCapturingPointId] = useState<number | null>(null);
  const [captureFrameCount, setCaptureFrameCount] = useState<number>(0);
  const [errorPx, setErrorPx] = useState<number | null>(null);
  const [cameraMode, setCameraMode] = useState<'synthetic' | 'webcam'>('webcam');
  const [faceLocked, setFaceLocked] = useState<boolean>(false);

  const captureTimerRef = useRef<number | null>(null);

  const done = completedIds.length >= GRID_POINTS.length;

  // Poll live webcam readiness at ~10Hz while calibrator modal is open
  useEffect(() => {
    if (!open) {
      setFaceLocked(false);
      return;
    }
    const check = () => {
      const snap = getLatestLiveGazeSnapshot();
      const fresh =
        snap.mode === 'webcam' &&
        Array.isArray(snap.features) &&
        snap.features.length > 0 &&
        Date.now() - snap.timestampMs < 1000;
      setFaceLocked(fresh);
    };
    check();
    const id = window.setInterval(check, 100);
    return () => window.clearInterval(id);
  }, [open]);

  // Clean up any in-flight burst capture timer on close/unmount
  useEffect(() => {
    return () => {
      if (captureTimerRef.current !== null) {
        window.clearInterval(captureTimerRef.current);
        captureTimerRef.current = null;
      }
    };
  }, []);

  const reset = () => {
    if (captureTimerRef.current !== null) {
      window.clearInterval(captureTimerRef.current);
      captureTimerRef.current = null;
    }
    setCapturingPointId(null);
    setCaptureFrameCount(0);
    setSamples([]);
    setCompletedIds([]);
    setActiveIdx(0);
    setErrorPx(null);
  };

  const finalizeCalibration = (allSamples: CalibrationSample[], lambda: number) => {
    try {
      const profile = fitRidgeCalibration(allSamples, lambda);
      setCalibrationProfile(profile);
      setErrorPx(profile.meanErrorPx);
      showToast(`Gaze calibrated · ${profile.meanErrorPx.toFixed(1)}px mean error`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`Calibration failed: ${msg}`, 'error');
    }
  };

  const commitPointSamples = (
    ptId: number,
    pointSamples: CalibrationSample[],
    lambda: number,
  ) => {
    const nextSamples = [...samples, ...pointSamples];
    const nextDone = completedIds.includes(ptId) ? completedIds : [...completedIds, ptId];
    setSamples(nextSamples);
    setCompletedIds(nextDone);
    setCapturingPointId(null);
    setCaptureFrameCount(0);

    if (nextDone.length >= GRID_POINTS.length) {
      finalizeCalibration(nextSamples, lambda);
    } else {
      const nextUnfinished = GRID_POINTS.find((p) => !nextDone.includes(p.id));
      if (nextUnfinished) setActiveIdx(nextUnfinished.id);
    }
  };

  const capturePoint = (pt: (typeof GRID_POINTS)[number]) => {
    if (completedIds.includes(pt.id) || capturingPointId !== null) return;
    const screenX = (pt.xPct / 100) * 1920;
    const screenY = (pt.yPct / 100) * 1080;

    const initialSnap = getLatestLiveGazeSnapshot();
    const canUseLiveWebcam =
      cameraMode === 'webcam' &&
      initialSnap.mode === 'webcam' &&
      Array.isArray(initialSnap.features) &&
      initialSnap.features.length > 0 &&
      Date.now() - initialSnap.timestampMs < 1500;

    if (canUseLiveWebcam) {
      setCapturingPointId(pt.id);
      setCaptureFrameCount(0);

      const collected: number[][] = [];
      let lastTs = -1;
      const startedAt = Date.now();
      const targetFrames = 12;
      const maxDurationMs = 460;

      const sampleOnce = () => {
        const snap = getLatestLiveGazeSnapshot();
        if (
          snap.mode === 'webcam' &&
          Array.isArray(snap.features) &&
          snap.features.length > 0 &&
          snap.timestampMs !== lastTs
        ) {
          lastTs = snap.timestampMs;
          collected.push([...snap.features]);
          setCaptureFrameCount(collected.length);
        }

        const elapsed = Date.now() - startedAt;
        if (collected.length >= targetFrames || elapsed >= maxDurationMs) {
          if (captureTimerRef.current !== null) {
            window.clearInterval(captureTimerRef.current);
            captureTimerRef.current = null;
          }
          if (collected.length === 0) {
            setCapturingPointId(null);
            setCaptureFrameCount(0);
            showToast('Hold your face in view of the webcam and try again', 'warning');
            return;
          }
          const cleaned = trimOutlierFeatures(collected, 0.2);
          const pointSamples: CalibrationSample[] = cleaned.map((features) => ({
            screenX,
            screenY,
            features,
          }));
          commitPointSamples(pt.id, pointSamples, 0.02);
        }
      };

      sampleOnce();
      captureTimerRef.current = window.setInterval(sampleOnce, 35);
      return;
    }

    if (cameraMode === 'webcam') {
      showToast('Webcam not locked on face yet — wait a moment or switch to Demo Simulation', 'warning');
      return;
    }

    // Demo Simulation synthetic fallback (3 micro-samples per dot)
    const pointSamples: CalibrationSample[] = [0, 1, 2].map((k) => ({
      screenX,
      screenY,
      features: makeSyntheticFeatures(screenX, screenY, pt.id * 10 + k),
    }));
    commitPointSamples(pt.id, pointSamples, 1e-3);
  };

  const runQuickAutoCalibrate = () => {
    if (captureTimerRef.current !== null) {
      window.clearInterval(captureTimerRef.current);
      captureTimerRef.current = null;
    }
    setCapturingPointId(null);
    setCaptureFrameCount(0);
    const allSamples: CalibrationSample[] = [];
    const allIds: number[] = [];
    for (const pt of GRID_POINTS) {
      const screenX = (pt.xPct / 100) * 1920;
      const screenY = (pt.yPct / 100) * 1080;
      allIds.push(pt.id);
      for (let k = 0; k < 3; k++) {
        allSamples.push({
          screenX,
          screenY,
          features: makeSyntheticFeatures(screenX, screenY, pt.id * 10 + k),
        });
      }
    }
    setSamples(allSamples);
    setCompletedIds(allIds);
    finalizeCalibration(allSamples, 1e-3);
  };

  const progressPct = useMemo(
    () => Math.round((completedIds.length / GRID_POINTS.length) * 100),
    [completedIds.length],
  );

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#09090b]/95 backdrop-blur-xl flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label="Gaze Calibration"
      data-testid="gaze-calibrator-modal"
    >
      {/* Header with macOS traffic-light safe zone */}
      <div className="h-[52px] pr-5 pl-[88px] border-b border-white/[0.08] flex items-center justify-between shrink-0 app-drag select-none">
        <div className="flex items-center gap-3">
          <div className="w-7 h-7 rounded-lg bg-indigo-500/15 border border-indigo-400/25 flex items-center justify-center">
            <Crosshair className="w-3.5 h-3.5 text-indigo-300" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">9-Point Gaze Calibration</h2>
            <p className="text-[11px] text-zinc-500">
              Look at each glowing dot and click it while holding your gaze steady
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 app-no-drag">
          {cameraMode === 'webcam' && (
            <span
              className={[
                'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border',
                faceLocked
                  ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-300'
                  : 'bg-amber-500/12 border-amber-400/30 text-amber-200',
              ].join(' ')}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  faceLocked ? 'bg-emerald-400' : 'bg-amber-400 animate-pulse'
                }`}
              />
              {faceLocked ? 'Webcam locked on face' : 'Waiting for webcam face…'}
            </span>
          )}

          <div className="inline-flex rounded-lg bg-white/[0.06] p-0.5 border border-white/[0.07]">
            <button
              type="button"
              onClick={() => setCameraMode('synthetic')}
              className={[
                'px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors',
                cameraMode === 'synthetic'
                  ? 'bg-white/[0.14] text-white shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200',
              ].join(' ')}
            >
              Demo Simulation
            </button>
            <button
              type="button"
              onClick={() => setCameraMode('webcam')}
              className={[
                'inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors',
                cameraMode === 'webcam'
                  ? 'bg-white/[0.14] text-white shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200',
              ].join(' ')}
            >
              <Camera className="w-3 h-3" />
              Webcam
            </button>
          </div>

          <button
            type="button"
            onClick={runQuickAutoCalibrate}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-xs font-medium text-white transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Auto-Complete 9 Points
          </button>

          <button
            type="button"
            onClick={reset}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#18181b] hover:bg-[#222226] border border-white/10 text-xs text-zinc-300 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>

          <button
            type="button"
            onClick={() => setOpen(false)}
            className="p-1.5 rounded-lg hover:bg-white/[0.08] text-zinc-400 hover:text-zinc-100 transition-colors"
            aria-label="Close calibrator"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 3x3 calibration canvas */}
      <div className="relative flex-1 overflow-hidden">
        {/* Subtle grid guide lines */}
        <div className="absolute inset-0 pointer-events-none opacity-20">
          <div className="absolute left-[12%] top-0 bottom-0 w-px bg-white/30" />
          <div className="absolute left-1/2 top-0 bottom-0 w-px bg-white/30" />
          <div className="absolute left-[88%] top-0 bottom-0 w-px bg-white/30" />
          <div className="absolute top-[14%] left-0 right-0 h-px bg-white/30" />
          <div className="absolute top-1/2 left-0 right-0 h-px bg-white/30" />
          <div className="absolute top-[86%] left-0 right-0 h-px bg-white/30" />
        </div>

        {GRID_POINTS.map((pt) => {
          const isDone = completedIds.includes(pt.id);
          const isCapturing = capturingPointId === pt.id;
          const isActive = !isDone && pt.id === activeIdx;
          return (
            <button
              key={pt.id}
              type="button"
              onClick={() => capturePoint(pt)}
              data-testid={`cal-point-${pt.id}`}
              style={{ left: `${pt.xPct}%`, top: `${pt.yPct}%` }}
              className="absolute -translate-x-1/2 -translate-y-1/2 group focus:outline-none"
              aria-label={`Calibrate ${pt.label}`}
            >
              <span className="relative flex items-center justify-center w-14 h-14">
                {(isActive || isCapturing) && (
                  <span
                    className={[
                      'absolute inset-0 rounded-full border-2 animate-cal-ring',
                      isCapturing ? 'border-emerald-400' : 'border-indigo-400',
                    ].join(' ')}
                  />
                )}
                <span
                  className={[
                    'rounded-full transition-all duration-200 flex items-center justify-center',
                    isDone
                      ? 'w-7 h-7 bg-emerald-500/25 border border-emerald-400 text-emerald-300'
                      : isCapturing
                        ? 'w-9 h-9 bg-emerald-500 border-2 border-white shadow-[0_0_24px_rgba(16,185,129,0.75)] scale-110 text-zinc-950'
                        : isActive
                          ? 'w-8 h-8 bg-indigo-500 border-2 border-white shadow-[0_0_24px_rgba(99,102,241,0.7)] scale-110'
                          : 'w-5 h-5 bg-zinc-800 border border-white/25 group-hover:scale-125 group-hover:border-indigo-400',
                  ].join(' ')}
                >
                  {isDone && <CheckCircle2 className="w-4 h-4" />}
                  {isCapturing && <Loader2 className="w-4 h-4 animate-spin" />}
                  {isActive && !isCapturing && <span className="w-2 h-2 rounded-full bg-white" />}
                </span>
              </span>
              <span className="block mt-1 text-[10px] font-mono-tabular text-zinc-500 group-hover:text-zinc-300 whitespace-nowrap">
                {isCapturing ? `Sampling ${captureFrameCount}/12…` : pt.label}
              </span>
            </button>
          );
        })}

        {/* Center status pill */}
        <div className="absolute left-1/2 bottom-10 -translate-x-1/2 px-5 py-3 rounded-2xl bg-[#111114]/90 border border-white/10 backdrop-blur-md flex items-center gap-5 shadow-2xl">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-zinc-500">Progress</div>
            <div className="text-sm font-mono-tabular font-semibold text-zinc-100">
              {completedIds.length} / {GRID_POINTS.length} ({progressPct}%)
            </div>
          </div>

          <div className="w-px h-7 bg-white/10" />

          <div>
            <div className="text-[10px] uppercase tracking-wider text-zinc-500">Fit Error</div>
            <div className="text-sm font-mono-tabular font-semibold text-emerald-300">
              {errorPx !== null
                ? `${errorPx.toFixed(1)} px`
                : calibrationProfile
                  ? `${calibrationProfile.meanErrorPx.toFixed(1)} px`
                  : '—'}
            </div>
          </div>

          {done && (
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="ml-2 px-4 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-xs font-semibold text-zinc-950 transition-colors"
            >
              Done
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
