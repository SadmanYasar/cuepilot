import React from 'react';
import {
  Camera,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  Mic,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { ReadinessStatus } from '../types/schema';
import type { LocalWhisperStatus } from '../core/local-whisper-stt';

export interface ReadinessModalProps {
  open: boolean;
  onClose: () => void;
  status: ReadinessStatus | null;
  whisperStatus: LocalWhisperStatus;
  whisperProgress: number;
  whisperError?: string | null;
  onRefresh: () => void;
  onRequestMic: () => void;
  onRequestNativeSpeech?: () => void;
  onDownloadWhisper: () => void;
}

export function ReadinessModal({
  open,
  onClose,
  status,
  whisperStatus,
  whisperProgress,
  whisperError,
  onRefresh,
  onRequestMic,
  onRequestNativeSpeech,
  onDownloadWhisper,
}: ReadinessModalProps) {
  if (!open) return null;

  const isMac = status?.platform === 'darwin';
  const micOk = status?.micStatus === 'granted';
  const speechOk = Boolean(status?.nativeSpeechAvailable || whisperStatus === 'ready');
  const camOk = status?.cameraStatus === 'granted';
  const allCoreReady = micOk && speechOk;

  const openSettings = (pane: 'microphone' | 'camera' | 'speech') => {
    void window.cuepilot?.openOsPermissionSettings?.(pane);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Studio Readiness Checklist"
      data-testid="readiness-modal"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#111114] border border-white/10 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center">
              <ShieldCheck className="w-4 h-4 text-emerald-300" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">Pre-Flight Readiness</h2>
              <p className="text-[11px] text-zinc-500">
                Verify permissions &amp; offline speech before your first take
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/[0.07] text-zinc-400 hover:text-zinc-100"
            aria-label="Close readiness checklist"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          {/* 1. Microphone */}
          <div className="p-3.5 rounded-xl bg-white/[0.025] border border-white/[0.08] flex items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <Mic className={`w-4 h-4 mt-0.5 shrink-0 ${micOk ? 'text-emerald-400' : 'text-amber-300'}`} />
              <div>
                <div className="text-xs font-medium text-zinc-100">Microphone Access</div>
                <div className="text-[11px] text-zinc-400">
                  {micOk
                    ? 'Ready for live narration & teleprompter tracking'
                    : status?.micStatus === 'denied'
                      ? 'Denied in OS Settings — enable and click Refresh'
                      : 'Required to listen as you speak your script'}
                </div>
              </div>
            </div>
            {micOk ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-[11px] font-medium text-emerald-300 shrink-0">
                <CheckCircle2 className="w-3 h-3" />
                Ready
              </span>
            ) : status?.micStatus === 'denied' ? (
              <button
                type="button"
                onClick={() => openSettings('microphone')}
                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/35 text-[11px] font-medium text-amber-100"
              >
                <ExternalLink className="w-3 h-3" />
                Settings
              </button>
            ) : (
              <button
                type="button"
                onClick={onRequestMic}
                className="shrink-0 px-2.5 py-1 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-[11px] font-semibold text-white"
              >
                Grant
              </button>
            )}
          </div>

          {/* 2. Offline Speech Tracking */}
          <div className="p-3.5 rounded-xl bg-white/[0.025] border border-white/[0.08] space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <Sparkles className={`w-4 h-4 mt-0.5 shrink-0 ${speechOk ? 'text-emerald-400' : 'text-indigo-300'}`} />
                <div>
                  <div className="text-xs font-medium text-zinc-100">
                    {isMac ? 'Real-Time Speech Tracking' : 'Offline Speech Tracking'}
                  </div>
                  <div className="text-[11px] text-zinc-400">
                    {isMac && status?.nativeSpeechAvailable
                      ? 'Apple Speech Recognition active (~80ms instant tracking)'
                      : whisperStatus === 'ready'
                        ? isMac
                          ? 'Whisper fallback ready (~1.5s) — enable macOS Speech for ~80ms instant tracking'
                          : 'Offline Whisper ONNX model cached & ready'
                        : whisperStatus === 'loading'
                          ? `Downloading Whisper model (${whisperProgress}%)…`
                          : whisperStatus === 'error'
                            ? `Download failed: ${whisperError || 'check internet connection'}`
                            : isMac
                              ? 'Enable Apple Speech (~80ms real-time) or download Whisper fallback'
                              : 'Download one-time ~75 MB offline model before recording'}
                  </div>
                </div>
              </div>

              {isMac && status?.nativeSpeechAvailable ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-[11px] font-medium text-emerald-300 shrink-0">
                  <CheckCircle2 className="w-3 h-3" />
                  Instant
                </span>
              ) : isMac && onRequestNativeSpeech ? (
                <button
                  type="button"
                  data-testid="btn-enable-macos-speech"
                  onClick={onRequestNativeSpeech}
                  className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[11px] font-semibold text-zinc-950"
                >
                  Enable Instant
                </button>
              ) : speechOk ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-[11px] font-medium text-emerald-300 shrink-0">
                  <CheckCircle2 className="w-3 h-3" />
                  Ready
                </span>
              ) : whisperStatus === 'loading' ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-500/15 text-[11px] font-medium text-indigo-200 shrink-0 tabular-nums">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  {whisperProgress}%
                </span>
              ) : (
                <button
                  type="button"
                  data-testid="btn-download-whisper"
                  onClick={onDownloadWhisper}
                  className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-[11px] font-semibold text-white"
                >
                  <Download className="w-3 h-3" />
                  Download
                </button>
              )}
            </div>

            {whisperStatus === 'loading' && (
              <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-indigo-400 transition-all duration-150"
                  style={{ width: `${Math.max(4, whisperProgress)}%` }}
                />
              </div>
            )}
          </div>

          {/* 3. Optional Camera */}
          <div className="p-3.5 rounded-xl bg-white/[0.025] border border-white/[0.08] flex items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <Camera className={`w-4 h-4 mt-0.5 shrink-0 ${camOk ? 'text-emerald-400' : 'text-zinc-400'}`} />
              <div>
                <div className="text-xs font-medium text-zinc-100">Camera (Optional)</div>
                <div className="text-[11px] text-zinc-400">
                  Only needed if you turn on the presenter webcam PiP bubble
                </div>
              </div>
            </div>
            {camOk ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-[11px] font-medium text-emerald-300 shrink-0">
                <CheckCircle2 className="w-3 h-3" />
                Ready
              </span>
            ) : (
              <button
                type="button"
                onClick={() => openSettings('camera')}
                className="shrink-0 px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[11px] text-zinc-300"
              >
                Settings
              </button>
            )}
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-white/[0.08] bg-white/[0.015] flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-zinc-300"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          <button
            type="button"
            onClick={onClose}
            className={[
              'px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors',
              allCoreReady
                ? 'bg-emerald-500 hover:bg-emerald-400 text-zinc-950'
                : 'bg-indigo-500 hover:bg-indigo-400 text-white',
            ].join(' ')}
          >
            {allCoreReady ? 'Start Recording' : 'Continue Anyway'}
          </button>
        </div>
      </div>
    </div>
  );
}
