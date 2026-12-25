import { describe, expect, it, vi } from 'vitest';
import {
  PLATFORM_CAPABILITIES,
  WebCdpDriver,
  getOutputDimensionsForPreset,
  getRecommendedDeviceFrame,
} from '../src/core/target-driver';
import {
  MockTimingTTSProvider,
  buildWordsFromCharAlignment,
  stripCuesWithSpokenOffsets,
} from '../src/core/tts-provider';
import {
  alignAudioProportionally,
  buildSegmentedReplayPlan,
} from '../src/core/audio-aligner';
import { buildRemotionProjectBundle } from '../src/core/remotion-exporter';
import type { CompiledAction, ScriptCue } from '../src/types/schema';

const sampleScript =
  'Welcome to Acme Cloud. [click Analytics tab, zoom 1.6x] Here is our growth chart. [click Billing tab, zoom 1.6x] Check your plan.';

const sampleCues: ScriptCue[] = [
  {
    id: 'cue-1',
    anchorText: 'Welcome to Acme Cloud.',
    rawInstruction: 'click Analytics tab, zoom 1.6x',
    actionType: 'click',
    zoomLevel: 1.6,
  },
  {
    id: 'cue-2',
    anchorText: 'Here is our growth chart.',
    rawInstruction: 'click Billing tab, zoom 1.6x',
    actionType: 'click',
    zoomLevel: 1.6,
  },
];

const sampleActions: CompiledAction[] = [
  {
    cueId: 'cue-1',
    actionType: 'click',
    selector: '#analytics',
    fallbackCoords: { x: 200, y: 40 },
    boundingBox: { x: 160, y: 20, width: 80, height: 40 },
    zoomLevel: 1.6,
    verified: true,
  },
  {
    cueId: 'cue-2',
    actionType: 'click',
    selector: '#billing',
    fallbackCoords: { x: 320, y: 40 },
    boundingBox: { x: 280, y: 20, width: 80, height: 40 },
    zoomLevel: 1.6,
    verified: true,
  },
];

describe('TargetDriver', () => {
  it('defines capabilities and aspect/frame recommendations for web, macos, android, ios', () => {
    expect(PLATFORM_CAPABILITIES.web.supportsDomTree).toBe(true);
    expect(PLATFORM_CAPABILITIES.android.supportsSwipe).toBe(true);
    expect(PLATFORM_CAPABILITIES.ios.defaultCursorStyle).toBe('dot');
    expect(getOutputDimensionsForPreset('9:16')).toEqual({ width: 1080, height: 1920 });
    expect(getOutputDimensionsForPreset('1:1')).toEqual({ width: 1080, height: 1080 });
    expect(getRecommendedDeviceFrame('android')).toBe('phone');
    expect(getRecommendedDeviceFrame('macos')).toBe('macos');
  });

  it('wraps Web CDP operations cleanly via WebCdpDriver', async () => {
    const captureFrameJpeg = vi.fn().mockResolvedValue('base64jpeg');
    const getElementsInRadius = vi.fn().mockResolvedValue([]);
    const executeAction = vi.fn().mockResolvedValue([]);
    const resetState = vi.fn().mockResolvedValue(true);

    const driver = new WebCdpDriver({
      captureFrameJpeg,
      getElementsInRadius,
      executeAction,
      resetState,
    });

    expect(await driver.captureFrameJpeg(70, 640, 360)).toBe('base64jpeg');
    await driver.getInteractiveElements();
    expect(getElementsInRadius).toHaveBeenCalledWith(960, 540, 1200);
    expect(await driver.resetState()).toBe(true);
  });
});

describe('TTSProvider', () => {
  it('strips inline cues while preserving spoken offsets', () => {
    const { spokenText, cueCharOffsets } = stripCuesWithSpokenOffsets(sampleScript, sampleCues);
    expect(spokenText).not.toContain('[');
    expect(cueCharOffsets).toHaveLength(2);
    expect(cueCharOffsets[1].charOffset).toBeGreaterThan(cueCharOffsets[0].charOffset);
  });

  it('converts ElevenLabs character alignment arrays into WordTimestamp[]', () => {
    const words = buildWordsFromCharAlignment({
      characters: ['H', 'i', ' ', 'a', 'l', 'l'],
      character_start_times_seconds: [0, 0.1, 0.2, 0.3, 0.4, 0.5],
      character_end_times_seconds: [0.1, 0.2, 0.3, 0.4, 0.5, 0.65],
    });
    expect(words).toEqual([
      { word: 'Hi', startMs: 0, endMs: 200 },
      { word: 'all', startMs: 300, endMs: 650 },
    ]);
  });

  it('MockTimingTTSProvider generates monotonic word and cue timestamps offline', async () => {
    const provider = new MockTimingTTSProvider(2.5);
    const result = await provider.synthesizeWithTimestamps(sampleScript, sampleCues);
    expect(result.provider).toBe('mock');
    expect(result.words.length).toBeGreaterThan(5);
    expect(result.cueTimestamps).toHaveLength(2);
    expect(result.cueTimestamps[1].timestampMs).toBeGreaterThan(result.cueTimestamps[0].timestampMs);
  });
});

describe('audio-aligner', () => {
  it('aligns cues proportionally and builds zero-drift segmented replay steps', () => {
    const aligned = alignAudioProportionally(sampleScript, sampleCues, 10000);
    expect(aligned).toHaveLength(2);
    const plan = buildSegmentedReplayPlan(aligned, sampleActions, 10000);
    expect(plan).toHaveLength(2);
    expect(plan[0].targetEndMs).toBe(plan[1].targetStartMs);
    expect(plan[1].targetEndMs).toBe(10000);
  });
});

describe('remotion-exporter', () => {
  it('generates a complete runnable Remotion project bundle with webcam PiP and captions', () => {
    const { props, files } = buildRemotionProjectBundle({
      durationMs: 8000,
      events: [{ timestampMs: 1200, type: 'click', x: 300, y: 200, zoomLevel: 1.6 }],
      zoomKeyframes: [{ id: 'z1', startMs: 1000, endMs: 3200, targetX: 300, targetY: 200, zoomLevel: 1.6 }],
      words: [{ word: 'Welcome', startMs: 0, endMs: 400 }],
      media: { appVideo: 'app.mp4', voiceover: 'vo.mp3', webcam: 'webcam.webm' },
      options: {
        fps: 60,
        aspectPreset: '9:16',
        springPreset: 'smooth',
        cursorStyle: 'dot',
        showClickRipples: true,
        showCaptions: true,
        deviceFrame: 'phone',
        webcamPip: { enabled: true, shape: 'circle', corner: 'bottom-right', sizeRatio: 0.2 },
      },
    });

    expect(props.width).toBe(1080);
    expect(props.height).toBe(1920);
    expect(props.durationInFrames).toBe(480);

    const paths = files.map((f) => f.path);
    expect(paths).toContain('package.json');
    expect(paths).toContain('props.json');
    expect(paths).toContain('src/Root.tsx');
    expect(paths).toContain('src/CuePilotComposition.tsx');
  });
});
