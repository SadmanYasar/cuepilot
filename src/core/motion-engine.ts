import type {
  CompiledAction,
  CursorFrame,
  SpringPreset,
  TimelineEvent,
  ZoomKeyframe,
} from '../types/schema';

export interface SpringParams {
  stiffness: number;
  damping: number;
  mass: number;
  durationMs: number;
  omega: number;
  zeta: number;
}

const VIEWPORT_WIDTH = 1920;
const VIEWPORT_HEIGHT = 1080;
const BASE_CENTER_X = VIEWPORT_WIDTH / 2;
const BASE_CENTER_Y = VIEWPORT_HEIGHT / 2;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function cubicEaseInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function evalCubicBezier(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const mt = 1 - t;
  return (
    mt * mt * mt * p0 +
    3 * mt * mt * t * p1 +
    3 * mt * t * t * p2 +
    t * t * t * p3
  );
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function getSpringParams(preset: SpringPreset = 'smooth'): SpringParams {
  switch (preset) {
    case 'mellow': {
      const stiffness = 140;
      const damping = 24;
      const mass = 1.15;
      const omega = Math.sqrt(stiffness / mass);
      const zeta = damping / (2 * Math.sqrt(stiffness * mass));
      return { stiffness, damping, mass, durationMs: 680, omega, zeta };
    }
    case 'snappy': {
      const stiffness = 360;
      const damping = 32;
      const mass = 0.85;
      const omega = Math.sqrt(stiffness / mass);
      const zeta = damping / (2 * Math.sqrt(stiffness * mass));
      return { stiffness, damping, mass, durationMs: 320, omega, zeta };
    }
    case 'smooth':
    default: {
      const stiffness = 220;
      const damping = 27;
      const mass = 1.0;
      const omega = Math.sqrt(stiffness / mass);
      const zeta = damping / (2 * Math.sqrt(stiffness * mass));
      return { stiffness, damping, mass, durationMs: 480, omega, zeta };
    }
  }
}

export function generateBezierPath(
  start: { x: number; y: number },
  end: { x: number; y: number },
  opts?: { stepsPerSec?: number; seed?: number; durationMs?: number },
): { points: Array<{ x: number; y: number; tMs: number }>; durationMs: number } {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const distance = Math.hypot(dx, dy);

  const durationMs =
    opts?.durationMs !== undefined
      ? Math.max(16, Math.round(opts.durationMs))
      : Math.round(clamp(300 + distance * 0.25, 300, 550));

  const stepsPerSec = opts?.stepsPerSec ?? 60;
  const steps = Math.max(18, Math.round((durationMs / 1000) * stepsPerSec));
  const rand = opts?.seed !== undefined ? mulberry32(opts.seed) : Math.random;

  const nx = distance > 1e-6 ? -dy / distance : 0;
  const ny = distance > 1e-6 ? dx / distance : 1;

  const arcSign = rand() >= 0.5 ? 1 : -1;
  const baseArc =
    distance < 1
      ? 0
      : clamp(distance * (0.12 + rand() * 0.16), 18, 140);

  const cp1T = 0.25 + rand() * 0.12;
  const cp2T = 0.62 + rand() * 0.14;
  const arc1 = arcSign * baseArc;
  const arc2 = arcSign * baseArc * (0.45 + rand() * 0.55);

  const cp1x = start.x + dx * cp1T + nx * arc1;
  const cp1y = start.y + dy * cp1T + ny * arc1;
  const cp2x = start.x + dx * cp2T + nx * arc2;
  const cp2y = start.y + dy * cp2T + ny * arc2;

  const points: Array<{ x: number; y: number; tMs: number }> = [];
  for (let i = 0; i <= steps; i++) {
    if (i === 0) {
      points.push({ x: start.x, y: start.y, tMs: 0 });
      continue;
    }
    if (i === steps) {
      points.push({ x: end.x, y: end.y, tMs: durationMs });
      continue;
    }
    const rawT = i / steps;
    const easedT = cubicEaseInOut(rawT);
    const x = evalCubicBezier(start.x, cp1x, cp2x, end.x, easedT);
    const y = evalCubicBezier(start.y, cp1y, cp2y, end.y, easedT);
    points.push({
      x: Math.round(x * 100) / 100,
      y: Math.round(y * 100) / 100,
      tMs: Math.round(rawT * durationMs),
    });
  }

  return { points, durationMs };
}

async function resolveTargetCenter(
  page: any,
  action: CompiledAction,
): Promise<{ x: number; y: number }> {
  if (page && typeof page.locator === 'function' && action.selector) {
    try {
      const locator = page.locator(action.selector).first();
      const visible =
        typeof locator.isVisible === 'function'
          ? await locator.isVisible({ timeout: 500 }).catch(() => false)
          : true;
      if (visible && typeof locator.boundingBox === 'function') {
        const box = await locator.boundingBox({ timeout: 800 }).catch(() => null);
        if (box && box.width > 0 && box.height > 0) {
          return {
            x: Math.round(box.x + box.width / 2),
            y: Math.round(box.y + box.height / 2),
          };
        }
      }
    } catch {
      // Fall back to compiled boundingBox / fallbackCoords
    }
  }

  if (
    action.boundingBox &&
    action.boundingBox.width > 0 &&
    action.boundingBox.height > 0
  ) {
    return {
      x: Math.round(action.boundingBox.x + action.boundingBox.width / 2),
      y: Math.round(action.boundingBox.y + action.boundingBox.height / 2),
    };
  }

  return {
    x: Math.round(action.fallbackCoords?.x ?? BASE_CENTER_X),
    y: Math.round(action.fallbackCoords?.y ?? BASE_CENTER_Y),
  };
}

export async function executeChoreographedAction(
  page: any,
  action: CompiledAction,
  state: { cursorX: number; cursorY: number; recordingStartMs?: number },
  onFrame?: (frame: CursorFrame) => void,
): Promise<{ cursorX: number; cursorY: number; events: TimelineEvent[] }> {
  const startMs = state.recordingStartMs ?? Date.now();
  const relTime = () => Math.max(0, Date.now() - startMs);
  const events: TimelineEvent[] = [];

  const target = await resolveTargetCenter(page, action);
  const zoomLevel = action.zoomLevel && action.zoomLevel > 1 ? action.zoomLevel : 1.0;

  const { points, durationMs } = generateBezierPath(
    { x: state.cursorX, y: state.cursorY },
    target,
    { stepsPerSec: 60 },
  );

  if (zoomLevel > 1.0) {
    events.push({
      timestampMs: relTime(),
      type: 'zoom_in',
      x: target.x,
      y: target.y,
      zoomLevel,
      durationMs,
      cueId: action.cueId,
    });
  }

  const moveStartWall = Date.now();
  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    if (page?.mouse && typeof page.mouse.move === 'function') {
      await page.mouse.move(pt.x, pt.y);
    }

    const timestampMs = relTime();
    events.push({
      timestampMs,
      type: 'cursor_move',
      x: pt.x,
      y: pt.y,
      zoomLevel,
      cueId: action.cueId,
    });

    onFrame?.({
      x: pt.x,
      y: pt.y,
      clicking: false,
      zoomLevel,
      focusX: target.x,
      focusY: target.y,
      timestampMs,
    });

    if (i < points.length - 1) {
      const targetWall = moveStartWall + points[i + 1].tMs;
      const waitMs = Math.min(20, Math.max(0, targetWall - Date.now()));
      if (waitMs > 0) {
        await sleep(waitMs);
      }
    }
  }

  if (action.actionType === 'click') {
    const clickTs = relTime();
    events.push({
      timestampMs: clickTs,
      type: 'click',
      x: target.x,
      y: target.y,
      zoomLevel,
      cueId: action.cueId,
    });
    onFrame?.({
      x: target.x,
      y: target.y,
      clicking: true,
      zoomLevel,
      focusX: target.x,
      focusY: target.y,
      timestampMs: clickTs,
    });

    if (page?.mouse && typeof page.mouse.click === 'function') {
      await page.mouse.click(target.x, target.y);
    } else if (page?.mouse && typeof page.mouse.down === 'function' && typeof page.mouse.up === 'function') {
      await page.mouse.down();
      await page.mouse.up();
    }

    await sleep(75);
    onFrame?.({
      x: target.x,
      y: target.y,
      clicking: false,
      zoomLevel,
      focusX: target.x,
      focusY: target.y,
      timestampMs: relTime(),
    });
  } else if (action.actionType === 'hover') {
    await sleep(120);
  } else if (action.actionType === 'scroll') {
    const deltaY = action.scrollDeltaY ?? 400;
    if (page?.mouse && typeof page.mouse.wheel === 'function') {
      await page.mouse.wheel(0, deltaY);
    }
    await sleep(80);
  } else if (action.actionType === 'type') {
    const clickTs = relTime();
    events.push({
      timestampMs: clickTs,
      type: 'click',
      x: target.x,
      y: target.y,
      zoomLevel,
      cueId: action.cueId,
    });
    onFrame?.({
      x: target.x,
      y: target.y,
      clicking: true,
      zoomLevel,
      focusX: target.x,
      focusY: target.y,
      timestampMs: clickTs,
    });

    if (page?.mouse && typeof page.mouse.click === 'function') {
      await page.mouse.click(target.x, target.y);
    }

    await sleep(60);
    onFrame?.({
      x: target.x,
      y: target.y,
      clicking: false,
      zoomLevel,
      focusX: target.x,
      focusY: target.y,
      timestampMs: relTime(),
    });

    const text = action.textToType ?? '';
    for (const char of text) {
      if (page?.keyboard && typeof page.keyboard.type === 'function') {
        await page.keyboard.type(char);
      } else if (page?.keyboard && typeof page.keyboard.insertText === 'function') {
        await page.keyboard.insertText(char);
      }
      // Humanized ~45ms ± 15ms typing cadence
      const delayMs = 30 + Math.floor(Math.random() * 31);
      await sleep(delayMs);
    }
  } else if (action.actionType === 'zoom_only') {
    await sleep(80);
  }

  return {
    cursorX: target.x,
    cursorY: target.y,
    events,
  };
}

