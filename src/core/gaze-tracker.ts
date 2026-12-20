import type {
  CalibrationProfile,
  CalibrationSample,
  GazeCandidate,
  OperatingMode,
} from '../types/schema';

export const GAZE_CALIBRATION_STORAGE_KEY = 'cuepilot.gazeCalibration.v1';
export const GAZE_FEATURE_COUNT = 13;
const CDN_FACE_LANDMARKER_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

export interface LandmarkPoint {
  x: number;
  y: number;
  z?: number;
}

/**
 * Pure TypeScript 1D One-Euro filter (Casiez et al., 2012)
 * for low-latency smoothing of gaze micro-saccades and jitter.
 */
export class OneEuroFilter1D {
  readonly minCutoff: number;
  readonly beta: number;
  readonly dCutoff: number;

  private prevX: number | null = null;
  private prevDx = 0;
  private prevTimestampMs: number | null = null;

  constructor(minCutoff = 1.0, beta = 0.007, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  private smoothingFactor(teSec: number, cutoff: number): number {
    const r = 2 * Math.PI * cutoff * teSec;
    return r / (r + 1);
  }

  private exponentialSmoothing(alpha: number, x: number, prevX: number): number {
    return alpha * x + (1 - alpha) * prevX;
  }

  filter(value: number, timestampMs: number): number {
    if (this.prevX === null || this.prevTimestampMs === null) {
      this.prevX = value;
      this.prevDx = 0;
      this.prevTimestampMs = timestampMs;
      return value;
    }

    const teSec = Math.max((timestampMs - this.prevTimestampMs) / 1000, 1e-4);
    const aD = this.smoothingFactor(teSec, this.dCutoff);
    const dx = (value - this.prevX) / teSec;
    const dxHat = this.exponentialSmoothing(aD, dx, this.prevDx);

    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const a = this.smoothingFactor(teSec, cutoff);
    const xHat = this.exponentialSmoothing(a, value, this.prevX);

    this.prevX = xHat;
    this.prevDx = dxHat;
    this.prevTimestampMs = timestampMs;
    return xHat;
  }

  reset(): void {
    this.prevX = null;
    this.prevDx = 0;
    this.prevTimestampMs = null;
  }
}

export class OneEuroFilter2D {
  private readonly fx: OneEuroFilter1D;
  private readonly fy: OneEuroFilter1D;

  constructor(minCutoff = 1.0, beta = 0.007, dCutoff = 1.0) {
    this.fx = new OneEuroFilter1D(minCutoff, beta, dCutoff);
    this.fy = new OneEuroFilter1D(minCutoff, beta, dCutoff);
  }

  filter(x: number, y: number, timestampMs: number): { x: number; y: number } {
    return {
      x: this.fx.filter(x, timestampMs),
      y: this.fy.filter(y, timestampMs),
    };
  }

