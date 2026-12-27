import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Film,
  Loader2,
  MousePointer2,
  Pause,
  Play,
  Scissors,
  Sparkles,
  Video,
} from 'lucide-react';
import { useStudioStore } from '../store/studio-store';
import { exportCinematicMp4 } from '../core/recorder';
import { TimelineEditor } from './TimelineEditor';
import type {
  CursorStyle,
  ExportProgress,
  SpringPreset,
  WallpaperPreset,
} from '../types/schema';

export const WALLPAPER_STYLES: Record<
  WallpaperPreset,
  { label: string; css: string; stops: [string, string, string] }
> = {
  none: {
    label: 'None',
    css: 'linear-gradient(135deg, #0b0b0e 0%, #0b0b0e 100%)',
    stops: ['#0b0b0e', '#0b0b0e', '#0b0b0e'],
  },
  midnight: {
    label: 'Midnight',
    css: 'linear-gradient(135deg, #1e1b4b 0%, #312e81 48%, #0f172a 100%)',
    stops: ['#1e1b4b', '#312e81', '#0f172a'],
  },
  aurora: {
    label: 'Aurora',
    css: 'linear-gradient(135deg, #064e3b 0%, #1d4ed8 52%, #4c1d95 100%)',
    stops: ['#064e3b', '#1d4ed8', '#4c1d95'],
  },
  sunset: {
    label: 'Sunset',
    css: 'linear-gradient(135deg, #7c2d12 0%, #9d174d 50%, #312e81 100%)',
    stops: ['#7c2d12', '#9d174d', '#312e81'],
  },
  ocean: {
    label: 'Ocean',
    css: 'linear-gradient(135deg, #0f172a 0%, #0e7490 50%, #1e3a8a 100%)',
    stops: ['#0f172a', '#0e7490', '#1e3a8a'],
  },
  obsidian: {
    label: 'Obsidian',
    css: 'linear-gradient(135deg, #18181b 0%, #27272a 50%, #09090b 100%)',
    stops: ['#18181b', '#27272a', '#09090b'],
  },
};

export interface EditExportViewProps {
  onBackToRecord: () => void;
}

