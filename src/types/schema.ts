export type ActionType = 'click' | 'hover' | 'scroll' | 'type' | 'zoom_only';
export type OperatingMode = 'scripted' | 'freestyle';
export type WorkflowMode = 'live_take' | 'audio_stitch' | 'script_to_video';
export type TargetPlatform = 'web' | 'macos' | 'android' | 'ios';
export type AspectPreset = '16:9' | '9:16' | '1:1';
export type SpringPreset = 'mellow' | 'smooth' | 'snappy';
export type CursorStyle = 'macos' | 'dot' | 'spotlight' | 'hidden';

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ScriptCue {
  id: string;
  anchorText: string;
  rawInstruction: string;
  actionType: ActionType;
  zoomLevel?: number;
  textToType?: string;
  scrollDeltaY?: number;
  charOffsetStart?: number;
  charOffsetEnd?: number;
}

export interface ScriptSegment {
  id: string;
  text: string;
  cueId?: string;
}

export interface CompiledAction {
  cueId: string;
  actionType: ActionType;
  selector: string;
  fallbackCoords: { x: number; y: number };
  boundingBox: BoundingBox;
  zoomLevel: number;
  textToType?: string;
  scrollDeltaY?: number;
  verified: boolean;
  targetLabel?: string;
  error?: string;
}

export interface GazeCandidate {
  id: string;
  tag: string;
  label: string;
  selector: string;
  boundingBox: BoundingBox;
  distancePx: number;
}

export interface TimelineEvent {
  timestampMs: number;
  type: 'cursor_move' | 'click' | 'zoom_in' | 'zoom_out';
  x: number;
  y: number;
  zoomLevel?: number;
  durationMs?: number;
  cueId?: string;
}

export interface ZoomKeyframe {
  id: string;
  startMs: number;
  endMs: number;
  targetX: number;
  targetY: number;
  zoomLevel: number;
  cueId?: string;
}

export interface DecisionEvalResult {
  timestampMs: number;
  mode: OperatingMode;
  selectedOption: string;
  confidence: number;
  probabilities: Record<string, number>;
  isNegated?: boolean;
  noulNegated?: number;
  uiReady?: boolean;
  noulUiReady?: number;
  triggerIntent?: boolean;
  noulTriggerIntent?: number;
  fired: boolean;
  reason: string;
  latencyMs: number;
}

export interface CalibrationSample {
  screenX: number;
  screenY: number;
  features: number[];
}

export interface CalibrationProfile {
  weightsX: number[];
  weightsY: number[];
  calibratedAt: number;
  meanErrorPx: number;
}

export type AIProvider = 'gemini' | 'openai' | 'anthropic' | 'ollama';

export interface StudioSettings {
  geminiApiKey: string;
  computerUseModel: string;
  decisionsModel: string;
  cdpPort: number;
  confidenceThreshold: number;
  simulationMode: boolean;
  autoResetAfterPrep: boolean;
  showGazeHud: boolean;
  experimentalGazeMode?: boolean;
  micDeviceId?: string;
  showCountdown?: boolean;
  aiProvider?: AIProvider;
  openaiApiKey?: string;
  openaiModel?: string;
  anthropicApiKey?: string;
  anthropicModel?: string;
  ollamaUrl?: string;
  ollamaModel?: string;
  elevenLabsApiKey?: string;
  elevenLabsVoiceId?: string;
}

export interface WebcamPipOptions {
  enabled: boolean;
  shape: 'circle' | 'rounded' | 'split';
  corner: 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';
  sizeRatio: number; // e.g. 0.18 of viewport width
}

export interface WordTimestamp {
  word: string;
  startMs: number;
  endMs: number;
}

export interface AlignedCueTimestamp {
  cueId: string;
  timestampMs: number;
  confidence: number;
  source: 'tts' | 'gemini_audio' | 'proportional' | 'manual';
  matchedText?: string;
}

export interface TTSSynthesisResult {
  provider: 'elevenlabs' | 'mock';
  audioBase64?: string;
  mimeType: string;
  spokenText: string;
  durationMs: number;
  words: WordTimestamp[];
  cueTimestamps: AlignedCueTimestamp[];
}

export interface SegmentedReplayStep {
  index: number;
  cueId: string;
  targetStartMs: number;
  targetEndMs: number;
  targetDurationMs: number;
  action: CompiledAction;
}

export interface RemotionBundleOptions {
  projectName?: string;
  fps: 60 | 30;
  aspectPreset: AspectPreset;
  springPreset: SpringPreset;
  cursorStyle: CursorStyle;
  showClickRipples: boolean;
  showCaptions: boolean;
  webcamPip?: WebcamPipOptions;
  deviceFrame?: 'none' | 'browser' | 'phone' | 'macos';
}

export type WallpaperPreset =
  | 'none'
  | 'midnight'
  | 'aurora'
  | 'sunset'
  | 'ocean'
  | 'obsidian';

export interface ExportOptions {
  springPreset: SpringPreset;
  cursorStyle: CursorStyle;
  cursorScale: number;
  showClickRipples: boolean;
  fps: 60 | 30;
  outputPath?: string;
  wallpaper?: WallpaperPreset;
  paddingPx?: number;
  borderRadiusPx?: number;
  trimStartMs?: number;
  trimEndMs?: number;
}

export interface ReadinessStatus {
  platform: string;
  micStatus: 'granted' | 'denied' | 'not-determined' | 'restricted' | 'unknown';
  helperMicStatus?: 'granted' | 'denied' | 'not-determined' | 'restricted' | 'unknown';
  cameraStatus: 'granted' | 'denied' | 'not-determined' | 'restricted' | 'unknown';
  screenStatus?: 'granted' | 'denied' | 'not-determined' | 'restricted' | 'unknown';
  nativeSpeechAvailable: boolean;
}

