import { describe, expect, it, vi } from 'vitest';
import {
  compileZoomKeyframes,
  evaluateSpringCamera,
  executeChoreographedAction,
  generateBezierPath,
  getSpringParams,
} from '../src/core/motion-engine';
import type { CompiledAction, CursorFrame, TimelineEvent } from '../src/types/schema';

describe('motion-engine', () => {
  describe('getSpringParams', () => {
    it('returns distinct stiffness/damping profiles with snappy faster than mellow', () => {
      const mellow = getSpringParams('mellow');
      const smooth = getSpringParams('smooth');
      const snappy = getSpringParams('snappy');

      expect(snappy.stiffness).toBeGreaterThan(smooth.stiffness);
      expect(smooth.stiffness).toBeGreaterThan(mellow.stiffness);
      expect(snappy.durationMs).toBeLessThan(mellow.durationMs);
    });
  });

  describe('generateBezierPath', () => {
    it('generates smooth non-linear cubic Bezier glide with >= 15 points and 300-550ms duration', () => {
      const start = { x: 100, y: 200 };
      const end = { x: 1400, y: 700 };
      const { points, durationMs } = generateBezierPath(start, end, { seed: 42 });

      expect(durationMs).toBeGreaterThanOrEqual(300);
      expect(durationMs).toBeLessThanOrEqual(550);
      expect(points.length).toBeGreaterThanOrEqual(15);

      expect(points[0]).toMatchObject({ x: start.x, y: start.y, tMs: 0 });
      expect(points[points.length - 1]).toMatchObject({ x: end.x, y: end.y, tMs: durationMs });

      // Ensure timestamps strictly advance
      for (let i = 1; i < points.length; i++) {
        expect(points[i].tMs).toBeGreaterThanOrEqual(points[i - 1].tMs);
      }

      // Check perpendicular deviation from straight line (non-linearity!)
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const lineLen = Math.hypot(dx, dy);
      const maxDev = points.reduce((acc, pt) => {
        const dist = Math.abs(dy * pt.x - dx * pt.y + end.x * start.y - end.y * start.x) / lineLen;
        return Math.max(acc, dist);
      }, 0);
      expect(maxDev).toBeGreaterThan(10);
    });

    it('is deterministic when seeded and scales duration within bounds', () => {
      const short = generateBezierPath({ x: 10, y: 10 }, { x: 30, y: 20 }, { seed: 7 });
      const long = generateBezierPath({ x: 0, y: 0 }, { x: 1920, y: 1080 }, { seed: 7 });

      expect(short.durationMs).toBeGreaterThanOrEqual(300);
      expect(long.durationMs).toBeLessThanOrEqual(550);
      expect(long.durationMs).toBeGreaterThan(short.durationMs);

      const repeat = generateBezierPath({ x: 0, y: 0 }, { x: 1920, y: 1080 }, { seed: 7 });
      expect(repeat.points).toEqual(long.points);
    });
  });

  describe('compileZoomKeyframes', () => {
    it('smart-merges two triggers within 2500ms into a contiguous pan without zooming back to 1.0x', () => {
      const events: TimelineEvent[] = [
        { timestampMs: 500, type: 'zoom_in', x: 300, y: 200, zoomLevel: 1.6, cueId: 'cue-1' },
        { timestampMs: 1800, type: 'zoom_in', x: 1500, y: 800, zoomLevel: 1.8, cueId: 'cue-2' },
      ];

      const kfs = compileZoomKeyframes(events, 1800, 2500);
      expect(kfs.length).toBe(2);
      // Contiguous transition: second starts exactly where first ends
      expect(kfs[1].startMs).toBe(kfs[0].endMs);

      // Camera stays zoomed throughout the entire merged window (never drops back to 1.0x!)
      for (let t = 900; t <= 3200; t += 100) {
        const cam = evaluateSpringCamera(kfs, t, 'smooth');
        expect(cam.zoom).toBeGreaterThan(1.3);
      }

      // After hold ends, camera settles back near 1.0x centered at (960, 540)
      const settled = evaluateSpringCamera(kfs, 5500, 'smooth');
      expect(settled.zoom).toBeCloseTo(1.0, 2);
      expect(settled.centerX).toBeCloseTo(960, 0);
      expect(settled.centerY).toBeCloseTo(540, 0);
    });

    it('merges same-cue zoom_in and click events into a single keyframe', () => {
      const events: TimelineEvent[] = [
        { timestampMs: 400, type: 'zoom_in', x: 500, y: 300, zoomLevel: 1.6, cueId: 'cue-1' },
        { timestampMs: 850, type: 'click', x: 500, y: 300, zoomLevel: 1.6, cueId: 'cue-1' },
      ];
      const kfs = compileZoomKeyframes(events, 1800, 2500);
      expect(kfs).toHaveLength(1);
      expect(kfs[0].endMs).toBe(2650);
    });

    it('zooms back out between distant triggers outside mergeWindowMs', () => {
      const events: TimelineEvent[] = [
        { timestampMs: 500, type: 'zoom_in', x: 300, y: 200, zoomLevel: 1.6, cueId: 'cue-1' },
        { timestampMs: 7000, type: 'zoom_in', x: 1600, y: 900, zoomLevel: 1.8, cueId: 'cue-2' },
      ];
      const kfs = compileZoomKeyframes(events, 1800, 2500);
      expect(kfs).toHaveLength(2);
      expect(kfs[1].startMs - kfs[0].endMs).toBeGreaterThan(2500);

      // Well between the two keyframes, camera must return to 1.0x
      const between = evaluateSpringCamera(kfs, 5500, 'snappy');
      expect(between.zoom).toBeCloseTo(1.0, 2);
    });
  });

  describe('evaluateSpringCamera', () => {
    it('returns default 1.0x centered camera with no keyframes or before start', () => {
      expect(evaluateSpringCamera([], 500)).toEqual({ zoom: 1.0, centerX: 960, centerY: 540 });
      expect(
        evaluateSpringCamera(
          [{ id: 'k1', startMs: 1000, endMs: 2500, targetX: 100, targetY: 100, zoomLevel: 2.0 }],
          500,
        ),
      ).toEqual({ zoom: 1.0, centerX: 960, centerY: 540 });
    });

    it('clamps corner targets safely inside viewport bounds to avoid black edges', () => {
      const kfs = [
        { id: 'k1', startMs: 0, endMs: 3000, targetX: 0, targetY: 0, zoomLevel: 2.0 },
      ];
      const cam = evaluateSpringCamera(kfs, 1500, 'snappy');
      const halfW = 1920 / (2 * cam.zoom);
      const halfH = 1080 / (2 * cam.zoom);
      expect(cam.centerX).toBeGreaterThanOrEqual(halfW - 0.05);
      expect(cam.centerY).toBeGreaterThanOrEqual(halfH - 0.05);
      expect(cam.centerX).toBeLessThanOrEqual(1920 - halfW + 0.05);
      expect(cam.centerY).toBeLessThanOrEqual(1080 - halfH + 0.05);

      const bottomRight = evaluateSpringCamera(
        [{ id: 'k2', startMs: 0, endMs: 3000, targetX: 1920, targetY: 1080, zoomLevel: 2.0 }],
        1500,
        'snappy',
      );
      const brHalfW = 1920 / (2 * bottomRight.zoom);
      const brHalfH = 1080 / (2 * bottomRight.zoom);
      expect(bottomRight.centerX).toBeLessThanOrEqual(1920 - brHalfW + 0.05);
      expect(bottomRight.centerY).toBeLessThanOrEqual(1080 - brHalfH + 0.05);
    });
  });

  describe('executeChoreographedAction', () => {
    it('glides along Bezier path and executes click + emits frames and events', async () => {
      const move = vi.fn(async () => {});
      const click = vi.fn(async () => {});
      const wheel = vi.fn(async () => {});
      const type = vi.fn(async () => {});

      const mockPage = {
        locator: () => ({
          first: () => ({
            isVisible: async () => true,
            boundingBox: async () => ({ x: 400, y: 200, width: 120, height: 40 }),
          }),
        }),
        mouse: { move, click, wheel },
        keyboard: { type },
      };

      const action: CompiledAction = {
        cueId: 'cue-1',
        actionType: 'click',
        selector: '[data-testid="tab-analytics"]',
        fallbackCoords: { x: 460, y: 220 },
        boundingBox: { x: 400, y: 200, width: 120, height: 40 },
        zoomLevel: 1.6,
        verified: true,
      };

      const frames: CursorFrame[] = [];
      const res = await executeChoreographedAction(
        mockPage,
        action,
        { cursorX: 100, cursorY: 100, recordingStartMs: Date.now() },
        (f) => frames.push(f),
      );

      expect(res.cursorX).toBe(460);
      expect(res.cursorY).toBe(220);
      expect(move.mock.calls.length).toBeGreaterThanOrEqual(15);
      expect(click).toHaveBeenCalledWith(460, 220);
      expect(frames.some((f) => f.clicking)).toBe(true);
      expect(res.events.some((e) => e.type === 'zoom_in')).toBe(true);
      expect(res.events.some((e) => e.type === 'cursor_move')).toBe(true);
      expect(res.events.some((e) => e.type === 'click')).toBe(true);
    });

    it('focuses and types character-by-character for type actions', async () => {
      const click = vi.fn(async () => {});
      const move = vi.fn(async () => {});
      const typedChars: string[] = [];

      const mockPage = {
        mouse: { move, click },
        keyboard: { type: vi.fn(async (ch: string) => typedChars.push(ch)) },
      };

      const action: CompiledAction = {
        cueId: 'cue-type',
        actionType: 'type',
        selector: '#promo-code',
        fallbackCoords: { x: 960, y: 540 },
        boundingBox: { x: 860, y: 520, width: 200, height: 40 },
        zoomLevel: 1.7,
        textToType: 'PILOT50',
        verified: true,
      };

      await executeChoreographedAction(mockPage, action, { cursorX: 900, cursorY: 500 });
      expect(click).toHaveBeenCalledWith(960, 540);
      expect(typedChars.join('')).toBe('PILOT50');
      expect(typedChars).toHaveLength(7);
    });
  });
});
