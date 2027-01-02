import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { promisify } from 'node:util';
import dotenv from 'dotenv';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  screen,
  session,
  shell,
  systemPreferences,
  type MenuItemConstructorOptions,
} from 'electron';
import { CDPController } from './cdp-controller';
import { FFmpegExporter } from './ffmpeg-exporter';
import { checkForUpdates } from './updater';
import { compileScriptCues } from '../src/core/prep-engine';
import { executeChoreographedAction } from '../src/core/motion-engine';
import { DecisionsConductor } from '../src/core/decisions-client';
import { ElevenLabsTTSProvider } from '../src/core/tts-provider';
import { generateMultimodalText } from '../src/core/llm-client';
import type {
  BoundingBox,
  CompiledAction,
  CursorFrame,
  GazeCandidate,
  OperatingMode,
  ScriptCue,
  StudioSettings,
  TeleprompterCommand,
  TeleprompterSyncState,
} from '../src/types/schema';

dotenv.config({ path: path.join(process.cwd(), '.env') });

const INITIAL_CDP_PORT = Number(process.env.CDP_PORT) || 9222;
let activeCdpPort = INITIAL_CDP_PORT;

function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => {
      server.close(() => resolve(true));
    });
    server.listen(port, '127.0.0.1');
  });
}

async function findFreePort(startPort: number, attempts = 25): Promise<number> {
  for (let i = 0; i < attempts; i++) {
    const candidate = startPort + i;
    if (await isPortFree(candidate)) return candidate;
  }
  return startPort;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.wasm': 'application/wasm',
  '.task': 'application/octet-stream',
  '.ico': 'image/x-icon',
};

let staticServer: http.Server | null = null;
let staticServerPort = 0;

function getStaticRoot(): string {
  const candidates = [
    path.join(app.getAppPath(), 'public'),
    path.join(app.getAppPath(), 'dist'),
    path.join(process.cwd(), 'public'),
    path.join(process.cwd(), 'dist'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'demo-saas', 'index.html'))) {
      return dir;
    }
  }
  return path.join(process.cwd(), 'public');
}

function startStaticServer(): Promise<number> {
  return new Promise((resolve, reject) => {
    const root = getStaticRoot();
    const server = http.createServer((req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
        let relPath = decodeURIComponent(reqUrl.pathname);
        if (relPath === '/') relPath = '/demo-saas/index.html';
        const resolved = path.resolve(root, `.${relPath}`);
        if (!resolved.startsWith(path.resolve(root))) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
        let target = resolved;
        if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
          target = path.join(target, 'index.html');
        }
        if (!fs.existsSync(target)) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        const ext = path.extname(target).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': 'no-store',
        });
        fs.createReadStream(target).pipe(res);
      } catch (err) {
        res.writeHead(500);
        res.end(String(err));
      }
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        staticServer = server;
        staticServerPort = addr.port;
        resolve(addr.port);
      } else {
        reject(new Error('Failed to bind static server'));
      }
    });
  });
}

function getDefaultDemoUrl(): string {
  if (staticServerPort > 0) {
    return `http://127.0.0.1:${staticServerPort}/demo-saas/index.html`;
  }
  return `file://${path.join(getStaticRoot(), 'demo-saas', 'index.html')}`;
}

let settings: StudioSettings = {
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  computerUseModel: process.env.GEMINI_COMPUTER_USE_MODEL || 'gemini-2.5-computer-use-preview',
  decisionsModel: process.env.GEMINI_DECISIONS_MODEL || 'gemini-decision-2',
  cdpPort: INITIAL_CDP_PORT,
  confidenceThreshold: Number(process.env.DECISIONS_CONFIDENCE_THRESHOLD) || 0.9,
  simulationMode: !process.env.GEMINI_API_KEY,
  autoResetAfterPrep: true,
  showGazeHud: true,
  experimentalGazeMode: process.env.CUEPILOT_EXPERIMENTAL_GAZE === '1',
};

function getUserSettingsPath(): string {
  return path.join(app.getPath('userData'), 'settings.json');
}

function loadPersistedSettings(): void {
  try {
    const filePath = getUserSettingsPath();
    if (!fs.existsSync(filePath)) return;
    const raw = fs.readFileSync(filePath, 'utf8');
    const saved = JSON.parse(raw) as Partial<StudioSettings>;
    settings = {
      ...settings,
      ...saved,
      // Always honor live active CDP port probed on this startup
      cdpPort: activeCdpPort,
    };
  } catch (err) {
    console.warn('[cuepilot] Failed to read persisted userData settings:', err);
  }
}

function persistSettingsToDisk(): void {
  try {
    const filePath = getUserSettingsPath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(settings, null, 2), { mode: 0o600 });
  } catch (err) {
    console.warn('[cuepilot] Failed to persist userData settings:', err);
  }
}

const execFileAsync = promisify(execFile);

let mainWindow: BrowserWindow | null = null;
let teleprompterWindow: BrowserWindow | null = null;
let lastTeleprompterState: TeleprompterSyncState | null = null;
let micPromptOpen = false;
let speechPromptOpen = false;
let localSpeechProc: ChildProcessWithoutNullStreams | null = null;
let localSpeechStopFile: string | null = null;
let localSpeechOutFile: string | null = null;
let localSpeechTailTimer: ReturnType<typeof setInterval> | null = null;

function getSpeechAppBundlePath(speechBin: string): string | null {
  const idx = speechBin.indexOf('.app/Contents/MacOS/');
  return idx !== -1 ? speechBin.slice(0, idx + 4) : null;
}

