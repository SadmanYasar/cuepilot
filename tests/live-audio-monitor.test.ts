import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import {
  LiveAudioMonitor,
  computeFrameRms,
  downsampleTo16k,
} from '../src/core/live-audio-monitor';
import { useStudioStore } from '../src/store/studio-store';

function makeTone(length: number, amplitude: number): Float32Array {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    out[i] = Math.sin((i / length) * Math.PI * 16) * amplitude;
  }
  return out;
}

describe('downsampleTo16k', () => {
  it('downsamples 48kHz audio to 16kHz cleanly (3:1 ratio)', () => {
    const input = makeTone(4800, 0.5);
    const out = downsampleTo16k(input, 48000);
    expect(out.length).toBe(1600);
  });

  it('downsamples 44.1kHz audio to 16kHz cleanly', () => {
    const input = makeTone(4410, 0.5);
    const out = downsampleTo16k(input, 44100);
    expect(out.length).toBe(1600);
  });

  it('passes 16kHz audio straight through and handles empty input', () => {
    const input = makeTone(1600, 0.4);
    expect(downsampleTo16k(input, 16000)).toBe(input);
    expect(downsampleTo16k(new Float32Array(0), 48000).length).toBe(0);
  });

  it('upsamples rare low-rate input (<16kHz) smoothly', () => {
    const input = new Float32Array([0, 0.5, 1.0, 0.5]);
    const out = downsampleTo16k(input, 8000);
    expect(out.length).toBe(8);
    expect(out[1]).toBeCloseTo(0.25, 4);
  });
});

describe('computeFrameRms', () => {
  it('returns 0 for silence and positive clamped RMS for speech/tone', () => {
    expect(computeFrameRms(new Float32Array(0))).toBe(0);
    expect(computeFrameRms(new Float32Array(256))).toBe(0);
    const rms = computeFrameRms(makeTone(1024, 0.5));
    expect(rms).toBeGreaterThan(0.3);
    expect(rms).toBeLessThanOrEqual(1);
    expect(computeFrameRms(new Float32Array([5, 5, 5]))).toBe(1);
  });
});

describe('LiveAudioMonitor', () => {
  it('ignores pure silence and emits valid WAV base64 chunks during speech + trailing grace', () => {
    const onRms = vi.fn();
    const onChunk = vi.fn();
    const monitor = new LiveAudioMonitor(
      { onRms, onChunk },
      { voiceThreshold: 0.02, trailingGraceMs: 1200 },
    );

    const silence48k = new Float32Array(4096);
    const speech48k = makeTone(4096, 0.25);

    // 10 frames of silence (~0.85s at 48kHz) -> RMS called, NO chunks emitted
    for (let i = 0; i < 10; i++) {
      monitor.ingestFrame(silence48k, 48000, i * 85);
    }
    expect(onRms).toHaveBeenCalledTimes(10);
    expect(onChunk).not.toHaveBeenCalled();

    // 6 frames of speech (~0.51s) -> emits at least 1 valid RIFF/WAVE base64 chunk
    for (let i = 0; i < 6; i++) {
      monitor.ingestFrame(speech48k, 48000, 1000 + i * 85);
    }
    expect(onChunk.mock.calls.length).toBeGreaterThanOrEqual(1);
    const wavBase64 = onChunk.mock.calls[0][0] as string;
    const raw = atob(wavBase64);
    expect(raw.slice(0, 4)).toBe('RIFF');
    expect(raw.slice(8, 12)).toBe('WAVE');

    // Trailing grace window: 6 frames of silence 300ms after speech STILL emits
    const beforeGrace = onChunk.mock.calls.length;
    for (let i = 0; i < 6; i++) {
      monitor.ingestFrame(silence48k, 48000, 1600 + i * 85);
    }
    expect(onChunk.mock.calls.length).toBeGreaterThan(beforeGrace);

    // Well past trailing grace (>1200ms after speech ended) -> stops emitting
    const afterGrace = onChunk.mock.calls.length;
    for (let i = 0; i < 8; i++) {
      monitor.ingestFrame(silence48k, 48000, 4000 + i * 85);
    }
    expect(onChunk.mock.calls.length).toBe(afterGrace);
  });

  it('handles denied/unavailable microphone gracefully and resets RMS on stop', async () => {
    const origMediaDevices = navigator.mediaDevices;
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockRejectedValue(new Error('Permission denied')),
      },
    });

    const onRms = vi.fn();
    const onError = vi.fn();
    const monitor = new LiveAudioMonitor({ onRms, onChunk: vi.fn(), onError });
    const res = await monitor.start();

    expect(res.ok).toBe(false);
    expect(res.error).toContain('Permission denied');
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onRms).toHaveBeenLastCalledWith(0);
    expect(monitor.isRunning()).toBe(false);

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: origMediaDevices,
    });
  });

  it('connects AudioContext nodes when stream provided and tears down cleanly on stop', async () => {
    const trackStop = vi.fn();
    const fakeStream = {
      getTracks: () => [{ stop: trackStop }],
    } as unknown as MediaStream;

    const disconnect = vi.fn();
    const connect = vi.fn();
    const close = vi.fn().mockResolvedValue(undefined);
    const fakeProcessor = { connect, disconnect, onaudioprocess: null as any };
    const fakeSource = { connect, disconnect };
    const fakeGain = { connect, disconnect, gain: { value: 1 } };

    const origAudioCtx = (window as any).AudioContext;
    (window as any).AudioContext = class {
      sampleRate = 48000;
      state = 'running';
      destination = {};
      createMediaStreamSource = () => fakeSource;
      createScriptProcessor = () => fakeProcessor;
      createGain = () => fakeGain;
      close = close;
      resume = vi.fn().mockResolvedValue(undefined);
    };

    const onRms = vi.fn();
    const monitor = new LiveAudioMonitor({ onRms, onChunk: vi.fn() }, { stream: fakeStream });
    const res = await monitor.start();
    expect(res.ok).toBe(true);
    expect(monitor.isRunning()).toBe(true);
    expect(fakeGain.gain.value).toBe(0); // Muted to avoid feedback

    monitor.stop();
    expect(monitor.isRunning()).toBe(false);
    expect(disconnect).toHaveBeenCalledTimes(3);
    expect(close).toHaveBeenCalledTimes(1);
    // Caller-owned stream tracks should NOT be stopped by monitor
    expect(trackStop).not.toHaveBeenCalled();
    expect(onRms).toHaveBeenLastCalledWith(0);

    (window as any).AudioContext = origAudioCtx;
  });
});