export interface ExportProgress {
  phase: 'decoding' | 'compositing' | 'encoding' | 'done' | 'error';
  percent: number;
  outputPath?: string;
  error?: string;
}

export interface CursorFrame {
  x: number;
  y: number;
  clicking: boolean;
  zoomLevel: number;
  focusX: number;
  focusY: number;
  timestampMs: number;
}

export interface TeleprompterSyncState {
  segments: ScriptSegment[];
  activeCueId: string | null;
  completedCueIds: string[];
  isRecording: boolean;
  scrollSpeed: number;
  micRms: number;
  spokenWordIndex?: number;
}

export type TeleprompterCommand = 'fire_next' | 'skip' | 'toggle_pause' | 'dock';

export interface LocalSpeechEvent {
  event: 'ready' | 'transcript' | 'warning' | 'error';
  text?: string;
  isFinal?: boolean;
  onDevice?: boolean;
  code?: string;
  message?: string;
}

export interface ElevenLabsVoice {
  voiceId: string;
  name: string;
  category?: string;
  previewUrl?: string;
}

export interface CuePilotAPI {
  attachWebview(webContentsId: number): Promise<{ ok: boolean; url: string; defaultDemoUrl: string }>;
  getDefaultDemoUrl(): Promise<string>;
  navigate(url: string): Promise<{ ok: boolean; url: string }>;
  getElementsInRadius(x: number, y: number, radiusPx: number): Promise<GazeCandidate[]>;
  pickElement(): Promise<{ selector: string; boundingBox: BoundingBox; label: string } | null>;
  cancelPickElement(): Promise<void>;
  testGlideClick(selectorOrCoords?: {
    selector?: string;
    x?: number;
    y?: number;
    zoomLevel?: number;
  }): Promise<{ ok: boolean; target: BoundingBox }>;
  mapActions(cues: ScriptCue[]): Promise<{ actions: CompiledAction[]; resetComplete: boolean }>;
  executeAction(action: CompiledAction): Promise<{ ok: boolean; events: TimelineEvent[] }>;
  onPrepProgress(
    cb: (data: { cueId: string; index: number; total: number; status: string }) => void
  ): () => void;
  onCursorFrame(cb: (frame: CursorFrame) => void): () => void;
  evaluateAudioChunk(payload: {
    mode: OperatingMode;
    wavBase64?: string;
    simulatedUtterance?: string;
    upcomingCues?: ScriptCue[];
    compiledActions?: CompiledAction[];
    gazeCandidates?: GazeCandidate[];
  }): Promise<DecisionEvalResult>;
  resetConductorCooldowns(): Promise<void>;
  getCaptureSourceId(webContentsId: number): Promise<string>;
  captureViewportFrameJpeg(quality?: number): Promise<string>;
  startMp4ExportSession(opts: {
    fps: number;
    width: number;
    height: number;
    audioWebmBase64?: string;
    outputPath?: string;
  }): Promise<{ sessionId: string; outputPath: string }>;
  writeExportFrame(payload: { sessionId: string; jpegOrRawBuffer: Uint8Array }): Promise<void>;
  finishMp4ExportSession(
    sessionId: string
  ): Promise<{ ok: boolean; outputPath: string; durationSec: number; sizeBytes: number }>;
  saveRecordingWebm(payload: {
    videoBase64: string;
    audioBase64?: string;
  }): Promise<{ videoPath: string; audioPath?: string }>;
  getSettings(): Promise<StudioSettings>;
  updateSettings(patch: Partial<StudioSettings>): Promise<StudioSettings>;
  ensureMicrophonePermission(): Promise<{ granted: boolean; status: string }>;
  transcribeAudioChunk(payload: {
    wavBase64: string;
    contextHint?: string;
  }): Promise<{ transcript: string; error?: string }>;
  generateScriptFromPage(): Promise<{ script: string; source: 'gemini' | 'local'; error?: string }>;
  startLocalSpeechRecognizer(opts?: { hints?: string[] }): Promise<{ ok: boolean; error?: string }>;
  stopLocalSpeechRecognizer(): Promise<void>;
  onLocalSpeechEvent(cb: (ev: LocalSpeechEvent) => void): () => void;
  listElevenLabsVoices(): Promise<{ voices: ElevenLabsVoice[]; error?: string }>;
  cloneElevenLabsVoice(payload: {
    name: string;
    audioBase64: string;
    mimeType?: string;
    description?: string;
  }): Promise<{ voice?: ElevenLabsVoice; error?: string }>;
  synthesizeElevenLabsSpeech(payload: {
    scriptMarkdown: string;
    cues: ScriptCue[];
    voiceId?: string;
  }): Promise<{ result?: TTSSynthesisResult; error?: string }>;
  getDiagnostics(): Promise<string>;
  getReadinessStatus(): Promise<ReadinessStatus>;
  requestNativeSpeechPermission(): Promise<{ granted: boolean; status: string }>;
  openOsPermissionSettings(pane: 'microphone' | 'camera' | 'speech'): Promise<void>;
  toggleDetachedTeleprompter(open: boolean): Promise<{ open: boolean }>;
  syncTeleprompterState(state: TeleprompterSyncState): void;
  onTeleprompterState(cb: (state: any) => void): () => void;
  sendTeleprompterCommand(cmd: TeleprompterCommand): void;
  onTeleprompterCommand(cb: (cmd: TeleprompterCommand) => void): () => void;
}

declare global {
  interface Window {
    cuepilot: CuePilotAPI;
  }
}
