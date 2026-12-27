'use client';
import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { CuePilotLogo } from '@/components/CuePilotLogo';
import {
  CheckCircle2,
  Circle,
  Film,
  Home,
  Mic,
  RefreshCw,
  Settings,
  Wand2,
  ZoomIn,
} from 'lucide-react';

interface DemoStep {
  id: number;
  label: string;
  chip: string;
  spoken: string;
  tab: 'overview' | 'analytics' | 'billing';
  modalOpen: boolean;
  cursorX: number; // percent of stage width
  cursorY: number; // percent of stage height
  zoom: number;
  focusX: number;
  focusY: number;
  timelinePct: number;
}

const DEMO_STEPS: DemoStep[] = [
  {
    id: 0,
    label: 'Click Analytics tab',
    chip: 'click Analytics · 1.6×',
    spoken: 'First, let us check how our recurring revenue is trending in Analytics.',
    tab: 'analytics',
    modalOpen: false,
    cursorX: 31,
    cursorY: 11,
    zoom: 1.48,
    focusX: 32,
    focusY: 22,
    timelinePct: 18,
  },
  {
    id: 1,
    label: 'Click Billing tab',
    chip: 'click Billing · 1.6×',
    spoken: 'Next, let us jump over to Billing to preview plan upgrades.',
    tab: 'billing',
    modalOpen: false,
    cursorX: 46,
    cursorY: 11,
    zoom: 1.5,
    focusX: 48,
    focusY: 25,
    timelinePct: 48,
  },
  {
    id: 2,
    label: 'Click Upgrade Plan',
    chip: 'click Upgrade Plan · 1.8×',
    spoken: 'When you hit Upgrade Plan, CuePilot smoothly zooms right onto the modal.',
    tab: 'billing',
    modalOpen: true,
    cursorX: 67,
    cursorY: 46,
    zoom: 1.62,
    focusX: 54,
    focusY: 48,
    timelinePct: 80,
  },
];