export function EditExportView({ onBackToRecord }: EditExportViewProps) {
  const lastRecording = useStudioStore((s) => s.lastRecording);
  const timelineEvents = useStudioStore((s) => s.timelineEvents);
  const zoomKeyframes = useStudioStore((s) => s.zoomKeyframes);
  const selectedKeyframeId = useStudioStore((s) => s.selectedKeyframeId);
  const recordingDurationMs = useStudioStore((s) => s.recordingDurationMs);
  const playheadMs = useStudioStore((s) => s.playheadMs);
  const setPlayheadMs = useStudioStore((s) => s.setPlayheadMs);
  const selectKeyframe = useStudioStore((s) => s.selectKeyframe);
  const addZoomKeyframe = useStudioStore((s) => s.addZoomKeyframe);
  const updateZoomKeyframe = useStudioStore((s) => s.updateZoomKeyframe);
  const deleteZoomKeyframe = useStudioStore((s) => s.deleteZoomKeyframe);
  const showToast = useStudioStore((s) => s.showToast);

  const totalDurationMs = Math.max(1000, lastRecording?.durationMs || recordingDurationMs || 6000);

  const [wallpaper, setWallpaper] = useState<WallpaperPreset>('midnight');
  const [paddingPx, setPaddingPx] = useState<number>(48);
  const [borderRadiusPx, setBorderRadiusPx] = useState<number>(16);
  const [trimStartMs, setTrimStartMs] = useState<number>(0);
  const [trimEndMs, setTrimEndMs] = useState<number>(totalDurationMs);
  const [springPreset, setSpringPreset] = useState<SpringPreset>('smooth');
  const [cursorStyle, setCursorStyle] = useState<CursorStyle>('macos');
  const [cursorScale, setCursorScale] = useState<number>(1.2);
  const [showClickRipples, setShowClickRipples] = useState<boolean>(true);
  const [fps, setFps] = useState<60 | 30>(60);

  const [playing, setPlaying] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    setTrimStartMs(0);
    setTrimEndMs(totalDurationMs);
  }, [totalDurationMs, lastRecording]);

  const videoUrl = useMemo(() => {
    if (!lastRecording?.videoBlob) return null;
    return URL.createObjectURL(lastRecording.videoBlob);
  }, [lastRecording?.videoBlob]);

  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  // Sync video playback with playhead
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || playing) return;
    const targetSec = playheadMs / 1000;
    if (Math.abs((vid.currentTime || 0) - targetSec) > 0.08) {
      try {
        vid.currentTime = targetSec;
      } catch {
        // ignore seek errors before metadata loads
      }
    }
  }, [playheadMs, playing]);

  const togglePlay = () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (playing) {
      vid.pause();
      setPlaying(false);
    } else {
      if (vid.currentTime * 1000 < trimStartMs || vid.currentTime * 1000 >= trimEndMs - 80) {
        vid.currentTime = trimStartMs / 1000;
      }
      void vid.play().catch(() => {});
      setPlaying(true);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    setProgress({ phase: 'decoding', percent: 5 });
    try {
      const session =
        lastRecording ?? {
          videoBlob: null,
          audioBlob: null,
          capturedFrames: [],
          durationMs: totalDurationMs,
          events: timelineEvents,
          width: 1920,
          height: 1080,
          startedAtMs: Date.now() - totalDurationMs,
        };

      const res = await exportCinematicMp4({
        recording: session,
        keyframes: zoomKeyframes,
        options: {
          springPreset,
          cursorStyle,
          cursorScale,
          showClickRipples,
          fps,
          wallpaper,
          paddingPx,
          borderRadiusPx,
          trimStartMs,
          trimEndMs,
        },
        onProgress: (p) => setProgress(p),
      });
      setProgress({ phase: 'done', percent: 100, outputPath: res.outputPath });
      showToast(`Exported 1080p MP4 (${res.durationSec}s)`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setProgress({ phase: 'error', percent: 0, error: msg });
      showToast(`Export failed: ${msg}`, 'error');
    } finally {
      setExporting(false);
    }
  };

  const hasRecording = Boolean(lastRecording || timelineEvents.length > 0);
  const wpStyle = WALLPAPER_STYLES[wallpaper];

  return (
    <div
      data-testid="edit-export-view"
      className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[#0b0b0e]"
    >
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Center Styled Preview Canvas */}
        <div className="flex-1 min-w-0 flex flex-col items-center justify-center p-5 overflow-hidden relative">
          {!hasRecording ? (
            <div className="text-center space-y-3 max-w-sm">
              <div className="w-12 h-12 rounded-2xl bg-indigo-500/15 border border-indigo-400/30 flex items-center justify-center mx-auto">
                <Video className="w-5 h-5 text-indigo-300" />
              </div>
              <h3 className="text-sm font-semibold text-zinc-100">No take recorded yet</h3>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Switch back to Prepare &amp; Record to capture a walkthrough (or generate one with AI Voice), then polish wallpapers, trim, and export here.
              </p>
              <button
                type="button"
                onClick={onBackToRecord}
                className="px-4 py-2 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-xs font-semibold text-white"
              >
                Go to Prepare &amp; Record
              </button>
            </div>
          ) : (
            <div className="w-full max-w-4xl flex flex-col items-center gap-3">
              {/* Wallpaper-framed 16:9 Preview */}
              <div
                className="w-full aspect-video rounded-2xl overflow-hidden border border-white/10 shadow-2xl flex items-center justify-center transition-all duration-200"
                style={{
                  background: wpStyle.css,
                  padding: `${Math.round(paddingPx * 0.45)}px`,
                }}
              >
                <div
                  className="w-full h-full overflow-hidden bg-black shadow-[0_24px_60px_rgba(0,0,0,0.65)] ring-1 ring-white/15"
                  style={{ borderRadius: `${borderRadiusPx}px` }}
                >
                  {videoUrl ? (
                    <video
                      ref={videoRef}
                      src={videoUrl}
                      className="w-full h-full object-contain bg-black"
                      onTimeUpdate={(e) => {
                        const ms = Math.round(e.currentTarget.currentTime * 1000);
                        setPlayheadMs(ms, false);
                        if (ms >= trimEndMs) {
                          e.currentTarget.pause();
                          setPlaying(false);
                        }
                      }}
                      onEnded={() => setPlaying(false)}
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center text-zinc-400 text-xs gap-1.5">
                      <Film className="w-6 h-6 text-indigo-400" />
                      <span>Snapshot take ready ({zoomKeyframes.length} zoom keyframes)</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Compact Transport Bar */}
              <div className="flex items-center gap-3 px-4 py-1.5 rounded-full bg-[#141418] border border-white/[0.08] text-xs">
                <button
                  type="button"
                  onClick={togglePlay}
                  disabled={!videoUrl}
                  className="inline-flex items-center gap-1.5 text-zinc-100 hover:text-indigo-300 disabled:opacity-40 font-medium"
                >
                  {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  {playing ? 'Pause' : 'Play'}
                </button>
                <span className="text-zinc-500 font-mono-tabular text-[11px]">
                  {(playheadMs / 1000).toFixed(1)}s / {(totalDurationMs / 1000).toFixed(1)}s
                </span>
                <span className="h-3 w-px bg-white/10" />
                <span className="text-[11px] text-zinc-400">
                  Trim: {(trimStartMs / 1000).toFixed(1)}s – {(trimEndMs / 1000).toFixed(1)}s
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Right Polish & Export Panel */}
        <aside className="w-[310px] shrink-0 bg-[#141418] border-l border-white/[0.07] flex flex-col overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-100">Polish &amp; Export</span>
            <span className="text-[10.5px] font-mono-tabular text-zinc-500">1080p · {fps}fps</span>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-5">
            {/* Background Wallpaper */}
            <div className="space-y-2">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-300">
                <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
                Background Wallpaper
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {(Object.keys(WALLPAPER_STYLES) as WallpaperPreset[]).map((key) => {
                  const active = wallpaper === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setWallpaper(key)}
                      className={[
                        'h-10 rounded-lg border text-[10px] font-medium text-white/90 transition-all',
                        active
                          ? 'border-indigo-400 ring-2 ring-indigo-400/35'
                          : 'border-white/10 hover:border-white/25',
                      ].join(' ')}
                      style={{ background: WALLPAPER_STYLES[key].css }}
                    >
                      {WALLPAPER_STYLES[key].label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Padding & Corner Radius */}
            <div className="space-y-3">
              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-zinc-400">Padding</span>
                  <span className="font-mono-tabular text-zinc-300">{paddingPx}px</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={96}
                  step={4}
                  value={paddingPx}
                  onChange={(e) => setPaddingPx(Number(e.target.value))}
                  className="studio-slider studio-slider-indigo w-full"
                />
              </div>
              <div className="space-y-1">
                <div className="flex justify-between text-[11px]">
                  <span className="text-zinc-400">Corner Radius</span>
                  <span className="font-mono-tabular text-zinc-300">{borderRadiusPx}px</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={28}
                  step={2}
                  value={borderRadiusPx}
                  onChange={(e) => setBorderRadiusPx(Number(e.target.value))}
                  className="studio-slider studio-slider-indigo w-full"
                />
              </div>
            </div>

            {/* Trim In / Out */}
            <div className="space-y-2 border-t border-white/[0.06] pt-4">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-300">
                <Scissors className="w-3.5 h-3.5 text-emerald-400" />
                Trim Take
              </span>
              <div className="space-y-2">
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-zinc-400">Start</span>
                    <span className="font-mono-tabular text-zinc-300">{(trimStartMs / 1000).toFixed(1)}s</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0, trimEndMs - 500)}
                    step={100}
                    value={trimStartMs}
                    onChange={(e) => setTrimStartMs(Number(e.target.value))}
                    className="studio-slider studio-slider-emerald w-full"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-zinc-400">End</span>
                    <span className="font-mono-tabular text-zinc-300">{(trimEndMs / 1000).toFixed(1)}s</span>
                  </div>
                  <input
                    type="range"
                    min={Math.min(totalDurationMs, trimStartMs + 500)}
                    max={totalDurationMs}
                    step={100}
                    value={trimEndMs}
                    onChange={(e) => setTrimEndMs(Number(e.target.value))}
                    className="studio-slider studio-slider-emerald w-full"
                  />
                </div>
              </div>
            </div>

            {/* Cursor & Motion */}
            <div className="space-y-2.5 border-t border-white/[0.06] pt-4">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-300">
                <MousePointer2 className="w-3.5 h-3.5 text-indigo-400" />
                Cursor &amp; Zoom Motion
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {(['snappy', 'smooth', 'cinematic'] as SpringPreset[]).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setSpringPreset(p)}
                    className={[
                      'py-1.5 rounded-lg border text-[11px] capitalize font-medium',
                      springPreset === p
                        ? 'bg-indigo-500/20 border-indigo-400/50 text-indigo-200'
                        : 'bg-white/[0.03] border-white/[0.08] text-zinc-400',
                    ].join(' ')}
                  >
                    {p}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {(['macos', 'dot', 'spotlight', 'hidden'] as CursorStyle[]).map((style) => (
                  <button
                    key={style}
                    type="button"
                    onClick={() => setCursorStyle(style)}
                    className={[
                      'py-1.5 rounded-lg border text-[11px] capitalize',
                      cursorStyle === style
                        ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-200 font-medium'
                        : 'bg-white/[0.03] border-white/[0.08] text-zinc-400',
                    ].join(' ')}
                  >
                    {style === 'macos' ? 'macOS Pointer' : style === 'hidden' ? 'Hidden' : style}
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between pt-1">
                <label className="inline-flex items-center gap-2 text-[11px] text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showClickRipples}
                    onChange={(e) => setShowClickRipples(e.target.checked)}
                    className="rounded accent-indigo-500"
                  />
                  Click Ripples
                </label>
                <div className="inline-flex rounded-md bg-[#0b0b0e] border border-white/10 p-0.5 text-[10.5px]">
                  {([60, 30] as const).map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => setFps(rate)}
                      className={[
                        'px-2 py-0.5 rounded font-mono-tabular',
                        fps === rate ? 'bg-white/15 text-white' : 'text-zinc-500',
                      ].join(' ')}
                    >
                      {rate}fps
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Export Footer */}
          <div className="p-4 border-t border-white/[0.08] bg-[#101014] space-y-2.5">
            {progress && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className={progress.phase === 'error' ? 'text-red-300 truncate' : 'text-zinc-300'}>
                    {progress.phase === 'done' ? (
                      <span className="inline-flex items-center gap-1 text-emerald-300">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Saved MP4
                      </span>
                    ) : progress.phase === 'error' ? (
                      progress.error
                    ) : (
                      `Exporting (${progress.phase})…`
                    )}
                  </span>
                  <span className="font-mono-tabular text-zinc-400">{progress.percent}%</span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className={`h-full transition-all ${progress.phase === 'error' ? 'bg-red-500' : 'bg-emerald-400'}`}
                    style={{ width: `${progress.percent}%` }}
                  />
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={exporting || !hasRecording}
              onClick={() => void handleExport()}
              data-testid="btn-edit-export-mp4"
              className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-45 text-xs font-semibold text-zinc-950 inline-flex items-center justify-center gap-2 transition-colors"
            >
              {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Film className="w-4 h-4" />}
              {exporting ? 'Exporting 1080p MP4…' : 'Export 1080p MP4'}
            </button>
          </div>
        </aside>
      </div>

      {/* Camera Timeline (lives cleanly in Edit & Export view!) */}
      <TimelineEditor
        durationMs={totalDurationMs}
        events={timelineEvents}
        keyframes={zoomKeyframes}
        selectedKeyframeId={selectedKeyframeId}
        playheadMs={playheadMs}
        onSeek={(ms, scrubbing) => setPlayheadMs(ms, scrubbing)}
        onSelectKeyframe={selectKeyframe}
        onAddKeyframe={() => addZoomKeyframe()}
        onUpdateKeyframe={updateZoomKeyframe}
        onDeleteKeyframe={deleteZoomKeyframe}
      />
    </div>
  );
}
