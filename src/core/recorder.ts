import type {
  CursorStyle,
  ExportOptions,
  ExportProgress,
  TimelineEvent,
  ZoomKeyframe,
} from '../types/schema';
import { compileZoomKeyframes, evaluateSpringCamera } from './motion-engine';

export interface CapturedFrame {
  tMs: number;
  jpegBase64: string;
}

export interface RecordedSession {
  videoBlob: Blob | null;
  audioBlob: Blob | null;
  capturedFrames: CapturedFrame[];
  durationMs: number;
  events: TimelineEvent[];
  width: number;
  height: number;
  startedAtMs: number;
}

export interface ClickRipple {
  x: number;
  y: number;
  ageMs: number;
}

const DEFAULT_WIDTH = 1920;
const DEFAULT_HEIGHT = 1080;
const RIPPLE_DURATION_MS = 600;

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function base64ToUint8Array(base64: string): Uint8Array {
  const clean = base64.replace(/^data:image\/[a-z]+;base64,/i, '');
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    const buf = Buffer.from(clean, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

/**
 * Draws vector cursor overlay and expanding click ripples onto a 2D canvas context.
 */
export function drawCursorOverlay(
  ctx: CanvasRenderingContext2D,
  style: CursorStyle,
  x: number,
  y: number,
  scale = 1,
  clicking = false,
  ripples: ClickRipple[] = []
): void {
  // 1. Expanding click ripples
  for (const ripple of ripples) {
    if (ripple.ageMs < 0 || ripple.ageMs > RIPPLE_DURATION_MS) continue;
    const progress = ripple.ageMs / RIPPLE_DURATION_MS;
    const eased = 1 - Math.pow(1 - progress, 3);
    const radius = (10 + eased * 44) * scale;
    const alpha = Math.max(0, (1 - progress) * 0.7);

    ctx.save();
    ctx.beginPath();
    ctx.arc(ripple.x, ripple.y, radius, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(139, 92, 246, ${alpha.toFixed(3)})`;
    ctx.lineWidth = Math.max(1.5, 3 * (1 - progress * 0.5) * scale);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(ripple.x, ripple.y, radius * 0.55, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255, 255, 255, ${(alpha * 0.25).toFixed(3)})`;
    ctx.fill();
    ctx.restore();
  }

  if (style === 'hidden') return;

  const pressScale = clicking ? 0.88 : 1.0;
  const s = Math.max(0.25, scale * pressScale);

  ctx.save();
  ctx.translate(x, y);

  if (style === 'macos') {
    ctx.scale(s, s);
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetX = 1;
    ctx.shadowOffsetY = 3;

    // Classic crisp macOS arrow pointer
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, 26);
    ctx.lineTo(6.5, 20);
    ctx.lineTo(11.5, 30);
    ctx.lineTo(15.5, 28);
    ctx.lineTo(10.5, 18);
    ctx.lineTo(19, 18);
    ctx.closePath();

    ctx.fillStyle = '#09090b';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  } else if (style === 'dot') {
    const r = 10 * s;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.4)';
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
    ctx.fill();
    ctx.lineWidth = 2 * s;
    ctx.strokeStyle = clicking ? '#8b5cf6' : 'rgba(9, 9, 11, 0.55)';
    ctx.stroke();
  } else if (style === 'spotlight') {
    const outerR = 46 * s;
    const grad = ctx.createRadialGradient(0, 0, 2, 0, 0, outerR);
    grad.addColorStop(0, 'rgba(139, 92, 246, 0.38)');
    grad.addColorStop(0.55, 'rgba(139, 92, 246, 0.14)');
    grad.addColorStop(1, 'rgba(139, 92, 246, 0)');
    ctx.beginPath();
    ctx.arc(0, 0, outerR, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(0, 0, 7 * s, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = 2 * s;
    ctx.strokeStyle = '#8b5cf6';
    ctx.stroke();
  }

  ctx.restore();
}

function getCursorStateAtTime(
  events: TimelineEvent[],
  tMs: number,
  showRipples: boolean
): { x: number; y: number; clicking: boolean; ripples: ClickRipple[] } {
  let x = DEFAULT_WIDTH / 2;
  let y = DEFAULT_HEIGHT / 2;
  let clicking = false;
  const ripples: ClickRipple[] = [];

  if (events.length === 0) {
    return { x, y, clicking, ripples };
  }

  const moveEvents = events.filter((e) => e.type === 'cursor_move' || e.type === 'click');
  if (moveEvents.length > 0) {
    if (tMs <= moveEvents[0].timestampMs) {
      x = moveEvents[0].x;
      y = moveEvents[0].y;
    } else if (tMs >= moveEvents[moveEvents.length - 1].timestampMs) {
      const last = moveEvents[moveEvents.length - 1];
      x = last.x;
      y = last.y;
    } else {
      for (let i = 0; i < moveEvents.length - 1; i++) {
        const a = moveEvents[i];
        const b = moveEvents[i + 1];
        if (tMs >= a.timestampMs && tMs <= b.timestampMs) {
          const span = Math.max(1, b.timestampMs - a.timestampMs);
          const alpha = (tMs - a.timestampMs) / span;
          x = a.x + (b.x - a.x) * alpha;
          y = a.y + (b.y - a.y) * alpha;
          break;
        }
      }
    }
  }

  for (const ev of events) {
    if (ev.type === 'click') {
      const age = tMs - ev.timestampMs;
      if (age >= 0 && age <= 160) {
        clicking = true;
      }
      if (showRipples && age >= 0 && age <= RIPPLE_DURATION_MS) {
        ripples.push({ x: ev.x, y: ev.y, ageMs: age });
      }
    }
  }

  return { x, y, clicking, ripples };
}

/**
 * Captures unzoomed 1920x1080 viewport video at 60fps via desktopCapturer,
 * automatically falling back to polling captureViewportFrameJpeg onto an offscreen canvas
 * when macOS screen recording permission blocks desktopCapturer.
 */
export class StudioRecorder {
  private active = false;
  private startedAtMs = 0;
  private events: TimelineEvent[] = [];
  private capturedFrames: CapturedFrame[] = [];
  private videoChunks: Blob[] = [];
  private audioChunks: Blob[] = [];

  private videoRecorder: MediaRecorder | null = null;
  private audioRecorder: MediaRecorder | null = null;
  private videoStream: MediaStream | null = null;
  private audioStream: MediaStream | null = null;
  private fallbackTimer: ReturnType<typeof setInterval> | null = null;
  private usingFallback = false;

  isActive(): boolean {
    return this.active;
  }

  isUsingFallback(): boolean {
    return this.usingFallback;
  }

  getElapsedMs(): number {
    if (!this.active) return 0;
    return Math.max(0, Date.now() - this.startedAtMs);
  }

  getEvents(): TimelineEvent[] {
    return [...this.events];
  }

  getMicStream(): MediaStream | null {
    return this.audioStream;
  }

  recordEvent(event: TimelineEvent): void {
    if (!this.active) return;
    this.events.push({
      ...event,
      timestampMs: event.timestampMs >= 0 ? event.timestampMs : this.getElapsedMs(),
    });
  }

  recordEvents(events: TimelineEvent[]): void {
    for (const ev of events) {
      this.recordEvent(ev);
    }
  }

  async start(webContentsId: number): Promise<{ mode: 'desktop' | 'fallback'; hasAudio: boolean }> {
    if (this.active) {
      return {
        mode: this.usingFallback ? 'fallback' : 'desktop',
        hasAudio: Boolean(this.audioStream),
      };
    }

    this.active = true;
    this.startedAtMs = Date.now();
    this.events = [];
    this.capturedFrames = [];
    this.videoChunks = [];
    this.audioChunks = [];
    this.usingFallback = false;

    // 1. Capture microphone audio (graceful silence fallback if missing/denied)
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      try {
        this.audioStream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
          video: false,
        });
        if (typeof MediaRecorder !== 'undefined') {
          const audioMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
            ? 'audio/webm;codecs=opus'
            : 'audio/webm';
          this.audioRecorder = new MediaRecorder(this.audioStream, { mimeType: audioMime });
          this.audioRecorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) this.audioChunks.push(ev.data);
          };
          this.audioRecorder.start(250);
        }
      } catch {
        this.audioStream = null;
        this.audioRecorder = null;
      }
    }

    // 2. Try desktopCapturer 1920x1080 60fps stream
    let desktopOk = false;
    try {
      if (
        typeof window !== 'undefined' &&
        window.cuepilot?.getCaptureSourceId &&
        typeof navigator !== 'undefined' &&
        navigator.mediaDevices?.getUserMedia &&
        typeof MediaRecorder !== 'undefined'
      ) {
        const sourceId = await window.cuepilot.getCaptureSourceId(webContentsId);
        if (sourceId) {
          this.videoStream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
              mandatory: {
                chromeMediaSource: 'desktop',
                chromeMediaSourceId: sourceId,
                minWidth: 1280,
                maxWidth: DEFAULT_WIDTH,
                minHeight: 720,
                maxHeight: DEFAULT_HEIGHT,
                maxFrameRate: 60,
              },
            } as any,
          });
          const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
            ? 'video/webm;codecs=vp9'
            : MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
            ? 'video/webm;codecs=vp8'
            : 'video/webm';
          this.videoRecorder = new MediaRecorder(this.videoStream, {
            mimeType,
            videoBitsPerSecond: 12_000_000,
          });
          this.videoRecorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) this.videoChunks.push(ev.data);
          };
          this.videoRecorder.start(250);
          desktopOk = true;
        }
      }
    } catch {
      desktopOk = false;
    }

    // 3. Automatic fallback: poll captureViewportFrameJpeg(82) into capturedFrames
    if (!desktopOk) {
      this.usingFallback = true;
      await this.captureFallbackFrame();
      this.fallbackTimer = setInterval(() => {
        void this.captureFallbackFrame();
      }, 66); // ~15fps source capture, smoothly interpolated to 60fps during export
    } else {
      // Also capture a lightweight initial snapshot frame as safety backup
      void this.captureFallbackFrame();
    }

    return {
      mode: this.usingFallback ? 'fallback' : 'desktop',
      hasAudio: Boolean(this.audioStream),
    };
  }

  private captureInFlight = false;
  private async captureFallbackFrame(): Promise<void> {
    if (!this.active || this.captureInFlight) return;
    if (typeof window === 'undefined' || !window.cuepilot?.captureViewportFrameJpeg) return;
    this.captureInFlight = true;
    try {
      const jpegBase64 = await window.cuepilot.captureViewportFrameJpeg(82);
      if (jpegBase64 && this.active) {
        this.capturedFrames.push({
          tMs: this.getElapsedMs(),
          jpegBase64,
        });
      }
    } catch {
      // ignore transient capture errors
    } finally {
      this.captureInFlight = false;
    }
  }

  async stop(): Promise<RecordedSession> {
    const durationMs = Math.max(500, this.getElapsedMs());
    this.active = false;

    if (this.fallbackTimer) {
      clearInterval(this.fallbackTimer);
      this.fallbackTimer = null;
    }

    const stopRecorder = (rec: MediaRecorder | null): Promise<void> =>
      new Promise((resolve) => {
        if (!rec || rec.state === 'inactive') {
          resolve();
          return;
        }
        const onStop = () => resolve();
        rec.addEventListener('stop', onStop, { once: true });
        try {
          rec.stop();
        } catch {
          resolve();
        }
        setTimeout(resolve, 1000);
      });

    await Promise.all([stopRecorder(this.videoRecorder), stopRecorder(this.audioRecorder)]);

    if (this.videoStream) {
      this.videoStream.getTracks().forEach((t) => t.stop());
      this.videoStream = null;
    }
    if (this.audioStream) {
      this.audioStream.getTracks().forEach((t) => t.stop());
      this.audioStream = null;
    }

    const rawVideoBlob =
      this.videoChunks.length > 0 ? new Blob(this.videoChunks, { type: 'video/webm' }) : null;
    let videoBlob = rawVideoBlob;
    if (rawVideoBlob && durationMs > 0) {
      try {
        const mod: any = await import('@fix-webm-duration/fix');
        const fixFn = mod?.default ?? mod;
        if (typeof fixFn === 'function') {
          videoBlob = await fixFn(rawVideoBlob, durationMs);
        }
      } catch {
        // Keep raw WebM blob if duration fixer is unavailable in test/non-browser environments
      }
    }
    const audioBlob =
      this.audioChunks.length > 0 ? new Blob(this.audioChunks, { type: 'audio/webm' }) : null;

    this.videoRecorder = null;
    this.audioRecorder = null;

    return {
      videoBlob,
      audioBlob,
      capturedFrames: [...this.capturedFrames],
      durationMs,
      events: [...this.events].sort((a, b) => a.timestampMs - b.timestampMs),
      width: DEFAULT_WIDTH,
      height: DEFAULT_HEIGHT,
      startedAtMs: this.startedAtMs,
    };
  }
}