async function runSpeechHelperAuthDetailed(
  speechBin: string,
  flag: '--check-auth' | '--request-auth',
  timeoutMs: number
): Promise<{ status: string; speech: string; mic: string }> {
  const parsePayload = (raw: string) => {
    const parsed = JSON.parse(raw.trim());
    const status = String(parsed?.status || 'denied');
    const speech = String(parsed?.speech || (status === 'authorized' ? 'authorized' : status));
    const mic = String(parsed?.mic || (status === 'authorized' ? 'granted' : 'unknown'));
    return { status, speech, mic };
  };

  const bundlePath = getSpeechAppBundlePath(speechBin);
  if (bundlePath) {
    const tmpOut = path.join(
      app.getPath('temp'),
      `cuepilot-speech-auth-${Date.now()}-${Math.random().toString(36).slice(2)}.json`
    );
    try {
      await execFileAsync('open', ['-W', '-n', bundlePath, '--args', flag, '--out', tmpOut], {
        timeout: timeoutMs,
      });
      // `open -W` may return early for short-lived Swift apps; poll briefly for the JSON output.
      const waitLimitMs = flag === '--request-auth' ? Math.min(timeoutMs, 35000) : 2500;
      const deadline = Date.now() + waitLimitMs;
      while (Date.now() < deadline) {
        if (fs.existsSync(tmpOut)) {
          const raw = fs.readFileSync(tmpOut, 'utf8').trim();
          if (raw.startsWith('{') && raw.endsWith('}')) {
            return parsePayload(raw);
          }
        }
        await new Promise((r) => setTimeout(r, 80));
      }
      return { status: 'denied', speech: 'denied', mic: 'unknown' };
    } finally {
      try {
        if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
      } catch {
        // ignore cleanup error
      }
    }
  }
  const { stdout } = await execFileAsync(speechBin, [flag], { timeout: timeoutMs });
  return parsePayload(stdout);
}

function stopLocalSpeechProcess(): void {
  if (localSpeechTailTimer) {
    clearInterval(localSpeechTailTimer);
    localSpeechTailTimer = null;
  }
  if (localSpeechStopFile) {
    const stopFile = localSpeechStopFile;
    const outFile = localSpeechOutFile;
    localSpeechStopFile = null;
    localSpeechOutFile = null;
    try {
      fs.writeFileSync(stopFile, 'stop');
    } catch {
      // ignore
    }
    setTimeout(() => {
      try {
        if (fs.existsSync(stopFile)) fs.unlinkSync(stopFile);
      } catch {
        // ignore
      }
      try {
        if (outFile && fs.existsSync(outFile)) fs.unlinkSync(outFile);
      } catch {
        // ignore
      }
    }, 1500);
  }
  if (!localSpeechProc) return;
  try {
    localSpeechProc.stdin.end();
  } catch {
    // ignore
  }
  try {
    localSpeechProc.kill('SIGTERM');
  } catch {
    // ignore
  }
  localSpeechProc = null;
}

async function resolveLocalSpeechBinary(): Promise<string | null> {
  if (process.platform !== 'darwin') return null;

  const prebuiltCandidates = [
    path.join(process.cwd(), 'build', 'CuePilotSpeech.app', 'Contents', 'MacOS', 'cuepilot-speech-helper'),
    path.join(process.resourcesPath || '', 'CuePilotSpeech.app', 'Contents', 'MacOS', 'cuepilot-speech-helper'),
    path.join(process.cwd(), 'build', 'cuepilot-speech-helper'),
    path.join(process.resourcesPath || '', 'cuepilot-speech-helper'),
    path.join(app.getPath('userData'), 'cuepilot-speech-helper'),
  ];
  for (const bin of prebuiltCandidates) {
    if (bin && fs.existsSync(bin)) {
      return bin;
    }
  }

  // Compile on-demand from scripts/macos-speech-helper.swift if swiftc is available
  const swiftSrcCandidates = [
    path.join(process.cwd(), 'scripts', 'macos-speech-helper.swift'),
    path.join(process.resourcesPath || '', 'scripts', 'macos-speech-helper.swift'),
    path.join(__dirname, '..', 'scripts', 'macos-speech-helper.swift'),
  ];
  const swiftSrc = swiftSrcCandidates.find((p) => fs.existsSync(p));
  if (!swiftSrc) return null;

  const outBin = path.join(app.getPath('userData'), 'cuepilot-speech-helper');
  const plistCandidates = [
    path.join(process.cwd(), 'scripts', 'speech-helper-Info.plist'),
    path.join(process.resourcesPath || '', 'scripts', 'speech-helper-Info.plist'),
    path.join(__dirname, '..', 'scripts', 'speech-helper-Info.plist'),
  ];
  const plistPath = plistCandidates.find((p) => fs.existsSync(p));
  try {
    fs.mkdirSync(path.dirname(outBin), { recursive: true });
    const compileArgs = [
      '-O',
      swiftSrc,
      '-o',
      outBin,
      '-framework',
      'Speech',
      '-framework',
      'AVFoundation',
      '-framework',
      'Foundation',
    ];
    if (plistPath) {
      compileArgs.push('-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__info_plist', '-Xlinker', plistPath);
    }
    await execFileAsync('swiftc', compileArgs);
    return fs.existsSync(outBin) ? outBin : null;
  } catch (err) {
    console.warn('[cuepilot] Failed to compile macOS local speech helper:', err);
    return null;
  }
}

