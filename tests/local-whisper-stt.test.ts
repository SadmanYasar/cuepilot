import { describe, expect, it, vi } from 'vitest';
import { RollingAudioBuffer } from '../src/core/decisions-client';
import { LocalWhisperEngine, wavBase64ToFloat32 } from '../src/core/local-whisper-stt';

describe('local-whisper-stt (cross-platform offline speech)', () => {
  it('decodes 16kHz RIFF/WAVE base64 back into Float32Array samples', () => {
    const buf = new RollingAudioBuffer(16000, 1600, 800); // 100ms window
    const sine = new Float32Array(1600);
    for (let i = 0; i < sine.length; i++) {
      sine[i] = Math.sin((2 * Math.PI * 440 * i) / 16000) * 0.5;
    }
    buf.pushSamples(sine);
    const wavB64 = buf.toWavBase64();

    const decoded = wavBase64ToFloat32(wavB64);
    expect(decoded.length).toBe(1600);
    expect(Math.abs(decoded[10] - sine[10])).toBeLessThan(0.01);
  });

  it('loads pipeline lazily, strips blank audio tokens, and returns clean transcript', async () => {
    const mockPipe = vi.fn(async () => ({ text: '  Welcome to PulseMetrics [BLANK_AUDIO]  ' }));
    const loader = vi.fn(async () => mockPipe);
    const statuses: string[] = [];

    const engine = new LocalWhisperEngine({
      pipelineLoader: loader,
      onStatus: (s) => statuses.push(s),
    });

    const buf = new RollingAudioBuffer(16000, 3200, 1600);
    buf.pushSamples(new Float32Array(3200).fill(0.15));
    const text = await engine.transcribeWavBase64(buf.toWavBase64());

    expect(loader).toHaveBeenCalledOnce();
    expect(mockPipe).toHaveBeenCalledOnce();
    expect(text).toBe('Welcome to PulseMetrics');
    expect(statuses).toEqual(['loading', 'ready']);
  });

  it('handles loader errors gracefully without throwing', async () => {
    const engine = new LocalWhisperEngine({
      pipelineLoader: async () => {
        throw new Error('WASM init failed');
      },
    });
    const buf = new RollingAudioBuffer(16000, 3200, 1600);
    buf.pushSamples(new Float32Array(3200).fill(0.15));
    const text = await engine.transcribeWavBase64(buf.toWavBase64());
    expect(text).toBe('');
    expect(engine.getStatus()).toBe('error');
  });
});
