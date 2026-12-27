import { contextBridge, ipcRenderer } from 'electron';
import type {
  CompiledAction,
  CuePilotAPI,
  CursorFrame,
  GazeCandidate,
  OperatingMode,
  ScriptCue,
  StudioSettings,
  TeleprompterCommand,
  TeleprompterSyncState,
} from '../src/types/schema';

const api: CuePilotAPI = {
  attachWebview: (webContentsId: number) =>
    ipcRenderer.invoke('cuepilot:attach-webview', webContentsId),

  getDefaultDemoUrl: () => ipcRenderer.invoke('cuepilot:get-default-demo-url'),

  navigate: (url: string) => ipcRenderer.invoke('cuepilot:navigate', url),

  getElementsInRadius: (x: number, y: number, radiusPx: number) =>
    ipcRenderer.invoke('cuepilot:get-elements-in-radius', x, y, radiusPx),

  pickElement: () => ipcRenderer.invoke('cuepilot:pick-element'),

  cancelPickElement: () => ipcRenderer.invoke('cuepilot:cancel-pick-element'),

  testGlideClick: (selectorOrCoords?: {
    selector?: string;
    x?: number;
    y?: number;
    zoomLevel?: number;
  }) => ipcRenderer.invoke('cuepilot:test-glide-click', selectorOrCoords),

  mapActions: (cues: ScriptCue[]) => ipcRenderer.invoke('cuepilot:map-actions', cues),

  executeAction: (action: CompiledAction) => ipcRenderer.invoke('cuepilot:execute-action', action),

  onPrepProgress: (
    cb: (data: { cueId: string; index: number; total: number; status: string }) => void
  ) => {
    const handler = (
      _e: Electron.IpcRendererEvent,
      data: { cueId: string; index: number; total: number; status: string }
    ) => cb(data);
    ipcRenderer.on('cuepilot:prep-progress', handler);
    return () => ipcRenderer.removeListener('cuepilot:prep-progress', handler);
  },

  onCursorFrame: (cb: (frame: CursorFrame) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, frame: CursorFrame) => cb(frame);
    ipcRenderer.on('cuepilot:cursor-frame', handler);
    return () => ipcRenderer.removeListener('cuepilot:cursor-frame', handler);
  },

  evaluateAudioChunk: (payload: {
    mode: OperatingMode;
    wavBase64?: string;
    simulatedUtterance?: string;
    upcomingCues?: ScriptCue[];
    compiledActions?: CompiledAction[];
    gazeCandidates?: GazeCandidate[];
  }) => ipcRenderer.invoke('cuepilot:evaluate-audio-chunk', payload),

  resetConductorCooldowns: () => ipcRenderer.invoke('cuepilot:reset-conductor-cooldowns'),

  getCaptureSourceId: (webContentsId: number) =>
    ipcRenderer.invoke('cuepilot:get-capture-source-id', webContentsId),

  captureViewportFrameJpeg: (quality?: number) =>
    ipcRenderer.invoke('cuepilot:capture-viewport-frame-jpeg', quality),

  startMp4ExportSession: (opts: {
    fps: number;
    width: number;
    height: number;
    audioWebmBase64?: string;
    outputPath?: string;
  }) => ipcRenderer.invoke('cuepilot:start-mp4-export-session', opts),

  writeExportFrame: (payload: { sessionId: string; jpegOrRawBuffer: Uint8Array }) =>
    ipcRenderer.invoke('cuepilot:write-export-frame', payload),

  finishMp4ExportSession: (sessionId: string) =>
    ipcRenderer.invoke('cuepilot:finish-mp4-export-session', sessionId),

  saveRecordingWebm: (payload: { videoBase64: string; audioBase64?: string }) =>
    ipcRenderer.invoke('cuepilot:save-recording-webm', payload),

  getSettings: () => ipcRenderer.invoke('cuepilot:get-settings'),

  ensureMicrophonePermission: () => ipcRenderer.invoke('cuepilot:ensure-microphone-permission'),

  transcribeAudioChunk: (payload: { wavBase64: string; contextHint?: string }) =>
    ipcRenderer.invoke('cuepilot:transcribe-audio', payload),

  generateScriptFromPage: () => ipcRenderer.invoke('cuepilot:generate-script'),

  startLocalSpeechRecognizer: (opts?: { hints?: string[] }) =>
    ipcRenderer.invoke('cuepilot:start-local-speech', opts),

  stopLocalSpeechRecognizer: () => ipcRenderer.invoke('cuepilot:stop-local-speech'),

  onLocalSpeechEvent: (cb: (ev: any) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, ev: any) => cb(ev);
    ipcRenderer.on('cuepilot:local-speech-event', handler);
    return () => ipcRenderer.removeListener('cuepilot:local-speech-event', handler);
  },

  listElevenLabsVoices: () => ipcRenderer.invoke('cuepilot:elevenlabs-list-voices'),

  cloneElevenLabsVoice: (payload: {
    name: string;
    audioBase64: string;
    mimeType?: string;
    description?: string;
  }) => ipcRenderer.invoke('cuepilot:elevenlabs-clone-voice', payload),

  synthesizeElevenLabsSpeech: (payload: {
    scriptMarkdown: string;
    cues: ScriptCue[];
    voiceId?: string;
  }) => ipcRenderer.invoke('cuepilot:elevenlabs-synthesize', payload),

  getDiagnostics: () => ipcRenderer.invoke('cuepilot:get-diagnostics'),

  getReadinessStatus: () => ipcRenderer.invoke('cuepilot:get-readiness-status'),

  requestNativeSpeechPermission: () =>
    ipcRenderer.invoke('cuepilot:request-native-speech-permission'),

  openOsPermissionSettings: (pane: 'microphone' | 'camera' | 'speech') =>
    ipcRenderer.invoke('cuepilot:open-os-permission-settings', pane),

  updateSettings: (patch: Partial<StudioSettings>) =>
    ipcRenderer.invoke('cuepilot:update-settings', patch),

  toggleDetachedTeleprompter: (open: boolean) =>
    ipcRenderer.invoke('cuepilot:toggle-detached-teleprompter', open),

  syncTeleprompterState: (state: TeleprompterSyncState) =>
    ipcRenderer.send('cuepilot:sync-teleprompter-state', state),

  onTeleprompterState: (cb: (state: any) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, state: any) => cb(state);
    ipcRenderer.on('cuepilot:teleprompter-state', handler);
    return () => ipcRenderer.removeListener('cuepilot:teleprompter-state', handler);
  },

  sendTeleprompterCommand: (cmd: TeleprompterCommand) =>
    ipcRenderer.send('cuepilot:teleprompter-command', cmd),

  onTeleprompterCommand: (cb: (cmd: TeleprompterCommand) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, cmd: TeleprompterCommand) => cb(cmd);
    ipcRenderer.on('cuepilot:teleprompter-command', handler);
    return () => ipcRenderer.removeListener('cuepilot:teleprompter-command', handler);
  },
};

contextBridge.exposeInMainWorld('cuepilot', api);
