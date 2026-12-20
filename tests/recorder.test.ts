// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  drawCursorOverlay,
  exportCinematicMp4,
  type RecordedSession,
} from '../src/core/recorder';
import type { ZoomKeyframe } from '../src/types/schema';

function createMockContext2D() {
  return {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    arc: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn(),
    drawImage: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    createRadialGradient: vi.fn(() => ({
      addColorStop: vi.fn(),
    })),
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineJoin: 'miter',
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
  } as unknown as CanvasRenderingContext2D;
}

describe('drawCursorOverlay', () => {
  it('draws macOS pointer path and click ripples', () => {
    const ctx = createMockContext2D();
    drawCursorOverlay(ctx, 'macos', 400, 300, 1.2, true, [
      { x: 400, y: 300, ageMs: 120 },
    ]);

    expect(ctx.arc).toHaveBeenCalled(); // ripple
    expect(ctx.moveTo).toHaveBeenCalledWith(0, 0);
    expect(ctx.lineTo).toHaveBeenCalled();
    expect(ctx.fill).toHaveBeenCalled();
    expect(ctx.stroke).toHaveBeenCalled();
  });

  it('draws dot and spotlight styles, and skips cursor for hidden style', () => {
    const dotCtx = createMockContext2D();
    drawCursorOverlay(dotCtx, 'dot', 100, 200, 1, false, []);
    expect(dotCtx.arc).toHaveBeenCalledTimes(1);

    const spotCtx = createMockContext2D();
    drawCursorOverlay(spotCtx, 'spotlight', 100, 200, 1, false, []);
    expect(spotCtx.createRadialGradient).toHaveBeenCalledTimes(1);
    expect(spotCtx.arc).toHaveBeenCalledTimes(2);

    const hiddenCtx = createMockContext2D();
    drawCursorOverlay(hiddenCtx, 'hidden', 100, 200, 1, false, []);
    expect(hiddenCtx.moveTo).not.toHaveBeenCalled();
    expect(hiddenCtx.arc).not.toHaveBeenCalled();
  });
});

describe('exportCinematicMp4', () => {
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  const originalToBlob = HTMLCanvasElement.prototype.toBlob;

  beforeEach(() => {
    const mockCtx = createMockContext2D();
    HTMLCanvasElement.prototype.getContext = vi.fn(() => mockCtx) as any;
    HTMLCanvasElement.prototype.toBlob = vi.fn((cb: BlobCallback) => {
      cb(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }));
    }) as any;

    (window as any).cuepilot = {
      startMp4ExportSession: vi.fn(async () => ({
        sessionId: 'sess-1',
        outputPath: '/tmp/cuepilot-test.mp4',
      })),
      writeExportFrame: vi.fn(async () => {}),
      finishMp4ExportSession: vi.fn(async () => ({
        ok: true,
        outputPath: '/tmp/cuepilot-test.mp4',
        durationSec: 1.0,
        sizeBytes: 123456,
      })),
    };
  });

  afterEach(() => {
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    HTMLCanvasElement.prototype.toBlob = originalToBlob;
    delete (window as any).cuepilot;
  });

  it('steps at exact 1000/fps increments, applies spring camera & cursor, and streams frames to FFmpeg IPC', async () => {
    const recording: RecordedSession = {
      videoBlob: null,
      audioBlob: null,
      capturedFrames: [],
      durationMs: 500, // 30 frames at 60fps
      events: [
        { timestampMs: 0, type: 'cursor_move', x: 200, y: 200 },
        { timestampMs: 250, type: 'click', x: 640, y: 360, zoomLevel: 1.6 },
        { timestampMs: 250, type: 'zoom_in', x: 640, y: 360, zoomLevel: 1.6 },
      ],
      width: 1920,
      height: 1080,
      startedAtMs: 0,
    };

    const keyframes: ZoomKeyframe[] = [
      {
        id: 'kf-1',
        startMs: 100,
        endMs: 450,
        targetX: 640,
        targetY: 360,
        zoomLevel: 1.6,
      },
    ];

    const phases: string[] = [];
    const result = await exportCinematicMp4({
      recording,
      keyframes,
      options: {
        springPreset: 'smooth',
        cursorStyle: 'macos',
        cursorScale: 1.1,
        showClickRipples: true,
        fps: 60,
      },
      onProgress: (p) => phases.push(p.phase),
    });

    expect(result.ok).toBe(true);
    expect(result.outputPath).toBe('/tmp/cuepilot-test.mp4');
    expect((window as any).cuepilot.startMp4ExportSession).toHaveBeenCalledWith(
      expect.objectContaining({ fps: 60, width: 1920, height: 1080 })
    );
    expect((window as any).cuepilot.writeExportFrame).toHaveBeenCalledTimes(30);
    expect((window as any).cuepilot.finishMp4ExportSession).toHaveBeenCalledWith('sess-1');
    expect(phases).toContain('decoding');
    expect(phases).toContain('compositing');
    expect(phases).toContain('encoding');
    expect(phases[phases.length - 1]).toBe('done');
  });
});