  reset(): void {
    this.fx.reset();
    this.fy.reset();
  }
}

function normalizeAxis(value: number, a: number, b: number): number {
  const minVal = Math.min(a, b);
  const span = Math.max(Math.abs(b - a), 1e-6);
  return (value - minVal) / span;
}

export interface LiveGazeSnapshot {
  features: number[] | null;
  timestampMs: number;
  mode: 'webcam' | 'simulated';
}

let latestLiveGazeSnapshot: LiveGazeSnapshot = {
  features: null,
  timestampMs: 0,
  mode: 'simulated',
};

export function getLatestLiveGazeSnapshot(): LiveGazeSnapshot {
  return {
    features: latestLiveGazeSnapshot.features ? [...latestLiveGazeSnapshot.features] : null,
    timestampMs: latestLiveGazeSnapshot.timestampMs,
    mode: latestLiveGazeSnapshot.mode,
  };
}

/**
 * Returns true when average Eye Aspect Ratio (EAR) drops below 0.14,
 * allowing blink frames to be rejected before updating gaze.
 */
export function isBlinking(landmarks: LandmarkPoint[]): boolean {
  const get = (idx: number, fallback: LandmarkPoint = { x: 0.5, y: 0.5, z: 0 }): LandmarkPoint =>
    landmarks[idx] ?? fallback;

  const lOuter = get(33, { x: 0.35, y: 0.42 });
  const lInner = get(133, { x: 0.45, y: 0.42 });
  const lTop = get(159, { x: 0.4, y: 0.4 });
  const lBot = get(145, { x: 0.4, y: 0.44 });

  const rInner = get(362, { x: 0.55, y: 0.42 });
  const rOuter = get(263, { x: 0.65, y: 0.42 });
  const rTop = get(386, { x: 0.6, y: 0.4 });
  const rBot = get(374, { x: 0.6, y: 0.44 });

  const leftEar =
    Math.abs(lBot.y - lTop.y) / Math.max(Math.abs(lInner.x - lOuter.x), 1e-6);
  const rightEar =
    Math.abs(rBot.y - rTop.y) / Math.max(Math.abs(rInner.x - rOuter.x), 1e-6);

  return (leftEar + rightEar) / 2 < 0.14;
}

/**
 * Extracts a 13-element gaze feature vector from MediaPipe 478-landmark face+iris mesh:
 * - Left iris (468) normalized horizontally to corners (33, 133) and vertically to rigid corner midline
 * - Right iris (473) normalized horizontally to corners (362, 263) and vertically to rigid corner midline
 * - Head pose proxy (yaw, pitch, roll) from nose tip (1) and eye/face anchors
 * - Quadratic & interaction terms (mx^2, my^2, mx*my, yaw*mx, pitch*my)
 * - Constant bias term (1)
 */
export function extractGazeFeatures(landmarks: LandmarkPoint[]): number[] {
  const get = (idx: number, fallback: LandmarkPoint = { x: 0.5, y: 0.5, z: 0 }): LandmarkPoint =>
    landmarks[idx] ?? fallback;

  const lOuter = get(33, { x: 0.35, y: 0.42 });
  const lInner = get(133, { x: 0.45, y: 0.42 });
  const lTop = get(159, { x: 0.4, y: 0.4 });
  const lBot = get(145, { x: 0.4, y: 0.44 });
  const lIris = get(468, { x: (lOuter.x + lInner.x) / 2, y: (lTop.y + lBot.y) / 2 });

  const rInner = get(362, { x: 0.55, y: 0.42 });
  const rOuter = get(263, { x: 0.65, y: 0.42 });
  const rTop = get(386, { x: 0.6, y: 0.4 });
  const rBot = get(374, { x: 0.6, y: 0.44 });
  const rIris = get(473, { x: (rInner.x + rOuter.x) / 2, y: (rTop.y + rBot.y) / 2 });

  const lWidth = Math.max(Math.abs(lInner.x - lOuter.x), 1e-6);
  const lMidY = (lOuter.y + lInner.y) / 2;
  const lx = normalizeAxis(lIris.x, lOuter.x, lInner.x);
  const ly = 0.5 + (lIris.y - lMidY) / (lWidth * 0.4);

  const rWidth = Math.max(Math.abs(rInner.x - rOuter.x), 1e-6);
  const rMidY = (rInner.y + rOuter.y) / 2;
  const rx = normalizeAxis(rIris.x, rInner.x, rOuter.x);
  const ry = 0.5 + (rIris.y - rMidY) / (rWidth * 0.4);

  const nose = get(1, { x: 0.5, y: 0.52 });
  const forehead = get(10, { x: 0.5, y: 0.25 });
  const chin = get(152, { x: 0.5, y: 0.78 });
  const leftCheek = get(234, lOuter);
  const rightCheek = get(454, rOuter);

  const headYaw =
    (nose.x - (leftCheek.x + rightCheek.x) / 2) /
    Math.max(Math.abs(rightCheek.x - leftCheek.x), 1e-6);
  const headPitch =
    (nose.y - (forehead.y + chin.y) / 2) /
    Math.max(Math.abs(chin.y - forehead.y), 1e-6);
  const headRoll = Math.atan2(rOuter.y - lOuter.y, rOuter.x - lOuter.x);

  const mx = (lx + rx) / 2;
  const my = (ly + ry) / 2;

  return [
    lx,
    ly,
    rx,
    ry,
    headYaw,
    headPitch,
    headRoll,
    mx * mx,
    my * my,
    mx * my,
    headYaw * mx,
    headPitch * my,
    1,
  ];
}

/**
 * Solves linear system A * x = b using Gaussian elimination with partial pivoting.
 */
function solveLinearSystem(A: number[][], b: number[]): number[] {
  const n = A.length;
  const mat = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    // Partial pivoting
    let pivotRow = col;
    let maxAbs = Math.abs(mat[col][col]);
    for (let r = col + 1; r < n; r++) {
      const absVal = Math.abs(mat[r][col]);
      if (absVal > maxAbs) {
        maxAbs = absVal;
        pivotRow = r;
      }
    }

    if (pivotRow !== col) {
      const tmp = mat[col];
      mat[col] = mat[pivotRow];
      mat[pivotRow] = tmp;
    }

    const pivot = Math.abs(mat[col][col]) < 1e-12 ? 1e-12 : mat[col][col];
    for (let r = col + 1; r < n; r++) {
      const factor = mat[r][col] / pivot;
      for (let c = col; c <= n; c++) {
        mat[r][c] -= factor * mat[col][c];
      }
    }
  }