async function canvasToJpegBytes(canvas: HTMLCanvasElement, quality = 0.88): Promise<Uint8Array> {
  if (typeof canvas.toBlob === 'function') {
    const blob = await new Promise<Blob | null>((resolve) => {
      try {
        canvas.toBlob((b) => resolve(b), 'image/jpeg', quality);
      } catch {
        resolve(null);
      }
    });
    if (blob) {
      if (typeof blob.arrayBuffer === 'function') {
        const buf = await blob.arrayBuffer();
        return new Uint8Array(buf);
      }
      if (typeof FileReader !== 'undefined') {
        const ab = await new Promise<ArrayBuffer | null>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as ArrayBuffer);
          reader.onerror = () => resolve(null);
          reader.readAsArrayBuffer(blob);
        });
        if (ab) return new Uint8Array(ab);
      }
    }
  }
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  return base64ToUint8Array(dataUrl);
}

async function loadImageFromBase64(base64: string): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = base64.startsWith('data:') ? base64 : `data:image/jpeg;base64,${base64}`;
  });
}

function findNearestFrame(frames: CapturedFrame[], tMs: number): CapturedFrame | null {
  if (frames.length === 0) return null;
  let lo = 0;
  let hi = frames.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (frames[mid].tMs <= tMs) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return frames[lo];
}

