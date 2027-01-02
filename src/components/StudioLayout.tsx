import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  Camera,
  CheckCircle2,
  Circle,
  Crosshair,
  Eye,
  Film,
  Home,
  Loader2,
  Mic,
  MousePointer2,
  Play,
  RefreshCw,
  RotateCcw,
  Settings,
  Sparkles,
  Square,
  Target,
  Wand2,
  X,
  XCircle,
} from 'lucide-react';
import { useStudioStore } from '../store/studio-store';
import { CuePilotLogo } from './CuePilotLogo';
import { evaluateSpringCamera } from '../core/motion-engine';
import { GazeTracker, shouldSuspendGaze } from '../core/gaze-tracker';
import { LiveAudioMonitor } from '../core/live-audio-monitor';
import {
  GrowingSpeechWindow,
  LocalWhisperEngine,
  type LocalWhisperStatus,
} from '../core/local-whisper-stt';
import {
  advanceSpokenWordIndex,
  findTriggeredCueId,
  tokenizeScriptSegments,
} from '../core/teleprompter-tracker';
import { StudioRecorder } from '../core/recorder';
import { StageOverlay } from './StageOverlay';
import { Teleprompter } from './Teleprompter';
import { VoiceoverModal } from './VoiceoverModal';
import { CountdownOverlay } from './CountdownOverlay';
import { WebcamPipOverlay } from './WebcamPipOverlay';
import { ReadinessModal } from './ReadinessModal';
import { EditExportView } from './EditExportView';
import type { CompiledAction, ReadinessStatus, ScriptCue, TTSSynthesisResult } from '../types/schema';

const STAGE_W = 1920;
const STAGE_H = 1080;

type WebviewEl = HTMLElement & {
  src: string;
  getWebContentsId: () => number;
  reload: () => void;
  getURL: () => string;
};

