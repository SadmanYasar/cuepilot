import { create } from 'zustand';
import type {
  BoundingBox,
  CalibrationProfile,
  CompiledAction,
  CursorFrame,
  DecisionEvalResult,
  GazeCandidate,
  OperatingMode,
  ScriptCue,
  ScriptSegment,
  StudioSettings,
  TimelineEvent,
  ZoomKeyframe,
} from '../types/schema';
import { DEFAULT_SAMPLE_SCRIPT, parseScript } from '../core/script-parser';
import { compileZoomKeyframes } from '../core/motion-engine';
import type { RecordedSession } from '../core/recorder';

const STORAGE_KEYS = {
  script: 'cuepilot.scriptMarkdown.v1',
  compiledActions: 'cuepilot.compiledActions.v1',
  settings: 'cuepilot.settings.v1',
  calibration: 'cuepilot.gazeCalibration.v1',
} as const;

export const DEFAULT_SETTINGS: StudioSettings = {
  geminiApiKey: '',
  computerUseModel: 'gemini-2.5-computer-use-preview',
  decisionsModel: 'gemini-decision-2',
  cdpPort: 9222,
  confidenceThreshold: 0.9,
  simulationMode: true,
  autoResetAfterPrep: true,
  showGazeHud: true,
  experimentalGazeMode: false,
};

function safeReadJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or private mode failures
  }
}

const initialScript = (() => {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEYS.script);
    return saved && saved.trim().length > 0 ? saved : DEFAULT_SAMPLE_SCRIPT;
  } catch {
    return DEFAULT_SAMPLE_SCRIPT;
  }
})();

const initialParsed = parseScript(initialScript);
const initialActions = safeReadJson<CompiledAction[]>(STORAGE_KEYS.compiledActions, []);
const initialSettings: StudioSettings = {
  ...DEFAULT_SETTINGS,
  ...safeReadJson<Partial<StudioSettings>>(STORAGE_KEYS.settings, {}),
};
const initialCalibration = safeReadJson<CalibrationProfile | null>(
  STORAGE_KEYS.calibration,
  null,
);

export type PrepStatus = 'idle' | 'mapping' | 'done' | 'error';

export interface StudioState {
  // Core mode & stage URL
  mode: OperatingMode;
  url: string;
  defaultDemoUrl: string;
  webviewAttached: boolean;
  webviewReady: boolean;

  // Script & prep state
  scriptMarkdown: string;
  cues: ScriptCue[];
  segments: ScriptSegment[];
  compiledActions: CompiledAction[];
  activeCueId: string | null;
  completedCueIds: string[];
  prepStatus: PrepStatus;
  prepProgress: { cueId: string; index: number; total: number; status: string } | null;
  prepError: string | null;

  // Recording & timeline
  isRecording: boolean;
  recordingStartMs: number;
  recordingDurationMs: number;
  lastRecording: RecordedSession | null;
  timelineEvents: TimelineEvent[];
  zoomKeyframes: ZoomKeyframe[];
  selectedKeyframeId: string | null;
  playheadMs: number;
  isScrubbing: boolean;

  // Live cursor & ripple overlay
  cursorFrame: CursorFrame;
  ripples: Array<{ id: string; x: number; y: number; createdAt: number }>;

  // Gaze & freestyle
  gazePoint: { x: number; y: number };
  gazeCandidates: GazeCandidate[];
  gazeActive: boolean;
  gazeStatus: string;
  calibrationProfile: CalibrationProfile | null;

  // Audio & Decisions Conductor
  micRms: number;
  decisionLogs: DecisionEvalResult[];
  lastDecision: DecisionEvalResult | null;
  conductorBusy: boolean;

  // Teleprompter
  teleprompterOpen: boolean;
  teleprompterDetached: boolean;
  teleprompterPaused: boolean;
  teleprompterSpeed: number;

  // Settings & modals
  settings: StudioSettings;
  settingsOpen: boolean;
  exportOpen: boolean;
  calibratorOpen: boolean;

  // UI toast/status
  toast: { id: string; tone: 'info' | 'success' | 'warning' | 'error'; message: string } | null;

  // Actions
  setMode: (mode: OperatingMode) => void;
  setUrl: (url: string) => void;
  setDefaultDemoUrl: (url: string) => void;
  setWebviewAttached: (attached: boolean, ready?: boolean) => void;