describe('studio-store evaluateLiveAudio integration', () => {
  beforeEach(() => {
    useStudioStore.setState({
      mode: 'scripted',
      conductorBusy: false,
      completedCueIds: [],
      timelineEvents: [],
      zoomKeyframes: [],
      cues: [
        {
          id: 'cue-live-1',
          anchorText: 'Let us inspect Analytics.',
          rawInstruction: 'click Analytics tab, zoom 1.6x',
          actionType: 'click',
          zoomLevel: 1.6,
        },
      ],
      compiledActions: [
        {
          cueId: 'cue-live-1',
          actionType: 'click',
          selector: '[data-testid="tab-analytics"]',
          fallbackCoords: { x: 260, y: 30 },
          boundingBox: { x: 220, y: 15, width: 80, height: 30 },
          zoomLevel: 1.6,
          verified: true,
        },
      ],
      activeCueId: 'cue-live-1',
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends wavBase64 to evaluateAudioChunk, executes action, and advances beat', async () => {
    const evaluateAudioChunk = vi.fn().mockResolvedValue({
      timestampMs: Date.now(),
      mode: 'scripted',
      selectedOption: 'cue-live-1',
      confidence: 0.96,
      probabilities: { 'cue-live-1': 0.96, stay_idle: 0.04 },
      isNegated: false,
      noulNegated: 0.03,
      uiReady: true,
      noulUiReady: 0.98,
      fired: true,
      reason: 'Live voice matched cue-live-1',
      latencyMs: 120,
    });
    const executeAction = vi.fn().mockResolvedValue({
      ok: true,
      events: [
        { timestampMs: 100, type: 'zoom_in', x: 260, y: 30, zoomLevel: 1.6, cueId: 'cue-live-1' },
        { timestampMs: 420, type: 'click', x: 260, y: 30, zoomLevel: 1.6, cueId: 'cue-live-1' },
      ],
    });

    Object.defineProperty(window, 'cuepilot', {
      configurable: true,
      writable: true,
      value: { evaluateAudioChunk, executeAction },
    });

    const result = await useStudioStore.getState().evaluateLiveAudio('UklGRg==');
    expect(result?.fired).toBe(true);
    expect(evaluateAudioChunk).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'scripted',
        wavBase64: 'UklGRg==',
      }),
    );
    expect(executeAction).toHaveBeenCalledTimes(1);
    expect(useStudioStore.getState().completedCueIds).toContain('cue-live-1');
    expect(useStudioStore.getState().timelineEvents.length).toBeGreaterThanOrEqual(2);
  });

  it('skips overlapping calls while conductorBusy is true', async () => {
    const evaluateAudioChunk = vi.fn();
    Object.defineProperty(window, 'cuepilot', {
      configurable: true,
      writable: true,
      value: { evaluateAudioChunk },
    });

    useStudioStore.setState({ conductorBusy: true });
    const res = await useStudioStore.getState().evaluateLiveAudio('UklGRg==');
    expect(res).toBeNull();
    expect(evaluateAudioChunk).not.toHaveBeenCalled();
  });
});
