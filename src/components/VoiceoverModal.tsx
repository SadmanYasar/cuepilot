import React, { useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  Film,
  Loader2,
  Mic,
  Play,
  RefreshCw,
  Square,
  Upload,
  Volume2,
  Wand2,
  X,
} from 'lucide-react';
import { useStudioStore } from '../store/studio-store';
import type { ElevenLabsVoice, TTSSynthesisResult } from '../types/schema';

export interface VoiceoverModalProps {
  open: boolean;
  onClose: () => void;
  onAutoRecordSyncedVideo: (tts: TTSSynthesisResult) => Promise<void>;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read audio sample'));
    reader.readAsDataURL(blob);
  });
}

export function VoiceoverModal({
  open,
  onClose,
  onAutoRecordSyncedVideo,
}: VoiceoverModalProps) {
  const settings = useStudioStore((s) => s.settings);
  const scriptMarkdown = useStudioStore((s) => s.scriptMarkdown);
  const cues = useStudioStore((s) => s.cues);
  const compiledActions = useStudioStore((s) => s.compiledActions);
  const updateSettings = useStudioStore((s) => s.updateSettings);
  const setSettingsOpen = useStudioStore((s) => s.setSettingsOpen);
  const showToast = useStudioStore((s) => s.showToast);

  const [voices, setVoices] = useState<ElevenLabsVoice[]>([]);
  const [selectedVoiceId, setSelectedVoiceId] = useState<string>(settings.elevenLabsVoiceId || '');
  const [loadingVoices, setLoadingVoices] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  // Voice cloning state
  const [cloneName, setCloneName] = useState('My Voice');
  const [recordingSample, setRecordingSample] = useState(false);
  const [sampleSeconds, setSampleSeconds] = useState(0);
  const [sampleBlob, setSampleBlob] = useState<Blob | null>(null);
  const [sampleLabel, setSampleLabel] = useState<string | null>(null);
  const [cloning, setCloning] = useState(false);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const sampleChunksRef = useRef<Blob[]>([]);
  const sampleTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Synthesis & playback state
  const [synthesizing, setSynthesizing] = useState(false);
  const [autoRecording, setAutoRecording] = useState(false);
  const [ttsResult, setTtsResult] = useState<TTSSynthesisResult | null>(null);
  const [previewAudioUrl, setPreviewAudioUrl] = useState<string | null>(null);
  const previewPlayerRef = useRef<HTMLAudioElement | null>(null);

  const loadVoices = async () => {
    if (!window.cuepilot?.listElevenLabsVoices) return;
    setLoadingVoices(true);
    setVoiceError(null);
    try {
      const res = await window.cuepilot.listElevenLabsVoices();
      if (res.error) {
        setVoiceError(res.error);
        setVoices([]);
      } else {
        setVoices(res.voices || []);
        if (!selectedVoiceId && res.voices.length > 0) {
          setSelectedVoiceId(settings.elevenLabsVoiceId || res.voices[0].voiceId);
        }
      }
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingVoices(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setSelectedVoiceId(settings.elevenLabsVoiceId || '');
    void loadVoices();
    return () => {
      if (sampleTimerRef.current) window.clearInterval(sampleTimerRef.current);
      if (mediaRecRef.current && mediaRecRef.current.state !== 'inactive') {
        mediaRecRef.current.stop();
      }
      previewPlayerRef.current?.pause();
    };
  }, [open, settings.elevenLabsApiKey]);

  useEffect(() => {
    return () => {
      if (previewAudioUrl) URL.revokeObjectURL(previewAudioUrl);
    };
  }, [previewAudioUrl]);

  if (!open) return null;

  const selectedVoice = voices.find((v) => v.voiceId === selectedVoiceId);

  const handlePlayVoicePreview = () => {
    if (!selectedVoice?.previewUrl) return;
    previewPlayerRef.current?.pause();
    const audio = new Audio(selectedVoice.previewUrl);
    previewPlayerRef.current = audio;
    void audio.play().catch(() => {});
  };

  const handleToggleRecordSample = async () => {
    if (recordingSample) {
      mediaRecRef.current?.stop();
      if (sampleTimerRef.current) {
        window.clearInterval(sampleTimerRef.current);
        sampleTimerRef.current = null;
      }
      setRecordingSample(false);
      return;
    }

    if (window.cuepilot?.ensureMicrophonePermission) {
      const perm = await window.cuepilot.ensureMicrophonePermission();
      if (!perm.granted) {
        showToast('Enable microphone permission in System Settings to record a voice sample.', 'warning');
        return;
      }
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: settings.micDeviceId ? { deviceId: { exact: settings.micDeviceId } } : true,
        video: false,
      });
      sampleChunksRef.current = [];
      const rec = new MediaRecorder(stream);
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) sampleChunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(sampleChunksRef.current, { type: rec.mimeType || 'audio/webm' });
        setSampleBlob(blob);
        setSampleLabel(`Recorded sample (${Math.round(blob.size / 1024)} KB)`);
      };
      mediaRecRef.current = rec;
      rec.start(250);
      setSampleSeconds(0);
      setRecordingSample(true);
      sampleTimerRef.current = window.setInterval(() => {
        setSampleSeconds((s) => s + 1);
      }, 1000);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`Could not start voice recording: ${msg}`, 'error');
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSampleBlob(file);
    setSampleLabel(`${file.name} (${Math.round(file.size / 1024)} KB)`);
  };

  const handleCloneVoice = async () => {
    if (!sampleBlob || !window.cuepilot?.cloneElevenLabsVoice) return;
    setCloning(true);
    try {
      const audioBase64 = await blobToBase64(sampleBlob);
      const res = await window.cuepilot.cloneElevenLabsVoice({
        name: cloneName.trim() || 'My Voice',
        audioBase64,
        mimeType: sampleBlob.type || 'audio/webm',
        description: 'Cloned inside CuePilot Studio',
      });
      if (res.error || !res.voice) {
        showToast(res.error || 'Voice cloning failed', 'error');
        return;
      }
      setVoices((prev) => [res.voice!, ...prev.filter((v) => v.voiceId !== res.voice!.voiceId)]);
      setSelectedVoiceId(res.voice.voiceId);
      await updateSettings({ elevenLabsVoiceId: res.voice.voiceId });
      setSampleBlob(null);
      setSampleLabel(null);
      showToast(`Cloned voice "${res.voice.name}" and selected it!`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setCloning(false);
    }
  };

  const handleSynthesize = async (): Promise<TTSSynthesisResult | null> => {
    if (!window.cuepilot?.synthesizeElevenLabsSpeech) return null;
    if (!scriptMarkdown.trim()) {
      showToast('Write or generate a script first.', 'warning');
      return null;
    }
    setSynthesizing(true);
    try {
      if (selectedVoiceId && selectedVoiceId !== settings.elevenLabsVoiceId) {
        await updateSettings({ elevenLabsVoiceId: selectedVoiceId });
      }
      const res = await window.cuepilot.synthesizeElevenLabsSpeech({
        scriptMarkdown,
        cues,
        voiceId: selectedVoiceId || undefined,
      });
      if (res.error || !res.result) {
        showToast(res.error || 'Voiceover generation failed', 'error');
        return null;
      }
      setTtsResult(res.result);
      if (res.result.audioBase64) {
        const cleaned = res.result.audioBase64.replace(/^data:audio\/[^;]+;base64,/, '');
        const bytes = Uint8Array.from(atob(cleaned), (c) => c.charCodeAt(0));
        const blob = new Blob([bytes], { type: res.result.mimeType || 'audio/mpeg' });
        if (previewAudioUrl) URL.revokeObjectURL(previewAudioUrl);
        setPreviewAudioUrl(URL.createObjectURL(blob));
      }
      showToast(
        `Generated ${(res.result.durationMs / 1000).toFixed(1)}s voiceover with ${res.result.cueTimestamps.length} synced cues`,
        'success',
      );
      return res.result;
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'error');
      return null;
    } finally {
      setSynthesizing(false);
    }
  };

  const handleGenerateVideo = async () => {
    if (compiledActions.length === 0 && cues.length > 0) {
      showToast('Click "Map Actions" first so CuePilot knows where to click during the video.', 'warning');
      return;
    }
    const result = ttsResult ?? (await handleSynthesize());
    if (!result) return;
    setAutoRecording(true);
    try {
      onClose();
      await onAutoRecordSyncedVideo(result);
    } finally {
      setAutoRecording(false);
    }
  };

  const hasKey = Boolean(settings.elevenLabsApiKey?.trim());

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="AI Voiceover & Auto-Video"
      data-testid="voiceover-modal"
    >
      <div className="w-full max-w-xl rounded-2xl bg-[#111114] border border-white/10 shadow-2xl overflow-hidden flex flex-col max-h-[86vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-500/15 border border-indigo-400/30 flex items-center justify-center">
              <AudioLines className="w-4 h-4 text-indigo-300" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">AI Voiceover &amp; Auto-Video</h2>
              <p className="text-[11px] text-zinc-500">
                ElevenLabs voice selection, instant voice cloning, and automated synced video recording
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/[0.07] text-zinc-400 hover:text-zinc-100"
            aria-label="Close AI Voiceover modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 overflow-y-auto">
          {!hasKey && (
            <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-400/25 flex items-center justify-between gap-3">
              <p className="text-xs text-amber-200">
                Add your <strong>ELEVENLABS_API_KEY</strong> in Studio Settings to unlock voices &amp; voice cloning.
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  setSettingsOpen(true);
                }}
                className="shrink-0 px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/30 text-xs font-medium text-amber-100"
              >
                Open Settings
              </button>
            </div>
          )}

          {/* 1. Voice Picker */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="elevenlabs-voice-select" className="text-xs font-semibold text-zinc-200">
                1. Choose Voice
              </label>
              <div className="flex items-center gap-2">
                {selectedVoice?.previewUrl && (
                  <button
                    type="button"
                    onClick={handlePlayVoicePreview}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-[11px] text-zinc-200"
                  >
                    <Volume2 className="w-3 h-3 text-indigo-300" />
                    Preview
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void loadVoices()}
                  disabled={loadingVoices}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-[11px] text-zinc-300 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 ${loadingVoices ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>
            </div>

            <select
              id="elevenlabs-voice-select"
              data-testid="select-elevenlabs-voice"
              value={selectedVoiceId}
              onChange={(e) => setSelectedVoiceId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#18181b] border border-white/[0.1] focus:border-indigo-400/60 focus:outline-none text-xs text-zinc-100"
            >
              {voices.length === 0 ? (
                <option value="">{loadingVoices ? 'Loading ElevenLabs voices…' : 'No voices loaded'}</option>
              ) : (
                voices.map((v) => (
                  <option key={v.voiceId} value={v.voiceId}>
                    {v.name} {v.category ? `(${v.category})` : ''}
                  </option>
                ))
              )}
            </select>
            {voiceError && <p className="text-[11px] text-amber-300">{voiceError}</p>}
          </section>

          {/* 2. Clone My Voice */}
          <section className="p-3.5 rounded-xl bg-white/[0.025] border border-white/[0.08] space-y-3">
            <div>
              <h3 className="text-xs font-semibold text-zinc-200">2. Clone Your Own Voice (Optional)</h3>
              <p className="text-[11px] text-zinc-500 mt-0.5">
                Record 15–30 seconds of your voice or upload a clean MP3/WAV clip to create an instant voice clone.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={cloneName}
                onChange={(e) => setCloneName(e.target.value)}
                placeholder="Voice name (e.g. My Founder Voice)"
                className="flex-1 px-3 py-1.5 rounded-lg bg-[#18181b] border border-white/[0.1] focus:border-indigo-400/60 focus:outline-none text-xs text-zinc-100"
              />
              <button
                type="button"
                onClick={() => void handleToggleRecordSample()}
                className={[
                  'inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors',
                  recordingSample
                    ? 'bg-red-500/20 border-red-400/50 text-red-200'
                    : 'bg-white/[0.05] hover:bg-white/[0.1] border-white/10 text-zinc-200',
                ].join(' ')}
              >
                {recordingSample ? (
                  <>
                    <Square className="w-3 h-3 fill-red-300 text-red-300" />
                    Stop ({sampleSeconds}s)
                  </>
                ) : (
                  <>
                    <Mic className="w-3.5 h-3.5 text-indigo-300" />
                    Record Sample
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-medium text-zinc-200"
              >
                <Upload className="w-3.5 h-3.5" />
                Upload
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="audio/*"
                onChange={handleFileUpload}
                className="hidden"
              />
            </div>

            {sampleLabel && (
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#0d0d10] border border-white/[0.08]">
                <span className="text-[11px] text-zinc-300 truncate">{sampleLabel}</span>
                <button
                  type="button"
                  disabled={cloning || !hasKey}
                  onClick={() => void handleCloneVoice()}
                  className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-[11px] font-semibold text-white"
                >
                  {cloning ? <Loader2 className="w-3 h-3 animate-spin" /> : <Wand2 className="w-3 h-3" />}
                  {cloning ? 'Cloning…' : 'Clone Voice'}
                </button>
              </div>
            )}
          </section>

          {/* 3. Generated Voiceover Preview */}
          {ttsResult && (
            <section className="p-3.5 rounded-xl bg-emerald-500/[0.06] border border-emerald-400/25 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-emerald-200">
                  Voiceover Ready · {(ttsResult.durationMs / 1000).toFixed(1)}s
                </span>
                <span className="text-[11px] text-emerald-300/80">
                  {ttsResult.cueTimestamps.length} actions aligned
                </span>
              </div>
              {previewAudioUrl && (
                <audio controls src={previewAudioUrl} className="w-full h-9" />
              )}
            </section>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-white/[0.08] bg-white/[0.015] flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={synthesizing || autoRecording || !hasKey}
            onClick={() => void handleSynthesize()}
            data-testid="btn-generate-audio"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-medium text-zinc-100 disabled:opacity-50"
          >
            {synthesizing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            {synthesizing ? 'Generating Audio…' : ttsResult ? 'Regenerate Audio' : 'Generate Audio'}
          </button>

          <button
            type="button"
            disabled={synthesizing || autoRecording || !hasKey}
            onClick={() => void handleGenerateVideo()}
            data-testid="btn-generate-synced-video"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-xs font-semibold text-white disabled:opacity-50 shadow-sm"
          >
            {autoRecording ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Film className="w-3.5 h-3.5" />}
            {autoRecording ? 'Recording Synced Video…' : 'Generate Synced Video'}
          </button>
        </div>
      </div>
    </div>
  );
}