export function compileZoomKeyframes(
  events: TimelineEvent[],
  holdDurationMs = 1800,
  mergeWindowMs = 2500,
): ZoomKeyframe[] {
  const triggers = events
    .filter(
      (ev) =>
        (ev.type === 'zoom_in' || ev.type === 'click') &&
        (ev.zoomLevel ?? (ev.type === 'zoom_in' ? 1.5 : 1.0)) > 1.0,
    )
    .sort((a, b) => a.timestampMs - b.timestampMs);

  if (triggers.length === 0) {
    return [];
  }

  const keyframes: ZoomKeyframe[] = [];

  for (let i = 0; i < triggers.length; i++) {
    const ev = triggers[i];
    const zoomLevel = clamp(ev.zoomLevel ?? 1.5, 1.0, 4.0);
    const startMs = Math.max(0, ev.timestampMs);
    const endMs = startMs + holdDurationMs;

    if (keyframes.length === 0) {
      keyframes.push({
        id: `zk-${keyframes.length + 1}`,
        startMs,
        endMs,
        targetX: ev.x,
        targetY: ev.y,
        zoomLevel,
        cueId: ev.cueId,
      });
      continue;
    }

    const prev = keyframes[keyframes.length - 1];
    const gapMs = startMs - prev.endMs;
    const sincePrevStartMs = startMs - prev.startMs;
    const isSameCue = Boolean(ev.cueId && prev.cueId && ev.cueId === prev.cueId);
    const dist = Math.hypot(ev.x - prev.targetX, ev.y - prev.targetY);

    // Same cue click+zoom_in pair or identical spot within mergeWindowMs: extend single keyframe
    if ((isSameCue || dist < 24) && (gapMs <= mergeWindowMs || sincePrevStartMs <= mergeWindowMs)) {
      prev.endMs = Math.max(prev.endMs, endMs);
      prev.zoomLevel = Math.max(prev.zoomLevel, zoomLevel);
      prev.targetX = ev.x;
      prev.targetY = ev.y;
      continue;
    }

    // Screen Studio smart merge: within mergeWindowMs, bridge into a contiguous pan transition
    if (gapMs <= mergeWindowMs) {
      prev.endMs = Math.max(prev.startMs + 1, startMs);
      keyframes.push({
        id: `zk-${keyframes.length + 1}`,
        startMs: prev.endMs,
        endMs: Math.max(prev.endMs + holdDurationMs, endMs),
        targetX: ev.x,
        targetY: ev.y,
        zoomLevel,
        cueId: ev.cueId,
      });
      continue;
    }

    keyframes.push({
      id: `zk-${keyframes.length + 1}`,
      startMs,
      endMs,
      targetX: ev.x,
      targetY: ev.y,
      zoomLevel,
      cueId: ev.cueId,
    });
  }

  return keyframes;
}