async function ensureMicrophonePermission(): Promise<{ granted: boolean; status: string }> {
  if (process.platform !== 'darwin') {
    return { granted: true, status: 'granted' };
  }
  const status = systemPreferences.getMediaAccessStatus('microphone');
  if (status === 'granted') {
    return { granted: true, status };
  }
  if (status === 'not-determined') {
    const granted = await systemPreferences.askForMediaAccess('microphone');
    return { granted, status: granted ? 'granted' : 'denied' };
  }
  // 'denied' or 'restricted': macOS will not re-show the TCC prompt, so guide the user to Settings.
  if (!micPromptOpen) {
    micPromptOpen = true;
    try {
      const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
      const opts = {
        type: 'warning' as const,
        title: 'Microphone Access Required',
        message: 'CuePilot does not have permission to use your microphone.',
        detail:
          'macOS will not show the permission prompt again after access is denied. Open System Settings → Privacy & Security → Microphone, enable CuePilot (or your terminal/IDE when running from source), then press Record again.',
        buttons: ['Open System Settings', 'Not Now'],
        defaultId: 0,
        cancelId: 1,
      };
      const result = parent
        ? await dialog.showMessageBox(parent, opts)
        : await dialog.showMessageBox(opts);
      if (result.response === 0) {
        void shell.openExternal(
          'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'
        );
      }
    } finally {
      micPromptOpen = false;
    }
  }
  return { granted: false, status };
}
let cdpController: CDPController | null = null;
const ffmpegExporter = new FFmpegExporter();
const conductor = new DecisionsConductor(1500);

let lastCursor = { x: 640, y: 360 };

function sendToMain(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function emitCursorFrame(frame: CursorFrame): void {
  sendToMain('cuepilot:cursor-frame', frame);
}

function getRendererUrl(hash = ''): string {
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    return hash ? `${devUrl}#${hash}` : devUrl;
  }
  const indexPath = path.join(__dirname, '..', 'dist', 'index.html');
  return hash ? `file://${indexPath}#${hash}` : `file://${indexPath}`;
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 1120,
    minHeight: 700,
    backgroundColor: '#121215',
    title: 'CuePilot Studio',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 18, y: 15 } } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      sandbox: false,
    },
  });

  const url = getRendererUrl();
  if (url.startsWith('http://') || url.startsWith('https://')) {
    void win.loadURL(url);
  } else {
    void win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  win.on('closed', () => {
    mainWindow = null;
    if (teleprompterWindow && !teleprompterWindow.isDestroyed()) {
      teleprompterWindow.close();
      teleprompterWindow = null;
    }
  });

  return win;
}

const TELEPROMPTER_BOUNDS_FILE = 'teleprompter-bounds.json';

function loadTeleprompterBounds(): { x?: number; y?: number; width: number; height: number } {
  const display = screen.getPrimaryDisplay();
  const defaultWidth = 560;
  const defaultHeight = 220;
  const defaultBounds = {
    width: defaultWidth,
    height: defaultHeight,
    x: Math.round(display.workArea.x + (display.workArea.width - defaultWidth) / 2),
    y: Math.round(display.workArea.y + 18),
  };

  try {
    const filePath = path.join(app.getPath('userData'), TELEPROMPTER_BOUNDS_FILE);
    if (!fs.existsSync(filePath)) return defaultBounds;
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as {
      x?: number;
      y?: number;
      width?: number;
      height?: number;
    };
    const width = Math.max(360, Math.min(1400, Number(raw.width) || defaultWidth));
    const height = Math.max(120, Math.min(600, Number(raw.height) || defaultHeight));
    const x = Number.isFinite(raw.x) ? Number(raw.x) : defaultBounds.x;
    const y = Number.isFinite(raw.y) ? Number(raw.y) : defaultBounds.y;

    // Ensure saved position is still visible on a connected display
    const onScreen = screen.getAllDisplays().some((d) => {
      const wa = d.workArea;
      return x + width > wa.x + 60 && x < wa.x + wa.width - 60 && y >= wa.y - 20 && y < wa.y + wa.height - 40;
    });
    return onScreen ? { x, y, width, height } : defaultBounds;
  } catch {
    return defaultBounds;
  }
}

function saveTeleprompterBounds(win: BrowserWindow): void {
  try {
    if (win.isDestroyed()) return;
    const bounds = win.getBounds();
    const filePath = path.join(app.getPath('userData'), TELEPROMPTER_BOUNDS_FILE);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(bounds, null, 2));
  } catch {
    // Ignore persistence errors
  }
}

function createTeleprompterWindow(): BrowserWindow {
  const { x, y, width, height } = loadTeleprompterBounds();

  const win = new BrowserWindow({
    width,
    height,
    minWidth: 360,
    minHeight: 120,
    x,
    y,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    resizable: true,
    skipTaskbar: true,
    hasShadow: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  let saveTimer: NodeJS.Timeout | null = null;
  const scheduleSave = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveTeleprompterBounds(win), 250);
  };
  win.on('move', scheduleSave);
  win.on('resize', scheduleSave);
  win.on('close', () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTeleprompterBounds(win);
  });

  if (process.platform === 'darwin' || process.platform === 'win32') {
    win.setContentProtection(true);
  }
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void win.loadURL(`${devUrl}#teleprompter`);
  } else {
    void win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), {
      hash: 'teleprompter',
    });
  }

  win.webContents.once('did-finish-load', () => {
    if (lastTeleprompterState && !win.isDestroyed()) {
      win.webContents.send('cuepilot:teleprompter-state', lastTeleprompterState);
    }
  });

  win.on('closed', () => {
    teleprompterWindow = null;
    sendToMain('cuepilot:teleprompter-command', 'dock');
  });

  return win;
}