function formatTimer(ms: number): string {
  const safe = Math.max(0, ms);
  const totalSec = Math.floor(safe / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function buildParaphraseForCue(cue: ScriptCue | undefined): string {
  if (!cue) return "let's look at our growth numbers and charts";
  const text = `${cue.rawInstruction} ${cue.anchorText}`.toLowerCase();
  if (text.includes('analytics')) return "let's look at our growth numbers and charts";
  if (text.includes('segment') || text.includes('bars') || text.includes('chart')) {
    return 'check out the segment bars chart right here';
  }
  if (text.includes('mrr') || text.includes('revenue')) {
    return 'check out the revenue growth metric card right here';
  }
  if (text.includes('billing')) return 'now let us open our subscription and invoice page';
  if (text.includes('upgrade')) return 'click the button to upgrade to the pro tier modal';
  if (text.includes('promo') || text.includes('coupon') || text.includes('code')) {
    return 'enter the discount coupon code into the box';
  }
  if (text.includes('setting')) return 'open the account preferences page';
  return `go ahead and ${cue.rawInstruction}`;
}

function formatCueTitle(cue: ScriptCue, action?: CompiledAction): string {
  if (action?.targetLabel) {
    const verb =
      cue.actionType === 'hover'
        ? 'Highlight'
        : cue.actionType === 'type'
          ? 'Type into'
          : cue.actionType === 'scroll'
            ? 'Scroll'
            : cue.actionType === 'zoom_only'
              ? 'Zoom on'
              : 'Click';
    return `${verb} ${action.targetLabel}`;
  }
  const raw = cue.rawInstruction.trim();
  return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : cue.actionType;
}

function summarizeDecision(fired: boolean, reason: string, isNegated?: boolean): string {
  if (fired) return reason;
  if (isNegated) return 'Skipped — sounded like a "don’t click" note.';
  return reason;
}

export function StudioLayout() {
  const mode = useStudioStore((s) => s.mode);
  const url = useStudioStore((s) => s.url);
  const defaultDemoUrl = useStudioStore((s) => s.defaultDemoUrl);
  const webviewReady = useStudioStore((s) => s.webviewReady);
  const scriptMarkdown = useStudioStore((s) => s.scriptMarkdown);
  const cues = useStudioStore((s) => s.cues);
  const segments = useStudioStore((s) => s.segments);
  const compiledActions = useStudioStore((s) => s.compiledActions);
  const activeCueId = useStudioStore((s) => s.activeCueId);
  const completedCueIds = useStudioStore((s) => s.completedCueIds);
  const prepStatus = useStudioStore((s) => s.prepStatus);
  const prepProgress = useStudioStore((s) => s.prepProgress);
  const prepError = useStudioStore((s) => s.prepError);
  const isRecording = useStudioStore((s) => s.isRecording);
  const recordingStartMs = useStudioStore((s) => s.recordingStartMs);
  const recordingDurationMs = useStudioStore((s) => s.recordingDurationMs);
  const timelineEvents = useStudioStore((s) => s.timelineEvents);
  const zoomKeyframes = useStudioStore((s) => s.zoomKeyframes);
  const selectedKeyframeId = useStudioStore((s) => s.selectedKeyframeId);
  const playheadMs = useStudioStore((s) => s.playheadMs);
  const isScrubbing = useStudioStore((s) => s.isScrubbing);
  const cursorFrame = useStudioStore((s) => s.cursorFrame);
  const ripples = useStudioStore((s) => s.ripples);
  const gazePoint = useStudioStore((s) => s.gazePoint);
  const gazeCandidates = useStudioStore((s) => s.gazeCandidates);
  const gazeActive = useStudioStore((s) => s.gazeActive);
  const gazeStatus = useStudioStore((s) => s.gazeStatus);
  const calibrationProfile = useStudioStore((s) => s.calibrationProfile);
  const micRms = useStudioStore((s) => s.micRms);
  const decisionLogs = useStudioStore((s) => s.decisionLogs);
  const lastDecision = useStudioStore((s) => s.lastDecision);
  const conductorBusy = useStudioStore((s) => s.conductorBusy);
  const teleprompterOpen = useStudioStore((s) => s.teleprompterOpen);
  const teleprompterDetached = useStudioStore((s) => s.teleprompterDetached);
  const teleprompterPaused = useStudioStore((s) => s.teleprompterPaused);
  const teleprompterSpeed = useStudioStore((s) => s.teleprompterSpeed);
  const settings = useStudioStore((s) => s.settings);
  const toast = useStudioStore((s) => s.toast);

  const setMode = useStudioStore((s) => s.setMode);
  const setUrl = useStudioStore((s) => s.setUrl);
  const setDefaultDemoUrl = useStudioStore((s) => s.setDefaultDemoUrl);
  const setWebviewAttached = useStudioStore((s) => s.setWebviewAttached);
  const setScriptMarkdown = useStudioStore((s) => s.setScriptMarkdown);
  const upsertCompiledAction = useStudioStore((s) => s.upsertCompiledAction);
  const deleteCue = useStudioStore((s) => s.deleteCue);
  const updateCueZoom = useStudioStore((s) => s.updateCueZoom);
  const mapActions = useStudioStore((s) => s.mapActions);
  const executeAction = useStudioStore((s) => s.executeAction);
  const executeNextCue = useStudioStore((s) => s.executeNextCue);
  const repickElementForCue = useStudioStore((s) => s.repickElementForCue);
  const testGlideClick = useStudioStore((s) => s.testGlideClick);
  const skipActiveCue = useStudioStore((s) => s.skipActiveCue);
  const resetBeatProgress = useStudioStore((s) => s.resetBeatProgress);
  const pruneRipples = useStudioStore((s) => s.pruneRipples);
  const startRecordingState = useStudioStore((s) => s.startRecordingState);
  const stopRecordingState = useStudioStore((s) => s.stopRecordingState);
  const setRecordingDurationMs = useStudioStore((s) => s.setRecordingDurationMs);
  const setPlayheadMs = useStudioStore((s) => s.setPlayheadMs);
  const selectKeyframe = useStudioStore((s) => s.selectKeyframe);
  const addZoomKeyframe = useStudioStore((s) => s.addZoomKeyframe);
  const updateZoomKeyframe = useStudioStore((s) => s.updateZoomKeyframe);
  const deleteZoomKeyframe = useStudioStore((s) => s.deleteZoomKeyframe);
  const setGazePoint = useStudioStore((s) => s.setGazePoint);
  const setGazeCandidates = useStudioStore((s) => s.setGazeCandidates);
  const setGazeActive = useStudioStore((s) => s.setGazeActive);
  const setGazeStatus = useStudioStore((s) => s.setGazeStatus);
  const setMicRms = useStudioStore((s) => s.setMicRms);
  const simulateUtterance = useStudioStore((s) => s.simulateUtterance);
  const evaluateLiveAudio = useStudioStore((s) => s.evaluateLiveAudio);
  const setTeleprompterSpeed = useStudioStore((s) => s.setTeleprompterSpeed);
  const toggleTeleprompterDetached = useStudioStore((s) => s.toggleTeleprompterDetached);
  const toggleTeleprompterPaused = useStudioStore((s) => s.toggleTeleprompterPaused);
  const setSettingsOpen = useStudioStore((s) => s.setSettingsOpen);
  const setExportOpen = useStudioStore((s) => s.setExportOpen);
  const calibratorOpen = useStudioStore((s) => s.calibratorOpen);
  const setCalibratorOpen = useStudioStore((s) => s.setCalibratorOpen);
  const showToast = useStudioStore((s) => s.showToast);

  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const webviewRef = useRef<WebviewEl | null>(null);
  const scriptInputRef = useRef<HTMLTextAreaElement | null>(null);
  const urlInputRef = useRef<HTMLInputElement | null>(null);
  const recorderRef = useRef<StudioRecorder | null>(null);
  const liveAudioRef = useRef<LiveAudioMonitor | null>(null);
  const gazeTrackerRef = useRef<GazeTracker | null>(null);
  const attachedIdRef = useRef<number | null>(null);

  const [stageScale, setStageScale] = useState(0.5);
  const [micCheckActive, setMicCheckActive] = useState(false);
  const micCheckRef = useRef<LiveAudioMonitor | null>(null);
  const [spokenWordIndex, setSpokenWordIndex] = useState(-1);
  const spokenWordIndexRef = useRef(-1);
  spokenWordIndexRef.current = spokenWordIndex;
  const spokenFiredCuesRef = useRef<Set<string>>(new Set());
  const transcriptInFlightRef = useRef(false);
  const lastTranscriptAtRef = useRef(0);
  const localSpeechActiveRef = useRef(false);
  const [localSpeechReady, setLocalSpeechReady] = useState(false);
  const localWhisperRef = useRef<LocalWhisperEngine | null>(null);
  const speechWindowRef = useRef<GrowingSpeechWindow>(new GrowingSpeechWindow());
  const [whisperStatus, setWhisperStatus] = useState<LocalWhisperStatus>('idle');
  const [whisperProgress, setWhisperProgress] = useState(0);
  const [whisperError, setWhisperError] = useState<string | null>(null);
  const [lastHeardText, setLastHeardText] = useState('');
  const whisperReady = whisperStatus === 'ready';
  const [workspaceView, setWorkspaceView] = useState<'record' | 'edit'>('record');
  const [readinessStatus, setReadinessStatus] = useState<ReadinessStatus | null>(null);
  const [readinessOpen, setReadinessOpen] = useState(false);
  const readinessAutoOpenedRef = useRef(false);
  const transcribeErrorShownRef = useRef(false);
  const [generatingScript, setGeneratingScript] = useState(false);
  const [voiceoverOpen, setVoiceoverOpen] = useState(false);
  const [webcamPipEnabled, setWebcamPipEnabled] = useState(false);
  const [pickingInsertKind, setPickingInsertKind] = useState<'click' | 'zoom' | 'type' | null>(null);

  // Cancel active on-page element picker when pressing Escape in the Studio host window
  useEffect(() => {
    if (!pickingInsertKind) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        void window.cuepilot?.cancelPickElement?.();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [pickingInsertKind]);
  const [countdownVal, setCountdownVal] = useState<number | null>(null);
  const countdownTimerRef = useRef<number | null>(null);
  const [urlDraft, setUrlDraft] = useState('');
  const [urlFocused, setUrlFocused] = useState(false);
  const [simInput, setSimInput] = useState('');
  const [recElapsedMs, setRecElapsedMs] = useState(0);

  const actionByCue = useMemo(
    () => new Map(compiledActions.map((a) => [a.cueId, a])),
    [compiledActions],
  );
  const completedSet = useMemo(() => new Set(completedCueIds), [completedCueIds]);
  const activeCue = useMemo(
    () => cues.find((c) => c.id === activeCueId) ?? cues.find((c) => !completedSet.has(c.id)),
    [cues, activeCueId, completedSet],
  );
  const verifiedCount = useMemo(
    () => compiledActions.filter((a) => a.verified).length,
    [compiledActions],
  );
  const isMapped = cues.length > 0 && verifiedCount > 0;
  const hasTakeData = timelineEvents.length > 0 || zoomKeyframes.length > 0 || recordingDurationMs > 0;
  const isSampleApp = !url || url.includes('demo-saas/index.html');

  // Determine active step for 1 → 2 → 3 stepper
  const activeStep = isRecording ? 3 : isMapped ? 3 : cues.length > 0 ? 2 : 1;

  // Fetch default demo URL from Electron main on mount
  useEffect(() => {
    let active = true;
    const initUrl = async () => {
      try {
        const demoUrl = await window.cuepilot?.getDefaultDemoUrl?.();
        if (active && demoUrl) {
          setDefaultDemoUrl(demoUrl);
          setUrl(demoUrl);
          setUrlDraft(demoUrl);
        }
      } catch {
        // Ignore outside Electron
      }
    };
    void initUrl();
    return () => {
      active = false;
    };
  }, [setDefaultDemoUrl, setUrl]);

  // Compute optimal 16:9 scale for locked 1920x1080 <webview>
  useEffect(() => {
    const el = stageContainerRef.current;
    if (!el) return;
    const update = () => {
      const padX = 40;
      const padY = 40;
      const availW = Math.max(320, el.clientWidth - padX);
      const availH = Math.max(180, el.clientHeight - padY);
      setStageScale(Math.min(availW / STAGE_W, availH / STAGE_H));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Attach <webview> webContentsId to CDP Controller on dom-ready
  useEffect(() => {
    const wv = webviewRef.current;
    if (!wv || !url) return;

    const handleDomReady = async () => {
      try {
        const wcId = wv.getWebContentsId();
        if (!wcId) return;
        setWebviewAttached(true, true);
        if (attachedIdRef.current !== wcId && window.cuepilot?.attachWebview) {
          attachedIdRef.current = wcId;
          const res = await window.cuepilot.attachWebview(wcId);
          if (res.defaultDemoUrl && !defaultDemoUrl) {
            setDefaultDemoUrl(res.defaultDemoUrl);
          }
        }
        const liveUrl = wv.getURL?.();
        if (liveUrl) setUrlDraft(liveUrl);
      } catch {
        // wait for next load event
      }
    };

    const handleDidNavigate = () => {
      try {
        const liveUrl = wv.getURL?.();
        if (liveUrl) setUrlDraft(liveUrl);
      } catch {
        // ignore
      }
    };

    wv.addEventListener('dom-ready', handleDomReady);
    wv.addEventListener('did-navigate', handleDidNavigate);
    wv.addEventListener('did-finish-load', handleDomReady);
    return () => {
      wv.removeEventListener('dom-ready', handleDomReady);
      wv.removeEventListener('did-navigate', handleDidNavigate);
      wv.removeEventListener('did-finish-load', handleDomReady);
    };
  }, [url, defaultDemoUrl, setDefaultDemoUrl, setWebviewAttached]);

  // Prune finished click ripple animations
  useEffect(() => {
    if (ripples.length === 0) return;
    const t = window.setInterval(pruneRipples, 200);
    return () => window.clearInterval(t);
  }, [ripples.length, pruneRipples]);

  const scriptTokens = useMemo(() => tokenizeScriptSegments(segments), [segments]);

  const applySpokenTranscript = useCallback(
    (transcript: string) => {
      const cleaned = transcript.trim();
      if (!cleaned || scriptTokens.length === 0) return;
      setLastHeardText(cleaned.length > 48 ? `…${cleaned.slice(-47)}` : cleaned);
      setSpokenWordIndex((prev) => {
        const nextIdx = advanceSpokenWordIndex(scriptTokens, prev, transcript);
        if (nextIdx > prev) {
          const store = useStudioStore.getState();
          const cueId = findTriggeredCueId(
            store.segments,
            nextIdx,
            store.completedCueIds,
            transcript,
          );
          if (cueId && !spokenFiredCuesRef.current.has(cueId)) {
            const action = store.compiledActions.find((a) => a.cueId === cueId);
            if (action) {
              spokenFiredCuesRef.current.add(cueId);
              void store.executeAction(action, { advanceBeat: true });
            }
          }
        }
        return nextIdx;
      });
    },
    [scriptTokens],
  );

  // Readiness polling (mic, camera, native speech) + one-time first-run ReadinessModal
  const refreshReadiness = useCallback(async () => {
    if (!window.cuepilot?.getReadinessStatus) return;
    try {
      const next = await window.cuepilot.getReadinessStatus();
      setReadinessStatus(next);
      const isAutomated =
        (typeof window !== 'undefined' && Boolean(window.navigator?.webdriver)) ||
        (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || ''));
      if (!isAutomated && !readinessAutoOpenedRef.current) {
        const micOk = next.micStatus === 'granted';
        const speechOk = Boolean(next.nativeSpeechAvailable || localWhisperRef.current?.getStatus() === 'ready');
        if (!micOk || !speechOk) {
          readinessAutoOpenedRef.current = true;
          setReadinessOpen(true);
        }
      }
    } catch {
      // Ignore outside Electron
    }
  }, []);

  useEffect(() => {
    void refreshReadiness();
    const onFocus = () => void refreshReadiness();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refreshReadiness]);

  const handleRequestMicFromReadiness = useCallback(async () => {
    try {
      await window.cuepilot?.ensureMicrophonePermission?.();
      // Also pre-authorize Microphone inside CuePilotSpeech.app so macOS never prompts mid-recording
      if (readinessStatus?.platform === 'darwin') {
        await window.cuepilot?.requestNativeSpeechPermission?.();
      }
    } finally {
      await refreshReadiness();
    }
  }, [readinessStatus?.platform, refreshReadiness]);

  const handleRequestNativeSpeechFromReadiness = useCallback(async () => {
    try {
      const res = await window.cuepilot?.requestNativeSpeechPermission?.();
      if (res?.granted) {
        showToast('Apple Speech Recognition enabled (~80ms real-time tracking)!', 'success');
      } else {
        showToast(
          'Enable Speech Recognition in System Settings → Privacy & Security → Speech Recognition, then click Refresh.',
          'warning',
        );
      }
    } finally {
      await refreshReadiness();
    }
  }, [refreshReadiness, showToast]);

  const ensureWhisperEngine = useCallback(() => {
    if (!localWhisperRef.current) {
      localWhisperRef.current = new LocalWhisperEngine({
        onStatus: (status, detail) => {
          setWhisperStatus(status);
          if (status === 'ready') {
            setWhisperProgress(100);
            setWhisperError(null);
          } else if (status === 'error') {
            setWhisperError(detail || 'Failed to load Whisper model');
          } else if (status === 'loading') {
            setWhisperError(null);
          }
        },
        onProgress: (pct) => {
          setWhisperProgress(pct);
        },
      });
    }
    return localWhisperRef.current;
  }, []);

  const handleDownloadWhisper = useCallback(() => {
    const engine = ensureWhisperEngine();
    void engine.ensureLoaded();
  }, [ensureWhisperEngine]);

  // Pre-load the offline Whisper ONNX model silently in the background on non-macOS (or when native helper unavailable)
  useEffect(() => {
    if (typeof window === 'undefined' || window.navigator?.webdriver) return;
    if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '')) return;

    const timer = window.setTimeout(() => {
      const engine = ensureWhisperEngine();
      void engine.ensureLoaded();
    }, 1800);

    return () => window.clearTimeout(timer);
  }, [ensureWhisperEngine]);

  // Reset spoken word tracking when script changes or a new recording starts
  useEffect(() => {
    setSpokenWordIndex(-1);
  }, [scriptMarkdown]);

  const isRecordingRef = useRef(isRecording);
  isRecordingRef.current = isRecording;

  // Primary: 100% free, local on-device macOS Speech Recognition
  // Pre-warms during the 3-2-1 countdown so speech detection is already hot at millisecond 0 of recording!
  const speechShouldRun =
    (isRecording || countdownVal !== null) &&
    !teleprompterPaused &&
    mode === 'scripted' &&
    scriptTokens.length > 0;

  useEffect(() => {
    if (!speechShouldRun) {
      localSpeechActiveRef.current = false;
      setLocalSpeechReady(false);
      void window.cuepilot?.stopLocalSpeechRecognizer?.();
      return;
    }
    if (!window.cuepilot?.startLocalSpeechRecognizer) return;

    let active = true;
    const off = window.cuepilot.onLocalSpeechEvent?.((ev) => {
      if (!active || !ev) return;
      if (ev.event === 'ready') {
        localSpeechActiveRef.current = true;
        setLocalSpeechReady(true);
      } else if (ev.event === 'transcript' && ev.text) {
        localSpeechActiveRef.current = true;
        setLocalSpeechReady(true);
        // Only highlight words & trigger cues once recording actually begins (ignore countdown pre-warm audio)
        if (isRecordingRef.current) {
          applySpokenTranscript(ev.text);
        }
      } else if (ev.event === 'error') {
        localSpeechActiveRef.current = false;
        setLocalSpeechReady(false);
        if (ev.message) {
          showToast(ev.message, 'warning');
        }
      }
    });

    const uniqueHints = Array.from(new Set(scriptTokens.map((t) => t.raw))).slice(0, 60);
    void window.cuepilot.startLocalSpeechRecognizer({ hints: uniqueHints }).then((res) => {
      if (active && res && !res.ok) {
        localSpeechActiveRef.current = false;
      }
    });

    return () => {
      active = false;
      localSpeechActiveRef.current = false;
      off?.();
      void window.cuepilot?.stopLocalSpeechRecognizer?.();
    };
  }, [speechShouldRun, scriptTokens, applySpokenTranscript, showToast]);

  // Browser-only Web Speech API fallback (skipped in Electron where Google Speech API key is absent,
  // avoiding chunked_data_pipe_upload_data_stream Error -2 log spam)
  useEffect(() => {
    if (typeof window.cuepilot?.startLocalSpeechRecognizer === 'function') return;
    if (!isRecording || teleprompterPaused || mode !== 'scripted' || scriptTokens.length === 0) {
      return;
    }

    const SpeechRecognitionCtor =
      (window as unknown as { SpeechRecognition?: any; webkitSpeechRecognition?: any })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: any }).webkitSpeechRecognition;
    if (!SpeechRecognitionCtor) return;

    let active = true;
    const recognition = new SpeechRecognitionCtor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-US';

    recognition.onresult = (event: any) => {
      if (!active) return;
      let transcript = '';
      for (let i = Math.max(0, event.resultIndex - 1); i < event.results.length; i++) {
        transcript += ` ${event.results[i]?.[0]?.transcript || ''}`;
      }
      applySpokenTranscript(transcript);
    };

    recognition.onerror = () => {
      // Electron lacks Chrome's Speech API key; Gemini Flash audio transcription handles tracking.
    };

    recognition.onend = () => {
      if (!active) return;
      try {
        recognition.start();
      } catch {
        // ignore restart race
      }
    };

    try {
      recognition.start();
    } catch {
      // ignore startup error
    }

    return () => {
      active = false;
      try {
        recognition.onend = null;
        recognition.stop();
      } catch {
        // ignore stop error
      }
    };
  }, [isRecording, teleprompterPaused, mode, scriptTokens, applySpokenTranscript]);

  // Sync teleprompter state to floating Electron window
  useEffect(() => {
    window.cuepilot?.syncTeleprompterState?.({
      segments,
      activeCueId,
      completedCueIds,
      isRecording,
      scrollSpeed: teleprompterSpeed,
      micRms,
      spokenWordIndex,
    });
  }, [segments, activeCueId, completedCueIds, isRecording, teleprompterSpeed, micRms, spokenWordIndex, teleprompterDetached]);

  // Recording elapsed timer
  useEffect(() => {
    if (!isRecording) {
      setRecElapsedMs(0);
      return;
    }
    const id = window.setInterval(() => {
      const elapsed = Math.max(0, Date.now() - recordingStartMs);
      setRecElapsedMs(elapsed);
      setRecordingDurationMs(elapsed);
    }, 100);
    return () => window.clearInterval(id);
  }, [isRecording, recordingStartMs, setRecordingDurationMs]);

  // Pre-recording toolbar Mic Check monitor (auto-stops when recording starts)
  useEffect(() => {
    if (!micCheckActive || isRecording) {
      micCheckRef.current?.stop();
      micCheckRef.current = null;
      if (!isRecording) setMicRms(0);
      if (isRecording && micCheckActive) setMicCheckActive(false);
      return;
    }

    let cancelled = false;
    const startCheck = async () => {
      if (window.cuepilot?.ensureMicrophonePermission) {
        try {
          const perm = await window.cuepilot.ensureMicrophonePermission();
          if (!perm.granted) {
            if (!cancelled) {
              setMicCheckActive(false);
              showToast('Enable microphone permission in System Settings to test mic.', 'warning');
            }
            return;
          }
        } catch {
          // continue
        }
      }
      if (cancelled) return;

      const monitor = new LiveAudioMonitor(
        {
          onRms: (rms) => {
            if (!cancelled) setMicRms(rms);
          },
          onChunk: () => {
            // Mic check only meters level; does not trigger actions.
          },
          onError: (err) => {
            if (!cancelled) {
              setMicCheckActive(false);
              showToast(`Mic check failed: ${err.message}`, 'warning');
            }
          },
        },
        { deviceId: settings.micDeviceId },
      );
      micCheckRef.current = monitor;
      await monitor.start();
    };

    void startCheck();

    return () => {
      cancelled = true;
      micCheckRef.current?.stop();
      micCheckRef.current = null;
    };
  }, [micCheckActive, isRecording, settings.micDeviceId, setMicRms, showToast]);

  // Live microphone monitoring & Decisions API chunk streaming while recording
  useEffect(() => {
    if (!isRecording) {
      liveAudioRef.current?.stop();
      liveAudioRef.current = null;
      return;
    }

    speechWindowRef.current.reset();
    const monitor = new LiveAudioMonitor(
      {
        onRms: (rms) => setMicRms(rms),
        onPcm16k: (samples16k, rms) => {
          const state = useStudioStore.getState();
          if (state.mode !== 'scripted' || state.teleprompterPaused) return;
          // 1. macOS native on-device SFSpeechRecognizer handles tracking when authorized
          if (localSpeechActiveRef.current) return;

          // 2. Textream-style 24s growing utterance window -> FP32-encoder Local Whisper ONNX/WASM
          const windowSamples = speechWindowRef.current.push(samples16k, rms);
          if (!windowSamples) return;
          if (transcriptInFlightRef.current) return;
          if (localWhisperRef.current?.getStatus() !== 'ready') return;

          transcriptInFlightRef.current = true;
          lastTranscriptAtRef.current = Date.now();
          void localWhisperRef.current
            .transcribeFloat32(windowSamples)
            .then((localText) => {
              if (localText) {
                applySpokenTranscript(localText);
              }
            })
            .catch(() => {
              // ignore transient transcription failures
            })
            .finally(() => {
              transcriptInFlightRef.current = false;
            });
        },
        onChunk: (wavBase64) => {
          const state = useStudioStore.getState();
          if (
            state.mode === 'freestyle' &&
            !state.settings.simulationMode &&
            state.settings.geminiApiKey
          ) {
            void evaluateLiveAudio(wavBase64);
          }
        },
        onError: (err) => {
          showToast(
            `Microphone unavailable: ${err.message}. Use Try Voice Cue or check macOS Mic permissions.`,
            'warning',
          );
        },
      },
      { deviceId: settings.micDeviceId },
    );
    liveAudioRef.current = monitor;
    void monitor.start();

    return () => {
      monitor.stop();
      liveAudioRef.current = null;
    };
  }, [isRecording, settings.micDeviceId, setMicRms, evaluateLiveAudio, showToast, scriptTokens, applySpokenTranscript]);

  // Enforce strict gaze suspension rule & manage GazeTracker / candidate polling
  const experimentalGazeEnabled = Boolean(settings.experimentalGazeMode);
  const gazeSuspended = !experimentalGazeEnabled || shouldSuspendGaze(mode, teleprompterOpen);
  useEffect(() => {
    if (gazeSuspended && gazeActive) {
      setGazeActive(false);
      setGazeStatus('Paused while Teleprompter is active');
    }
  }, [gazeSuspended, gazeActive, setGazeActive, setGazeStatus]);

  useEffect(() => {
    const shouldRunGaze =
      experimentalGazeEnabled &&
      ((mode === 'freestyle' && gazeActive && !gazeSuspended) || calibratorOpen);
    if (!shouldRunGaze) {
      gazeTrackerRef.current?.stop?.();
      gazeTrackerRef.current = null;
      return;
    }

    const tracker = new GazeTracker({
      onGaze: (pt) => setGazePoint({ x: pt.x, y: pt.y }),
      onCandidates: (cands) => setGazeCandidates(cands),
      onStatusChange: (_status, detail) =>
        setGazeStatus(detail || 'Move pointer over stage to preview spotlight'),
    });
    tracker.updateContext(calibratorOpen ? 'freestyle' : mode, calibratorOpen ? false : teleprompterOpen);
    if (calibrationProfile) {
      tracker.setProfile(calibrationProfile);
    }
    gazeTrackerRef.current = tracker;
    void tracker.start().catch(() => {
      setGazeStatus('Move pointer over stage to preview spotlight');
    });

    return () => {
      tracker.stop();
      gazeTrackerRef.current = null;
    };
  }, [experimentalGazeEnabled, mode, gazeActive, gazeSuspended, calibratorOpen, teleprompterOpen, calibrationProfile, setGazePoint, setGazeCandidates, setGazeStatus]);

  // Fallback 10Hz DOM candidate polling in Hands-Free Gaze Mode
  useEffect(() => {
    if (!experimentalGazeEnabled || mode !== 'freestyle' || !gazeActive || gazeSuspended || !webviewReady) return;
    let cancelled = false;
    const poll = async () => {
      if (cancelled || !window.cuepilot?.getElementsInRadius) return;
      try {
        const cands = await window.cuepilot.getElementsInRadius(gazePoint.x, gazePoint.y, 200);
        if (!cancelled) {
          setGazeCandidates(cands);
        }
      } catch {
        // ignore transient errors
      }
    };
    void poll();
    const id = window.setInterval(poll, 140);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [mode, gazeActive, gazeSuspended, webviewReady, gazePoint.x, gazePoint.y, setGazeCandidates]);

  // Navigate helper
  const handleNavigate = useCallback(
    async (targetUrl: string) => {
      const cleaned = targetUrl.trim();
      if (!cleaned) return;
      const finalUrl = /^https?:\/\//i.test(cleaned) || cleaned.startsWith('file://')
        ? cleaned
        : `https://${cleaned}`;
      setUrl(finalUrl);
      setUrlDraft(finalUrl);
      setUrlFocused(false);
      urlInputRef.current?.blur();
      try {
        await window.cuepilot?.navigate?.(finalUrl);
      } catch {
        if (webviewRef.current) {
          webviewRef.current.src = finalUrl;
        }
      }
    },
    [setUrl],
  );

  // Quick-insert helper for script textarea
  const insertSnippet = (snippet: string) => {
    const el = scriptInputRef.current;
    if (!el) {
      setScriptMarkdown(`${scriptMarkdown.trimEnd()} ${snippet}`);
      return;
    }
    const start = el.selectionStart ?? scriptMarkdown.length;
    const end = el.selectionEnd ?? scriptMarkdown.length;
    const prefix = start > 0 && !/\s/.test(scriptMarkdown[start - 1]) ? ' ' : '';
    const next = `${scriptMarkdown.slice(0, start)}${prefix}${snippet}${scriptMarkdown.slice(end)}`;
    setScriptMarkdown(next);
    window.requestAnimationFrame(() => {
      el.focus();
      const cursor = start + prefix.length + snippet.length;
      el.setSelectionRange(cursor, cursor);
    });
  };

  // Pick a real element on the live page, insert the action cue into the script, and mark it Ready immediately
  const handlePickAndInsertAction = async (kind: 'click' | 'zoom' | 'type') => {
    const fallbackSnippet =
      kind === 'click'
        ? '[click Button Name, zoom 1.6x]'
        : kind === 'zoom'
          ? '[zoom 1.6x on Section]'
          : '[type "text" into Field]';

    if (!window.cuepilot?.pickElement) {
      insertSnippet(fallbackSnippet);
      return;
    }

    setPickingInsertKind(kind);
    showToast(`Click any element on the page to add this ${kind} action (Esc to cancel)`, 'info');
    try {
      const picked = await window.cuepilot.pickElement();
      if (!picked) {
        showToast('Element pick cancelled', 'info');
        return;
      }

      const rawLabel = (picked.label || picked.selector || 'Element')
        .replace(/[\[\]\r\n]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 40);

      const snippet =
        kind === 'click'
          ? `[click ${rawLabel}, zoom 1.6x]`
          : kind === 'zoom'
            ? `[zoom 1.6x on ${rawLabel}]`
            : `[type "your text" into ${rawLabel}, zoom 1.5x]`;

      const beforeIds = new Set(useStudioStore.getState().cues.map((c) => c.id));
      insertSnippet(snippet);

      // Find the newly parsed cue and attach its verified selector + bounding box immediately
      const afterCues = useStudioStore.getState().cues;
      const addedCue =
        afterCues.find((c) => !beforeIds.has(c.id)) ?? afterCues[afterCues.length - 1];
      if (addedCue) {
        const cx = picked.boundingBox.x + picked.boundingBox.width / 2;
        const cy = picked.boundingBox.y + picked.boundingBox.height / 2;
        upsertCompiledAction({
          cueId: addedCue.id,
          actionType: kind === 'zoom' ? 'zoom_only' : kind,
          selector: picked.selector,
          boundingBox: picked.boundingBox,
          fallbackCoords: { x: cx, y: cy },
          zoomLevel: kind === 'type' ? 1.5 : 1.6,
          textToType: kind === 'type' ? 'your text' : undefined,
          verified: true,
          targetLabel: rawLabel,
        });
      }
      showToast(`Added ${kind} action on "${rawLabel}"`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`Could not pick element: ${msg}`, 'error');
    } finally {
      setPickingInsertKind(null);
    }
  };

  // Automated synced video recording driven by ElevenLabs TTS audio + aligned cue timestamps
  const handleAutoRecordSyncedVideo = async (tts: TTSSynthesisResult) => {
    if (isRecording) {
      showToast('Stop the current recording before generating a synced AI video.', 'warning');
      return;
    }

    let audioBlob: Blob | undefined;
    let audioUrl: string | null = null;
    if (tts.audioBase64) {
      const cleaned = tts.audioBase64.replace(/^data:audio\/[^;]+;base64,/, '');
      const bytes = Uint8Array.from(atob(cleaned), (c) => c.charCodeAt(0));
      audioBlob = new Blob([bytes], { type: tts.mimeType || 'audio/mpeg' });
      audioUrl = URL.createObjectURL(audioBlob);
    }

    resetBeatProgress();
    setSpokenWordIndex(-1);
    spokenFiredCuesRef.current.clear();

    const startMs = Date.now();
    startRecordingState(startMs);
    const wcId = webviewRef.current?.getWebContentsId?.() ?? 0;
    const rec = new StudioRecorder();
    recorderRef.current = rec;
    try {
      await rec.start(wcId);
    } catch {
      // Snapshot/fallback recording still works
    }

    showToast(
      `Auto-recording synced ${(tts.durationMs / 1000).toFixed(1)}s demo with ElevenLabs voiceover…`,
      'info',
    );

    const timers: number[] = [];
    const actionsByCue = new Map(
      useStudioStore.getState().compiledActions.map((a) => [a.cueId, a]),
    );
    for (const ct of tts.cueTimestamps) {
      const action = actionsByCue.get(ct.cueId);
      if (!action) continue;
      const delay = Math.max(150, ct.timestampMs);
      timers.push(
        window.setTimeout(() => {
          void useStudioStore.getState().executeAction(action, { advanceBeat: true });
        }, delay),
      );
    }

    const totalMs = Math.max(1800, tts.durationMs + 450);
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      if (audioUrl) {
        const audio = new Audio(audioUrl);
        audio.onended = () => window.setTimeout(done, 350);
        audio.onerror = () => window.setTimeout(done, totalMs);
        void audio.play().catch(() => {
          window.setTimeout(done, totalMs);
        });
      }
      window.setTimeout(done, totalMs + 1200);
    });

    for (const t of timers) window.clearTimeout(t);
    if (audioUrl) URL.revokeObjectURL(audioUrl);

    try {
      const session = await recorderRef.current?.stop();
      const storeEvents = useStudioStore.getState().timelineEvents;
      const mergedSession = session
        ? {
            ...session,
            durationMs: Math.max(session.durationMs, tts.durationMs),
            audioBlob: audioBlob ?? session.audioBlob,
            events: session.events.length >= storeEvents.length ? session.events : storeEvents,
          }
        : null;
      stopRecordingState(mergedSession?.durationMs ?? tts.durationMs, mergedSession);
      recorderRef.current = null;
      showToast('Synced AI voiceover video recorded — ready to polish & export!', 'success');
      setWorkspaceView('edit');
    } catch {
      stopRecordingState(tts.durationMs, null);
      recorderRef.current = null;
      showToast('Auto-recording finished', 'info');
    }
  };

  const beginRecordingNow = async () => {
    const startMs = Date.now();
    setSpokenWordIndex(-1);
    setLastHeardText('');
    spokenFiredCuesRef.current.clear();
    transcribeErrorShownRef.current = false;
    startRecordingState(startMs);
    try {
      const wcId = webviewRef.current?.getWebContentsId?.() ?? 0;
      const rec = new StudioRecorder();
      recorderRef.current = rec;
      await rec.start(wcId);
      showToast('Recording started — speak naturally to advance your script', 'info');
    } catch {
      recorderRef.current = null;
      showToast('Recording started (snapshot mode)', 'info');
    }
  };

  const cancelCountdown = () => {
    if (countdownTimerRef.current) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    setCountdownVal(null);
  };

  const skipCountdownAndStart = () => {
    void beginRecordingNow();
    cancelCountdown();
  };

  // Start / stop clean viewport recording
  const handleToggleRecord = async () => {
    if (countdownVal !== null) {
      cancelCountdown();
      return;
    }
    if (isRecording) {
      try {
        const session = await recorderRef.current?.stop();
        const storeEvents = useStudioStore.getState().timelineEvents;
        const mergedSession = session
          ? {
              ...session,
              events: session.events.length >= storeEvents.length ? session.events : storeEvents,
            }
          : null;
        stopRecordingState(mergedSession?.durationMs ?? recElapsedMs, mergedSession);
        recorderRef.current = null;
        showToast(
          `Saved ${((mergedSession?.durationMs ?? recElapsedMs) / 1000).toFixed(1)}s recording — polish & export`,
          'success',
        );
        setWorkspaceView('edit');
      } catch {
        stopRecordingState(recElapsedMs, null);
        recorderRef.current = null;
        showToast('Recording stopped', 'warning');
      }
      return;
    }

    // Ensure we are in Record view before starting a take
    if (workspaceView !== 'record') {
      setWorkspaceView('record');
    }

    // Check BOTH Electron Mic AND CuePilotSpeech.app Mic + Speech BEFORE starting countdown/recording,
    // so macOS NEVER pops up a permission prompt mid-recording!
    if (window.cuepilot?.getReadinessStatus) {
      try {
        const ready = await window.cuepilot.getReadinessStatus();
        setReadinessStatus(ready);
        if (ready.micStatus !== 'granted') {
          setReadinessOpen(true);
          showToast('Grant Microphone access in Pre-Flight Readiness before recording.', 'warning');
          return;
        }
      } catch {
        // Fall through if IPC unavailable
      }
    } else if (window.cuepilot?.ensureMicrophonePermission) {
      try {
        const perm = await window.cuepilot.ensureMicrophonePermission();
        if (!perm.granted) {
          void refreshReadiness();
          setReadinessOpen(true);
          showToast('Enable microphone permission in Pre-Flight Readiness, then press Record.', 'warning');
          return;
        }
      } catch {
        // Fall through if IPC unavailable
      }
    }

    if (settings.showCountdown !== false && typeof window !== 'undefined' && !window.navigator?.webdriver) {
      let remaining = 3;
      setCountdownVal(remaining);
      countdownTimerRef.current = window.setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          // Flip isRecording=true BEFORE clearing countdownVal so speechShouldRun never dips to false!
          void beginRecordingNow();
          cancelCountdown();
        } else {
          setCountdownVal(remaining);
        }
      }, 900);
      return;
    }

    await beginRecordingNow();
  };

  // Voice cue test send
  const handleSendSim = async (text?: string) => {
    const payload = (text ?? simInput).trim();
    if (!payload) return;
    if (!text) setSimInput('');
    await simulateUtterance(payload);
  };

  // Pointer-to-gaze mapping inside stage wrapper (Hands-Free fallback)
  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (mode !== 'freestyle' || !gazeActive) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(STAGE_W, ((e.clientX - rect.left) / Math.max(1, rect.width)) * STAGE_W));
    const y = Math.max(0, Math.min(STAGE_H, ((e.clientY - rect.top) / Math.max(1, rect.height)) * STAGE_H));
    setGazePoint({ x, y });
    gazeTrackerRef.current?.setSimulatedPoint(x, y);
  };

  // Live or scrubbed spring-camera preview transform
  const previewCamera = useMemo(() => {
    if (isScrubbing && zoomKeyframes.length > 0) {
      return evaluateSpringCamera(zoomKeyframes, playheadMs, 'smooth');
    }
    if (cursorFrame.zoomLevel > 1.02) {
      return {
        zoom: cursorFrame.zoomLevel,
        centerX: cursorFrame.focusX,
        centerY: cursorFrame.focusY,
      };
    }
    return null;
  }, [isScrubbing, zoomKeyframes, playheadMs, cursorFrame]);

  const stageTransformStyle = useMemo<React.CSSProperties>(() => {
    if (!previewCamera || previewCamera.zoom <= 1.01) {
      return {
        transform: 'scale(1) translate3d(0px, 0px, 0px)',
        transformOrigin: '0 0',
        transition: isScrubbing ? 'none' : 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)',
      };
    }
    const z = previewCamera.zoom;
    const halfW = STAGE_W / (2 * z);
    const halfH = STAGE_H / (2 * z);
    const clampedX = Math.max(halfW, Math.min(STAGE_W - halfW, previewCamera.centerX));
    const clampedY = Math.max(halfH, Math.min(STAGE_H - halfH, previewCamera.centerY));
    const tx = STAGE_W / 2 - clampedX * z;
    const ty = STAGE_H / 2 - clampedY * z;
    return {
      transform: `translate3d(${tx}px, ${ty}px, 0px) scale(${z})`,
      transformOrigin: '0 0',
      transition: isScrubbing ? 'none' : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
    };
  }, [previewCamera, isScrubbing]);

  const handlePreviewCue = async (action: CompiledAction) => {
    await executeAction(action, { advanceBeat: false });
  };

  const displayAddress = urlFocused
    ? urlDraft
    : isSampleApp
      ? 'Sample App — Acme Cloud'
      : urlDraft.replace(/^https?:\/\//i, '');

  const friendlyGazeStatus = gazeStatus.includes('face_landmarker')
    ? 'Move pointer over stage to preview spotlight'
    : gazeStatus;

  const micReady = readinessStatus ? readinessStatus.micStatus === 'granted' : true;
  const speechReadyForUi = Boolean(
    readinessStatus?.nativeSpeechAvailable || localSpeechReady || whisperReady,
  );
  const coreReady = micReady && (readinessStatus ? speechReadyForUi : true);

  return (
    <div className="h-screen w-screen bg-[#121215] text-zinc-100 flex flex-col overflow-hidden">
      {/* Unified macOS Titlebar */}
      <header className="h-[46px] shrink-0 pr-3.5 pl-[88px] bg-[#141418]/90 backdrop-blur-xl border-b border-white/[0.07] flex items-center justify-between gap-4 app-drag select-none">
        {/* Left: Calm wordmark + Record | Edit segmented toggle */}
        <div className="flex items-center gap-3 shrink-0">
          <div className="flex items-center gap-2">
            <CuePilotLogo size={18} className="shrink-0" />
            <span className="text-[13px] font-semibold tracking-[-0.015em] text-zinc-100">
              CuePilot
            </span>
          </div>

          <div className="inline-flex rounded-[8px] bg-white/[0.06] p-0.5 app-no-drag" role="tablist" aria-label="Studio workspace view">
            <button
              type="button"
              role="tab"
              aria-selected={workspaceView === 'record'}
              data-testid="tab-view-record"
              onClick={() => setWorkspaceView('record')}
              className={[
                'px-2.5 py-1 rounded-[6px] text-[11.5px] font-medium transition-colors',
                workspaceView === 'record'
                  ? 'bg-white/[0.14] text-white shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200',
              ].join(' ')}
            >
              Record
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={workspaceView === 'edit'}
              data-testid="tab-view-edit"
              onClick={() => setWorkspaceView('edit')}
              className={[
                'px-2.5 py-1 rounded-[6px] text-[11.5px] font-medium transition-colors inline-flex items-center gap-1.5',
                workspaceView === 'edit'
                  ? 'bg-white/[0.14] text-white shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200',
              ].join(' ')}
            >
              <Film className="w-3 h-3 opacity-80" />
              Edit
              {hasTakeData && (
                <span className="w-1.5 h-1.5 rounded-full bg-indigo-400" aria-hidden="true" />
              )}
            </button>
          </div>

          {experimentalGazeEnabled && workspaceView === 'record' && (
            <div className="inline-flex rounded-[8px] bg-white/[0.06] p-0.5 app-no-drag">
              <button
                type="button"
                data-testid="mode-scripted"
                onClick={() => setMode('scripted')}
                className={[
                  'px-2.5 py-1 rounded-[6px] text-[11.5px] font-medium transition-colors',
                  mode === 'scripted'
                    ? 'bg-white/[0.14] text-white shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200',
                ].join(' ')}
              >
                Scripted
              </button>
              <button
                type="button"
                data-testid="mode-freestyle"
                onClick={() => setMode('freestyle')}
                className={[
                  'px-2.5 py-1 rounded-[6px] text-[11.5px] font-medium transition-colors inline-flex items-center gap-1.5',
                  mode === 'freestyle'
                    ? 'bg-white/[0.14] text-white shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200',
                ].join(' ')}
              >
                <Eye className="w-3 h-3 opacity-80" />
                Hands-Free Gaze
              </button>
            </div>
          )}
        </div>

        {/* Center: Safari-style target URL pill (Record view) or Edit header */}
        {workspaceView === 'record' ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleNavigate(urlDraft);
            }}
            className="flex-1 max-w-[400px] w-full app-no-drag"
          >
            <div
              className={[
                'h-7 px-1.5 rounded-lg flex items-center gap-1 border transition-colors',
                urlFocused
                  ? 'bg-[#0d0d10] border-indigo-400/50'
                  : 'bg-white/[0.05] hover:bg-white/[0.08] border-white/[0.06]',
              ].join(' ')}
            >
              <button
                type="button"
                onClick={() => defaultDemoUrl && void handleNavigate(defaultDemoUrl)}
                className="p-1 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07] shrink-0"
                title="Open Sample App (Acme Cloud)"
                aria-label="Open sample app"
              >
                <Home className="w-3 h-3" />
              </button>
              <input
                ref={urlInputRef}
                type="text"
                value={displayAddress}
                onFocus={() => {
                  setUrlFocused(true);
                  window.requestAnimationFrame(() => urlInputRef.current?.select());
                }}
                onBlur={() => setUrlFocused(false)}
                onChange={(e) => setUrlDraft(e.target.value)}
                placeholder="Enter website URL…"
                className="flex-1 min-w-0 bg-transparent focus:outline-none text-[11.5px] text-center text-zinc-300 placeholder:text-zinc-500"
                aria-label="Target page URL"
              />
              <button
                type="button"
                onClick={() => webviewRef.current?.reload?.()}
                className="p-1 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.07] shrink-0"
                title="Reload page"
                aria-label="Reload page"
              >
                <RefreshCw className="w-3 h-3" />
              </button>
            </div>
          </form>
        ) : (
          <div className="flex-1 flex items-center justify-center">
            <span className="text-[11.5px] font-medium text-zinc-400">
              Edit &amp; Export Studio
            </span>
          </div>
        )}

        {/* Right: Calm macOS control cluster (Readiness dot + Record + Settings) */}
        <div className="flex items-center gap-2 shrink-0 app-no-drag">
          <button
            type="button"
            onClick={() => {
              void refreshReadiness();
              setReadinessOpen(true);
            }}
            data-testid="btn-readiness"
            title={
              coreReady
                ? 'Pre-Flight Readiness: Mic & Offline Speech ready'
                : 'Pre-Flight Readiness: Click to finish Mic or Speech setup'
            }
            className="h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.07] text-[11px] font-medium text-zinc-300 transition-colors"
          >
            <span
              className={`w-2 h-2 rounded-full ${
                coreReady ? 'bg-emerald-400' : 'bg-amber-400 animate-pulse'
              }`}
            />
            <span className="hidden sm:inline">
              {whisperStatus === 'loading'
                ? `Speech ${whisperProgress}%`
                : coreReady
                  ? 'Ready'
                  : 'Setup'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void handleToggleRecord()}
            data-testid="btn-record"
            className={[
              'h-7 inline-flex items-center gap-1.5 px-3 rounded-lg text-[11.5px] font-medium transition-all',
              isRecording
                ? 'bg-red-500/20 border border-red-400/50 text-red-200'
                : 'bg-red-500 hover:bg-red-400 text-white shadow-sm',
            ].join(' ')}
          >
            {isRecording ? (
              <>
                <Square className="w-2.5 h-2.5 fill-red-300 text-red-300" />
                <span className="tabular-nums">Stop · {formatTimer(recElapsedMs)}</span>
              </>
            ) : (
              <>
                <Circle className="w-2 h-2 fill-white text-white" />
                Record
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="h-7 w-7 inline-flex items-center justify-center rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.06] text-zinc-400 hover:text-zinc-100"
            aria-label="Open settings"
            title="Settings"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Edit & Export Workspace */}
      {workspaceView === 'edit' && (
        <EditExportView onBackToRecord={() => setWorkspaceView('record')} />
      )}

      {/* Prepare & Record Workspace (kept mounted when hidden so <webview> preserves session state) */}
      <div
        className={
          workspaceView === 'record'
            ? 'flex-1 min-h-0 flex overflow-hidden'
            : 'hidden'
        }
      >
        {/* Left Sidebar (336px) */}
        <aside className="w-[336px] shrink-0 bg-[#141418] border-r border-white/[0.07] flex flex-col overflow-hidden">
          {mode === 'scripted' ? (
            <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
              {/* Guided 1 → 2 → 3 stepper */}
              <div className="px-4 pt-3.5 pb-3 border-b border-white/[0.06] space-y-2 shrink-0">
                <div className="flex items-center justify-between text-[10.5px] font-medium">
                  {[
                    { num: 1, label: 'Write Script' },
                    { num: 2, label: 'Map Page' },
                    { num: 3, label: 'Record' },
                  ].map((s, idx) => {
                    const reached = activeStep >= s.num;
                    const done = (s.num === 1 && cues.length > 0) || (s.num === 2 && isMapped);
                    return (
                      <React.Fragment key={s.num}>
                        <div className="flex items-center gap-1.5">
                          <span
                            className={[
                              'w-4 h-4 rounded-full flex items-center justify-center text-[9.5px] font-semibold tabular-nums',
                              done
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : reached
                                  ? 'bg-indigo-500/25 text-indigo-200'
                                  : 'bg-white/[0.06] text-zinc-500',
                            ].join(' ')}
                          >
                            {s.num}
                          </span>
                          <span className={reached ? 'text-zinc-200' : 'text-zinc-500'}>
                            {s.label}
                          </span>
                        </div>
                        {idx < 2 && <span className="h-px w-3 bg-white/[0.08]" />}
                      </React.Fragment>
                    );
                  })}
                </div>
                <p className="text-[11.5px] leading-snug text-zinc-400">
                  {isMapped ? (
                    <>
                      All actions found! Hit <strong className="text-zinc-200 font-medium">Record</strong> above (or test a voice phrase below) to run hands-free.
                    </>
                  ) : (
                    <>
                      Edit your script below, then click <strong className="text-zinc-200 font-medium">Map Actions</strong> so CuePilot finds each button on the page.
                    </>
                  )}
                </p>
              </div>

              {/* Scrollable Step 1 & Step 2 content */}
              <div className="flex-1 overflow-y-auto min-h-0">
                {/* Step 1 — Script Card */}
                <section className="p-3.5 border-b border-white/[0.06] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[11px] font-semibold text-zinc-300">Script</h2>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        data-testid="btn-generate-script"
                        disabled={generatingScript}
                        onClick={async () => {
                          if (!window.cuepilot?.generateScriptFromPage) return;
                          setGeneratingScript(true);
                          try {
                            const res = await window.cuepilot.generateScriptFromPage();
                            if (res?.script) {
                              setScriptMarkdown(res.script);
                              resetBeatProgress();
                              showToast(
                                res.source === 'gemini'
                                  ? 'AI generated a walkthrough script from your app — edit cues or click Map Actions'
                                  : 'Generated a starter script from visible buttons — edit cues or click Map Actions',
                                'success',
                              );
                            }
                          } catch (err) {
                            const msg = err instanceof Error ? err.message : String(err);
                            showToast(`Could not generate script: ${msg}`, 'error');
                          } finally {
                            setGeneratingScript(false);
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-400/30 text-[10.5px] font-medium text-indigo-200 disabled:opacity-50 transition-colors"
                        title="Inspect the live app and draft a walkthrough script with inline cues"
                      >
                        {generatingScript ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Sparkles className="w-3 h-3" />
                        )}
                        {generatingScript ? 'Generating…' : 'Generate with AI'}
                      </button>
                      <button
                        type="button"
                        onClick={resetBeatProgress}
                        className="inline-flex items-center gap-1 text-[10.5px] text-zinc-500 hover:text-zinc-200"
                        title="Reset completed beats"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Reset
                      </button>
                    </div>
                  </div>

                  <textarea
                    ref={scriptInputRef}
                    data-testid="script-editor"
                    value={scriptMarkdown}
                    onChange={(e) => setScriptMarkdown(e.target.value)}
                    rows={6}
                    spellCheck={false}
                    className="w-full p-3 rounded-xl bg-[#0d0d10] border border-white/[0.07] focus:border-indigo-400/50 focus:outline-none text-[13px] leading-relaxed text-zinc-200 resize-none"
                  />

                  {/* Friendly Quick-Insert Action Bar (picks real element on page) */}
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[10.5px] text-zinc-500 mr-0.5">Add action:</span>
                      <button
                        type="button"
                        disabled={pickingInsertKind !== null}
                        onClick={() => void handlePickAndInsertAction('click')}
                        data-testid="btn-insert-click"
                        title="Pick an element on the page to click and zoom"
                        className="px-2 py-0.5 rounded-md bg-white/[0.05] hover:bg-indigo-500/20 border border-white/[0.07] hover:border-indigo-400/35 text-[10.5px] text-zinc-300 hover:text-indigo-200 disabled:opacity-50"
                      >
                        + Click
                      </button>
                      <button
                        type="button"
                        disabled={pickingInsertKind !== null}
                        onClick={() => void handlePickAndInsertAction('zoom')}
                        data-testid="btn-insert-zoom"
                        title="Pick an element or section on the page to zoom onto"
                        className="px-2 py-0.5 rounded-md bg-white/[0.05] hover:bg-indigo-500/20 border border-white/[0.07] hover:border-indigo-400/35 text-[10.5px] text-zinc-300 hover:text-indigo-200 disabled:opacity-50"
                      >
                        + Zoom
                      </button>
                      <button
                        type="button"
                        disabled={pickingInsertKind !== null}
                        onClick={() => void handlePickAndInsertAction('type')}
                        data-testid="btn-insert-type"
                        title="Pick an input field on the page to type into"
                        className="px-2 py-0.5 rounded-md bg-white/[0.05] hover:bg-indigo-500/20 border border-white/[0.07] hover:border-indigo-400/35 text-[10.5px] text-zinc-300 hover:text-indigo-200 disabled:opacity-50"
                      >
                        + Type
                      </button>
                    </div>
                    {pickingInsertKind && (
                      <div className="px-2.5 py-1.5 rounded-lg bg-indigo-500/15 border border-indigo-400/35 text-[11px] text-indigo-200 flex items-center justify-between gap-2">
                        <span>
                          Click any element on the page to target <strong>{pickingInsertKind}</strong>.
                        </span>
                        <button
                          type="button"
                          onClick={() => void window.cuepilot?.cancelPickElement?.()}
                          className="shrink-0 px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10.5px] font-medium text-white"
                        >
                          Cancel (Esc)
                        </button>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={prepStatus === 'mapping'}
                    onClick={() => void mapActions()}
                    data-testid="btn-map-actions"
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-500 hover:bg-indigo-400 disabled:bg-indigo-500/40 text-[12.5px] font-medium text-white shadow-sm"
                  >
                    {prepStatus === 'mapping' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Wand2 className="w-3.5 h-3.5" />
                    )}
                    {prepStatus === 'mapping'
                      ? 'Mapping Actions…'
                      : isMapped
                        ? 'Map Actions Again'
                        : 'Map Actions'}
                  </button>

                  {prepProgress && (
                    <div className="space-y-1 pt-0.5">
                      <div className="flex items-center justify-between text-[10.5px] tabular-nums text-zinc-400">
                        <span className="truncate">{prepProgress.status}</span>
                        <span>
                          {prepProgress.index + 1}/{prepProgress.total}
                        </span>
                      </div>
                      <div className="w-full h-1 rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-indigo-400 transition-all duration-200"
                          style={{
                            width: `${Math.round(((prepProgress.index + 1) / Math.max(1, prepProgress.total)) * 100)}%`,
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {prepError && (
                    <div className="text-[11px] text-red-200 bg-red-500/10 border border-red-400/25 rounded-lg px-2.5 py-1.5">
                      {prepError}
                    </div>
                  )}
                </section>

                {/* Step 2 — Clean Action Checklist */}
                <section className="p-3.5 space-y-2">
                  <div className="flex items-center justify-between px-0.5">
                    <h2 className="text-[11px] font-semibold text-zinc-300">Page Actions</h2>
                    <span className="text-[10.5px] tabular-nums text-zinc-500">
                      {verifiedCount}/{cues.length} ready
                    </span>
                  </div>

                  {cues.map((cue, idx) => {
                    const action = actionByCue.get(cue.id);
                    const isActive = cue.id === activeCueId;
                    const isDone = completedSet.has(cue.id);
                    const zoomVal = action?.zoomLevel ?? cue.zoomLevel ?? 1.5;

                    return (
                      <div
                        key={cue.id}
                        className={[
                          'px-3 py-2.5 rounded-xl border space-y-2 transition-colors',
                          isActive
                            ? 'bg-indigo-500/[0.08] border-indigo-400/30'
                            : isDone
                              ? 'bg-[#0d0d10]/60 border-white/[0.05] opacity-65'
                              : 'bg-white/[0.025] border-white/[0.06]',
                        ].join(' ')}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="w-5 h-5 rounded-md bg-white/[0.06] flex items-center justify-center text-[10px] font-medium tabular-nums text-zinc-300 shrink-0">
                              {idx + 1}
                            </span>
                            <span className="text-[12px] font-medium text-zinc-200 truncate">
                              {formatCueTitle(cue, action)}
                            </span>
                          </div>

                          {action?.verified ? (
                            <span
                              data-testid="cue-verified-badge"
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-[10px] font-medium text-emerald-300 shrink-0"
                            >
                              <CheckCircle2 className="w-2.5 h-2.5" />
                              Ready
                            </span>
                          ) : action ? (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-white/[0.07] text-[10px] font-medium text-zinc-400 shrink-0">
                              Needs pick
                            </span>
                          ) : null}
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 flex-1 min-w-0">
                            <span className="text-[10.5px] tabular-nums text-zinc-400 w-8 shrink-0">
                              {zoomVal.toFixed(1)}×
                            </span>
                            <input
                              type="range"
                              min={1.0}
                              max={2.4}
                              step={0.1}
                              value={zoomVal}
                              onChange={(e) => updateCueZoom(cue.id, Number(e.target.value))}
                              className="studio-slider studio-slider-indigo flex-1"
                              aria-label={`Zoom level for step ${idx + 1}`}
                            />
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={!action}
                              onClick={() => action && void handlePreviewCue(action)}
                              className="p-1.5 rounded-md bg-white/[0.05] hover:bg-indigo-500/20 text-zinc-300 hover:text-indigo-200 disabled:opacity-30"
                              title="Preview"
                              aria-label="Preview action"
                            >
                              <Play className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void repickElementForCue(cue.id)}
                              className="p-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.12] text-zinc-300 hover:text-white"
                              title="Pick on page"
                              aria-label="Pick element on page"
                            >
                              <Target className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              data-testid={`btn-delete-cue-${idx}`}
                              onClick={() => deleteCue(cue.id)}
                              className="p-1.5 rounded-md bg-white/[0.05] hover:bg-red-500/20 text-zinc-400 hover:text-red-300"
                              title="Remove action from script"
                              aria-label="Remove action"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </section>
              </div>

              {/* Step 3 — Compact Practice & Test Footer Card */}
              <div className="p-3 border-t border-white/[0.07] bg-[#111115] space-y-2.5 shrink-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-zinc-300">Practice &amp; Test</span>
                  <button
                    type="button"
                    onClick={() => void testGlideClick()}
                    data-testid="btn-test-glide"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] text-[11px] font-medium text-zinc-200"
                  >
                    <MousePointer2 className="w-3 h-3 text-indigo-300" />
                    Test Cursor
                  </button>
                </div>

                {settings.simulationMode && (
                  <div className="space-y-1.5">
                    <div className="text-[10.5px] text-zinc-500">
                      Try Voice Cue (No Mic Needed)
                    </div>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleSendSim();
                      }}
                      className="flex items-center gap-1.5"
                    >
                      <input
                        type="text"
                        data-testid="input-sim-utterance"
                        value={simInput}
                        onChange={(e) => setSimInput(e.target.value)}
                        placeholder='Type what you’d say, e.g. "show analytics"…'
                        className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-[#0d0d10] border border-white/[0.08] focus:border-indigo-400/50 focus:outline-none text-[11.5px] text-zinc-100 placeholder:text-zinc-500"
                      />
                      <button
                        type="submit"
                        disabled={conductorBusy}
                        data-testid="btn-sim-send"
                        className="px-2.5 py-1.5 rounded-lg bg-indigo-500/25 hover:bg-indigo-500/35 border border-indigo-400/30 text-[11px] font-medium text-indigo-100 disabled:opacity-40 shrink-0"
                      >
                        Try
                      </button>
                    </form>
                    <div className="flex items-center gap-3 pt-0.5 text-[10.5px]">
                      <button
                        type="button"
                        onClick={() => void handleSendSim(buildParaphraseForCue(activeCue))}
                        className="text-indigo-300 hover:text-indigo-200 underline underline-offset-2 decoration-indigo-400/40"
                      >
                        Try next cue
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSendSim("do not click the analytics tab yet")}
                        className="text-zinc-400 hover:text-zinc-200 underline underline-offset-2 decoration-white/20"
                      >
                        Test &ldquo;don&apos;t click&rdquo; guard
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* Hands-Free Gaze (Freestyle) Mode — Friendly & Zero Jargon */
            <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
              {/* How-It-Works card */}
              <div className="p-4 border-b border-white/[0.06] space-y-3 shrink-0">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-[13px] font-semibold text-zinc-100">Hands-Free Gaze</h2>
                  <button
                    type="button"
                    role="switch"
                    data-testid="gaze-toggle"
                    aria-checked={gazeActive}
                    onClick={() => setGazeActive(!gazeActive)}
                    className={[
                      'w-9 h-5 rounded-full p-0.5 transition-colors',
                      gazeActive ? 'bg-indigo-500' : 'bg-zinc-700',
                    ].join(' ')}
                  >
                    <div
                      className={[
                        'w-4 h-4 rounded-full bg-white shadow transition-transform',
                        gazeActive ? 'translate-x-4' : 'translate-x-0',
                      ].join(' ')}
                    />
                  </button>
                </div>

                <p className="text-[12px] leading-relaxed text-zinc-400">
                  Aim at any button on the page and say what to do (like &ldquo;Open Billing&rdquo;). CuePilot glides, clicks, and zooms automatically.
                </p>

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span
                    className={[
                      'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10.5px] font-medium',
                      calibrationProfile
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-white/[0.06] text-zinc-300',
                    ].join(' ')}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        calibrationProfile ? 'bg-emerald-400' : 'bg-indigo-400'
                      }`}
                    />
                    {calibrationProfile ? 'Calibrated' : 'Pointer Preview'}
                  </span>

                  <button
                    type="button"
                    onClick={() => setCalibratorOpen(true)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] text-[11px] font-medium text-zinc-200"
                  >
                    <Crosshair className="w-3 h-3 text-indigo-300" />
                    Calibrate Webcam…
                  </button>
                </div>

                <p className="text-[11px] text-zinc-500">{friendlyGazeStatus}</p>
                {!calibrationProfile && (
                  <p className="text-[11px] leading-snug text-indigo-200/85 bg-indigo-500/[0.08] border border-indigo-400/20 rounded-lg px-2.5 py-2">
                    Calibrate with your webcam (10 sec) for accurate spotlight tracking.
                  </p>
                )}
              </div>

              {/* Buttons Near Your Gaze */}
              <div className="p-3.5 border-b border-white/[0.06] space-y-2 max-h-[210px] overflow-y-auto shrink-0">
                <div className="flex items-center justify-between px-0.5">
                  <span className="text-[11px] font-semibold text-zinc-300">
                    Buttons Near Your Gaze
                  </span>
                  <span className="text-[10.5px] tabular-nums text-zinc-500">
                    {gazeCandidates.length}
                  </span>
                </div>

                {gazeCandidates.length === 0 ? (
                  <p className="text-[11.5px] text-zinc-500 px-0.5 py-1.5">
                    Move your pointer over the page to see nearby buttons.
                  </p>
                ) : (
                  gazeCandidates.map((c, idx) => (
                    <div
                      key={c.id || c.selector}
                      data-testid="gaze-candidate-item"
                      className={[
                        'px-3 py-2 rounded-lg border flex items-center justify-between gap-2',
                        idx === 0
                          ? 'bg-indigo-500/12 border-indigo-400/35'
                          : 'bg-white/[0.025] border-white/[0.06]',
                      ].join(' ')}
                    >
                      <span className="text-[12px] font-medium text-zinc-200 truncate">
                        {c.label || c.tag}
                      </span>
                      <span
                        className={[
                          'px-1.5 py-0.5 rounded-full text-[10px] font-medium shrink-0',
                          idx === 0
                            ? 'bg-indigo-500/25 text-indigo-200'
                            : 'bg-white/[0.06] text-zinc-400',
                        ].join(' ')}
                      >
                        {idx === 0 ? 'Closest' : 'Nearby'}
                      </span>
                    </div>
                  ))
                )}
              </div>

              {/* Recent Triggers */}
              <div className="flex-1 overflow-y-auto p-3.5 space-y-2 min-h-0">
                <span className="text-[11px] font-semibold text-zinc-300 px-0.5 block">
                  Recent Triggers
                </span>

                {decisionLogs.length === 0 ? (
                  <p className="text-[11.5px] text-zinc-500 px-0.5 py-1.5">
                    When CuePilot clicks or skips a button, you&apos;ll see a plain-English note here.
                  </p>
                ) : (
                  decisionLogs.map((log, i) => (
                    <div
                      key={`${log.timestampMs}-${i}`}
                      className="p-2.5 rounded-xl bg-[#0d0d10] border border-white/[0.06] space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={[
                            'inline-flex items-center gap-1 text-[10.5px] font-medium',
                            log.fired ? 'text-emerald-300' : 'text-zinc-400',
                          ].join(' ')}
                        >
                          {log.fired ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : (
                            <XCircle className="w-3 h-3 text-zinc-500" />
                          )}
                          {log.fired ? 'Clicked' : 'Skipped'}
                        </span>
                        <span className="text-[10px] tabular-nums text-zinc-500">
                          {(log.confidence * 100).toFixed(0)}% sure
                        </span>
                      </div>
                      <p className="text-[11.5px] text-zinc-300 leading-snug">
                        {summarizeDecision(log.fired, log.reason, log.isNegated)}
                      </p>
                    </div>
                  ))
                )}
              </div>

              {/* Voice Cue tester in Freestyle footer */}
              {settings.simulationMode && (
                <div className="p-3 border-t border-white/[0.07] bg-[#111115] space-y-1.5 shrink-0">
                  <div className="text-[10.5px] text-zinc-500">Try Voice Cue (No Mic Needed)</div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleSendSim();
                    }}
                    className="flex items-center gap-1.5"
                  >
                    <input
                      type="text"
                      data-testid="input-sim-utterance"
                      value={simInput}
                      onChange={(e) => setSimInput(e.target.value)}
                      placeholder='e.g. "open that tab"'
                      className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-[#0d0d10] border border-white/[0.08] focus:border-indigo-400/50 focus:outline-none text-[11.5px] text-zinc-100 placeholder:text-zinc-500"
                    />
                    <button
                      type="submit"
                      disabled={conductorBusy}
                      data-testid="btn-sim-send"
                      className="px-2.5 py-1.5 rounded-lg bg-indigo-500/25 hover:bg-indigo-500/35 border border-indigo-400/30 text-[11px] font-medium text-indigo-100 disabled:opacity-40 shrink-0"
                    >
                      Try
                    </button>
                  </form>
                </div>
              )}
            </div>
          )}
        </aside>

        {/* Center Matte Well: Teleprompter Row ABOVE 16:9 Stage */}
        <div className="flex-1 min-w-0 bg-[#0b0b0e] flex flex-col overflow-hidden">
          {mode === 'scripted' && teleprompterOpen && !teleprompterDetached && (
            <div className="max-w-[860px] w-full mx-auto mt-3 px-4 shrink-0">
              <Teleprompter
                segments={segments}
                cues={cues}
                compiledActions={compiledActions}
                activeCueId={activeCueId}
                completedCueIds={completedCueIds}
                isRecording={isRecording}
                scrollSpeed={teleprompterSpeed}
                micRms={micRms}
                spokenWordIndex={spokenWordIndex}
                speechCaption={
                  lastHeardText
                    ? `Heard: “${lastHeardText}”`
                    : localSpeechReady
                      ? 'Listening (macOS Speech)…'
                      : whisperReady
                        ? 'Listening (Local Whisper)…'
                        : whisperStatus === 'loading'
                          ? `Loading Whisper (${whisperProgress}%)…`
                          : whisperError
                            ? 'Whisper error — click Setup'
                            : 'Speech not ready — click Setup'
                }
                paused={teleprompterPaused}
                onSpeedChange={setTeleprompterSpeed}
                onFireNext={() => void executeNextCue()}
                onSkip={skipActiveCue}
                onTogglePause={toggleTeleprompterPaused}
                onToggleDetach={() => void toggleTeleprompterDetached()}
              />
            </div>
          )}

          <main
            ref={stageContainerRef}
            className="relative flex-1 min-h-0 flex items-center justify-center p-5 overflow-hidden"
          >
            {/* Scaled 1920x1080 stage frame */}
            <div
              className="relative shrink-0 rounded-xl overflow-hidden shadow-[0_24px_70px_rgba(0,0,0,0.7)] ring-1 ring-white/[0.10] bg-black"
              style={{
                width: Math.round(STAGE_W * stageScale),
                height: Math.round(STAGE_H * stageScale),
              }}
              onPointerMove={handleStagePointerMove}
            >
              {/* Unscaled 1920x1080 coordinate space scaled via CSS transform */}
              <div
                className="absolute top-0 left-0"
                style={{
                  width: STAGE_W,
                  height: STAGE_H,
                  transform: `scale(${stageScale})`,
                  transformOrigin: 'top left',
                }}
              >
                {/* Camera spring zoom/pan layer */}
                <div className="w-full h-full relative" style={stageTransformStyle}>
                  {url ? (
                    <webview
                      ref={webviewRef}
                      src={url}
                      style={{ width: `${STAGE_W}px`, height: `${STAGE_H}px`, border: 'none' }}
                      allowpopups={true}
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-[#0d0d10] text-zinc-500 text-2xl gap-3">
                      <Loader2 className="w-6 h-6 animate-spin text-indigo-400" />
                      Loading sample app…
                    </div>
                  )}
                </div>

                {/* Non-recorded live overlay */}
                <StageOverlay
                  mode={experimentalGazeEnabled ? mode : 'scripted'}
                  cursorFrame={cursorFrame}
                  ripples={ripples}
                  gazeActive={experimentalGazeEnabled && gazeActive}
                  showGazeHud={experimentalGazeEnabled && settings.showGazeHud}
                  gazePoint={gazePoint}
                  gazeCandidates={gazeCandidates}
                  previewCamera={previewCamera}
                  isRecording={isRecording}
                />
              </div>

              <WebcamPipOverlay
                enabled={webcamPipEnabled}
                onClose={() => setWebcamPipEnabled(false)}
                onError={(msg) => showToast(msg, 'warning')}
              />
            </div>

            {/* Quiet last-decision pill at bottom-left of stage well */}
            {mode === 'scripted' && lastDecision && (
              <div
                data-testid="last-decision-badge"
                className={[
                  'absolute bottom-3 left-4 px-2.5 py-1 rounded-full backdrop-blur-md border text-[11px] flex items-center gap-2 z-20 shadow-lg',
                  lastDecision.fired
                    ? 'bg-emerald-950/75 border-emerald-400/30 text-emerald-200'
                    : 'bg-zinc-900/85 border-white/[0.12] text-zinc-300',
                ].join(' ')}
              >
                {lastDecision.fired ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                ) : (
                  <XCircle className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                )}
                <span className="font-medium uppercase text-[10px] tracking-wide">
                  {lastDecision.fired ? 'FIRED' : 'BLOCKED'}
                </span>
                <span className="opacity-85 max-w-[340px] truncate">
                  {summarizeDecision(lastDecision.fired, lastDecision.reason, lastDecision.isNegated)}
                </span>
              </div>
            )}

            {/* Quiet toast pill */}
            {toast && (
              <div
                className={[
                  'absolute bottom-3 right-4 px-3 py-1.5 rounded-full backdrop-blur-md border text-[11.5px] font-medium z-30 shadow-lg',
                  toast.tone === 'success'
                    ? 'bg-[#141418]/92 border-emerald-400/30 text-emerald-200'
                    : toast.tone === 'error'
                      ? 'bg-[#141418]/92 border-red-400/35 text-red-200'
                      : 'bg-[#141418]/92 border-white/[0.14] text-zinc-200',
                ].join(' ')}
              >
                {toast.message}
              </div>
            )}
          </main>

          {/* Compact Pre-Flight Bar below the 16:9 stage */}
          <div
            data-testid="preflight-bar"
            className="h-11 shrink-0 px-4 border-t border-white/[0.07] bg-[#121216]/90 backdrop-blur-md flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2">
              {!isRecording && (
                <button
                  type="button"
                  onClick={() => setMicCheckActive((v) => !v)}
                  data-testid="btn-mic-check"
                  title={micCheckActive ? 'Stop mic check' : 'Test your microphone before recording'}
                  className={[
                    'h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg text-[11px] font-medium border transition-colors',
                    micCheckActive
                      ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200 hover:bg-emerald-500/25'
                      : 'bg-white/[0.05] hover:bg-white/[0.1] border-white/[0.08] text-zinc-300',
                  ].join(' ')}
                >
                  <Mic className={`w-3 h-3 ${micCheckActive && micRms >= 0.015 ? 'text-emerald-400' : ''}`} />
                  {micCheckActive ? (
                    <div className="w-10 h-1.5 rounded-full bg-white/15 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-75"
                        style={{
                          width: `${Math.min(100, Math.round(micRms * 260))}%`,
                          background: micRms >= 0.015 ? '#34d399' : '#818cf8',
                        }}
                      />
                    </div>
                  ) : (
                    <span>Mic Check</span>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => setWebcamPipEnabled((v) => !v)}
                data-testid="btn-webcam-pip"
                title={webcamPipEnabled ? 'Turn off presenter camera bubble' : 'Show presenter webcam PiP bubble'}
                className={[
                  'h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg text-[11px] font-medium border transition-colors',
                  webcamPipEnabled
                    ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200 hover:bg-emerald-500/25'
                    : 'bg-white/[0.05] hover:bg-white/[0.1] border-white/[0.08] text-zinc-300',
                ].join(' ')}
              >
                <Camera className="w-3 h-3" />
                <span>Presenter Cam</span>
              </button>

              {!isRecording && (
                <button
                  type="button"
                  onClick={() => setVoiceoverOpen(true)}
                  data-testid="btn-ai-voiceover"
                  title="Generate ElevenLabs AI Voiceover, clone your voice, and auto-record synced video"
                  className="h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-400/30 text-[11px] font-medium text-indigo-200 transition-colors"
                >
                  <AudioLines className="w-3 h-3" />
                  <span>AI Voice</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 text-[11px]">
              <button
                type="button"
                onClick={() => {
                  void refreshReadiness();
                  setReadinessOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.07] text-zinc-300 transition-colors"
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    speechReadyForUi
                      ? 'bg-emerald-400'
                      : whisperStatus === 'loading'
                        ? 'bg-indigo-400 animate-pulse'
                        : 'bg-amber-400'
                  }`}
                />
                {speechReadyForUi
                  ? 'Offline Speech Ready'
                  : whisperStatus === 'loading'
                    ? `Downloading Whisper (${whisperProgress}%)…`
                    : 'Setup Offline Speech'}
              </button>
            </div>
          </div>
        </div>
      </div>

      <ReadinessModal
        open={readinessOpen}
        onClose={() => setReadinessOpen(false)}
        status={readinessStatus}
        whisperStatus={whisperStatus}
        whisperProgress={whisperProgress}
        whisperError={whisperError}
        onRefresh={() => void refreshReadiness()}
        onRequestMic={() => void handleRequestMicFromReadiness()}
        onRequestNativeSpeech={() => void handleRequestNativeSpeechFromReadiness()}
        onDownloadWhisper={handleDownloadWhisper}
      />

      <VoiceoverModal
        open={voiceoverOpen}
        onClose={() => setVoiceoverOpen(false)}
        onAutoRecordSyncedVideo={handleAutoRecordSyncedVideo}
      />

      <CountdownOverlay
        value={countdownVal}
        speechReady={localSpeechReady || whisperReady}
        onCancel={cancelCountdown}
        onSkip={skipCountdownAndStart}
      />
    </div>
  );
}