function clampCenterToViewport(
  centerX: number,
  centerY: number,
  zoom: number,
): { centerX: number; centerY: number } {
  if (zoom <= 1.0001) {
    return { centerX: BASE_CENTER_X, centerY: BASE_CENTER_Y };
  }
  const halfW = VIEWPORT_WIDTH / (2 * zoom);
  const halfH = VIEWPORT_HEIGHT / (2 * zoom);
  return {
    centerX: clamp(centerX, halfW, VIEWPORT_WIDTH - halfW),
    centerY: clamp(centerY, halfH, VIEWPORT_HEIGHT - halfH),
  };
}

function dampedStepResponse(dtSec: number, omega: number, zeta: number): number {
  if (dtSec <= 0) return 0;

  if (zeta < 1.0 - 1e-4) {
    const wd = omega * Math.sqrt(1 - zeta * zeta);
    const decay = Math.exp(-zeta * omega * dtSec);
    return (
      1 -
      decay * (Math.cos(wd * dtSec) + ((zeta * omega) / wd) * Math.sin(wd * dtSec))
    );
  }

  if (Math.abs(zeta - 1.0) <= 1e-4) {
    const decay = Math.exp(-omega * dtSec);
    return 1 - decay * (1 + omega * dtSec);
  }

  // Overdamped
  const sqrtTerm = Math.sqrt(zeta * zeta - 1);
  const r1 = -omega * (zeta - sqrtTerm);
  const r2 = -omega * (zeta + sqrtTerm);
  return 1 - (r2 * Math.exp(r1 * dtSec) - r1 * Math.exp(r2 * dtSec)) / (r2 - r1);
}