export function CuePilotPreview() {
  const [stepIdx, setStepIdx] = useState(0);
  const [rippleKey, setRippleKey] = useState(0);
  const [paused, setPaused] = useState(false);
  const [isCompact, setIsCompact] = useState(false);

  useEffect(() => {
    const check = () => setIsCompact(window.innerWidth < 640);
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  useEffect(() => {
    if (paused) return;
    const timer = window.setInterval(() => {
      setStepIdx((prev) => {
        const next = (prev + 1) % DEMO_STEPS.length;
        setRippleKey((k) => k + 1);
        return next;
      });
    }, 3200);
    return () => window.clearInterval(timer);
  }, [paused]);

  const step = DEMO_STEPS[stepIdx];

  const handleSelectStep = (idx: number) => {
    setPaused(true);
    setStepIdx(idx);
    setRippleKey((k) => k + 1);
  };

  return (
    <div className="w-full aspect-[4/3] sm:aspect-[16/10] bg-[#121215] text-zinc-100 flex flex-col select-none text-left overflow-hidden">
      {/* Native macOS Unified Titlebar */}
      <div className="h-9 md:h-10 shrink-0 px-3 bg-[#16161b] border-b border-white/[0.07] flex items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          {/* macOS Traffic Lights */}
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#ff5f57]" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#febc2e]" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#28c840]" />
          </div>
          <div className="hidden sm:flex items-center gap-1.5 ml-2">
            <CuePilotLogo size={16} className="shrink-0" />
            <span className="text-[11px] font-semibold tracking-[-0.01em] text-zinc-100">
              CuePilot
            </span>
          </div>
        </div>

        {/* Safari-style target URL pill */}
        <div className="flex-1 max-w-[260px] h-6 px-2 rounded-md bg-white/[0.05] border border-white/[0.07] flex items-center justify-between gap-1.5 text-[10px] text-zinc-400">
          <Home className="w-2.5 h-2.5 shrink-0" />
          <span className="truncate text-zinc-300">Sample App — Acme Cloud</span>
          <RefreshCw className="w-2.5 h-2.5 shrink-0" />
        </div>

        {/* Right 3-control cluster */}
        <div className="flex items-center gap-1.5">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-500 text-white text-[10px] font-semibold">
            <Circle className="w-2 h-2 fill-white" />
            <span className="hidden sm:inline">REC</span>
          </span>
          <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/[0.07] border border-white/[0.08] text-[10px] text-zinc-200">
            <Film className="w-2.5 h-2.5" />
            Export
          </span>
          <Settings className="w-3 h-3 text-zinc-400 hidden sm:block" />
        </div>
      </div>

      {/* Main 2-column body: Guided Sidebar + Stage */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Guided 3-step Sidebar */}
        <aside className="hidden md:flex w-[225px] lg:w-[250px] shrink-0 bg-[#141418] border-r border-white/[0.07] flex-col p-3 gap-2.5 overflow-hidden">
          <div className="flex items-center justify-between text-[9px] font-medium text-zinc-400">
            <span className="text-indigo-300">1. Script</span>
            <span>→</span>
            <span className="text-emerald-300">2. Map</span>
            <span>→</span>
            <span className="text-zinc-200">3. Record</span>
          </div>

          <div className="p-2 rounded-lg bg-[#0d0d10] border border-white/[0.07] text-[9.5px] leading-relaxed text-zinc-300">
            Let&apos;s check revenue <span className="text-indigo-300">[click Analytics]</span>, open{' '}
            <span className="text-indigo-300">[Billing]</span>, and launch{' '}
            <span className="text-indigo-300">[Upgrade Plan]</span>.
          </div>

          <div className="inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-indigo-500 text-white text-[10px] font-semibold">
            <Wand2 className="w-2.5 h-2.5" />
            Map Actions
          </div>

          <div className="space-y-1.5 mt-0.5">
            {DEMO_STEPS.map((item, idx) => {
              const active = idx === stepIdx;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectStep(idx)}
                  className={[
                    'w-full px-2 py-1.5 rounded-lg border text-left flex items-center justify-between gap-1.5 transition-colors',
                    active
                      ? 'bg-indigo-500/15 border-indigo-400/45 text-zinc-100'
                      : 'bg-white/[0.025] border-white/[0.06] text-zinc-400 hover:bg-white/[0.05]',
                  ].join(' ')}
                >
                  <span className="text-[10px] font-medium truncate">
                    {idx + 1}. {item.label}
                  </span>
                  <span className="inline-flex items-center gap-0.5 text-[9px] text-emerald-300 shrink-0">
                    <CheckCircle2 className="w-2.5 h-2.5" />
                    Ready
                  </span>
                </button>
              );
            })}
          </div>
          <p className="mt-auto text-[9px] text-zinc-500">Click any step to preview camera zoom</p>
        </aside>

        {/* Center Stage: Teleprompter Row + Zooming Webview Mock */}
        <div className="flex-1 min-w-0 bg-[#0b0b0e] flex flex-col p-2 md:p-3 gap-2 overflow-hidden">
          {/* Docked Teleprompter (never overlaps target app!) */}
          <div className="shrink-0 px-2.5 py-1.5 rounded-lg bg-[#141418]/90 border border-white/[0.08] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Mic className="w-3 h-3 text-emerald-400 shrink-0" />
              <p className="text-[10px] md:text-[11px] text-zinc-200 truncate">
                {step.spoken}
              </p>
            </div>
            <span className="shrink-0 px-1.5 py-0.5 rounded bg-indigo-500/20 border border-indigo-400/35 text-[9px] font-mono text-indigo-200">
              {step.chip}
            </span>
          </div>

          {/* 16:9 Scaled Target Viewport with Live Spring Zoom + Bezier Cursor */}
          <div className="relative flex-1 min-h-0 rounded-lg overflow-hidden ring-1 ring-white/[0.1] bg-[#0f1016]">
            <motion.div
              className="absolute inset-0 origin-center"
              animate={
                isCompact
                  ? { scale: 1.04, x: '0%', y: '0%' }
                  : {
                      scale: step.zoom,
                      x: `${(50 - step.focusX) * 0.48}%`,
                      y: `${(50 - step.focusY) * 0.48}%`,
                    }
              }
              transition={{ type: 'spring', stiffness: 120, damping: 22 }}
            >
              {/* Mock Acme Cloud Target SaaS */}
              <div className="w-full h-full flex flex-col bg-[#0f1117]">
                {/* App Top Nav */}
                <div className="h-8 sm:h-9 px-2.5 sm:px-4 border-b border-white/[0.07] flex items-center justify-between text-[9px] sm:text-[10px]">
                  <div className="flex items-center gap-2 sm:gap-4 min-w-0">
                    <span className="font-semibold text-zinc-100 shrink-0">Acme Cloud</span>
                    <div className="flex items-center gap-1 sm:gap-2">
                      {(['overview', 'analytics', 'billing'] as const).map((t) => (
                        <span
                          key={t}
                          className={[
                            'px-1.5 sm:px-2 py-0.5 rounded capitalize',
                            step.tab === t
                              ? 'bg-indigo-500/20 text-indigo-200 border border-indigo-400/30'
                              : 'text-zinc-500',
                          ].join(' ')}
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                  </div>
                  <span className="text-zinc-500 hidden sm:inline">Live Demo</span>
                </div>

                {/* App Body */}
                <div className="flex-1 p-2 sm:p-3 md:p-4 grid grid-cols-3 gap-1.5 sm:gap-2.5 content-start">
                  <div className="p-2 sm:p-2.5 rounded-lg bg-white/[0.03] border border-white/[0.07] min-w-0">
                    <div className="text-[8px] sm:text-[8.5px] text-zinc-500 truncate">MRR</div>
                    <div className="text-[11px] sm:text-sm font-semibold text-zinc-100 mt-0.5 truncate">$148,920</div>
                    <div className="text-[7.5px] sm:text-[8px] text-emerald-400 mt-0.5 truncate">+24.8% MoM</div>
                  </div>
                  <div className="p-2 sm:p-2.5 rounded-lg bg-white/[0.03] border border-white/[0.07] min-w-0">
                    <div className="text-[8px] sm:text-[8.5px] text-zinc-500 truncate">Retention</div>
                    <div className="text-[11px] sm:text-sm font-semibold text-zinc-100 mt-0.5 truncate">132.4%</div>
                    <div className="text-[7.5px] sm:text-[8px] text-emerald-400 mt-0.5 truncate">+4.1 pts</div>
                  </div>
                  <div className="p-2 sm:p-2.5 rounded-lg bg-white/[0.03] border border-white/[0.07] flex flex-col justify-between min-w-0">
                    <div className="text-[8px] sm:text-[8.5px] text-zinc-500 truncate">Plan</div>
                    <div className="mt-1 px-1.5 sm:px-2 py-1 rounded bg-indigo-500 text-[8px] sm:text-[9px] font-semibold text-white text-center truncate">
                      Upgrade
                    </div>
                  </div>

                  {/* Chart / Billing Row */}
                  <div className="col-span-3 p-2.5 sm:p-3 rounded-lg bg-white/[0.025] border border-white/[0.06] h-16 sm:h-24 md:h-28 flex items-end gap-1.5 sm:gap-2">
                    {[38, 52, 46, 65, 58, 76, 84, 92].map((h, i) => (
                      <div
                        key={i}
                        style={{ height: `${h}%` }}
                        className={[
                          'flex-1 rounded-t-sm transition-colors duration-300',
                          step.tab === 'analytics'
                            ? 'bg-gradient-to-t from-indigo-600/80 to-emerald-400/90'
                            : 'bg-white/[0.09]',
                        ].join(' ')}
                      />
                    ))}
                  </div>
                </div>

                {/* Upgrade Modal Overlay */}
                <AnimatePresence>
                  {step.modalOpen && (
                    <motion.div
                      initial={{ opacity: 0, scale: 0.92 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.94 }}
                      transition={{ duration: 0.25 }}
                      className="absolute inset-0 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4"
                    >
                      <div className="w-[210px] p-3.5 rounded-xl bg-[#18181f] border border-indigo-400/40 shadow-2xl space-y-2">
                        <div className="text-[11px] font-semibold text-zinc-100">Upgrade to Pro</div>
                        <div className="text-[9px] text-zinc-400">
                          Promo applied: <span className="text-emerald-300 font-mono">CUEPILOT50</span>
                        </div>
                        <div className="h-6 rounded-md bg-indigo-500 text-white text-[9.5px] font-semibold flex items-center justify-center">
                          Confirm Upgrade
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Animated Bezier Cursor + Ripple */}
              <motion.div
                className="pointer-events-none absolute z-30"
                animate={{ left: `${step.cursorX}%`, top: `${step.cursorY}%` }}
                transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
              >
                <span
                  key={rippleKey}
                  className="absolute w-7 h-7 rounded-full border-2 border-emerald-400/80 bg-emerald-400/15 animate-ripple-ring"
                />
                <svg
                  width="15"
                  height="18"
                  viewBox="0 0 20 24"
                  fill="none"
                  className="-translate-x-0.5 -translate-y-0.5 drop-shadow-[0_2px_4px_rgba(0,0,0,0.6)]"
                >
                  <path
                    d="M2.5 2L17.5 11.4L10.3 12.8L7.2 20.5L2.5 2Z"
                    fill="#ffffff"
                    stroke="#09090b"
                    strokeWidth="1.8"
                    strokeLinejoin="round"
                  />
                </svg>
              </motion.div>
            </motion.div>

            {/* Camera Zoom Badge */}
            <div className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-zinc-950/75 border border-white/[0.12] text-[9px] font-mono text-indigo-200 flex items-center gap-1">
              <ZoomIn className="w-2.5 h-2.5" />
              {step.zoom.toFixed(1)}×
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Camera Timeline Bar */}
      <div className="h-10 shrink-0 px-3 bg-[#141418] border-t border-white/[0.07] flex items-center gap-3">
        <span className="text-[9.5px] font-medium text-zinc-400 shrink-0">Camera Timeline</span>
        <div className="relative flex-1 h-4 rounded bg-[#0d0d10] border border-white/[0.06] overflow-hidden">
          {DEMO_STEPS.map((s, idx) => (
            <button
              key={s.id}
              type="button"
              onClick={() => handleSelectStep(idx)}
              style={{ left: `${idx * 32 + 4}%`, width: '26%' }}
              className={[
                'absolute top-0.5 bottom-0.5 rounded text-[8px] font-mono transition-colors',
                idx === stepIdx
                  ? 'bg-indigo-500/45 border border-indigo-300/70 text-white'
                  : 'bg-indigo-500/18 border border-indigo-400/25 text-indigo-200',
              ].join(' ')}
            >
              {s.zoom.toFixed(1)}×
            </button>
          ))}
          <motion.div
            animate={{ left: `${step.timelinePct}%` }}
            transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
            className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-indigo-400"
          />
        </div>
        <span className="text-[9px] font-mono text-zinc-500 shrink-0">60fps MP4</span>
      </div>
    </div>
  );
}