  setScriptMarkdown: (markdown: string) => void;
  parseScriptNow: (markdown?: string) => void;
  setCompiledActions: (actions: CompiledAction[]) => void;
  upsertCompiledAction: (action: CompiledAction) => void;
  deleteCue: (cueId: string) => void;
  updateCueZoom: (cueId: string, zoomLevel: number) => void;
  setActiveCueId: (cueId: string | null) => void;
  markCueCompleted: (cueId: string) => void;
  skipActiveCue: () => void;
  resetBeatProgress: () => void;

  mapActions: () => Promise<void>;
  executeAction: (action: CompiledAction, options?: { advanceBeat?: boolean }) => Promise<boolean>;
  executeNextCue: () => Promise<boolean>;
  repickElementForCue: (cueId: string) => Promise<void>;
  testGlideClick: () => Promise<void>;

  setPrepProgress: (p: { cueId: string; index: number; total: number; status: string } | null) => void;
  setCursorFrame: (frame: CursorFrame) => void;
  pushRipple: (x: number, y: number) => void;
  pruneRipples: () => void;

  // Recording / timeline actions
  startRecordingState: (startMs?: number) => void;
  stopRecordingState: (durationMs: number, session?: RecordedSession | null) => void;
  setRecordingDurationMs: (ms: number) => void;
  appendTimelineEvents: (events: TimelineEvent[], recomputeKeyframes?: boolean) => void;
  clearTimeline: () => void;
  setPlayheadMs: (ms: number, scrubbing?: boolean) => void;
  selectKeyframe: (id: string | null) => void;
  addZoomKeyframe: (partial?: Partial<ZoomKeyframe>) => void;
  updateZoomKeyframe: (id: string, patch: Partial<ZoomKeyframe>) => void;
  deleteZoomKeyframe: (id: string) => void;

  // Gaze actions
  setGazePoint: (pt: { x: number; y: number }) => void;
  setGazeCandidates: (candidates: GazeCandidate[]) => void;
  setGazeActive: (active: boolean) => void;
  setGazeStatus: (status: string) => void;
  setCalibrationProfile: (profile: CalibrationProfile | null) => void;

  // Decisions / audio
  setMicRms: (rms: number) => void;
  simulateUtterance: (utterance: string) => Promise<DecisionEvalResult | null>;
  evaluateLiveAudio: (wavBase64: string) => Promise<DecisionEvalResult | null>;
  clearDecisionLogs: () => void;

  // Teleprompter controls
  setTeleprompterOpen: (open: boolean) => void;
  setTeleprompterDetached: (detached: boolean) => void;
  toggleTeleprompterDetached: () => Promise<void>;
  setTeleprompterPaused: (paused: boolean) => void;
  toggleTeleprompterPaused: () => void;
  setTeleprompterSpeed: (speed: number) => void;

  // Settings & modals
  hydrateSettingsFromMain: () => Promise<void>;
  updateSettings: (patch: Partial<StudioSettings>) => Promise<void>;
  setSettingsOpen: (open: boolean) => void;
  setExportOpen: (open: boolean) => void;
  setCalibratorOpen: (open: boolean) => void;