function registerIpcHandlers(): void {
  ipcMain.handle('cuepilot:get-default-demo-url', async () => getDefaultDemoUrl());

  ipcMain.handle('cuepilot:attach-webview', async (_e, webContentsId: number) => {
    if (!cdpController) {
      cdpController = new CDPController(activeCdpPort);
    }
    return cdpController.attachWebview(webContentsId, getDefaultDemoUrl());
  });

  ipcMain.handle('cuepilot:navigate', async (_e, url: string) => {
    if (!cdpController) {
      throw new Error('CDP controller not initialized');
    }
    return cdpController.navigate(url);
  });

  ipcMain.handle(
    'cuepilot:get-elements-in-radius',
    async (_e, x: number, y: number, radiusPx: number) => {
      if (!cdpController) return [];
      try {
        return await cdpController.getElementsInRadius(x, y, radiusPx);
      } catch {
        return [];
      }
    }
  );

  ipcMain.handle('cuepilot:pick-element', async () => {
    if (!cdpController) return null;
    return cdpController.pickElement();
  });

  ipcMain.handle('cuepilot:cancel-pick-element', async () => {
    await cdpController?.cancelPickElement();
  });

  ipcMain.handle(
    'cuepilot:test-glide-click',
    async (
      _e,
      selectorOrCoords?: { selector?: string; x?: number; y?: number; zoomLevel?: number }
    ) => {
      const zoomLevel = selectorOrCoords?.zoomLevel ?? 1.45;
      let target: BoundingBox = {
        x: selectorOrCoords?.x ?? 620,
        y: selectorOrCoords?.y ?? 320,
        width: 120,
        height: 44,
      };

      if (selectorOrCoords?.selector && cdpController) {
        try {
          const box = await cdpController.resolveSelectorBox(selectorOrCoords.selector);
          if (box) target = box;
        } catch {
          // Use coordinate fallback
        }
      }

      const cx = Math.round(target.x + target.width / 2);
      const cy = Math.round(target.y + target.height / 2);

      const action: CompiledAction = {
        cueId: 'test_glide',
        actionType: 'click',
        selector: selectorOrCoords?.selector || '',
        fallbackCoords: { x: cx, y: cy },
        boundingBox: target,
        zoomLevel,
        verified: true,
      };

      let page = null;
      try {
        page = await cdpController?.getPage();
      } catch {
        page = null;
      }

      const result = await executeChoreographedAction(
        page,
        action,
        { cursorX: lastCursor.x, cursorY: lastCursor.y },
        emitCursorFrame
      );
      lastCursor = { x: result.cursorX, y: result.cursorY };

      return { ok: true, target };
    }
  );

  ipcMain.handle('cuepilot:map-actions', async (_e, cues: ScriptCue[]) => {
    if (!cdpController) {
      throw new Error('CDP controller not initialized');
    }
    const page = await cdpController.getPage();
    return compileScriptCues(page, cues, settings, (data) => {
      sendToMain('cuepilot:prep-progress', data);
    });
  });

  ipcMain.handle('cuepilot:execute-action', async (_e, action: CompiledAction) => {
    let page = null;
    try {
      page = await cdpController?.getPage();
    } catch {
      page = null;
    }

    const result = await executeChoreographedAction(
      page,
      action,
      { cursorX: lastCursor.x, cursorY: lastCursor.y },
      emitCursorFrame
    );
    lastCursor = { x: result.cursorX, y: result.cursorY };

    return { ok: true, events: result.events };
  });

  ipcMain.handle(
    'cuepilot:evaluate-audio-chunk',
    async (
      _e,
      payload: {
        mode: OperatingMode;
        wavBase64?: string;
        simulatedUtterance?: string;
        upcomingCues?: ScriptCue[];
        compiledActions?: CompiledAction[];
        gazeCandidates?: GazeCandidate[];
      }
    ) => {
      let frameJpegBase64: string | undefined;
      if (cdpController?.getAttachedWebContents() && !settings.simulationMode) {
        try {
          frameJpegBase64 = await cdpController.captureViewportFrameJpeg(70, 640, 360);
        } catch {
          frameJpegBase64 = undefined;
        }
      }

      return conductor.evaluate(
        {
          mode: payload.mode,
          wavBase64: payload.wavBase64,
          frameJpegBase64,
          simulatedUtterance: payload.simulatedUtterance,
          upcomingCues: payload.upcomingCues,
          compiledActions: payload.compiledActions,
          gazeCandidates: payload.gazeCandidates,
        },
        settings
      );
    }
  );

  ipcMain.handle('cuepilot:reset-conductor-cooldowns', async () => {
    conductor.resetCooldowns();
  });

  ipcMain.handle('cuepilot:get-capture-source-id', async (e, webContentsId: number) => {
    if (!cdpController) {
      cdpController = new CDPController(activeCdpPort);
    }
    return cdpController.getCaptureSourceId(webContentsId, e.sender);
  });

  ipcMain.handle('cuepilot:capture-viewport-frame-jpeg', async (_e, quality = 82) => {
    if (!cdpController) {
      throw new Error('No target webview is attached');
    }
    return cdpController.captureViewportFrameJpeg(quality, 1920, 1080);
  });

  ipcMain.handle(
    'cuepilot:start-mp4-export-session',
    async (
      _e,
      opts: {
        fps: number;
        width: number;
        height: number;
        audioWebmBase64?: string;
        outputPath?: string;
      }
    ) => ffmpegExporter.startSession(opts)
  );

  ipcMain.handle(
    'cuepilot:write-export-frame',
    async (_e, payload: { sessionId: string; jpegOrRawBuffer: Uint8Array }) => {
      await ffmpegExporter.writeFrame(payload.sessionId, payload.jpegOrRawBuffer);
    }
  );

  ipcMain.handle('cuepilot:finish-mp4-export-session', async (_e, sessionId: string) =>
    ffmpegExporter.finishSession(sessionId)
  );

  ipcMain.handle(
    'cuepilot:save-recording-webm',
    async (_e, payload: { videoBase64: string; audioBase64?: string }) =>
      ffmpegExporter.saveRecordingWebm(payload)
  );

  ipcMain.handle('cuepilot:get-settings', async () => ({ ...settings }));

  ipcMain.handle('cuepilot:ensure-microphone-permission', async () => ensureMicrophonePermission());

  ipcMain.handle(
    'cuepilot:transcribe-audio',
    async (_e, payload: { wavBase64: string; contextHint?: string }) => {
      const apiKey = settings.geminiApiKey?.trim();
      if (!apiKey || !payload?.wavBase64) {
        return { transcript: '' };
      }
      try {
        const url =
          'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
        const hint = payload.contextHint?.trim()
          ? ` Expected vocabulary/script context: "${payload.contextHint.trim().slice(0, 260)}".`
          : '';
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    inline_data: {
                      mime_type: 'audio/wav',
                      data: payload.wavBase64,
                    },
                  },
                  {
                    text:
                      `Transcribe ONLY the exact words spoken in this short audio clip. ` +
                      `Return plain text only with no timestamps, quotes, or commentary. ` +
                      `If there is only silence or background noise, return an empty string.${hint}`,
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: 0,
              maxOutputTokens: 96,
              thinkingConfig: { thinkingBudget: 0 },
            },
          }),
        });
        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          return { transcript: '', error: `HTTP ${res.status} ${errText.slice(0, 120)}`.trim() };
        }
        const json: any = await res.json();
        const text = String(json?.candidates?.[0]?.content?.parts?.[0]?.text || '')
          .replace(/\s+/g, ' ')
          .trim();
        return { transcript: text };
      } catch (err: any) {
        return { transcript: '', error: err?.message || String(err) };
      }
    }
  );

  ipcMain.handle('cuepilot:generate-script', async () => {
    if (!cdpController) {
      throw new Error('CDP controller not initialized');
    }
    const page = await cdpController.getPage();
    const pageInfo: {
      title: string;
      url: string;
      headings: string[];
      controls: Array<{ tag: string; label: string }>;
    } = await page.evaluate(() => {
      const headings = Array.from(document.querySelectorAll('h1, h2, h3'))
        .map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim())
        .filter((t) => t.length > 0 && t.length <= 80)
        .slice(0, 6);
      const seen = new Set<string>();
      const controls: Array<{ tag: string; label: string }> = [];
      const els = document.querySelectorAll(
        'button, a[href], [role="button"], [role="tab"], input[placeholder]'
      );
      for (const el of Array.from(els)) {
        const rect = el.getBoundingClientRect();
        if (rect.width < 12 || rect.height < 12 || rect.bottom < 0 || rect.top > window.innerHeight) {
          continue;
        }
        const raw =
          el.getAttribute('aria-label') ||
          el.getAttribute('placeholder') ||
          (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (!raw || raw.length > 48 || seen.has(raw.toLowerCase())) continue;
        seen.add(raw.toLowerCase());
        controls.push({ tag: el.tagName.toLowerCase(), label: raw });
        if (controls.length >= 16) break;
      }
      return {
        title: document.title || '',
        url: window.location.href || '',
        headings,
        controls,
      };
    });

    if (!settings.simulationMode) {
      try {
        const shotBuf = await page.screenshot({ type: 'jpeg', quality: 72 });
        const shotBase64 = Buffer.from(shotBuf).toString('base64');
        const prompt =
          `You are writing a concise, natural spoken product demo script for CuePilot.\n` +
          `Page title: ${pageInfo.title}\n` +
          `Headings: ${pageInfo.headings.join(' | ')}\n` +
          `Visible interactive controls: ${pageInfo.controls.map((c) => `${c.tag}("${c.label}")`).join(', ')}\n\n` +
          `Write a 3-to-4 paragraph walkthrough script (60-110 words total) that a founder can read aloud.\n` +
          `Embed 3 to 4 inline action cues using ONLY exact visible control names in square brackets like:\n` +
          `[click Analytics, zoom 1.6x] or [hover Upgrade Plan, zoom 1.5x].\n` +
          `Return ONLY the script text — no markdown headers, no bullet points, no preamble.`;

        const aiRes = await generateMultimodalText(prompt, shotBase64, settings);
        if (aiRes.text && aiRes.text.length > 20) {
          return { script: aiRes.text, source: 'gemini' as const };
        }
        if (aiRes.error) {
          console.warn(`[cuepilot] ${aiRes.provider} script generation failed:`, aiRes.error);
        }
      } catch (err) {
        console.warn('[cuepilot] AI script generation failed, using local fallback:', err);
      }
    }

    // Smart local fallback when offline or no API key is set
    const appName = pageInfo.title.split('—')[0].split('-')[0].trim() || 'this app';
    const picks = pageInfo.controls.slice(0, 3);
    if (picks.length === 0) {
      return {
        script: `Welcome to ${appName}. Let's walk through the main dashboard together [zoom 1.4x] so you can see how everything works at a glance.`,
        source: 'local' as const,
      };
    }
    const lines = [
      `Welcome to ${appName}. Let's start by exploring ${picks[0].label} [click ${picks[0].label}, zoom 1.6x] to see the core experience right away.`,
    ];
    if (picks[1]) {
      lines.push(
        `Next, let's jump into ${picks[1].label} [click ${picks[1].label}, zoom 1.6x] to check the key details.`
      );
    }
    if (picks[2]) {
      lines.push(
        `Finally, we can open ${picks[2].label} [click ${picks[2].label}, zoom 1.7x] to wrap up the walkthrough.`
      );
    }
    return { script: lines.join('\n\n'), source: 'local' as const };
  });

  ipcMain.handle('cuepilot:start-local-speech', async (_e, opts?: { hints?: string[] }) => {
    stopLocalSpeechProcess();
    if (process.platform !== 'darwin') {
      return { ok: false, error: 'On-device macOS Speech Recognition is only available on macOS.' };
    }
    const bin = await resolveLocalSpeechBinary();
    if (!bin) {
      return {
        ok: false,
        error: 'Local speech helper binary unavailable. Install Xcode Command Line Tools or set a Gemini API key.',
      };
    }

    const args: string[] = [];
    const hints = (opts?.hints || [])
      .map((h) => h.trim())
      .filter((h) => h.length >= 3)
      .slice(0, 60);
    if (hints.length > 0) {
      args.push('--hints', hints.join(','));
    }

    const handleParsedLine = (line: string) => {
      if (!line) return;
      try {
        const parsed = JSON.parse(line);
        sendToMain('cuepilot:local-speech-event', parsed);
        if (parsed?.event === 'error' && parsed?.code === 'denied' && !speechPromptOpen) {
          speechPromptOpen = true;
          const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
          const dialogOpts = {
            type: 'warning' as const,
            title: 'Speech Recognition Permission Required',
            message: 'CuePilot needs macOS Speech Recognition permission to track your script locally.',
            detail:
              'Open System Settings → Privacy & Security → Speech Recognition, enable CuePilot Speech Helper, then press Record again.',
            buttons: ['Open System Settings', 'Not Now'],
            defaultId: 0,
            cancelId: 1,
          };
          void (parent ? dialog.showMessageBox(parent, dialogOpts) : dialog.showMessageBox(dialogOpts))
            .then((res) => {
              if (res.response === 0) {
                void shell.openExternal(
                  'x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition'
                );
              }
            })
            .finally(() => {
              speechPromptOpen = false;
            });
        }
      } catch {
        // ignore non-JSON lines
      }
    };

    // Launch via LaunchServices (`open -n CuePilotSpeech.app`) so macOS runs SFSpeechRecognizer
    // under CuePilotSpeech.app's own authorized TCC permission instead of Electron/Terminal.
    const bundlePath = getSpeechAppBundlePath(bin);
    if (bundlePath) {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const outFile = path.join(app.getPath('temp'), `cuepilot-speech-out-${id}.ndjson`);
      const stopFile = path.join(app.getPath('temp'), `cuepilot-speech-stop-${id}`);
      fs.writeFileSync(outFile, '');
      localSpeechOutFile = outFile;
      localSpeechStopFile = stopFile;

      let readOffset = 0;
      let remainder = '';
      localSpeechTailTimer = setInterval(() => {
        try {
          const stat = fs.statSync(outFile);
          if (stat.size <= readOffset) return;
          const len = stat.size - readOffset;
          const buf = Buffer.alloc(len);
          const fd = fs.openSync(outFile, 'r');
          try {
            fs.readSync(fd, buf, 0, len, readOffset);
          } finally {
            fs.closeSync(fd);
          }
          readOffset = stat.size;
          remainder += buf.toString('utf8');
          let nl = remainder.indexOf('\n');
          while (nl !== -1) {
            const line = remainder.slice(0, nl).trim();
            remainder = remainder.slice(nl + 1);
            handleParsedLine(line);
            nl = remainder.indexOf('\n');
          }
        } catch {
          // file may not exist yet or was cleaned up
        }
      }, 40);

      try {
        await execFileAsync(
          'open',
          [
            '-n',
            bundlePath,
            '--args',
            '--out',
            outFile,
            '--stop-file',
            stopFile,
            '--parent-pid',
            String(process.pid),
            ...args,
          ],
          { timeout: 5000 }
        );
        return { ok: true };
      } catch (err: any) {
        stopLocalSpeechProcess();
        return { ok: false, error: err?.message || String(err) };
      }
    }

    const proc = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    localSpeechProc = proc;

    let stdoutBuf = '';
    proc.stdout.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8');
      let nl = stdoutBuf.indexOf('\n');
      while (nl !== -1) {
        const line = stdoutBuf.slice(0, nl).trim();
        stdoutBuf = stdoutBuf.slice(nl + 1);
        handleParsedLine(line);
        nl = stdoutBuf.indexOf('\n');
      }
    });

    proc.on('close', () => {
      if (localSpeechProc === proc) {
        localSpeechProc = null;
      }
    });

    return { ok: true };
  });

  ipcMain.handle('cuepilot:stop-local-speech', async () => {
    stopLocalSpeechProcess();
  });

  ipcMain.handle('cuepilot:get-diagnostics', async () => {
    const micStatus =
      process.platform === 'darwin' ? systemPreferences.getMediaAccessStatus('microphone') : 'n/a';
    const speechBin = await resolveLocalSpeechBinary();
    return JSON.stringify(
      {
        appVersion: app.getVersion(),
        platform: process.platform,
        arch: process.arch,
        electron: process.versions.electron,
        node: process.versions.node,
        cdpPort: activeCdpPort,
        micPermission: micStatus,
        localSpeechHelper: Boolean(speechBin),
        aiProvider: settings.aiProvider || 'gemini',
        hasGeminiKey: Boolean(settings.geminiApiKey?.trim()),
        hasOpenAIKey: Boolean(settings.openaiApiKey?.trim()),
        hasAnthropicKey: Boolean(settings.anthropicApiKey?.trim()),
        hasElevenLabsKey: Boolean(settings.elevenLabsApiKey?.trim()),
        simulationMode: settings.simulationMode,
      },
      null,
      2,
    );
  });

  ipcMain.handle('cuepilot:get-readiness-status', async () => {
    const normalizeStatus = (s: string) =>
      s === 'granted' || s === 'denied' || s === 'not-determined' || s === 'restricted'
        ? s
        : 'unknown';
    const micStatusRaw =
      process.platform === 'darwin'
        ? normalizeStatus(systemPreferences.getMediaAccessStatus('microphone'))
        : 'granted';
    const cameraStatus =
      process.platform === 'darwin'
        ? normalizeStatus(systemPreferences.getMediaAccessStatus('camera'))
        : 'granted';
    const screenStatus =
      process.platform === 'darwin'
        ? normalizeStatus(systemPreferences.getMediaAccessStatus('screen'))
        : 'granted';
    const speechBin = process.platform === 'darwin' ? await resolveLocalSpeechBinary() : null;
    let nativeSpeechAvailable = false;
    let helperMicStatus: ReturnType<typeof normalizeStatus> = micStatusRaw;
    if (speechBin) {
      try {
        const auth = await runSpeechHelperAuthDetailed(speechBin, '--check-auth', 5000);
        nativeSpeechAvailable = auth.speech === 'authorized';
        if (auth.mic !== 'unknown') {
          helperMicStatus = normalizeStatus(auth.mic);
        }
      } catch {
        nativeSpeechAvailable = false;
      }
    }
    // Report mic as granted ONLY when BOTH the Studio app AND CuePilotSpeech.app are authorized
    // so macOS NEVER pops up a microphone dialog mid-recording!
    const micStatus =
      process.platform === 'darwin' && micStatusRaw === 'granted' && helperMicStatus === 'granted'
        ? 'granted'
        : process.platform === 'darwin'
          ? helperMicStatus !== 'granted'
            ? helperMicStatus
            : micStatusRaw
          : micStatusRaw;
    return {
      platform: process.platform,
      micStatus,
      helperMicStatus,
      cameraStatus,
      screenStatus,
      nativeSpeechAvailable,
    };
  });

  ipcMain.handle('cuepilot:request-native-speech-permission', async () => {
    if (process.platform !== 'darwin') {
      return { granted: false, status: 'unsupported' };
    }
    const speechBin = await resolveLocalSpeechBinary();
    if (!speechBin) {
      return { granted: false, status: 'unavailable' };
    }
    try {
      const auth = await runSpeechHelperAuthDetailed(speechBin, '--request-auth', 45000);
      if (auth.speech === 'denied' || auth.speech === 'restricted') {
        await shell.openExternal(
          'x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition',
        );
      } else if (auth.mic === 'denied' || auth.mic === 'restricted') {
        await shell.openExternal(
          'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
        );
      }
      return {
        granted: auth.speech === 'authorized' && auth.mic === 'granted',
        status: auth.status,
      };
    } catch {
      await shell.openExternal(
        'x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition',
      );
      return { granted: false, status: 'denied' };
    }
  });

  ipcMain.handle(
    'cuepilot:open-os-permission-settings',
    async (_e, pane: 'microphone' | 'camera' | 'speech') => {
      if (process.platform === 'darwin') {
        const urls = {
          microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
          camera: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera',
          speech: 'x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition',
        };
        await shell.openExternal(urls[pane]);
      }
    }
  );

  ipcMain.handle('cuepilot:elevenlabs-list-voices', async () => {
    const apiKey = settings.elevenLabsApiKey?.trim() || process.env.ELEVENLABS_API_KEY?.trim() || '';
    if (!apiKey) {
      return { voices: [], error: 'Add your ELEVENLABS_API_KEY in Studio Settings first.' };
    }
    try {
      const res = await fetch('https://api.elevenlabs.io/v1/voices', {
        headers: { 'xi-api-key': apiKey },
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        return { voices: [], error: `ElevenLabs error (${res.status}): ${errText.slice(0, 160)}` };
      }
      const json: any = await res.json();
      const rawVoices: any[] = Array.isArray(json?.voices) ? json.voices : [];
      const voices = rawVoices
        .map((v) => ({
          voiceId: String(v.voice_id || ''),
          name: String(v.name || 'Unnamed Voice'),
          category: v.category ? String(v.category) : undefined,
          previewUrl: v.preview_url ? String(v.preview_url) : undefined,
        }))
        .filter((v) => v.voiceId)
        .sort((a, b) => {
          const aPersonal = a.category === 'cloned' || a.category === 'generated' ? 0 : 1;
          const bPersonal = b.category === 'cloned' || b.category === 'generated' ? 0 : 1;
          if (aPersonal !== bPersonal) return aPersonal - bPersonal;
          return a.name.localeCompare(b.name);
        });
      return { voices };
    } catch (err: any) {
      return { voices: [], error: err?.message || String(err) };
    }
  });

  ipcMain.handle(
    'cuepilot:elevenlabs-clone-voice',
    async (
      _e,
      payload: { name: string; audioBase64: string; mimeType?: string; description?: string }
    ) => {
      const apiKey = settings.elevenLabsApiKey?.trim() || process.env.ELEVENLABS_API_KEY?.trim() || '';
      if (!apiKey) {
        return { error: 'Add your ELEVENLABS_API_KEY in Studio Settings first.' };
      }
      try {
        const cleaned = payload.audioBase64.replace(/^data:audio\/[^;]+;base64,/, '').trim();
        const audioBuf = Buffer.from(cleaned, 'base64');
        if (audioBuf.byteLength < 1024) {
          return { error: 'Voice sample is too short. Record or upload at least 10 seconds of clear speech.' };
        }
        const mime = payload.mimeType || 'audio/webm';
        const ext = mime.includes('mpeg') || mime.includes('mp3') ? 'mp3' : mime.includes('wav') ? 'wav' : 'webm';
        const form = new FormData();
        form.append('name', payload.name.trim() || 'My CuePilot Voice');
        if (payload.description) {
          form.append('description', payload.description);
        }
        form.append(
          'files',
          new Blob([audioBuf], { type: mime }),
          `voice-sample.${ext}`
        );

        const res = await fetch('https://api.elevenlabs.io/v1/voices/add', {
          method: 'POST',
          headers: { 'xi-api-key': apiKey },
          body: form,
        });
        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          return { error: `Voice cloning failed (${res.status}): ${errText.slice(0, 180)}` };
        }
        const json: any = await res.json();
        const voiceId = String(json?.voice_id || '');
        if (!voiceId) {
          return { error: 'ElevenLabs did not return a voice_id.' };
        }
        settings = { ...settings, elevenLabsVoiceId: voiceId };
        persistSettingsToDisk();
        return {
          voice: {
            voiceId,
            name: payload.name.trim() || 'My CuePilot Voice',
            category: 'cloned',
          },
        };
      } catch (err: any) {
        return { error: err?.message || String(err) };
      }
    }
  );

  ipcMain.handle(
    'cuepilot:elevenlabs-synthesize',
    async (_e, payload: { scriptMarkdown: string; cues: ScriptCue[]; voiceId?: string }) => {
      const apiKey = settings.elevenLabsApiKey?.trim() || process.env.ELEVENLABS_API_KEY?.trim() || '';
      if (!apiKey) {
        return { error: 'Add your ELEVENLABS_API_KEY in Studio Settings first.' };
      }
      const voiceId = payload.voiceId?.trim() || settings.elevenLabsVoiceId?.trim() || '21m00Tcm4TlvDq8ikWAM';
      try {
        const provider = new ElevenLabsTTSProvider({ apiKey, voiceId });
        const result = await provider.synthesizeWithTimestamps(payload.scriptMarkdown, payload.cues, {
          apiKey,
          voiceId,
        });
        return { result };
      } catch (err: any) {
        return { error: err?.message || String(err) };
      }
    }
  );

  ipcMain.handle('cuepilot:update-settings', async (_e, patch: Partial<StudioSettings>) => {
    settings = { ...settings, ...patch, cdpPort: activeCdpPort };
    persistSettingsToDisk();
    return { ...settings };
  });

  ipcMain.handle('cuepilot:toggle-detached-teleprompter', async (_e, open: boolean) => {
    if (open) {
      if (!teleprompterWindow || teleprompterWindow.isDestroyed()) {
        teleprompterWindow = createTeleprompterWindow();
      } else {
        teleprompterWindow.show();
        teleprompterWindow.focus();
      }
      return { open: true };
    } else {
      if (teleprompterWindow && !teleprompterWindow.isDestroyed()) {
        teleprompterWindow.close();
        teleprompterWindow = null;
      }
      return { open: false };
    }
  });

  ipcMain.on('cuepilot:sync-teleprompter-state', (_e, state: TeleprompterSyncState) => {
    lastTeleprompterState = state;
    if (teleprompterWindow && !teleprompterWindow.isDestroyed()) {
      teleprompterWindow.webContents.send('cuepilot:teleprompter-state', state);
    }
  });

  ipcMain.on('cuepilot:teleprompter-command', (_e, cmd: TeleprompterCommand) => {
    sendToMain('cuepilot:teleprompter-command', cmd);
  });
}