interface CameraStep {
  timeMs: number;
  zoom: number;
  centerX: number;
  centerY: number;
}

export function evaluateSpringCamera(
  keyframes: ZoomKeyframe[],
  timeMs: number,
  preset: SpringPreset = 'smooth',
): { zoom: number; centerX: number; centerY: number } {
  if (!keyframes || keyframes.length === 0 || timeMs < 0) {
    return { zoom: 1.0, centerX: BASE_CENTER_X, centerY: BASE_CENTER_Y };
  }

  const sorted = [...keyframes].sort((a, b) => a.startMs - b.startMs);
  if (timeMs < sorted[0].startMs) {
    return { zoom: 1.0, centerX: BASE_CENTER_X, centerY: BASE_CENTER_Y };
  }

  const { omega, zeta } = getSpringParams(preset);
  const steps: CameraStep[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const kf = sorted[i];
    const safeZoom = clamp(kf.zoomLevel, 1.0, 4.0);
    const clampedTarget = clampCenterToViewport(kf.targetX, kf.targetY, safeZoom);

    if (i > 0) {
      const prev = sorted[i - 1];
      const gap = kf.startMs - prev.endMs;
      if (gap > 50) {
        steps.push({
          timeMs: prev.endMs,
          zoom: 1.0,
          centerX: BASE_CENTER_X,
          centerY: BASE_CENTER_Y,
        });
      }
    }

    steps.push({
      timeMs: kf.startMs,
      zoom: safeZoom,
      centerX: clampedTarget.centerX,
      centerY: clampedTarget.centerY,
    });
  }

  const last = sorted[sorted.length - 1];
  steps.push({
    timeMs: last.endMs,
    zoom: 1.0,
    centerX: BASE_CENTER_X,
    centerY: BASE_CENTER_Y,
  });

  // Superposition of exact linear damped second-order spring step responses
  let zoom = 1.0;
  let centerX = BASE_CENTER_X;
  let centerY = BASE_CENTER_Y;

  let prevZoom = 1.0;
  let prevCX = BASE_CENTER_X;
  let prevCY = BASE_CENTER_Y;

  for (const step of steps) {
    if (timeMs < step.timeMs) break;
    const dtSec = (timeMs - step.timeMs) / 1000;
    const r = dampedStepResponse(dtSec, omega, zeta);

    zoom += (step.zoom - prevZoom) * r;
    centerX += (step.centerX - prevCX) * r;
    centerY += (step.centerY - prevCY) * r;

    prevZoom = step.zoom;
    prevCX = step.centerX;
    prevCY = step.centerY;
  }

  const finalZoom = clamp(zoom, 1.0, 4.0);
  const clamped = clampCenterToViewport(centerX, centerY, finalZoom);

  return {
    zoom: Math.round(finalZoom * 10000) / 10000,
    centerX: Math.round(clamped.centerX * 100) / 100,
    centerY: Math.round(clamped.centerY * 100) / 100,
  };
}