  showToast: (message: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
  clearToast: () => void;
}

function getNextPendingCueId(cues: ScriptCue[], completedIds: string[]): string | null {
  const completed = new Set(completedIds);
  const next = cues.find((c) => !completed.has(c.id));
  return next ? next.id : null;
}

function computeActionCenter(action: CompiledAction): { x: number; y: number } {
  const b = action.boundingBox;
  if (b && b.width > 0 && b.height > 0) {
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  }
  return { x: action.fallbackCoords.x, y: action.fallbackCoords.y };
}

function makeFallbackBox(x: number, y: number): BoundingBox {
  return { x: Math.max(0, x - 40), y: Math.max(0, y - 20), width: 80, height: 40 };
}

export const useStudioStore = create<StudioState>((set, get) => ({
  mode: 'scripted',
  url: '',
  defaultDemoUrl: '',
  webviewAttached: false,
  webviewReady: false,

  scriptMarkdown: initialScript,
  cues: initialParsed.cues,
  segments: initialParsed.segments,
  compiledActions: initialActions,
  activeCueId: initialParsed.cues[0]?.id ?? null,
  completedCueIds: [],
  prepStatus: initialActions.length > 0 ? 'done' : 'idle',
  prepProgress: null,
  prepError: null,

  isRecording: false,
  recordingStartMs: 0,
  recordingDurationMs: 0,
  lastRecording: null,
  timelineEvents: [],
  zoomKeyframes: [],
  selectedKeyframeId: null,
  playheadMs: 0,
  isScrubbing: false,

  cursorFrame: {
    x: 960,
    y: 540,
    clicking: false,
    zoomLevel: 1.0,
    focusX: 960,
    focusY: 540,
    timestampMs: 0,
  },
  ripples: [],

  gazePoint: { x: 960, y: 540 },
  gazeCandidates: [],
  gazeActive: false,
  gazeStatus: 'Idle',
  calibrationProfile: initialCalibration,

  micRms: 0,
  decisionLogs: [],
  lastDecision: null,
  conductorBusy: false,

  teleprompterOpen: true,
  teleprompterDetached: false,
  teleprompterPaused: false,
  teleprompterSpeed: 1.0,

  settings: initialSettings,
  settingsOpen: false,
  exportOpen: false,
  calibratorOpen: false,

  toast: null,

  setMode: (mode) => {
    set((state) => {
      if (mode === 'freestyle' && !state.settings.experimentalGazeMode) {
        return { mode: 'scripted', gazeActive: false };
      }
      // UX Rule: Auto-disable Freestyle Gaze when Scripted Teleprompter is active
      const autoDisableGaze = mode === 'scripted' && state.teleprompterOpen;
      return {
        mode,
        gazeActive: mode === 'freestyle' ? true : autoDisableGaze ? false : state.gazeActive,
        gazeStatus:
          mode === 'freestyle'
            ? 'Spotlight active'
            : autoDisableGaze
              ? 'Suspended (Scripted Teleprompter)'
              : state.gazeStatus,
      };
    });
  },

  setUrl: (url) => set({ url }),
  setDefaultDemoUrl: (defaultDemoUrl) => set({ defaultDemoUrl }),
  setWebviewAttached: (webviewAttached, ready) =>
    set((s) => ({
      webviewAttached,
      webviewReady: ready !== undefined ? ready : s.webviewReady,
    })),

  setScriptMarkdown: (markdown) => {
    try {
      window.localStorage.setItem(STORAGE_KEYS.script, markdown);
    } catch {
      // ignore
    }
    const { cues, segments } = parseScript(markdown);
    set((state) => {
      const stillValidCompleted = state.completedCueIds.filter((id) =>
        cues.some((c) => c.id === id),
      );
      const activeStillExists = cues.some((c) => c.id === state.activeCueId);
      return {
        scriptMarkdown: markdown,
        cues,
        segments,
        completedCueIds: stillValidCompleted,
        activeCueId: activeStillExists
          ? state.activeCueId
          : getNextPendingCueId(cues, stillValidCompleted),
      };
    });
  },

  parseScriptNow: (markdown) => {
    const src = markdown ?? get().scriptMarkdown;
    get().setScriptMarkdown(src);
  },

  setCompiledActions: (actions) => {
    safeWriteJson(STORAGE_KEYS.compiledActions, actions);
    set({ compiledActions: actions });
  },

  upsertCompiledAction: (action) => {
    set((state) => {
      const exists = state.compiledActions.some((a) => a.cueId === action.cueId);
      const nextActions = exists
        ? state.compiledActions.map((a) => (a.cueId === action.cueId ? action : a))
        : [...state.compiledActions, action];
      safeWriteJson(STORAGE_KEYS.compiledActions, nextActions);
      return { compiledActions: nextActions };
    });
  },

  deleteCue: (cueId) => {
    const state = get();
    const cueIndex = state.cues.findIndex((c) => c.id === cueId);
    if (cueIndex === -1) return;

    // Remove the cueIndex-th inline [...] tag from scriptMarkdown while keeping surrounding prose tidy
    let seen = 0;
    const nextMarkdown = state.scriptMarkdown
      .replace(/\s*\[[^\]\r\n]+\]/g, (match) => {
        if (seen++ === cueIndex) return '';
        return match;
      })
      .replace(/[ \t]{2,}/g, ' ')
      .trim();

    const parsed = parseScript(nextMarkdown);
    // Preserve already-compiled actions for remaining cues by shifting indices past cueIndex
    const nextCompiled: CompiledAction[] = [];
    for (let oldIdx = 0; oldIdx < state.cues.length; oldIdx++) {
      if (oldIdx === cueIndex) continue;
      const oldCueId = state.cues[oldIdx].id;
      const newIdx = oldIdx > cueIndex ? oldIdx - 1 : oldIdx;
      const newCue = parsed.cues[newIdx];
      const existing = state.compiledActions.find((a) => a.cueId === oldCueId);
      if (existing && newCue) {
        nextCompiled.push({ ...existing, cueId: newCue.id });
      }
    }

    safeWriteJson(STORAGE_KEYS.script, nextMarkdown);
    safeWriteJson(STORAGE_KEYS.compiledActions, nextCompiled);
    set({
      scriptMarkdown: nextMarkdown,
      cues: parsed.cues,
      segments: parsed.segments,
      compiledActions: nextCompiled,
      activeCueId: parsed.cues[0]?.id ?? null,
      completedCueIds: [],
    });
    state.showToast('Action removed from script', 'info');
  },

  updateCueZoom: (cueId, zoomLevel) => {
    const clamped = Math.max(1.0, Math.min(2.4, Number(zoomLevel.toFixed(2))));
    set((state) => {
      const exists = state.compiledActions.some((a) => a.cueId === cueId);
      const nextActions = exists
        ? state.compiledActions.map((a) => (a.cueId === cueId ? { ...a, zoomLevel: clamped } : a))
        : state.compiledActions;
      safeWriteJson(STORAGE_KEYS.compiledActions, nextActions);
      const nextKeyframes = state.zoomKeyframes.map((k) =>
        k.cueId === cueId ? { ...k, zoomLevel: clamped } : k,
      );
      return {
        compiledActions: nextActions,
        zoomKeyframes: nextKeyframes,
      };
    });
  },

  setActiveCueId: (activeCueId) => set({ activeCueId }),

  markCueCompleted: (cueId) =>
    set((state) => {
      const completed = state.completedCueIds.includes(cueId)
        ? state.completedCueIds
        : [...state.completedCueIds, cueId];
      return {
        completedCueIds: completed,
        activeCueId: getNextPendingCueId(state.cues, completed),
      };
    }),

  skipActiveCue: () => {
    const { activeCueId, markCueCompleted } = get();
    if (activeCueId) {
      markCueCompleted(activeCueId);
    }
  },

  resetBeatProgress: () =>
    set((state) => ({
      completedCueIds: [],
      activeCueId: state.cues[0]?.id ?? null,
    })),

  mapActions: async () => {
    const { cues, showToast } = get();
    if (!window.cuepilot?.mapActions) {
      showToast('Electron bridge unavailable', 'error');
      return;
    }
    if (cues.length === 0) {
      showToast('No inline [cue] brackets found in script', 'warning');
      return;
    }
    set({
      prepStatus: 'mapping',
      prepError: null,
      prepProgress: { cueId: cues[0].id, index: 0, total: cues.length, status: 'Initializing prep…' },
    });
    try {
      const res = await window.cuepilot.mapActions(cues);
      safeWriteJson(STORAGE_KEYS.compiledActions, res.actions);
      const verifiedCount = res.actions.filter((a) => a.verified).length;
      set({
        compiledActions: res.actions,
        prepStatus: 'done',
        prepProgress: null,
        completedCueIds: [],
        activeCueId: cues[0]?.id ?? null,
      });
      showToast(
        `Mapped ${verifiedCount}/${cues.length} cues${res.resetComplete ? ' · Stage reset' : ''}`,
        verifiedCount === cues.length ? 'success' : 'warning',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ prepStatus: 'error', prepError: msg, prepProgress: null });
      showToast(`Prep failed: ${msg}`, 'error');
    }
  },

  executeAction: async (action, options) => {
    const { showToast, appendTimelineEvents, markCueCompleted, pushRipple } = get();
    if (!window.cuepilot?.executeAction) {
      showToast('Electron bridge unavailable', 'error');
      return false;
    }
    try {
      const baseMs = get().isRecording
        ? Math.max(0, Date.now() - get().recordingStartMs)
        : get().recordingDurationMs;
      const res = await window.cuepilot.executeAction(action);
      if (res.ok) {
        const rawEvents = res.events ?? [];
        // Normalize event timestamps relative to recording start when needed
        const firstT = rawEvents[0]?.timestampMs ?? 0;
        const looksAbsolute = firstT > 1_000_000_000_000;
        const normalized: TimelineEvent[] = rawEvents.map((ev) => ({
          ...ev,
          timestampMs: looksAbsolute
            ? get().isRecording
              ? Math.max(0, ev.timestampMs - get().recordingStartMs)
              : Math.max(0, ev.timestampMs - firstT + baseMs)
            : ev.timestampMs + (ev.timestampMs < baseMs && get().isRecording ? baseMs : 0),
          cueId: ev.cueId ?? action.cueId,
        }));

        if (normalized.length > 0) {
          appendTimelineEvents(normalized, true);
          const clickEv = normalized.find((e) => e.type === 'click');
          if (clickEv) {
            pushRipple(clickEv.x, clickEv.y);
          }
          const maxT = normalized[normalized.length - 1].timestampMs;
          if (!get().isRecording && maxT > get().recordingDurationMs) {
            set({ recordingDurationMs: maxT + 1200, playheadMs: maxT });
          }
        } else {
          const c = computeActionCenter(action);
          pushRipple(c.x, c.y);
        }

        if (options?.advanceBeat) {
          markCueCompleted(action.cueId);
        }
        return true;
      }
      showToast(`Action execution failed for ${action.selector}`, 'error');
      return false;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`Execute error: ${msg}`, 'error');
      return false;
    }
  },