async function bootstrap(): Promise<void> {
  // Probe a free CDP port and call appendSwitch exactly once before app is ready.
  const freePort = await findFreePort(INITIAL_CDP_PORT);
  activeCdpPort = freePort;
  settings.cdpPort = freePort;
  if (!app.isReady()) {
    app.commandLine.appendSwitch('remote-debugging-port', String(activeCdpPort));
  }

  await app.whenReady();
  loadPersistedSettings();

  // Grant microphone/media permissions for CuePilot's local renderer & guide users to OS Settings when denied.
  const ALLOWED_PERMISSIONS = new Set(['media', 'audioCapture', 'videoCapture', 'display-capture', 'clipboard-read', 'clipboard-sanitized-write']);
  session.defaultSession.setPermissionCheckHandler((_webContents, permission) =>
    ALLOWED_PERMISSIONS.has(permission)
  );
  session.defaultSession.setPermissionRequestHandler(async (_webContents, permission, callback, details) => {
    if (!ALLOWED_PERMISSIONS.has(permission)) {
      callback(false);
      return;
    }
    if (process.platform === 'darwin' && permission === 'media') {
      const mediaTypes =
        'mediaTypes' in details && Array.isArray(details.mediaTypes) ? details.mediaTypes : ['audio'];
      try {
        let granted = true;
        if (mediaTypes.includes('audio')) {
          const micRes = await ensureMicrophonePermission();
          granted = micRes.granted;
        }
        if (granted && mediaTypes.includes('video')) {
          const camStatus = systemPreferences.getMediaAccessStatus('camera');
          granted =
            camStatus === 'granted' ||
            (camStatus === 'not-determined' && (await systemPreferences.askForMediaAccess('camera')));
        }
        callback(granted);
        return;
      } catch (err) {
        console.warn('[cuepilot] Failed to request macOS media access:', err);
        callback(false);
        return;
      }
    }
    callback(true);
  });

  const menuTemplate: MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin'
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' as const },
              {
                label: 'Check for Updates…',
                click: () => {
                  void checkForUpdates({ silent: false });
                },
              },
              { type: 'separator' as const },
              { role: 'services' as const },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const },
            ],
          },
        ]
      : []),
    { role: 'editMenu' as const },
    { role: 'viewMenu' as const },
    { role: 'windowMenu' as const },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate));

  if (app.isPackaged) {
    setTimeout(() => {
      void checkForUpdates({ silent: true });
    }, 8000);
  }

  await startStaticServer().catch((err) => {
    console.warn('[cuepilot] Static server failed to start:', err);
  });

  cdpController = new CDPController(activeCdpPort);
  registerIpcHandlers();
  mainWindow = createMainWindow();

  // Pre-compile/verify the local macOS speech helper in the background at launch (no mic access!)
  if (process.platform === 'darwin') {
    setTimeout(() => {
      void resolveLocalSpeechBinary();
    }, 1500);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createMainWindow();
    }
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', async () => {
  stopLocalSpeechProcess();
  ffmpegExporter.dispose();
  if (cdpController) {
    await cdpController.dispose();
  }
  if (staticServer) {
    staticServer.close();
  }
});

void bootstrap();
