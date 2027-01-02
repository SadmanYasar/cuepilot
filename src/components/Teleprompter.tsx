import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ExternalLink,
  FastForward,
  Mic,
  Minimize2,
  Pause,
  Play,
  SkipForward,
} from 'lucide-react';
import type { CompiledAction, ScriptCue, ScriptSegment } from '../types/schema';
import { normalizeWord } from '../core/teleprompter-tracker';

export interface TeleprompterProps {
  segments: ScriptSegment[];
  cues?: ScriptCue[];
  compiledActions?: CompiledAction[];
  activeCueId: string | null;
  completedCueIds: string[];
  isRecording: boolean;
  scrollSpeed: number;
  micRms: number;
  spokenWordIndex?: number;
  speechCaption?: string;
  paused: boolean;
  detached?: boolean;
  onSpeedChange: (speed: number) => void;
  onFireNext: () => void;
  onSkip: () => void;
  onTogglePause: () => void;
  onToggleDetach: () => void;
}

export function Teleprompter({
  segments,
  cues = [],
  compiledActions = [],
  activeCueId,
  completedCueIds,
  isRecording,
  scrollSpeed,
  micRms,
  spokenWordIndex = -1,
  speechCaption,
  paused,
  detached = false,
  onSpeedChange,
  onFireNext,
  onSkip,
  onTogglePause,
  onToggleDetach,
}: TeleprompterProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const activeRef = useRef<HTMLSpanElement | null>(null);
  const activeWordRef = useRef<HTMLSpanElement | null>(null);
  const micRmsRef = useRef(micRms);
  micRmsRef.current = micRms;
  const resizeDragRef = useRef<{ startY: number; startHeight: number } | null>(null);
  const [dockedHeight, setDockedHeight] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem('cuepilot.teleprompterHeight.v1'));
      return Number.isFinite(saved) && saved >= 96 && saved <= 360 ? saved : 126;
    } catch {
      return 126;
    }
  });

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (detached) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    resizeDragRef.current = { startY: e.clientY, startHeight: dockedHeight };
  };

  const handleResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!resizeDragRef.current) return;
    const next = Math.max(
      96,
      Math.min(360, resizeDragRef.current.startHeight + (e.clientY - resizeDragRef.current.startY)),
    );
    setDockedHeight(next);
  };

  const handleResizePointerUp = () => {
    if (!resizeDragRef.current) return;
    resizeDragRef.current = null;
    try {
      window.localStorage.setItem('cuepilot.teleprompterHeight.v1', String(Math.round(dockedHeight)));
    } catch {
      // ignore storage errors
    }
  };

  const completedSet = useMemo(() => new Set(completedCueIds), [completedCueIds]);
  const cueMap = useMemo(() => new Map(cues.map((c) => [c.id, c])), [cues]);
  const actionMap = useMemo(() => new Map(compiledActions.map((a) => [a.cueId, a])), [compiledActions]);

  // Keyboard shortcuts: Cmd+Enter (Next Beat), Cmd+Right (Skip), Cmd+P (Pause/Resume)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === 'TEXTAREA' ||
          target.tagName === 'INPUT' ||
          target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        onFireNext();
      } else if ((e.metaKey || e.ctrlKey) && e.key === 'ArrowRight' && !inEditable) {
        e.preventDefault();
        onSkip();
      } else if ((e.metaKey || e.ctrlKey) && (e.key === 'p' || e.key === 'P') && !inEditable) {
        e.preventDefault();
        onTogglePause();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onFireNext, onSkip, onTogglePause]);

  // Keep active beat comfortably framed inside the prompter bar without overshooting
  useEffect(() => {
    if (spokenWordIndex >= 0 && activeWordRef.current && scrollRef.current) {
      activeWordRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } else if (activeRef.current && scrollRef.current) {
      activeRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [activeCueId, spokenWordIndex]);

  // Voice-activity gated smooth auto-scroll fallback when speech-to-word index isn't active
  useEffect(() => {
    if (paused || !isRecording || spokenWordIndex >= 0) return;
    let rafId = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const rms = micRmsRef.current;
      if (scrollRef.current && rms >= 0.015) {
        scrollRef.current.scrollTop += dt * 28 * scrollSpeed * Math.min(2.2, rms * 14);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [paused, isRecording, spokenWordIndex, scrollSpeed]);

  const completedCount = completedCueIds.length;
  const totalCueSegments = segments.filter((s) => Boolean(s.cueId)).length;
  const rmsPct = Math.min(100, Math.round(micRms * 100 * 1.8));

  const formatChipLabel = (seg: ScriptSegment): { action: string; zoom: string } => {
    const cue = seg.cueId ? cueMap.get(seg.cueId) : undefined;
    const compiled = seg.cueId ? actionMap.get(seg.cueId) : undefined;
    const cleanText = seg.text.replace(/^\[|\]$/g, '').trim();
    const zoom = compiled?.zoomLevel ?? cue?.zoomLevel ?? 1.5;
    const raw = cue?.rawInstruction || cleanText || (cue ? `${cue.actionType}` : 'cue');
    const action = raw.charAt(0).toUpperCase() + raw.slice(1);
    return {
      action: action.length > 30 ? `${action.slice(0, 29)}…` : action,
      zoom: `${zoom.toFixed(1)}×`,
    };
  };

  return (
    <div
      data-testid="teleprompter"
      style={detached ? undefined : { height: `${dockedHeight}px` }}
      className={[
        'w-full backdrop-blur-2xl border border-white/[0.12] rounded-xl overflow-hidden flex flex-col select-none',
        detached ? 'h-full bg-[#141418]/[0.94] shadow-2xl shadow-black/70' : 'bg-[#141418]/90',
      ].join(' ')}
    >
      {/* Calm top toolbar */}
      <div
        className={[
          'flex items-center justify-between gap-3 px-3.5 py-1.5 border-b border-white/[0.06]',
          detached ? 'app-drag' : '',
        ].join(' ')}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="text-[11px] font-medium text-zinc-200 tracking-[-0.01em]">
            Teleprompter
          </span>
          {isRecording && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-red-500/15 text-[10px] font-medium text-red-300 tabular-nums">
              <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-rec-pulse" />
              Recording
            </span>
          )}
          <span className="text-[11px] tabular-nums text-zinc-500 shrink-0">
            {completedCount}/{totalCueSegments || cues.length} beats
          </span>
          {isRecording && speechCaption && (
            <span
              data-testid="teleprompter-speech-caption"
              className="hidden md:inline-flex items-center px-2 py-0.5 rounded-full bg-white/[0.06] border border-white/[0.08] text-[10.5px] text-indigo-200 max-w-[260px] truncate"
              title={speechCaption}
            >
              {speechCaption}
            </span>
          )}
        </div>

        {/* Quiet controls */}
        <div className="flex items-center gap-2 app-no-drag">
          <div className="hidden sm:flex items-center gap-1.5 mr-1" title="Microphone level">
            <Mic className={`w-3 h-3 ${micRms > 0.008 ? 'text-emerald-400' : 'text-zinc-500'}`} />
            <div className="w-10 h-1 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-75"
                style={{
                  width: `${Math.min(100, Math.round(micRms * 360))}%`,
                  background: micRms > 0.008 ? '#34d399' : '#52525b',
                }}
              />
            </div>
          </div>

          <button
            type="button"
            onClick={onFireNext}
            data-testid="btn-teleprompter-fire"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/25 text-[11px] font-medium text-indigo-200"
            title="Run next beat (⌘↵)"
          >
            <FastForward className="w-3 h-3" />
            Next Beat
          </button>

          <button
            type="button"
            onClick={onSkip}
            data-testid="btn-teleprompter-skip"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-[11px] text-zinc-300"
            title="Skip beat (⌘→)"
          >
            <SkipForward className="w-3 h-3" />
            Skip
          </button>

          <button
            type="button"
            onClick={onTogglePause}
            className="p-1 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-zinc-300"
            title={paused ? 'Resume scrolling (⌘P)' : 'Pause scrolling (⌘P)'}
            aria-label={paused ? 'Resume teleprompter' : 'Pause teleprompter'}
          >
            {paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
          </button>

          <div className="h-3.5 w-px bg-white/10" />

          <button
            type="button"
            onClick={onToggleDetach}
            data-testid="btn-teleprompter-detach"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-[11px] text-zinc-300"
            title={detached ? 'Dock back into Studio' : 'Float always-on-top under your camera'}
          >
            {detached ? <Minimize2 className="w-3 h-3" /> : <ExternalLink className="w-3 h-3" />}
            {detached ? 'Dock' : 'Float Under Camera'}
          </button>
        </div>
      </div>

      {/* Script reading surface */}
      <div
        ref={scrollRef}
        className={[
          'px-4 py-2.5 overflow-y-auto flex-1 leading-relaxed tracking-[-0.01em] text-zinc-200',
          detached ? 'text-[16px]' : 'text-[13.5px]',
        ].join(' ')}
      >
        {segments.length === 0 ? (
          <p className="text-zinc-500 text-xs">
            Write your narration on the left to see it formatted here for recording.
          </p>
        ) : (
          <p className="m-0">
            {(() => {
              let runningWordIdx = 0;
              return segments.map((seg) => {
                if (!seg.cueId) {
                  const words = seg.text.split(/\s+/).filter(Boolean);
                  return (
                    <span key={seg.id}>
                      {words.map((word, wIdx) => {
                        const normalized = normalizeWord(word);
                        const tokenIdx = normalized ? runningWordIdx++ : -1;
                        const isSpoken = tokenIdx >= 0 && spokenWordIndex >= 0 && tokenIdx <= spokenWordIndex;
                        const isCurrent = tokenIdx >= 0 && spokenWordIndex >= 0 && tokenIdx === spokenWordIndex + 1;
                        return (
                          <React.Fragment key={`${seg.id}-w-${wIdx}`}>
                            <span
                              ref={isCurrent ? activeWordRef : undefined}
                              data-testid={isCurrent ? 'teleprompter-current-word' : undefined}
                              className={
                                isSpoken
                                  ? 'text-zinc-500 transition-colors duration-150'
                                  : isCurrent
                                    ? 'text-white font-medium bg-indigo-500/30 rounded px-0.5 transition-colors duration-150'
                                    : 'text-zinc-200/90 transition-colors duration-150'
                              }
                            >
                              {word}
                            </span>{' '}
                          </React.Fragment>
                        );
                      })}
                    </span>
                  );
                }

                const isCompleted = completedSet.has(seg.cueId);
                const isActive = seg.cueId === activeCueId;
                const { action, zoom } = formatChipLabel(seg);

                return (
                  <span
                    key={seg.id}
                    ref={isActive ? activeRef : undefined}
                    data-testid={isActive ? 'teleprompter-active-beat' : undefined}
                    className={[
                      'inline-flex items-center gap-1.5 px-2 py-0.5 mx-0.5 my-0.5 rounded-md text-[11px] align-middle transition-all border',
                      isCompleted
                        ? 'bg-white/[0.03] border-white/[0.06] text-zinc-500 line-through opacity-60'
                        : isActive
                          ? 'bg-indigo-500/20 border-indigo-400/45 text-indigo-100 shadow-[0_0_12px_rgba(99,102,241,0.25)]'
                          : 'bg-white/[0.05] border-white/[0.08] text-zinc-300',
                    ].join(' ')}
                  >
                    {isCompleted && <Check className="w-3 h-3 text-emerald-400/80 shrink-0" />}
                    {isActive && !isCompleted && (
                      <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 shrink-0" />
                    )}
                    <span className="font-medium">{action}</span>
                    <span className="text-[10px] tabular-nums text-zinc-400">{zoom}</span>
                  </span>
                );
              });
            })()}
          </p>
        )}
      </div>

      {/* Subtle footer only when floating */}
      {detached ? (
        <div className="px-3.5 py-1.5 border-t border-white/[0.06] flex items-center justify-between text-[10px] text-zinc-500">
          <span>⌘↵ Next Beat · ⌘→ Skip · ⌘P {paused ? 'Resume' : 'Pause'}</span>
          <div className="flex items-center gap-2 app-no-drag">
            <span className="tabular-nums">Speed {scrollSpeed.toFixed(1)}×</span>
            <input
              type="range"
              min={0.5}
              max={2.0}
              step={0.1}
              value={scrollSpeed}
              onChange={(e) => onSpeedChange(Number(e.target.value))}
              className="studio-slider studio-slider-indigo w-16"
              aria-label="Teleprompter scroll speed"
            />
          </div>
        </div>
      ) : (
        <div
          data-testid="teleprompter-resize-handle"
          onPointerDown={handleResizePointerDown}
          onPointerMove={handleResizePointerMove}
          onPointerUp={handleResizePointerUp}
          onPointerCancel={handleResizePointerUp}
          title="Drag to resize teleprompter height"
          className="h-2 shrink-0 flex items-center justify-center cursor-ns-resize bg-black/25 hover:bg-indigo-500/20 transition-colors"
        >
          <span className="w-8 h-0.5 rounded-full bg-white/20" />
        </div>
      )}
    </div>
  );
}
