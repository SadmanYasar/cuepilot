import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Plus,
  Trash2,
  X,
  ZoomIn,
} from 'lucide-react';
import type { TimelineEvent, ZoomKeyframe } from '../types/schema';

export interface TimelineEditorProps {
  durationMs: number;
  events: TimelineEvent[];
  keyframes: ZoomKeyframe[];
  selectedKeyframeId: string | null;
  playheadMs: number;
  onSeek: (ms: number, scrubbing: boolean) => void;
  onSelectKeyframe: (id: string | null) => void;
  onAddKeyframe: () => void;
  onUpdateKeyframe: (id: string, patch: Partial<ZoomKeyframe>) => void;
  onDeleteKeyframe: (id: string) => void;
}

function formatTime(ms: number): string {
  const safe = Math.max(0, ms);
  const secs = Math.floor(safe / 1000);
  const tenths = Math.floor((safe % 1000) / 100);
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}.${tenths}`;
}

export function TimelineEditor({
  durationMs,
  events,
  keyframes,
  selectedKeyframeId,
  playheadMs,
  onSeek,
  onSelectKeyframe,
  onAddKeyframe,
  onUpdateKeyframe,
  onDeleteKeyframe,
}: TimelineEditorProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const hasContent = events.length > 0 || keyframes.length > 0;
  const [expanded, setExpanded] = useState<boolean>(hasContent);
  const [dragState, setDragState] = useState<{
    id: string;
    mode: 'move' | 'trim-start' | 'trim-end';
    originX: number;
    initStart: number;
    initEnd: number;
  } | null>(null);

  // Auto-expand when the first click or zoom keyframe arrives
  useEffect(() => {
    if (hasContent) {
      setExpanded(true);
    }
  }, [hasContent]);

  // Allow deleting the selected zoom keyframe with Delete / Backspace
  useEffect(() => {
    if (!selectedKeyframeId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Backspace' && e.key !== 'Delete') return;
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);
      if (inEditable) return;
      e.preventDefault();
      onDeleteKeyframe(selectedKeyframeId);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedKeyframeId, onDeleteKeyframe]);

  const effectiveDuration = useMemo(() => {
    const maxKf = keyframes.reduce((m, k) => Math.max(m, k.endMs), 0);
    const maxEv = events.reduce((m, e) => Math.max(m, e.timestampMs), 0);
    return Math.max(6000, durationMs, maxKf + 600, maxEv + 1000);
  }, [durationMs, keyframes, events]);

  const selectedKeyframe = keyframes.find((k) => k.id === selectedKeyframeId) ?? null;
  const clickEvents = useMemo(() => events.filter((e) => e.type === 'click'), [events]);

  const ticks = useMemo(() => {
    const stepMs = effectiveDuration > 30000 ? 5000 : effectiveDuration > 15000 ? 2000 : 1000;
    const arr: number[] = [];
    for (let t = 0; t <= effectiveDuration; t += stepMs) {
      arr.push(t);
    }
    return arr;
  }, [effectiveDuration]);

  const pointerToMs = (clientX: number): number => {
    if (!trackRef.current) return 0;
    const rect = trackRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    return Math.round(ratio * effectiveDuration);
  };

  const handleTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-kf-handle]')) return;
    onSelectKeyframe(null);
    e.currentTarget.setPointerCapture(e.pointerId);
    onSeek(pointerToMs(e.clientX), true);
  };

  const handleTrackPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragState && trackRef.current) {
      const rect = trackRef.current.getBoundingClientRect();
      const deltaMs = Math.round(((e.clientX - dragState.originX) / Math.max(1, rect.width)) * effectiveDuration);
      if (dragState.mode === 'move') {
        const len = dragState.initEnd - dragState.initStart;
        const nextStart = Math.max(0, Math.min(effectiveDuration - len, dragState.initStart + deltaMs));
        onUpdateKeyframe(dragState.id, { startMs: nextStart, endMs: nextStart + len });
      } else if (dragState.mode === 'trim-start') {
        const nextStart = Math.max(0, Math.min(dragState.initEnd - 300, dragState.initStart + deltaMs));
        onUpdateKeyframe(dragState.id, { startMs: nextStart });
      } else {
        const nextEnd = Math.max(dragState.initStart + 300, Math.min(effectiveDuration, dragState.initEnd + deltaMs));
        onUpdateKeyframe(dragState.id, { endMs: nextEnd });
      }
      return;
    }
    if (e.buttons === 1) {
      onSeek(pointerToMs(e.clientX), true);
    }
  };

  const handleTrackPointerUp = () => {
    if (dragState) {
      setDragState(null);
    }
    onSeek(playheadMs, false);
  };

  const startKfDrag = (
    e: React.PointerEvent,
    kf: ZoomKeyframe,
    mode: 'move' | 'trim-start' | 'trim-end',
  ) => {
    e.stopPropagation();
    onSelectKeyframe(kf.id);
    trackRef.current?.setPointerCapture(e.pointerId);
    setDragState({
      id: kf.id,
      mode,
      originX: e.clientX,
      initStart: kf.startMs,
      initEnd: kf.endMs,
    });
  };

  const handleAddClick = () => {
    setExpanded(true);
    onAddKeyframe();
  };

  const playheadPct = Math.min(100, (playheadMs / effectiveDuration) * 100);

  return (
    <div
      data-testid="timeline-editor"
      className={[
        'shrink-0 bg-[#141418] border-t border-white/[0.07] flex flex-col select-none transition-[height] duration-200 ease-out overflow-hidden',
        expanded ? 'h-[136px]' : 'h-9',
      ].join(' ')}
    >
      {/* Slim header bar */}
      <div className="h-9 px-3.5 flex items-center justify-between gap-4 shrink-0">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-2 text-left min-w-0 hover:opacity-90"
          aria-expanded={expanded}
        >
          <span className="text-[11px] font-medium text-zinc-200">Camera Timeline</span>
          {!hasContent ? (
            <span className="text-[11px] text-zinc-500 truncate">
              · Auto-zooms appear here as you record
            </span>
          ) : (
            <span className="text-[11px] tabular-nums text-zinc-500">
              · {formatTime(playheadMs)} / {formatTime(effectiveDuration)} · {clickEvents.length} click{clickEvents.length === 1 ? '' : 's'} · {keyframes.length} zoom{keyframes.length === 1 ? '' : 's'}
            </span>
          )}
        </button>

        <div className="flex items-center gap-2 shrink-0">
          {expanded && selectedKeyframe && (
            <div className="flex items-center gap-2 px-2 py-0.5 rounded-md bg-indigo-500/12 border border-indigo-400/25">
              <ZoomIn className="w-3 h-3 text-indigo-300" />
              <span className="text-[10px] tabular-nums text-indigo-200 w-7">
                {selectedKeyframe.zoomLevel.toFixed(1)}×
              </span>
              <input
                type="range"
                min={1.0}
                max={2.4}
                step={0.1}
                value={selectedKeyframe.zoomLevel}
                onChange={(e) =>
                  onUpdateKeyframe(selectedKeyframe.id, { zoomLevel: Number(e.target.value) })
                }
                className="studio-slider studio-slider-indigo w-16"
                aria-label="Selected keyframe zoom level"
              />
              <button
                type="button"
                data-testid="btn-delete-zoom"
                onClick={() => onDeleteKeyframe(selectedKeyframe.id)}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-500/15 hover:bg-red-500/30 text-[10px] font-medium text-red-200 transition-colors"
                title="Delete selected zoom (Delete / Backspace)"
              >
                <Trash2 className="w-3 h-3" />
                Delete
              </button>
            </div>
          )}

          {expanded && keyframes.length > 0 && (
            <button
              type="button"
              data-testid="btn-clear-zooms"
              onClick={() => {
                keyframes.forEach((kf) => onDeleteKeyframe(kf.id));
                onSelectKeyframe(null);
              }}
              className="px-2 py-1 rounded-md text-[11px] text-zinc-400 hover:text-red-300 hover:bg-red-500/10 transition-colors"
              title="Remove all zoom keyframes"
            >
              Clear
            </button>
          )}

          <button
            type="button"
            onClick={handleAddClick}
            data-testid="btn-add-zoom"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.11] text-[11px] font-medium text-zinc-200"
          >
            <Plus className="w-3 h-3 text-indigo-300" />
            Add Zoom
          </button>

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="p-1 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06]"
            aria-label={expanded ? 'Collapse camera timeline' : 'Expand camera timeline'}
          >
            {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Track surface (shown when expanded) */}
      {expanded && (
        <div
          ref={trackRef}
          className="relative flex-1 mx-3 mb-2 rounded-lg bg-[#0d0d10] border border-white/[0.06] overflow-hidden cursor-crosshair"
          onPointerDown={handleTrackPointerDown}
          onPointerMove={handleTrackPointerMove}
          onPointerUp={handleTrackPointerUp}
        >
          {/* Ruler ticks */}
          <div className="h-5 border-b border-white/[0.06] relative bg-white/[0.015]">
            {ticks.map((t) => {
              const pct = (t / effectiveDuration) * 100;
              return (
                <div
                  key={t}
                  className="absolute top-0 bottom-0 flex flex-col justify-between"
                  style={{ left: `${pct}%` }}
                >
                  <span className="text-[9px] tabular-nums text-zinc-500 pl-1 pt-0.5 whitespace-nowrap">
                    {formatTime(t)}
                  </span>
                  <div className="w-px h-1.5 bg-white/15" />
                </div>
              );
            })}
          </div>

          {/* Click Event Pins Lane */}
          <div className="h-6 relative border-b border-white/[0.04] flex items-center">
            <span className="text-[9px] text-zinc-600 pl-2 pointer-events-none">Clicks</span>
            {clickEvents.map((ev, i) => {
              const pct = Math.min(99.5, (ev.timestampMs / effectiveDuration) * 100);
              return (
                <div
                  key={`${ev.timestampMs}-${i}`}
                  title={`Click at ${formatTime(ev.timestampMs)}`}
                  className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-2 h-2 rounded-full bg-emerald-400 border border-zinc-950 pointer-events-none"
                  style={{ left: `${pct}%` }}
                />
              );
            })}
          </div>

          {/* Zoom Keyframes Lane */}
          <div className="relative flex-1 min-h-[34px] flex items-center">
            {keyframes.length === 0 && (
              <span className="text-[11px] text-zinc-600 pl-2 pointer-events-none">
                No camera zooms yet — record or click Add Zoom
              </span>
            )}
            {keyframes.map((kf) => {
              const leftPct = (kf.startMs / effectiveDuration) * 100;
              const widthPct = Math.max(2.6, ((kf.endMs - kf.startMs) / effectiveDuration) * 100);
              const isSelected = kf.id === selectedKeyframeId;
              return (
                <div
                  key={kf.id}
                  data-kf-handle="block"
                  onPointerDown={(e) => {
                    if (e.button === 2) return;
                    startKfDrag(e, kf, 'move');
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onDeleteKeyframe(kf.id);
                  }}
                  title="Drag to move · Press Delete/Backspace or right-click to remove"
                  style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                  className={[
                    'group absolute top-1 bottom-1 rounded-md border flex items-center justify-between overflow-hidden cursor-grab active:cursor-grabbing',
                    isSelected
                      ? 'z-20 bg-indigo-500/35 border-indigo-300 ring-1 ring-indigo-300/40'
                      : 'z-10 bg-indigo-500/18 border-indigo-400/35 hover:bg-indigo-500/28',
                  ].join(' ')}
                >
                  <div
                    data-kf-handle="start"
                    onPointerDown={(e) => startKfDrag(e, kf, 'trim-start')}
                    className="w-1.5 h-full cursor-ew-resize bg-white/15 hover:bg-white/40 shrink-0"
                  />
                  <span className="text-[10px] tabular-nums font-medium text-indigo-100 truncate px-1 pointer-events-none flex-1 text-center">
                    {kf.zoomLevel.toFixed(1)}×
                  </span>
                  <button
                    type="button"
                    data-kf-handle="delete"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteKeyframe(kf.id);
                    }}
                    className={[
                      'w-4 h-4 mr-0.5 rounded flex items-center justify-center shrink-0 transition-opacity',
                      isSelected
                        ? 'opacity-90 hover:opacity-100 bg-black/40 hover:bg-red-500/80 text-white'
                        : 'opacity-0 group-hover:opacity-90 bg-black/40 hover:bg-red-500/80 text-white',
                    ].join(' ')}
                    aria-label="Delete zoom keyframe"
                    title="Delete zoom keyframe"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                  <div
                    data-kf-handle="end"
                    onPointerDown={(e) => startKfDrag(e, kf, 'trim-end')}
                    className="w-1.5 h-full cursor-ew-resize bg-white/15 hover:bg-white/40 shrink-0"
                  />
                </div>
              );
            })}
          </div>

          {/* Playhead line */}
          <div
            className="absolute top-0 bottom-0 w-px bg-indigo-400 pointer-events-none z-10"
            style={{ left: `${playheadPct}%` }}
          >
            <div className="w-2 h-2 -ml-[3.5px] -mt-[1px] rotate-45 bg-indigo-400 rounded-[1px]" />
          </div>
        </div>
      )}
    </div>
  );
}
