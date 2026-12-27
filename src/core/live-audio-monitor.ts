import { AUDIO_SAMPLE_RATE, RollingAudioBuffer } from './decisions-client';

/**
 * Downsamples arbitrary mono Float32 PCM audio (e.g. 48kHz / 44.1kHz) to 16kHz
 * using box averaging so anti-aliasing stays clean with minimal CPU overhead.
 */
export function downsampleTo16k(input: Float32Array, inputSampleRate: number): Float32Array {
  if (input.length === 0) return new Float32Array(0);
  if (!Number.isFinite(inputSampleRate) || inputSampleRate <= 0 || inputSampleRate === AUDIO_SAMPLE_RATE) {
    return input;
  }

  const ratio = inputSampleRate / AUDIO_SAMPLE_RATE;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(outLength);

  if (ratio > 1) {
    for (let i = 0; i < outLength; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(input.length, Math.floor((i + 1) * ratio));
      let sum = 0;
      let count = 0;
      for (let j = start; j < end; j++) {
        sum += input[j];
        count += 1;
      }
      out[i] = count > 0 ? sum / count : 0;
    }
    return out;
  }

  // Rare upsample fallback (<16kHz input) using linear interpolation
  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio;
    const lo = Math.floor(pos);
    const hi = Math.min(input.length - 1, lo + 1);
    const frac = pos - lo;
    out[i] = input[lo] * (1 - frac) + input[hi] * frac;
  }
  return out;
}

/**
 * Computes instantaneous RMS (0..1) of a single PCM frame for responsive mic metering.
 */
export function computeFrameRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    sumSq += s * s;
  }
  return Math.min(1, Math.max(0, Math.sqrt(sumSq / samples.length)));
}

export interface LiveAudioMonitorCallbacks {
  onRms: (rms: number) => void;
  onChunk: (wavBase64: string, rms: number) => void;
  /** Optional raw 16kHz mono Float32 PCM stream for full-context local Whisper windows. */
  onPcm16k?: (samples16k: Float32Array, rms: number) => void;
  onError?: (err: Error) => void;
}

export interface LiveAudioMonitorOptions {
  /** Minimum instantaneous RMS to consider active speech (default 0.015). */
  voiceThreshold?: number;
  /** Trailing ms after speech drops below threshold to still emit chunks (default 1200ms). */
  trailingGraceMs?: number;
  /** Optional pre-opened MediaStream (if provided, caller retains track ownership). */
  stream?: MediaStream;
  /** Optional audio input deviceId (from navigator.mediaDevices.enumerateDevices). */
  deviceId?: string;
}

/**
 * Streams microphone audio into a 16kHz mono RollingAudioBuffer (2.5s window, 400ms slide),
 * reporting live instantaneous RMS for Teleprompter metering and emitting WAV base64 chunks
 * whenever speech is detected.
 */
export class LiveAudioMonitor {
  private readonly callbacks: LiveAudioMonitorCallbacks;
  private readonly voiceThreshold: number;
  private readonly trailingGraceMs: number;
  private readonly deviceId?: string;
  private readonly buffer = new RollingAudioBuffer();

  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private muteGain: GainNode | null = null;
  private stream: MediaStream | null = null;
  private ownsStream = false;
  private running = false;
  private lastVoiceMs = 0;

  constructor(callbacks: LiveAudioMonitorCallbacks, opts?: LiveAudioMonitorOptions) {
    this.callbacks = callbacks;
    this.voiceThreshold = opts?.voiceThreshold ?? 0.005;
    this.trailingGraceMs = opts?.trailingGraceMs ?? 1500;
    this.deviceId = opts?.deviceId;
    if (opts?.stream) {
      this.stream = opts.stream;
      this.ownsStream = false;
    }
  }

  isRunning(): boolean {
    return this.running;
  }

  /**
   * Feeds a raw PCM frame directly (useful for unit tests and custom AudioWorklet pipelines).
   */
  ingestFrame(samples: Float32Array, sampleRate: number, nowMs = Date.now()): void {
    if (samples.length === 0) return;
    const frameRms = computeFrameRms(samples);
    const downsampled = downsampleTo16k(samples, sampleRate);
    this.buffer.pushSamples(downsampled);

    if (frameRms >= this.voiceThreshold) {
      this.lastVoiceMs = nowMs;
    }

    this.callbacks.onRms(frameRms);
    this.callbacks.onPcm16k?.(downsampled, frameRms);

    if (this.buffer.consumeStep()) {
      const inSpeech = this.lastVoiceMs > 0 && nowMs - this.lastVoiceMs <= this.trailingGraceMs;
      if (inSpeech) {
        this.callbacks.onChunk(this.buffer.toWavBase64(), frameRms);
      }
    }
  }

  async start(): Promise<{ ok: boolean; error?: string }> {
    if (this.running) return { ok: true };
    this.running = true;
    this.buffer.clear();
    this.lastVoiceMs = 0;

    try {
      if (!this.stream) {
        if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
          throw new Error('Microphone API unavailable');
        }
        const baseAudio: MediaTrackConstraints = {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        };
        try {
          this.stream = await navigator.mediaDevices.getUserMedia({
            audio: this.deviceId ? { ...baseAudio, deviceId: { exact: this.deviceId } } : baseAudio,
            video: false,
          });
        } catch (err) {
          const name = err instanceof Error ? err.name : '';
          if (this.deviceId && (name === 'OverconstrainedError' || name === 'NotFoundError')) {
            // Selected microphone was disconnected; fall back to system default.
            this.stream = await navigator.mediaDevices.getUserMedia({ audio: baseAudio, video: false });
          } else {
            throw err;
          }
        }
        this.ownsStream = true;
      }

      if (!this.running) {
        this.stop();
        return { ok: false, error: 'Stopped before microphone initialized' };
      }

      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtxCtor) {
        throw new Error('AudioContext unavailable');
      }

      const ctx = new AudioCtxCtor();
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
      this.audioCtx = ctx;

      const source = ctx.createMediaStreamSource(this.stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      const muteGain = ctx.createGain();
      muteGain.gain.value = 0;

      processor.onaudioprocess = (event: AudioProcessingEvent) => {
        if (!this.running) return;
        const input = event.inputBuffer.getChannelData(0);
        this.ingestFrame(input, ctx.sampleRate, Date.now());
      };

      // Route through a muted gain node so audio processes without speaker feedback
      source.connect(processor);
      processor.connect(muteGain);
      muteGain.connect(ctx.destination);

      this.sourceNode = source;
      this.processorNode = processor;
      this.muteGain = muteGain;

      return { ok: true };
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      this.stop();
      this.callbacks.onError?.(error);
      return { ok: false, error: error.message };
    }
  }

  stop(): void {
    this.running = false;
    this.lastVoiceMs = 0;

    if (this.processorNode) {
      this.processorNode.onaudioprocess = null;
      try {
        this.processorNode.disconnect();
      } catch {
        // ignore
      }
      this.processorNode = null;
    }

    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // ignore
      }
      this.sourceNode = null;
    }

    if (this.muteGain) {
      try {
        this.muteGain.disconnect();
      } catch {
        // ignore
      }
      this.muteGain = null;
    }

    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }

    if (this.stream && this.ownsStream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
    }
    this.stream = null;
    this.ownsStream = false;
    this.buffer.clear();
    this.callbacks.onRms(0);
  }
}