  executeNextCue: async () => {
    const { activeCueId, cues, compiledActions, executeAction, showToast } = get();
    const targetCue =
      cues.find((c) => c.id === activeCueId) ?? cues.find((c) => !get().completedCueIds.includes(c.id));
    if (!targetCue) {
      showToast('All script cues completed', 'info');
      return false;
    }
    const action = compiledActions.find((a) => a.cueId === targetCue.id);
    if (!action) {
      showToast('Run "Map Actions" first to compile this cue', 'warning');
      return false;
    }
    return executeAction(action, { advanceBeat: true });
  },

  repickElementForCue: async (cueId) => {
    const { showToast } = get();
    if (!window.cuepilot?.pickElement) {
      showToast('Element picker unavailable', 'error');
      return;
    }
    showToast('Click any element in the stage viewport (Esc to cancel)', 'info');
    try {
      const picked = await window.cuepilot.pickElement();
      if (!picked) {
        showToast('Re-pick cancelled', 'info');
        return;
      }
      set((state) => {
        const centerX = picked.boundingBox.x + picked.boundingBox.width / 2;
        const centerY = picked.boundingBox.y + picked.boundingBox.height / 2;
        const cue = state.cues.find((c) => c.id === cueId);
        const existing = state.compiledActions.find((a) => a.cueId === cueId);
        const updatedAction: CompiledAction = existing
          ? {
              ...existing,
              selector: picked.selector,
              boundingBox: picked.boundingBox,
              fallbackCoords: { x: centerX, y: centerY },
              targetLabel: picked.label || existing.targetLabel,
              verified: true,
              error: undefined,
            }
          : {
              cueId,
              actionType: cue?.actionType ?? 'click',
              selector: picked.selector,
              boundingBox: picked.boundingBox,
              fallbackCoords: { x: centerX, y: centerY },
              zoomLevel: cue?.zoomLevel ?? 1.5,
              textToType: cue?.textToType,
              scrollDeltaY: cue?.scrollDeltaY,
              verified: true,
              targetLabel: picked.label,
            };
        const nextActions = existing
          ? state.compiledActions.map((a) => (a.cueId === cueId ? updatedAction : a))
          : [...state.compiledActions, updatedAction];
        safeWriteJson(STORAGE_KEYS.compiledActions, nextActions);
        return { compiledActions: nextActions };
      });
      showToast(`Re-mapped to ${picked.label || picked.selector}`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`Re-pick failed: ${msg}`, 'error');
    }
  },

