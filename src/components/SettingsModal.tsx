import React, { useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Mic,
  MicOff,
  Save,
  SlidersHorizontal,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import { useStudioStore } from '../store/studio-store';
import { LiveAudioMonitor } from '../core/live-audio-monitor';
import type { AIProvider, StudioSettings } from '../types/schema';

type SettingsTab = 'audio' | 'ai' | 'advanced';

export function SettingsModal() {
  const open = useStudioStore((s) => s.settingsOpen);
  const settings = useStudioStore((s) => s.settings);
  const setOpen = useStudioStore((s) => s.setSettingsOpen);
  const updateSettings = useStudioStore((s) => s.updateSettings);
  const showToast = useStudioStore((s) => s.showToast);

  const [tab, setTab] = useState<SettingsTab>('audio');
  const [draft, setDraft] = useState<StudioSettings>(settings);
  const [showKey, setShowKey] = useState(false);
  const [showElevenKey, setShowElevenKey] = useState(false);
  const [micDevices, setMicDevices] = useState<MediaDeviceInfo[]>([]);
  const [testingMic, setTestingMic] = useState(false);
  const [testRms, setTestRms] = useState(0);
  const [testError, setTestError] = useState<string | null>(null);
  const testMonitorRef = useRef<LiveAudioMonitor | null>(null);

  const loadMics = async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      setMicDevices(devices.filter((d) => d.kind === 'audioinput'));
    } catch {
      setMicDevices([]);
    }
  };

  useEffect(() => {
    if (!open) {
      testMonitorRef.current?.stop();
      testMonitorRef.current = null;
      setTestingMic(false);
      setTestRms(0);
      setTestError(null);
      return;
    }
    setDraft(settings);

    void loadMics();
    navigator.mediaDevices?.addEventListener?.('devicechange', loadMics);
    return () => {
      navigator.mediaDevices?.removeEventListener?.('devicechange', loadMics);
    };
  }, [open, settings]);

  useEffect(() => {
    if (!open || !testingMic) {
      testMonitorRef.current?.stop();
      testMonitorRef.current = null;
      setTestRms(0);
      return;
    }

    let cancelled = false;
    setTestError(null);

    const startTest = async () => {
      if (window.cuepilot?.ensureMicrophonePermission) {
        try {
          const perm = await window.cuepilot.ensureMicrophonePermission();
          if (!perm.granted) {
            if (!cancelled) {
              setTestError('Microphone permission denied. Enable it in macOS System Settings.');
              setTestingMic(false);
            }
            return;
          }
        } catch {
          // continue to getUserMedia
        }
      }
      if (cancelled) return;

      const monitor = new LiveAudioMonitor(
        {
          onRms: (rms) => {
            if (!cancelled) setTestRms(rms);
          },
          onChunk: () => {
            // Mic test only meters input level
          },
          onError: (err) => {
            if (!cancelled) {
              setTestError(err.message);
              setTestingMic(false);
            }
          },
        },
        { deviceId: draft.micDeviceId || undefined },
      );
      testMonitorRef.current = monitor;
      const res = await monitor.start();
      if (!cancelled && res.ok) {
        void loadMics();
      }
    };

    void startTest();

    return () => {
      cancelled = true;
      testMonitorRef.current?.stop();
      testMonitorRef.current = null;
    };
  }, [open, testingMic, draft.micDeviceId]);

  if (!open) return null;

  const provider: AIProvider = draft.aiProvider || 'gemini';

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await updateSettings({
      geminiApiKey: draft.geminiApiKey.trim(),
      computerUseModel: draft.computerUseModel.trim(),
      decisionsModel: draft.decisionsModel.trim(),
      confidenceThreshold: Math.max(0.5, Math.min(0.99, Number(draft.confidenceThreshold))),
      simulationMode: draft.simulationMode,
      autoResetAfterPrep: draft.autoResetAfterPrep,
      showGazeHud: draft.showGazeHud,
      experimentalGazeMode: Boolean(draft.experimentalGazeMode),
      showCountdown: draft.showCountdown !== false,
      micDeviceId: draft.micDeviceId || '',
      aiProvider: provider,
      openaiApiKey: (draft.openaiApiKey || '').trim(),
      openaiModel: (draft.openaiModel || 'gpt-4o-mini').trim(),
      anthropicApiKey: (draft.anthropicApiKey || '').trim(),
      anthropicModel: (draft.anthropicModel || 'claude-3-5-haiku-latest').trim(),
      ollamaUrl: (draft.ollamaUrl || 'http://127.0.0.1:11434').trim(),
      ollamaModel: (draft.ollamaModel || 'llama3.2').trim(),
      elevenLabsApiKey: (draft.elevenLabsApiKey || '').trim(),
      elevenLabsVoiceId: (draft.elevenLabsVoiceId || '').trim(),
    });
    showToast('Studio settings saved', 'success');
    setOpen(false);
  };

  const renderToggle = (
    key: 'showCountdown' | 'autoResetAfterPrep' | 'simulationMode' | 'experimentalGazeMode' | 'showGazeHud',
    title: string,
    desc: string,
    testId?: string,
  ) => {
    const checked = key === 'showCountdown' ? draft.showCountdown !== false : Boolean(draft[key]);
    return (
      <button
        key={key}
        type="button"
        role="switch"
        data-testid={testId}
        aria-checked={checked}
        onClick={() => setDraft({ ...draft, [key]: !checked })}
        className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-[#18181b]/75 hover:bg-[#18181b] border border-white/[0.06] text-left transition-colors"
      >
        <div>
          <div className="text-xs font-medium text-zinc-200">{title}</div>
          <div className="text-[11px] text-zinc-500 mt-0.5">{desc}</div>
        </div>
        <div
          className={[
            'w-9 h-5 rounded-full p-0.5 transition-colors shrink-0',
            checked ? 'bg-indigo-500' : 'bg-zinc-700',
          ].join(' ')}
        >
          <div
            className={[
              'w-4 h-4 rounded-full bg-white shadow transition-transform',
              checked ? 'translate-x-4' : 'translate-x-0',
            ].join(' ')}
          />
        </div>
      </button>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Studio Settings"
      data-testid="settings-modal"
    >
      <form
        onSubmit={handleSave}
        className="w-full max-w-lg rounded-2xl bg-[#111114] border border-white/10 shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
      >
        {/* Header */}
        <div className="px-5 pt-4 pb-3 border-b border-white/[0.08] space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-indigo-500/15 border border-indigo-400/30 flex items-center justify-center">
                <SlidersHorizontal className="w-4 h-4 text-indigo-300" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-zinc-100">Studio Settings</h2>
                <p className="text-[11px] text-zinc-500">
                  Microphone, AI script providers, ElevenLabs voiceover &amp; recording
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="p-1.5 rounded-lg hover:bg-white/[0.07] text-zinc-400 hover:text-zinc-100 transition-colors"
              aria-label="Close settings"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Segmented Tabs */}
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#0b0b0e] border border-white/[0.06]">
            {[
              { id: 'audio' as const, label: 'Audio & Recording', icon: Mic },
              { id: 'ai' as const, label: 'AI & Voiceover', icon: Sparkles },
              { id: 'advanced' as const, label: 'Advanced', icon: Wrench },
            ].map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={[
                    'flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-[11.5px] font-medium transition-colors',
                    active
                      ? 'bg-[#1c1c22] text-white shadow-sm border border-white/[0.08]'
                      : 'text-zinc-400 hover:text-zinc-200',
                  ].join(' ')}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Tab Body */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {tab === 'audio' && (
            <>
              {/* Microphone selector + live test meter */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="settings-mic-select"
                    className="flex items-center gap-1.5 text-xs font-medium text-zinc-200"
                  >
                    <Mic className="w-3.5 h-3.5 text-indigo-400" />
                    Microphone Input
                  </label>
                  <button
                    type="button"
                    data-testid="btn-test-mic"
                    onClick={() => setTestingMic((v) => !v)}
                    className={[
                      'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors',
                      testingMic
                        ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300 hover:bg-emerald-500/25'
                        : 'bg-white/[0.05] border-white/10 text-zinc-300 hover:bg-white/[0.1]',
                    ].join(' ')}
                  >
                    {testingMic ? <MicOff className="w-3 h-3" /> : <Mic className="w-3 h-3" />}
                    {testingMic ? 'Stop Test' : 'Test Mic'}
                  </button>
                </div>

                <select
                  id="settings-mic-select"
                  data-testid="select-microphone"
                  value={draft.micDeviceId || ''}
                  onChange={(e) => setDraft({ ...draft, micDeviceId: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#18181b] border border-white/[0.1] focus:border-indigo-500/60 focus:outline-none text-xs text-zinc-100"
                >
                  <option value="">System Default</option>
                  {micDevices.map((d, idx) => (
                    <option key={d.deviceId || idx} value={d.deviceId}>
                      {d.label || `Microphone ${idx + 1}`}
                    </option>
                  ))}
                </select>

                {testingMic && (
                  <div className="px-3 py-2 rounded-lg bg-[#0d0d10] border border-white/[0.08] space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className={testRms >= 0.015 ? 'text-emerald-300 font-medium' : 'text-zinc-400'}>
                        {testRms >= 0.015 ? 'Voice detected — mic is working' : 'Listening… speak into your mic'}
                      </span>
                      <span className="font-mono-tabular text-zinc-500">
                        {Math.min(100, Math.round(testRms * 260))}%
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-75"
                        style={{
                          width: `${Math.min(100, Math.round(testRms * 260))}%`,
                          background: testRms >= 0.015 ? '#34d399' : '#818cf8',
                        }}
                      />
                    </div>
                  </div>
                )}
                {testError && <p className="text-[11px] text-amber-300">{testError}</p>}
                <p className="text-[11px] text-zinc-500">
                  Live teleprompter speech tracking runs 100% offline on-device (macOS Speech Recognition / local Whisper) with zero API credits.
                </p>
              </div>

              <div className="space-y-2.5 pt-1">
                {renderToggle(
                  'showCountdown',
                  '3-2-1 Recording Countdown',
                  'Show a brief countdown overlay before recording starts',
                )}
                {renderToggle(
                  'autoResetAfterPrep',
                  'Auto-Reset Page After Mapping',
                  'Return the stage to its starting screen once Map Actions completes',
                )}
              </div>
            </>
          )}

          {tab === 'ai' && (
            <>
              {/* AI Script Provider Selector */}
              <div className="space-y-2.5">
                <label htmlFor="settings-ai-provider" className="block text-xs font-medium text-zinc-200">
                  AI Provider (for Generate Script &amp; Mapping)
                </label>
                <select
                  id="settings-ai-provider"
                  data-testid="select-ai-provider"
                  value={provider}
                  onChange={(e) => setDraft({ ...draft, aiProvider: e.target.value as AIProvider })}
                  className="w-full px-3 py-2 rounded-lg bg-[#18181b] border border-white/[0.1] focus:border-indigo-500/60 focus:outline-none text-xs text-zinc-100"
                >
                  <option value="gemini">Google Gemini (gemini-2.5-flash)</option>
                  <option value="openai">OpenAI (gpt-4o-mini)</option>
                  <option value="anthropic">Anthropic Claude (claude-3-5-haiku)</option>
                  <option value="ollama">Ollama (100% Free &amp; Local)</option>
                </select>

                {provider === 'gemini' && (
                  <label className="block space-y-1.5">
                    <span className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-400">
                      <KeyRound className="w-3 h-3 text-emerald-400" />
                      GEMINI_API_KEY
                    </span>
                    <div className="relative flex items-center">
                      <input
                        type={showKey ? 'text' : 'password'}
                        value={draft.geminiApiKey}
                        onChange={(e) => setDraft({ ...draft, geminiApiKey: e.target.value })}
                        placeholder="AIza... (optional — offline fallback works without a key)"
                        className="w-full px-3 py-2 pr-9 rounded-lg bg-[#18181b] border border-white/[0.1] focus:border-indigo-500/60 focus:outline-none text-xs font-mono-tabular text-zinc-100 placeholder:text-zinc-600"
                      />
                      <button
                        type="button"
                        onClick={() => setShowKey((v) => !v)}
                        className="absolute right-2.5 text-zinc-500 hover:text-zinc-200"
                        aria-label="Toggle API key visibility"
                      >
                        {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </label>
                )}

                {provider === 'openai' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="password"
                      value={draft.openaiApiKey || ''}
                      onChange={(e) => setDraft({ ...draft, openaiApiKey: e.target.value })}
                      placeholder="sk-... (OPENAI_API_KEY)"
                      className="px-3 py-2 rounded-lg bg-[#18181b] border border-white/[0.1] text-xs font-mono-tabular text-zinc-100 placeholder:text-zinc-600"
                    />
                    <input
                      type="text"
                      value={draft.openaiModel || 'gpt-4o-mini'}
                      onChange={(e) => setDraft({ ...draft, openaiModel: e.target.value })}
                      placeholder="gpt-4o-mini"
                      className="px-3 py-2 rounded-lg bg-[#18181b] border border-white/[0.1] text-xs font-mono-tabular text-zinc-100"
                    />
                  </div>
                )}

                {provider === 'anthropic' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="password"
                      value={draft.anthropicApiKey || ''}
                      onChange={(e) => setDraft({ ...draft, anthropicApiKey: e.target.value })}
                      placeholder="sk-ant-... (ANTHROPIC_API_KEY)"
                      className="px-3 py-2 rounded-lg bg-[#18181b] border border-white/[0.1] text-xs font-mono-tabular text-zinc-100 placeholder:text-zinc-600"
                    />
                    <input
                      type="text"
                      value={draft.anthropicModel || 'claude-3-5-haiku-latest'}
                      onChange={(e) => setDraft({ ...draft, anthropicModel: e.target.value })}
                      placeholder="claude-3-5-haiku-latest"
                      className="px-3 py-2 rounded-lg bg-[#18181b] border border-white/[0.1] text-xs font-mono-tabular text-zinc-100"
                    />
                  </div>
                )}

                {provider === 'ollama' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={draft.ollamaUrl || 'http://127.0.0.1:11434'}
                      onChange={(e) => setDraft({ ...draft, ollamaUrl: e.target.value })}
                      placeholder="http://127.0.0.1:11434"
                      className="px-3 py-2 rounded-lg bg-[#18181b] border border-white/[0.1] text-xs font-mono-tabular text-zinc-100"
                    />
                    <input
                      type="text"
                      value={draft.ollamaModel || 'llama3.2'}
                      onChange={(e) => setDraft({ ...draft, ollamaModel: e.target.value })}
                      placeholder="llama3.2 or llava"
                      className="px-3 py-2 rounded-lg bg-[#18181b] border border-white/[0.1] text-xs font-mono-tabular text-zinc-100"
                    />
                  </div>
                )}
              </div>

              <div className="border-t border-white/[0.06] pt-4 space-y-2">
                <label className="block space-y-1.5">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-200">
                    <AudioLines className="w-3.5 h-3.5 text-indigo-400" />
                    ElevenLabs API Key
                  </span>
                  <div className="relative flex items-center">
                    <input
                      type={showElevenKey ? 'text' : 'password'}
                      data-testid="input-elevenlabs-key"
                      value={draft.elevenLabsApiKey || ''}
                      onChange={(e) => setDraft({ ...draft, elevenLabsApiKey: e.target.value })}
                      placeholder="sk_... (for AI Voiceover, Voice Selection & Instant Voice Cloning)"
                      className="w-full px-3 py-2 pr-9 rounded-lg bg-[#18181b] border border-white/[0.1] focus:border-indigo-500/60 focus:outline-none text-xs font-mono-tabular text-zinc-100 placeholder:text-zinc-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowElevenKey((v) => !v)}
                      className="absolute right-2.5 text-zinc-500 hover:text-zinc-200"
                      aria-label="Toggle ElevenLabs API key visibility"
                    >
                      {showElevenKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                  <p className="text-[11px] text-zinc-500">
                    Used by the <strong>AI Voice</strong> button in the toolbar to clone your voice and auto-record synced demos.
                  </p>
                </label>
              </div>
            </>
          )}

          {tab === 'advanced' && (
            <>
              <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-[#0b0b0e] border border-white/[0.06]">
                <div>
                  <p className="text-xs font-medium text-zinc-300">Remote Debugging Port (CDP)</p>
                  <p className="text-[11px] text-zinc-500">Auto-probed before Electron startup</p>
                </div>
                <span className="px-2.5 py-1 rounded bg-[#18181b] border border-white/10 text-xs font-mono-tabular text-zinc-200">
                  127.0.0.1:{draft.cdpPort}
                </span>
              </div>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-zinc-300">Element Mapping Model (Gemini)</span>
                <input
                  type="text"
                  value={draft.computerUseModel}
                  onChange={(e) => setDraft({ ...draft, computerUseModel: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-[#18181b] border border-white/[0.1] focus:border-indigo-500/60 focus:outline-none text-xs font-mono-tabular text-zinc-100"
                />
              </label>

              <div className="space-y-2.5">
                {renderToggle(
                  'simulationMode',
                  'Offline Simulation Mode',
                  'Skip cloud AI calls during script generation & element mapping',
                )}
                {renderToggle(
                  'experimentalGazeMode',
                  'Hands-Free Gaze Mode (Experimental)',
                  'Opt-in webcam eye-tracking spotlight mode. Off by default.',
                  'toggle-experimental-gaze',
                )}
                {draft.experimentalGazeMode &&
                  renderToggle(
                    'showGazeHud',
                    'Show Gaze Spotlight HUD',
                    'Render non-recorded spotlight glow & closest button pill in Gaze Mode',
                  )}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-white/[0.08] bg-white/[0.015] flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={async () => {
              try {
                const diag = (await window.cuepilot?.getDiagnostics?.()) || '{}';
                await navigator.clipboard.writeText(diag);
                showToast('Copied sanitized diagnostics to clipboard', 'success');
              } catch {
                showToast('Could not copy diagnostics', 'warning');
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-[11px] font-medium text-zinc-400 hover:text-zinc-100 transition-colors"
          >
            <Copy className="w-3 h-3" />
            Copy Diagnostics
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="px-3.5 py-1.5 rounded-lg bg-[#18181b] hover:bg-[#222226] border border-white/10 text-xs font-medium text-zinc-300 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-xs font-semibold text-white transition-colors"
            >
              <Save className="w-3.5 h-3.5" />
              Save Settings
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