export interface ExportCinematicMp4Params {
  recording: RecordedSession;
  keyframes?: ZoomKeyframe[];
  options: ExportOptions;
  onProgress?: (p: ExportProgress) => void;
}

/**
 * Offscreen HTML5 Canvas 1920x1080 compositor stepping at exact `1000 / options.fps` ms increments.
 * Evaluates spring camera zoom/pan per frame, draws cursor overlay + click ripples, and streams
 * JPEG frames straight into the Electron FFmpeg IPC exporter.
 */
export async function exportCinematicMp4(
  params: ExportCinematicMp4Params
): Promise<{ ok: boolean; outputPath: string; durationSec: number; sizeBytes: number }> {
  const { recording, options, onProgress } = params;
  const width = DEFAULT_WIDTH;
  const height = DEFAULT_HEIGHT;
  const fps = options.fps === 30 ? 30 : 60;
  const keyframes =
    params.keyframes && params.keyframes.length > 0
      ? params.keyframes
      : compileZoomKeyframes(recording.events);

  onProgress?.({ phase: 'decoding', percent: 5 });

  let audioWebmBase64: string | undefined;
  if (recording.audioBlob && recording.audioBlob.size > 0) {
    try {
      audioWebmBase64 = await blobToBase64(recording.audioBlob);
    } catch {
      audioWebmBase64 = undefined;
    }
  }

  // Prepare offscreen canvas
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    const error = 'Failed to acquire 2D canvas context for MP4 compositing.';
    onProgress?.({ phase: 'error', percent: 0, error });
    throw new Error(error);
  }

  // Prepare source decoder: prefer HTMLVideoElement from videoBlob, fallback to capturedFrames
  let videoEl: HTMLVideoElement | null = null;
  let videoObjectUrl: string | null = null;
  if (
    recording.videoBlob &&
    recording.videoBlob.size > 0 &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  ) {
    try {
      videoObjectUrl = URL.createObjectURL(recording.videoBlob);
      const v = document.createElement('video');
      v.muted = true;
      v.playsInline = true;
      v.preload = 'auto';
      v.src = videoObjectUrl;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('video metadata timeout')), 5000);
        v.onloadedmetadata = () => {
          clearTimeout(timer);
          resolve();
        };
        v.onerror = () => {
          clearTimeout(timer);
          reject(new Error('video decode error'));
        };
      });
      videoEl = v;
    } catch {
      if (videoObjectUrl) {
        URL.revokeObjectURL(videoObjectUrl);
        videoObjectUrl = null;
      }
      videoEl = null;
    }
  }

  const startRes = await window.cuepilot.startMp4ExportSession({
    fps,
    width,
    height,
    audioWebmBase64,
    outputPath: options.outputPath,
  });
  const { sessionId } = startRes;

  const totalDurationMs = Math.max(500, recording.durationMs);
  const trimStartMs = clamp(options.trimStartMs ?? 0, 0, Math.max(0, totalDurationMs - 200));
  const trimEndMs = clamp(
    options.trimEndMs ?? totalDurationMs,
    trimStartMs + 200,
    totalDurationMs,
  );
  const exportDurationMs = Math.max(200, trimEndMs - trimStartMs);
  const frameStepMs = 1000 / fps;
  const totalFrames = Math.max(1, Math.ceil((exportDurationMs / 1000) * fps));

  const wallpaper = options.wallpaper ?? 'none';
  const pad = clamp(options.paddingPx ?? 0, 0, 120);
  const radius = clamp(options.borderRadiusPx ?? (pad > 0 ? 16 : 0), 0, 48);
  const hasStyledFrame = wallpaper !== 'none' || pad > 0;
  const innerX = hasStyledFrame ? pad : 0;
  const innerY = hasStyledFrame ? pad : 0;
  const innerW = width - innerX * 2;
  const innerH = height - innerY * 2;
  const frameScaleX = innerW / width;
  const frameScaleY = innerH / height;

  const wallpaperStops: Record<string, [string, string, string]> = {
    none: ['#0b0b0e', '#0b0b0e', '#0b0b0e'],
    midnight: ['#1e1b4b', '#312e81', '#0f172a'],
    aurora: ['#064e3b', '#1d4ed8', '#4c1d95'],
    sunset: ['#7c2d12', '#9d174d', '#312e81'],
    ocean: ['#0f172a', '#0e7490', '#1e3a8a'],
    obsidian: ['#18181b', '#27272a', '#09090b'],
  };

  const traceRoundedRect = (
    c: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ) => {
    const rr = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + rr, y);
    c.arcTo(x + w, y, x + w, y + h, rr);
    c.arcTo(x + w, y + h, x, y + h, rr);
    c.arcTo(x, y + h, x, y, rr);
    c.arcTo(x, y, x + w, y, rr);
    c.closePath();
  };

  let cachedFrameKey: number | null = null;
  let cachedImg: HTMLImageElement | null = null;

  try {
    for (let i = 0; i < totalFrames; i++) {
      const tMs = Math.min(trimEndMs, trimStartMs + i * frameStepMs);

      // Evaluate smooth spring camera at exact frame timestamp
      const cam = evaluateSpringCamera(keyframes, tMs, options.springPreset);
      const zoom = Math.max(1.0, cam.zoom);
      const viewW = width / zoom;
      const viewH = height / zoom;
      const sx = clamp(cam.centerX - viewW / 2, 0, width - viewW);
      const sy = clamp(cam.centerY - viewH / 2, 0, height - viewH);

      // Clear / paint wallpaper background
      if (hasStyledFrame) {
        const stops = wallpaperStops[wallpaper] ?? wallpaperStops.midnight;
        const grad = ctx.createLinearGradient(0, 0, width, height);
        grad.addColorStop(0, stops[0]);
        grad.addColorStop(0.5, stops[1]);
        grad.addColorStop(1, stops[2]);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);

        // Soft drop shadow behind framed recording
        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
        ctx.shadowBlur = 44;
        ctx.shadowOffsetY = 18;
        ctx.fillStyle = '#09090b';
        traceRoundedRect(ctx, innerX, innerY, innerW, innerH, radius);
        ctx.fill();
        ctx.restore();

        // Clip to rounded recording frame
        ctx.save();
        traceRoundedRect(ctx, innerX, innerY, innerW, innerH, radius);
        ctx.clip();
      } else {
        ctx.fillStyle = '#09090b';
        ctx.fillRect(0, 0, width, height);
      }

      // Decode & draw transformed source frame
      if (videoEl) {
        const targetSec = clamp(tMs / 1000, 0, Math.max(0, (videoEl.duration || totalDurationMs / 1000) - 0.01));
        if (Math.abs(videoEl.currentTime - targetSec) > 0.008) {
          await new Promise<void>((resolve) => {
            const onSeeked = () => resolve();
            videoEl!.addEventListener('seeked', onSeeked, { once: true });
            videoEl!.currentTime = targetSec;
            setTimeout(resolve, 120);
          });
        }
        const natW = videoEl.videoWidth || width;
        const natH = videoEl.videoHeight || height;
        const srcX = (sx / width) * natW;
        const srcY = (sy / height) * natH;
        const srcW = (viewW / width) * natW;
        const srcH = (viewH / height) * natH;
        ctx.drawImage(videoEl, srcX, srcY, srcW, srcH, innerX, innerY, innerW, innerH);
      } else if (recording.capturedFrames.length > 0) {
        const nearest = findNearestFrame(recording.capturedFrames, tMs);
        if (nearest) {
          if (cachedFrameKey !== nearest.tMs) {
            cachedImg = await loadImageFromBase64(nearest.jpegBase64);
            cachedFrameKey = nearest.tMs;
          }
          if (cachedImg) {
            const natW = cachedImg.naturalWidth || width;
            const natH = cachedImg.naturalHeight || height;
            const srcX = (sx / width) * natW;
            const srcY = (sy / height) * natH;
            const srcW = (viewW / width) * natW;
            const srcH = (viewH / height) * natH;
            ctx.drawImage(cachedImg, srcX, srcY, srcW, srcH, innerX, innerY, innerW, innerH);
          }
        }
      } else {
        // Clean studio grid backdrop if no source frames were provided
        ctx.fillStyle = '#0f1016';
        ctx.fillRect(innerX, innerY, innerW, innerH);
      }

      // Draw crisp vector cursor overlay + ripples transformed into zoomed & framed space
      const cursorState = getCursorStateAtTime(
        recording.events,
        tMs,
        options.showClickRipples
      );
      const screenCursorX = innerX + (cursorState.x - sx) * zoom * frameScaleX;
      const screenCursorY = innerY + (cursorState.y - sy) * zoom * frameScaleY;
      const screenRipples = cursorState.ripples.map((r) => ({
        x: innerX + (r.x - sx) * zoom * frameScaleX,
        y: innerY + (r.y - sy) * zoom * frameScaleY,
        ageMs: r.ageMs,
      }));

      drawCursorOverlay(
        ctx,
        options.cursorStyle,
        screenCursorX,
        screenCursorY,
        options.cursorScale * frameScaleX,
        cursorState.clicking,
        screenRipples
      );

      if (hasStyledFrame) {
        ctx.restore();
        // Crisp glass ring around the rounded frame
        ctx.save();
        traceRoundedRect(ctx, innerX, innerY, innerW, innerH, radius);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();
      }

      // Stream JPEG frame bytes to Electron FFmpeg exporter
      const frameBytes = await canvasToJpegBytes(canvas, 0.88);
      await window.cuepilot.writeExportFrame({
        sessionId,
        jpegOrRawBuffer: frameBytes,
      });

      if (i % 4 === 0 || i === totalFrames - 1) {
        const pct = Math.round(10 + ((i + 1) / totalFrames) * 82);
        onProgress?.({ phase: 'compositing', percent: pct });
      }
    }

    onProgress?.({ phase: 'encoding', percent: 95 });
    const result = await window.cuepilot.finishMp4ExportSession(sessionId);
    onProgress?.({
      phase: 'done',
      percent: 100,
      outputPath: result.outputPath,
    });
    return result;
  } catch (err: any) {
    const error = err?.message || String(err);
    onProgress?.({ phase: 'error', percent: 0, error });
    throw err;
  } finally {
    if (videoObjectUrl) {
      URL.revokeObjectURL(videoObjectUrl);
    }
  }
}