  // Back substitution
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let sum = mat[r][n];
    for (let c = r + 1; c < n; c++) {
      sum -= mat[r][c] * x[c];
    }
    const diag = Math.abs(mat[r][r]) < 1e-12 ? 1e-12 : mat[r][r];
    x[r] = sum / diag;
  }
  return x;
}

/**
 * Pure TypeScript ridge regression solving (X^T X + λI) w = X^T y.
 */
export function fitRidgeCalibration(
  samples: CalibrationSample[],
  lambda = 1e-3
): CalibrationProfile {
  if (samples.length === 0) {
    throw new Error('fitRidgeCalibration requires at least 1 calibration sample.');
  }

  const d = samples[0].features.length;
  const xtx: number[][] = Array.from({ length: d }, () => new Array<number>(d).fill(0));
  const xtyX = new Array<number>(d).fill(0);
  const xtyY = new Array<number>(d).fill(0);

  for (const sample of samples) {
    const f = sample.features;
    for (let i = 0; i < d; i++) {
      xtyX[i] += f[i] * sample.screenX;
      xtyY[i] += f[i] * sample.screenY;
      for (let j = 0; j < d; j++) {
        xtx[i][j] += f[i] * f[j];
      }
    }
  }

  // Apply ridge regularization λI (leave bias term minimally regularized for exact offset)
  const biasIsLast = samples.every((s) => Math.abs(s.features[d - 1] - 1) < 1e-6);
  for (let i = 0; i < d; i++) {
    xtx[i][i] += biasIsLast && i === d - 1 ? 1e-9 : lambda;
  }

  const weightsX = solveLinearSystem(xtx, xtyX);
  const weightsY = solveLinearSystem(xtx, xtyY);

  const profile: CalibrationProfile = {
    weightsX,
    weightsY,
    calibratedAt: Date.now(),
    meanErrorPx: 0,
  };

  let totalErr = 0;
  for (const sample of samples) {
    const pred = predictGazeUnclamped(profile, sample.features);
    totalErr += Math.hypot(pred.x - sample.screenX, pred.y - sample.screenY);
  }
  profile.meanErrorPx = Number((totalErr / samples.length).toFixed(2));
  return profile;
}

function predictGazeUnclamped(
  profile: CalibrationProfile,
  features: number[]
): { x: number; y: number } {
  let x = 0;
  let y = 0;
  const len = Math.min(features.length, profile.weightsX.length, profile.weightsY.length);
  for (let i = 0; i < len; i++) {
    x += profile.weightsX[i] * features[i];
    y += profile.weightsY[i] * features[i];
  }
  return { x, y };
}

export function predictGaze(
  profile: CalibrationProfile,
  features: number[],
  width = 1920,
  height = 1080
): { x: number; y: number } {
  const raw = predictGazeUnclamped(profile, features);
  return {
    x: Math.min(width, Math.max(0, Number.isFinite(raw.x) ? raw.x : width / 2)),
    y: Math.min(height, Math.max(0, Number.isFinite(raw.y) ? raw.y : height / 2)),
  };
}

/**
 * Strict UX rule: suspend gaze tracking when in Scripted Mode
 * with the Teleprompter actively open so reading never triggers spotlights.
 */
export function shouldSuspendGaze(mode: OperatingMode, teleprompterActive: boolean): boolean {
  return mode === 'scripted' && teleprompterActive;
}