  testGlideClick: async () => {
    const { showToast, pushRipple, appendTimelineEvents } = get();
    if (!window.cuepilot?.testGlideClick) {
      showToast('Electron bridge unavailable', 'error');
      return;
    }
    try {
      showToast('Running Phase 1 Bezier Glide & Click test…', 'info');
      const res = await window.cuepilot.testGlideClick({ zoomLevel: 1.55 });
      if (res.ok) {
        const cx = res.target.x + res.target.width / 2;
        const cy = res.target.y + res.target.height / 2;
        pushRipple(cx, cy);
        const t = get().isRecording ? Math.max(0, Date.now() - get().recordingStartMs) : 600;
        appendTimelineEvents(
          [
            { timestampMs: Math.max(0, t - 350), type: 'zoom_in', x: cx, y: cy, zoomLevel: 1.55 },
            { timestampMs: t, type: 'click', x: cx, y: cy, zoomLevel: 1.55 },
          ],
          true,
        );
        showToast(
          `Glide & Click verified (${Math.round(cx)}, ${Math.round(cy)})`,
          'success',
        );
      } else {
        showToast('Glide & Click test failed', 'error');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`Glide test error: ${msg}`, 'error');
    }
  },

  setPrepProgress: (prepProgress) => set({ prepProgress }),

  setCursorFrame: (frame) => {
    set((state) => {
      const shouldRipple = frame.clicking && !state.cursorFrame.clicking;
      const ripples = shouldRipple
        ? [
            ...state.ripples.slice(-6),
            { id: `r-${Date.now()}-${Math.random()}`, x: frame.x, y: frame.y, createdAt: Date.now() },
          ]
        : state.ripples;
      return { cursorFrame: frame, ripples };
    });
  },

