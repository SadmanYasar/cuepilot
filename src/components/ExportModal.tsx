import React, { useState } from 'react';
import {
  CheckCircle2,
  Film,
  Loader2,
  MousePointer2,
  Sparkles,
  X,
} from 'lucide-react';
import { useStudioStore } from '../store/studio-store';
import { exportCinematicMp4, type RecordedSession } from '../core/recorder';
import { compileZoomKeyframes } from '../core/motion-engine';
import type { CursorStyle, ExportProgress, SpringPreset } from '../types/schema';

const SPRING_PRESETS: Array<{ id: SpringPreset; label: string; desc: string }> = [
  { id: 'mellow', label: 'Mellow', desc: 'Gentle cinema glide' },
  { id: 'smooth', label: 'Smooth', desc: 'Balanced Screen Studio' },
  { id: 'snappy', label: 'Snappy', desc: 'Fast product demo' },
];

const CURSOR_STYLES: Array<{ id: CursorStyle; label: string }> = [
  { id: 'macos', label: 'macOS Pointer' },
  { id: 'dot', label: 'White Dot' },
  { id: 'spotlight', label: 'Spotlight' },
  { id: 'hidden', label: 'Hidden' },
];

export function ExportModal() {
  const open = useStudioStore((s) => s.exportOpen);
  const setOpen = useStudioStore((s) => s.setExportOpen);
  const lastRecording = useStudioStore((s) => s.lastRecording);
  const recordingDurationMs = useStudioStore((s) => s.recordingDurationMs);
  const timelineEvents = useStudioStore((s) => s.timelineEvents);
  const zoomKeyframes = useStudioStore((s) => s.zoomKeyframes);
  const showToast = useStudioStore((s) => s.showToast);

  const [springPreset, setSpringPreset] = useState<SpringPreset>('smooth');
  const [cursorStyle, setCursorStyle] = useState<CursorStyle>('macos');
  const [cursorScale, setCursorScale] = useState<number>(1.2);
  const [showClickRipples, setShowClickRipples] = useState<boolean>(true);
  const [fps, setFps] = useState<60 | 30>(60);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [exporting, setExporting] = useState(false);

  if (!open) return null;

  const clickCount = timelineEvents.filter((e) => e.type === 'click').length;
  const effectiveDurationMs = Math.max(
    lastRecording?.durationMs ?? 0,
    recordingDurationMs,
    timelineEvents.length > 0 ? timelineEvents[timelineEvents.length - 1].timestampMs + 1200 : 2000,
  );
  const effectiveKeyframes =
    zoomKeyframes.length > 0 ? zoomKeyframes : compileZoomKeyframes(timelineEvents, 1800, 2500);

  const handleStartExport = async () => {
    setExporting(true);
    setProgress({ phase: 'decoding', percent: 4 });
    try {
      let session: RecordedSession | null = lastRecording;

      // Ensure we always have real viewport frame data even if exporting a quick demo
      if (!session || (!session.videoBlob && (!session.capturedFrames || session.capturedFrames.length === 0))) {
        let fallbackFrame = '';
        if (window.cuepilot?.captureViewportFrameJpeg) {
          try {
            fallbackFrame = await window.cuepilot.captureViewportFrameJpeg(88);
          } catch {
            fallbackFrame = '';
          }
        }
        const duration = Math.min(3000, Math.max(1500, effectiveDurationMs));
        session = {
          videoBlob: null,
          audioBlob: null,
          capturedFrames: fallbackFrame ? [{ tMs: 0, jpegBase64: fallbackFrame }] : [],
          durationMs: duration,
          events: timelineEvents,
          width: 1920,
          height: 1080,
          startedAtMs: Date.now() - duration,
        };
      } else if (session.events.length === 0 && timelineEvents.length > 0) {
        session = {
          ...session,
          events: timelineEvents,
          durationMs: Math.max(session.durationMs, effectiveDurationMs),
        };
      }

      const result = await exportCinematicMp4({
        recording: session,
        keyframes: effectiveKeyframes,
        options: {
          springPreset,
          cursorStyle,
          cursorScale,
          showClickRipples,
          fps,
        },
        onProgress: (p) => setProgress(p),
      });

      if (result.ok) {
        setProgress({ phase: 'done', percent: 100, outputPath: result.outputPath });
        showToast(`Exported 1080p ${fps}fps MP4`, 'success');
      } else {
        setProgress({ phase: 'error', percent: 0, error: 'Export failed' });
        showToast('MP4 export failed', 'error');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setProgress({ phase: 'error', percent: 0, error: msg });
      showToast(`Export error: ${msg}`, 'error');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Export Cinematic MP4"
      data-testid="export-modal"
    >
      <div className="w-full max-w-xl rounded-2xl bg-[#111114] border border-white/10 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
              <Film className="w-4 h-4 text-emerald-300" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">Export 1080p Cinematic MP4</h2>
              <p className="text-[11px] text-zinc-500">
                Offscreen spring-camera compositor + vector cursor + H.264 encoder
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={exporting}
            onClick={() => setOpen(false)}
            className="p-1.5 rounded-lg hover:bg-white/[0.07] text-zinc-400 hover:text-zinc-100 disabled:opacity-40 transition-colors"
            aria-label="Close export modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Summary KPIs */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="px-3 py-2.5 rounded-xl bg-[#09090b] border border-white/[0.06]">
              <div className="text-[10px] uppercase tracking-wider text-zinc-500">Duration</div>
              <div className="text-sm font-mono-tabular font-semibold text-zinc-100 mt-0.5">
                {(effectiveDurationMs / 1000).toFixed(1)}s
              </div>
            </div>
            <div className="px-3 py-2.5 rounded-xl bg-[#09090b] border border-white/[0.06]">
              <div className="text-[10px] uppercase tracking-wider text-zinc-500">Clicks</div>
              <div className="text-sm font-mono-tabular font-semibold text-emerald-300 mt-0.5">
                {clickCount}
              </div>
            </div>
            <div className="px-3 py-2.5 rounded-xl bg-[#09090b] border border-white/[0.06]">
              <div className="text-[10px] uppercase tracking-wider text-zinc-500">Zoom Blocks</div>
              <div className="text-sm font-mono-tabular font-semibold text-violet-300 mt-0.5">
                {effectiveKeyframes.length}
              </div>
            </div>
          </div>

          {/* Spring Smoothing Preset */}
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-300">
              <Sparkles className="w-3.5 h-3.5 text-violet-400" />
              Camera Spring Smoothing
            </div>
            <div className="grid grid-cols-3 gap-2">
              {SPRING_PRESETS.map((p) => {
                const active = springPreset === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSpringPreset(p.id)}
                    className={[
                      'px-3 py-2.5 rounded-xl border text-left transition-all',
                      active
                        ? 'bg-violet-500/18 border-violet-400/60 text-zinc-100'
                        : 'bg-[#18181b]/70 border-white/[0.07] text-zinc-400 hover:border-white/20 hover:text-zinc-200',
                    ].join(' ')}
                  >
                    <div className="text-xs font-semibold">{p.label}</div>
                    <div className="text-[10px] text-zinc-500 mt-0.5">{p.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Cursor style */}
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-300">
              <MousePointer2 className="w-3.5 h-3.5 text-emerald-400" />
              Vector Cursor Style
            </div>
            <div className="grid grid-cols-4 gap-2">
              {CURSOR_STYLES.map((c) => {
                const active = cursorStyle === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setCursorStyle(c.id)}
                    className={[
                      'px-2 py-2 rounded-lg border text-[11px] font-medium transition-colors',
                      active
                        ? 'bg-emerald-500/18 border-emerald-400/60 text-emerald-200'
                        : 'bg-[#18181b]/70 border-white/[0.07] text-zinc-400 hover:text-zinc-200',
                    ].join(' ')}
                  >
                    {c.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Scale, Ripples, FPS */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-zinc-300 font-medium">Cursor Scale</span>
                <span className="font-mono-tabular text-zinc-400">{cursorScale.toFixed(1)}x</span>
              </div>
              <input
                type="range"
                min={0.8}
                max={2.4}
                step={0.1}
                value={cursorScale}
                onChange={(e) => setCursorScale(Number(e.target.value))}
                className="studio-slider studio-slider-emerald w-full"
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                role="switch"
                aria-checked={showClickRipples}
                onClick={() => setShowClickRipples((v) => !v)}
                className="flex items-center gap-2 text-xs text-zinc-300"
              >
                <span
                  className={[
                    'w-8 h-4.5 rounded-full p-0.5 transition-colors inline-flex',
                    showClickRipples ? 'bg-emerald-500' : 'bg-zinc-700',
                  ].join(' ')}
                >
                  <span
                    className={[
                      'w-3.5 h-3.5 rounded-full bg-white transition-transform',
                      showClickRipples ? 'translate-x-3.5' : 'translate-x-0',
                    ].join(' ')}
                  />
                </span>
                Click Ripples
              </button>

              <div className="inline-flex rounded-lg bg-[#18181b] p-0.5 border border-white/[0.08]">
                {([60, 30] as const).map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => setFps(rate)}
                    className={[
                      'px-2.5 py-1 rounded-md text-[11px] font-mono-tabular font-medium transition-colors',
                      fps === rate ? 'bg-white/15 text-zinc-100' : 'text-zinc-500 hover:text-zinc-300',
                    ].join(' ')}
                  >
                    {rate}fps
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Progress panel */}
          {progress && (
            <div className="p-3.5 rounded-xl bg-[#09090b] border border-white/[0.08] space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-2 font-medium text-zinc-200 capitalize">
                  {progress.phase === 'done' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  ) : progress.phase === 'error' ? (
                    <X className="w-4 h-4 text-rose-400" />
                  ) : (
                    <Loader2 className="w-3.5 h-3.5 text-violet-400 animate-spin" />
                  )}
                  {progress.phase === 'done'
                    ? 'Export complete'
                    : progress.phase === 'error'
                      ? progress.error || 'Export error'
                      : `${progress.phase} frames…`}
                </span>
                <span className="font-mono-tabular text-zinc-400">{Math.round(progress.percent)}%</span>
              </div>

              <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-150"
                  style={{
                    width: `${Math.max(2, Math.min(100, progress.percent))}%`,
                    background:
                      progress.phase === 'error'
                        ? '#f43f5e'
                        : progress.phase === 'done'
                          ? '#10b981'
                          : 'linear-gradient(90deg, #8b5cf6, #10b981)',
                  }}
                />
              </div>

              {progress.outputPath && (
                <div
                  data-testid="export-output-path"
                  className="text-[11px] font-mono-tabular text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-lg px-2.5 py-1.5 break-all select-all"
                >
                  {progress.outputPath}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-white/[0.08] bg-white/[0.015] flex items-center justify-between">
          <span className="text-[11px] font-mono-tabular text-zinc-500">
            1920×1080 · H.264 · {fps}fps · yuv420p
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={exporting}
              onClick={() => setOpen(false)}
              className="px-3.5 py-1.5 rounded-lg bg-[#18181b] hover:bg-[#222226] border border-white/10 text-xs font-medium text-zinc-300 disabled:opacity-40 transition-colors"
            >
              Close
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={handleStartExport}
              data-testid="btn-start-mp4-export"
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:bg-emerald-500/40 text-xs font-semibold text-zinc-950 transition-colors"
            >
              {exporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Film className="w-3.5 h-3.5" />
              )}
              {exporting ? 'Exporting…' : 'Export 1080p MP4'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