export function loadCalibrationProfile(): CalibrationProfile | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(GAZE_CALIBRATION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      Array.isArray(parsed?.weightsX) &&
      Array.isArray(parsed?.weightsY) &&
      typeof parsed?.meanErrorPx === 'number'
    ) {
      return parsed as CalibrationProfile;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function saveCalibrationProfile(profile: CalibrationProfile): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(GAZE_CALIBRATION_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // ignore storage errors
  }
}

export interface GazeTrackerCallbacks {
  onGaze?: (point: { x: number; y: number; rawFeatures?: number[] }) => void;
  onCandidates?: (candidates: GazeCandidate[]) => void;
  onStatusChange?: (status: 'idle' | 'webcam' | 'simulated' | 'suspended' | 'error', detail?: string) => void;
}

/**
 * Generates deterministic synthetic feature vectors for simulated calibration
 * or fallback pointer tracking when a webcam or MediaPipe model asset is absent.
 */
export function synthesizeFeaturesForPoint(x: number, y: number, width = 1920, height = 1080): number[] {
  const nx = Math.min(1, Math.max(0, x / Math.max(1, width)));
  const ny = Math.min(1, Math.max(0, y / Math.max(1, height)));
  const lx = 0.25 + nx * 0.5;
  const ly = 0.25 + ny * 0.5;
  const rx = 0.25 + nx * 0.5;
  const ry = 0.25 + ny * 0.5;
  const headYaw = (nx - 0.5) * 0.08;
  const headPitch = (ny - 0.5) * 0.06;
  const headRoll = 0;
  const mx = (lx + rx) / 2;
  const my = (ly + ry) / 2;
  return [
    lx,
    ly,
    rx,
    ry,
    headYaw,
    headPitch,
    headRoll,
    mx * mx,
    my * my,
    mx * my,
    headYaw * mx,
    headPitch * my,
    1,
  ];
}

export class GazeTracker {
  private readonly filter2d = new OneEuroFilter2D(0.45, 0.004, 1.0);
  private profile: CalibrationProfile | null = null;
  private latestFeatures: number[] | null = null;
  private currentPoint = { x: 960, y: 540 };
  private callbacks: GazeTrackerCallbacks = {};

  private mode: OperatingMode = 'scripted';
  private teleprompterActive = true;
  private running = false;
  private usingSimulation = false;

  private stream: MediaStream | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private landmarker: any = null;
  private lastVideoTime = -1;
  private lastDetectTimestampMs = -1;
  private frameTimer: ReturnType<typeof setInterval> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  constructor(callbacks?: GazeTrackerCallbacks) {
    if (callbacks) this.callbacks = callbacks;
    this.profile = loadCalibrationProfile();
  }

  setCallbacks(callbacks: GazeTrackerCallbacks): void {
    this.callbacks = callbacks;
  }

  getProfile(): CalibrationProfile | null {
    return this.profile;
  }

  setProfile(profile: CalibrationProfile): void {
    this.profile = profile;
    saveCalibrationProfile(profile);
  }

  getLatestFeatures(): number[] {
    return (
      this.latestFeatures ??
      synthesizeFeaturesForPoint(this.currentPoint.x, this.currentPoint.y)
    );
  }

  getCurrentPoint(): { x: number; y: number } {
    return { ...this.currentPoint };
  }

  isRunning(): boolean {
    return this.running;
  }

  isSimulated(): boolean {
    return this.usingSimulation;
  }

  isSuspended(): boolean {
    return shouldSuspendGaze(this.mode, this.teleprompterActive);
  }

  updateContext(mode: OperatingMode, teleprompterActive: boolean): boolean {
    this.mode = mode;
    this.teleprompterActive = teleprompterActive;
    if (this.isSuspended() && this.running) {
      this.stop();
      this.callbacks.onStatusChange?.('suspended', 'Paused while Teleprompter is active');
      return false;
    }
    return !this.isSuspended();
  }