  pushRipple: (x, y) =>
    set((state) => ({
      ripples: [
        ...state.ripples.slice(-6),
        { id: `r-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, x, y, createdAt: Date.now() },
      ],
    })),

  pruneRipples: () =>
    set((state) => {
      const cutoff = Date.now() - 650;
      const next = state.ripples.filter((r) => r.createdAt > cutoff);
      return next.length === state.ripples.length ? state : { ripples: next };
    }),

  startRecordingState: (startMs) =>
    set({
      isRecording: true,
      recordingStartMs: startMs ?? Date.now(),
      recordingDurationMs: 0,
      timelineEvents: [],
      zoomKeyframes: [],
      selectedKeyframeId: null,
      playheadMs: 0,
      isScrubbing: false,
    }),

  stopRecordingState: (durationMs, session) =>
    set((state) => {
      const finalDuration = Math.max(durationMs, state.recordingDurationMs, 500);
      const compiled =
        state.zoomKeyframes.length > 0
          ? state.zoomKeyframes
          : compileZoomKeyframes(state.timelineEvents, 1800, 2500);
      return {
        isRecording: false,
        recordingDurationMs: finalDuration,
        lastRecording: session ?? state.lastRecording,
        zoomKeyframes: compiled,
        playheadMs: Math.min(state.playheadMs, finalDuration),
      };
    }),

  setRecordingDurationMs: (recordingDurationMs) => set({ recordingDurationMs }),

  appendTimelineEvents: (newEvents, recomputeKeyframes = true) =>
    set((state) => {
      const merged = [...state.timelineEvents, ...newEvents].sort(
        (a, b) => a.timestampMs - b.timestampMs,
      );
      const maxTs = merged.length > 0 ? merged[merged.length - 1].timestampMs : state.recordingDurationMs;
      const nextDuration = state.isRecording
        ? Math.max(state.recordingDurationMs, maxTs)
        : Math.max(state.recordingDurationMs, maxTs + 1200);
      const nextKeyframes = recomputeKeyframes
        ? compileZoomKeyframes(merged, 1800, 2500)
        : state.zoomKeyframes;
      return {
        timelineEvents: merged,
        zoomKeyframes: nextKeyframes,
        recordingDurationMs: nextDuration,
      };
    }),

  clearTimeline: () =>
    set({
      timelineEvents: [],
      zoomKeyframes: [],
      selectedKeyframeId: null,
      recordingDurationMs: 0,
      playheadMs: 0,
    }),

  setPlayheadMs: (playheadMs, scrubbing) =>
    set((s) => ({
      playheadMs: Math.max(0, playheadMs),
      isScrubbing: scrubbing !== undefined ? scrubbing : s.isScrubbing,
    })),

  selectKeyframe: (selectedKeyframeId) => set({ selectedKeyframeId }),

  addZoomKeyframe: (partial) =>
    set((state) => {
      const startMs = partial?.startMs ?? Math.max(0, state.playheadMs);
      const endMs = partial?.endMs ?? startMs + 1800;
      const id = `zk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const kf: ZoomKeyframe = {
        id,
        startMs,
        endMs: Math.max(startMs + 300, endMs),
        targetX: partial?.targetX ?? state.cursorFrame.x ?? 960,
        targetY: partial?.targetY ?? state.cursorFrame.y ?? 540,
        zoomLevel: partial?.zoomLevel ?? 1.6,
        cueId: partial?.cueId,
      };
      const next = [...state.zoomKeyframes, kf].sort((a, b) => a.startMs - b.startMs);
      return {
        zoomKeyframes: next,
        selectedKeyframeId: id,
        recordingDurationMs: Math.max(state.recordingDurationMs, kf.endMs + 400),
      };
    }),

  updateZoomKeyframe: (id, patch) =>
    set((state) => ({
      zoomKeyframes: state.zoomKeyframes
        .map((k) => {
          if (k.id !== id) return k;
          const nextStart = patch.startMs !== undefined ? Math.max(0, patch.startMs) : k.startMs;
          const nextEnd =
            patch.endMs !== undefined ? Math.max(nextStart + 250, patch.endMs) : Math.max(nextStart + 250, k.endMs);
          return {
            ...k,
            ...patch,
            startMs: nextStart,
            endMs: nextEnd,
            zoomLevel:
              patch.zoomLevel !== undefined
                ? Math.max(1.0, Math.min(2.4, Number(patch.zoomLevel.toFixed(2))))
                : k.zoomLevel,
          };
        })
        .sort((a, b) => a.startMs - b.startMs),
    })),

  deleteZoomKeyframe: (id) =>
    set((state) => ({
      zoomKeyframes: state.zoomKeyframes.filter((k) => k.id !== id),
      selectedKeyframeId: state.selectedKeyframeId === id ? null : state.selectedKeyframeId,
    })),

  setGazePoint: (gazePoint) => set({ gazePoint }),
  setGazeCandidates: (gazeCandidates) => set({ gazeCandidates }),
  setGazeActive: (gazeActive) => set({ gazeActive }),
  setGazeStatus: (gazeStatus) => set({ gazeStatus }),

  setCalibrationProfile: (calibrationProfile) => {
    if (calibrationProfile) {
      safeWriteJson(STORAGE_KEYS.calibration, calibrationProfile);
    } else {
      try {
        window.localStorage.removeItem(STORAGE_KEYS.calibration);
      } catch {
        // ignore
      }
    }
    set({ calibrationProfile });
  },

  setMicRms: (micRms) => set({ micRms: Math.max(0, Math.min(1, micRms)) }),

  simulateUtterance: async (utterance) => {
    const trimmed = utterance.trim();
    if (!trimmed) return null;
    const state = get();
    if (!window.cuepilot?.evaluateAudioChunk) {
      state.showToast('Conductor IPC unavailable', 'error');
      return null;
    }

    const completedSet = new Set(state.completedCueIds);
    const upcomingCues = state.cues.filter((c) => !completedSet.has(c.id)).slice(0, 3);

    set({ conductorBusy: true });
    try {
      const result = await window.cuepilot.evaluateAudioChunk({
        mode: state.mode,
        simulatedUtterance: trimmed,
        upcomingCues,
        compiledActions: state.compiledActions,
        gazeCandidates: state.gazeCandidates,
      });

      set((s) => ({
        lastDecision: result,
        decisionLogs: [result, ...s.decisionLogs].slice(0, 40),
        conductorBusy: false,
      }));

      // Auto-execute when Decisions Conductor fires
      if (result.fired && result.selectedOption && result.selectedOption !== 'stay_idle') {
        if (state.mode === 'scripted') {
          const action = get().compiledActions.find((a) => a.cueId === result.selectedOption);
          if (action) {
            await get().executeAction(action, { advanceBeat: true });
          } else {
            get().markCueCompleted(result.selectedOption);
          }
        } else {
          const cand = get().gazeCandidates.find(
            (c) => c.id === result.selectedOption || c.selector === result.selectedOption,
          );
          if (cand) {
            const cx = cand.boundingBox.x + cand.boundingBox.width / 2;
            const cy = cand.boundingBox.y + cand.boundingBox.height / 2;
            const freestyleAction: CompiledAction = {
              cueId: cand.id,
              actionType: 'click',
              selector: cand.selector,
              boundingBox: cand.boundingBox,
              fallbackCoords: { x: cx, y: cy },
              zoomLevel: 1.65,
              verified: true,
              targetLabel: cand.label,
            };
            await get().executeAction(freestyleAction, { advanceBeat: false });
          }
        }
      }

      return result;
    } catch (err) {
      set({ conductorBusy: false });
      const msg = err instanceof Error ? err.message : String(err);
      get().showToast(`Conductor error: ${msg}`, 'error');
      return null;
    }
  },

  evaluateLiveAudio: async (wavBase64) => {
    const state = get();
    if (!window.cuepilot?.evaluateAudioChunk || state.conductorBusy) return null;
    const completedSet = new Set(state.completedCueIds);
    const upcomingCues = state.cues.filter((c) => !completedSet.has(c.id)).slice(0, 3);
    if (state.mode === 'scripted' && upcomingCues.length === 0) return null;
    if (state.mode === 'freestyle' && state.gazeCandidates.length === 0) return null;

    set({ conductorBusy: true });
    try {
      const result = await window.cuepilot.evaluateAudioChunk({
        mode: state.mode,
        wavBase64,
        upcomingCues,
        compiledActions: state.compiledActions,
        gazeCandidates: state.gazeCandidates,
      });
      set((s) => ({
        lastDecision: result,
        decisionLogs: [result, ...s.decisionLogs].slice(0, 40),
        conductorBusy: false,
      }));
      if (result.fired && result.selectedOption && result.selectedOption !== 'stay_idle') {
        if (state.mode === 'scripted') {
          const action = get().compiledActions.find((a) => a.cueId === result.selectedOption);
          if (action) await get().executeAction(action, { advanceBeat: true });
        } else {
          const cand = get().gazeCandidates.find(
            (c) => c.id === result.selectedOption || c.selector === result.selectedOption,
          );
          if (cand) {
            await get().executeAction({
              cueId: cand.id,
              actionType: 'click',
              selector: cand.selector,
              boundingBox: cand.boundingBox,
              fallbackCoords: {
                x: cand.boundingBox.x + cand.boundingBox.width / 2,
                y: cand.boundingBox.y + cand.boundingBox.height / 2,
              },
              zoomLevel: 1.65,
              verified: true,
              targetLabel: cand.label,
            });
          }
        }
      }
      return result;
    } catch {
      set({ conductorBusy: false });
      return null;
    }
  },

  clearDecisionLogs: () => set({ decisionLogs: [], lastDecision: null }),

  setTeleprompterOpen: (teleprompterOpen) =>
    set((state) => ({
      teleprompterOpen,
      gazeActive:
        state.mode === 'scripted' && teleprompterOpen ? false : state.gazeActive,
      gazeStatus:
        state.mode === 'scripted' && teleprompterOpen
          ? 'Suspended (Scripted Teleprompter)'
          : state.gazeStatus,
    })),

  setTeleprompterDetached: (teleprompterDetached) => set({ teleprompterDetached }),

  toggleTeleprompterDetached: async () => {
    const next = !get().teleprompterDetached;
    if (!window.cuepilot?.toggleDetachedTeleprompter) {
      set({ teleprompterDetached: next });
      return;
    }
    try {
      const res = await window.cuepilot.toggleDetachedTeleprompter(next);
      set({ teleprompterDetached: res.open });
    } catch {
      set({ teleprompterDetached: next });
    }
  },

  setTeleprompterPaused: (teleprompterPaused) => set({ teleprompterPaused }),
  toggleTeleprompterPaused: () => set((s) => ({ teleprompterPaused: !s.teleprompterPaused })),
  setTeleprompterSpeed: (teleprompterSpeed) =>
    set({ teleprompterSpeed: Math.max(0.4, Math.min(2.5, teleprompterSpeed)) }),

  hydrateSettingsFromMain: async () => {
    if (!window.cuepilot?.getSettings) return;
    try {
      const mainSettings = await window.cuepilot.getSettings();
      const merged: StudioSettings = {
        ...DEFAULT_SETTINGS,
        ...mainSettings,
      };
      safeWriteJson(STORAGE_KEYS.settings, merged);
      set((state) => ({
        settings: merged,
        ...(merged.experimentalGazeMode
          ? {}
          : {
              mode: 'scripted' as OperatingMode,
              gazeActive: false,
              calibratorOpen: false,
            }),
        ...(state.mode === 'freestyle' && !merged.experimentalGazeMode
          ? { gazeCandidates: [] }
          : {}),
      }));
    } catch {
      // Keep local defaults
    }
  },

  updateSettings: async (patch) => {
    const merged: StudioSettings = { ...get().settings, ...patch };
    safeWriteJson(STORAGE_KEYS.settings, merged);
    set({
      settings: merged,
      ...(!merged.experimentalGazeMode
        ? {
            mode: 'scripted' as OperatingMode,
            gazeActive: false,
            calibratorOpen: false,
            gazeCandidates: [],
          }
        : {}),
    });
    if (window.cuepilot?.updateSettings) {
      try {
        const saved = await window.cuepilot.updateSettings(patch);
        const finalMerged = { ...merged, ...saved };
        safeWriteJson(STORAGE_KEYS.settings, finalMerged);
        set({
          settings: finalMerged,
          ...(!finalMerged.experimentalGazeMode
            ? {
                mode: 'scripted' as OperatingMode,
                gazeActive: false,
                calibratorOpen: false,
                gazeCandidates: [],
              }
            : {}),
        });
      } catch {
        // Ignore IPC error
      }
    }
  },

  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setExportOpen: (exportOpen) => set({ exportOpen }),
  setCalibratorOpen: (calibratorOpen) => set({ calibratorOpen }),

  showToast: (message, tone = 'info') => {
    const id = `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    set({ toast: { id, tone, message } });
    window.setTimeout(() => {
      if (get().toast?.id === id) {
        set({ toast: null });
      }
    }, 3600);
  },

  clearToast: () => set({ toast: null }),
}));

// Keep unused type lint quiet if needed
export type { BoundingBox };
export { makeFallbackBox };