  setSimulatedPoint(x: number, y: number): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const clampedX = Math.min(1920, Math.max(0, x));
    const clampedY = Math.min(1080, Math.max(0, y));
    this.latestFeatures = synthesizeFeaturesForPoint(clampedX, clampedY);
    const smoothed = this.filter2d.filter(clampedX, clampedY, now);
    this.currentPoint = smoothed;
    this.callbacks.onGaze?.({
      x: Math.round(smoothed.x),
      y: Math.round(smoothed.y),
      rawFeatures: this.latestFeatures,
    });
  }

  calibrate(samples: CalibrationSample[], lambda = 1e-3): CalibrationProfile {
    const profile = fitRidgeCalibration(samples, lambda);
    this.setProfile(profile);
    return profile;
  }

  async start(): Promise<{ ok: boolean; mode: 'webcam' | 'simulated' | 'suspended' }> {
    if (this.isSuspended()) {
      this.callbacks.onStatusChange?.(
        'suspended',
        'Paused while Teleprompter is active'
      );
      return { ok: false, mode: 'suspended' };
    }

    if (this.running) {
      return { ok: true, mode: this.usingSimulation ? 'simulated' : 'webcam' };
    }

    this.running = true;
    this.filter2d.reset();
    this.startCandidatePolling();

    // Try main-thread MediaPipe FaceLandmarker (GPU w/ CPU fallback) before opening webcam
    const canTryWebcam =
      typeof window !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia);

    if (canTryWebcam) {
      this.callbacks.onStatusChange?.('simulated', 'Starting camera & eye tracker…');
      try {
        const origin = window.location?.origin;
        const isHttp = typeof origin === 'string' && origin.startsWith('http');
        const wasmPath = isHttp ? `${origin}/mediapipe/wasm` : './mediapipe/wasm';
        const localModelUrl = isHttp
          ? `${origin}/mediapipe/face_landmarker.task`
          : './mediapipe/face_landmarker.task';

        let modelAssetPath = localModelUrl;
        const probe = await fetch(localModelUrl, { method: 'HEAD' }).catch(() => null);
        const contentType = probe?.headers?.get('content-type') || '';
        if (!probe || !probe.ok || contentType.toLowerCase().includes('text/html')) {
          modelAssetPath = CDN_FACE_LANDMARKER_URL;
        }

        if (!this.running) {
          this.cleanupMedia();
          return { ok: false, mode: 'suspended' };
        }

        const vision = await import('@mediapipe/tasks-vision');
        const fileset = await vision.FilesetResolver.forVisionTasks(wasmPath);

        if (!this.running) {
          this.cleanupMedia();
          return { ok: false, mode: 'suspended' };
        }

        try {
          this.landmarker = await vision.FaceLandmarker.createFromOptions(fileset, {
            baseOptions: {
              modelAssetPath,
              delegate: 'GPU',
            },
            runningMode: 'VIDEO',
            numFaces: 1,
            outputFaceBlendshapes: false,
            outputFacialTransformationMatrixes: false,
          });
        } catch (gpuErr) {
          console.warn('[CuePilot Gaze] GPU delegate failed, retrying CPU:', gpuErr);
          this.landmarker = await vision.FaceLandmarker.createFromOptions(fileset, {
            baseOptions: {
              modelAssetPath,
            },
            runningMode: 'VIDEO',
            numFaces: 1,
            outputFaceBlendshapes: false,
            outputFacialTransformationMatrixes: false,
          });
        }

        if (!this.running) {
          this.cleanupMedia();
          return { ok: false, mode: 'suspended' };
        }

        try {
          this.stream = await navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
            audio: false,
          });
        } catch (camErr: any) {
          console.warn('[CuePilot Gaze]', camErr);
          this.cleanupMedia();
          this.usingSimulation = true;
          const isPermissionDenied =
            camErr?.name === 'NotAllowedError' || camErr?.name === 'PermissionDeniedError';
          this.callbacks.onStatusChange?.(
            'simulated',
            isPermissionDenied
              ? 'Camera permission denied — move pointer to preview'
              : 'Move pointer over stage to preview spotlight'
          );
          return { ok: true, mode: 'simulated' };
        }

        if (!this.running) {
          this.cleanupMedia();
          return { ok: false, mode: 'suspended' };
        }

        const video = document.createElement('video');
        video.srcObject = this.stream;
        video.muted = true;
        video.playsInline = true;
        await video.play();
        this.videoEl = video;

        if (!this.running) {
          this.cleanupMedia();
          return { ok: false, mode: 'suspended' };
        }

        this.lastVideoTime = -1;
        this.lastDetectTimestampMs = -1;
        this.usingSimulation = false;
        this.callbacks.onStatusChange?.('webcam', 'Webcam eye tracking active');
        this.frameTimer = setInterval(() => {
          this.detectVideoFrame();
        }, 33);
        return { ok: true, mode: 'webcam' };
      } catch (err) {
        console.warn('[CuePilot Gaze]', err);
      }
      this.cleanupMedia();
    }

    this.usingSimulation = true;
    this.callbacks.onStatusChange?.(
      'simulated',
      'Move pointer over stage to preview spotlight'
    );
    return { ok: true, mode: 'simulated' };
  }

  private detectVideoFrame(): void {
    if (!this.running || !this.videoEl || !this.landmarker) return;
    if (this.videoEl.readyState < 2) return;
    if (this.videoEl.currentTime === this.lastVideoTime) return;

    this.lastVideoTime = this.videoEl.currentTime;
    const rawNow = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const timestampMs =
      rawNow > this.lastDetectTimestampMs ? rawNow : this.lastDetectTimestampMs + 0.01;
    this.lastDetectTimestampMs = timestampMs;

    try {
      const result = this.landmarker.detectForVideo(this.videoEl, timestampMs);
      const landmarks = result?.faceLandmarks?.[0];
      if (Array.isArray(landmarks) && landmarks.length > 0) {
        this.handleLandmarks(landmarks, timestampMs);
      }
    } catch (err) {
      console.warn('[CuePilot Gaze]', err);
    }
  }

  private handleLandmarks(landmarks: LandmarkPoint[], timestampMs: number): void {
    // Reject blink frames so drooping eyelids never cause wild downward jumps
    if (isBlinking(landmarks)) {
      return;
    }

    const features = extractGazeFeatures(landmarks);
    this.latestFeatures = features;
    latestLiveGazeSnapshot = {
      features: [...features],
      timestampMs: Date.now(),
      mode: 'webcam',
    };

    let targetX: number;
    let targetY: number;

    if (this.profile) {
      const pred = predictGaze(this.profile, features, 1920, 1080);
      targetX = pred.x;
      targetY = pred.y;
    } else {
      // Realistic laptop-webcam gain curve blending iris position + head pose
      const mx = (features[0] + features[2]) / 2;
      const my = (features[1] + features[3]) / 2;
      const headYaw = features[4];
      const headPitch = features[5];
      const normX = Math.min(1, Math.max(0, 0.5 + (0.5 - mx) * 3.4 - headYaw * 1.8));
      const normY = Math.min(1, Math.max(0, 0.5 + (my - 0.48) * 3.2 + (headPitch - 0.04) * 2.4));
      targetX = normX * 1920;
      targetY = normY * 1080;
    }

    const smoothed = this.filter2d.filter(targetX, targetY, timestampMs);
    this.currentPoint = smoothed;
    this.callbacks.onGaze?.({
      x: Math.round(smoothed.x),
      y: Math.round(smoothed.y),
      rawFeatures: features,
    });
  }

  private startCandidatePolling(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = setInterval(async () => {
      if (!this.running || this.isSuspended()) return;
      if (typeof window === 'undefined' || !window.cuepilot?.getElementsInRadius) return;
      try {
        const candidates = await window.cuepilot.getElementsInRadius(
          Math.round(this.currentPoint.x),
          Math.round(this.currentPoint.y),
          200
        );
        this.callbacks.onCandidates?.(candidates ?? []);
      } catch {
        // ignore transient polling errors
      }
    }, 100); // 10Hz polling
  }

  private cleanupMedia(): void {
    if (this.frameTimer) {
      clearInterval(this.frameTimer);
      this.frameTimer = null;
    }
    if (this.landmarker) {
      try {
        this.landmarker.close?.();
      } catch {
        // ignore
      }
      this.landmarker = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    if (this.videoEl) {
      this.videoEl.srcObject = null;
      this.videoEl = null;
    }
    this.lastVideoTime = -1;
    this.lastDetectTimestampMs = -1;
  }

  stop(): void {
    this.running = false;
    latestLiveGazeSnapshot = {
      features: null,
      timestampMs: 0,
      mode: 'simulated',
    };
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.cleanupMedia();
    this.callbacks.onStatusChange?.('idle');
  }
}
