/**
 * Cross-platform 100% local ONNX/WASM Whisper Speech-to-Text engine.
 * Runs in-process via @huggingface/transformers (onnx-community/whisper-tiny.en)
 * so Windows, Linux, and macOS users get free offline teleprompter tracking
 * with zero API keys and zero OS-specific native binary builds.
 */

export type LocalWhisperStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface LocalWhisperOptions {
  modelId?: string;
  onStatus?: (status: LocalWhisperStatus, detail?: string) => void;
  onProgress?: (percent: number) => void;
  /** Optional dependency injection for unit tests. */
  pipelineLoader?: (task: string, model: string, opts?: Record<string, unknown>) => Promise<any>;
}

/**
 * Decodes a 16kHz 16-bit mono RIFF/WAVE base64 string (produced by RollingAudioBuffer)
 * into normalized Float32Array samples [-1, 1] for Whisper.
 */
export function wavBase64ToFloat32(wavBase64: string): Float32Array {
  const cleaned = wavBase64.replace(/^data:audio\/[^;]+;base64,/, '').trim();
  if (!cleaned) return new Float32Array(0);
  const raw =
    typeof atob === 'function'
      ? Uint8Array.from(atob(cleaned), (c) => c.charCodeAt(0))
      : new Uint8Array(Buffer.from(cleaned, 'base64'));
  if (raw.byteLength <= 44) return new Float32Array(0);

  const view = new DataView(raw.buffer, raw.byteOffset + 44, raw.byteLength - 44);
  const sampleCount = Math.floor(view.byteLength / 2);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    out[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return out;
}

/**
 * Textream-style growing utterance window for batch Whisper models:
 * accumulates 16kHz mono Float32 PCM up to 24 seconds (so Whisper always has
 * full-sentence context instead of a chopped 2.5s slice), emits snapshots on a
 * ~1.1s cadence while speech is active, and rolls with a 1s overlap at 24s.
 */
export class GrowingSpeechWindow {
  private readonly sampleRate: number;
  private readonly maxSamples: number;
  private readonly overlapSamples: number;
  private readonly emitIntervalSamples: number;
  private readonly voiceThreshold: number;

  private chunks: Float32Array[] = [];
  private totalSamples = 0;
  private samplesSinceEmit = 0;
  private hasSpeechSinceReset = false;
  private silentSamplesAfterSpeech = 0;

  constructor(opts?: {
    sampleRate?: number;
    maxSeconds?: number;
    overlapSeconds?: number;
    emitIntervalSeconds?: number;
    voiceThreshold?: number;
  }) {
    this.sampleRate = opts?.sampleRate ?? 16000;
    this.maxSamples = Math.round(this.sampleRate * (opts?.maxSeconds ?? 10));
    this.overlapSamples = Math.round(this.sampleRate * (opts?.overlapSeconds ?? 1));
    this.emitIntervalSamples = Math.round(this.sampleRate * (opts?.emitIntervalSeconds ?? 0.65));
    this.voiceThreshold = opts?.voiceThreshold ?? 0.005;
  }

  reset(): void {
    this.chunks = [];
    this.totalSamples = 0;
    this.samplesSinceEmit = 0;
    this.hasSpeechSinceReset = false;
    this.silentSamplesAfterSpeech = 0;
  }

  push(samples16k: Float32Array, rms: number): Float32Array | null {
    if (samples16k.length === 0) return null;

    if (rms >= this.voiceThreshold) {
      this.hasSpeechSinceReset = true;
      this.silentSamplesAfterSpeech = 0;
    } else if (this.hasSpeechSinceReset) {
      this.silentSamplesAfterSpeech += samples16k.length;
    } else {
      // Drop leading silence before the user starts speaking so Whisper doesn't hallucinate on room tone
      return null;
    }

    // Copy slice so caller's buffer can be reused safely
    const copy = new Float32Array(samples16k.length);
    copy.set(samples16k);
    this.chunks.push(copy);
    this.totalSamples += copy.length;
    this.samplesSinceEmit += copy.length;

    // Roll window at maxSeconds keeping a 1s overlap (like Textream's LocalSpeechEngine)
    if (this.totalSamples > this.maxSamples) {
      const merged = this.mergeAll();
      const tail = merged.subarray(Math.max(0, merged.length - this.overlapSamples));
      const kept = new Float32Array(tail.length);
      kept.set(tail);
      this.chunks = [kept];
      this.totalSamples = kept.length;
    }

    // Stop re-transcribing after 2.5s of continuous silence
    const maxTrailingSilence = this.sampleRate * 2.5;
    if (this.silentSamplesAfterSpeech > maxTrailingSilence) {
      return null;
    }

    if (this.samplesSinceEmit >= this.emitIntervalSamples && this.totalSamples >= this.sampleRate * 0.4) {
      this.samplesSinceEmit = 0;
      return this.mergeAll();
    }
    return null;
  }

  private mergeAll(): Float32Array {
    const out = new Float32Array(this.totalSamples);
    let offset = 0;
    for (const c of this.chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  }
}

export class LocalWhisperEngine {
  private readonly modelId: string;
  private readonly onStatus?: (status: LocalWhisperStatus, detail?: string) => void;
  private readonly onProgress?: (percent: number) => void;
  private readonly pipelineLoader?: LocalWhisperOptions['pipelineLoader'];
  private transcriber: any = null;
  private loadingPromise: Promise<any> | null = null;
  private status: LocalWhisperStatus = 'idle';
  private lastError: string | null = null;

  constructor(opts?: LocalWhisperOptions) {
    this.modelId = opts?.modelId || 'onnx-community/whisper-tiny.en';
    this.onStatus = opts?.onStatus;
    this.onProgress = opts?.onProgress;
    this.pipelineLoader = opts?.pipelineLoader;
  }

  getStatus(): LocalWhisperStatus {
    return this.status;
  }

  getLastError(): string | null {
    return this.lastError;
  }

  private setStatus(next: LocalWhisperStatus, detail?: string): void {
    this.status = next;
    this.onStatus?.(next, detail);
  }

  async ensureLoaded(): Promise<boolean> {
    if (this.transcriber) return true;
    if (this.loadingPromise) {
      await this.loadingPromise;
      return Boolean(this.transcriber);
    }

    this.lastError = null;
    this.setStatus('loading', `Downloading local Whisper model (${this.modelId})…`);
    this.loadingPromise = (async () => {
      try {
        const loader =
          this.pipelineLoader ??
          (async (task: string, model: string, opts?: Record<string, unknown>) => {
            const mod: any = await import('@huggingface/transformers');
            if (mod?.env) {
              mod.env.allowLocalModels = false;
              mod.env.useBrowserCache = true;
              // Electron renderer without COOP/COEP lacks SharedArrayBuffer; force single-threaded WASM
              if (mod.env.backends?.onnx?.wasm) {
                mod.env.backends.onnx.wasm.numThreads = 1;
                mod.env.backends.onnx.wasm.proxy = false;
              }
            }
            return mod.pipeline(task, model, opts);
          });

        const fileProgress = new Map<string, number>();
        // Keep encoder_model in full fp32 so Whisper's mel-spectrogram audio features stay accurate
        // (int8/q8 encoder quantization causes severe word hallucinations on live mic audio).
        this.transcriber = await loader('automatic-speech-recognition', this.modelId, {
          dtype: {
            encoder_model: 'fp32',
            decoder_model_merged: 'q8',
          },
          device: 'wasm',
          progress_callback: (ev: any) => {
            if (typeof ev?.progress === 'number') {
              const key = String(ev?.file || 'model');
              fileProgress.set(key, Math.min(100, Math.max(0, ev.progress)));
              let sum = 0;
              for (const v of fileProgress.values()) sum += v;
              const avg = Math.round(sum / Math.max(1, fileProgress.size));
              this.onProgress?.(avg);
            }
          },
        });
        this.onProgress?.(100);
        this.setStatus('ready', 'Local Whisper ready');
        return this.transcriber;
      } catch (err: any) {
        this.transcriber = null;
        const msg = err?.message || String(err);
        this.lastError = msg;
        console.warn('[LocalWhisperEngine] Failed to load Whisper:', msg);
        this.setStatus('error', msg);
        return null;
      } finally {
        this.loadingPromise = null;
      }
    })();

    await this.loadingPromise;
    return Boolean(this.transcriber);
  }

  async transcribeFloat32(samples: Float32Array): Promise<string> {
    if (samples.length < 3200) return ''; // < 200ms audio

    const ok = await this.ensureLoaded();
    if (!ok || !this.transcriber) return '';

    try {
      // Omit chunk_length_s so Whisper uses its native single-pass 30s encoder window without boundary chops
      const output = await this.transcriber(samples, {
        sampling_rate: 16000,
        return_timestamps: false,
      });
      const text = String(output?.text || '')
        .replace(/\[BLANK_AUDIO\]|\(silence\)|\[MUSIC\]|\(music\)|\[INAUDIBLE\]|\(applause\)/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
      return text;
    } catch (err) {
      console.warn('[LocalWhisperEngine] Transcribe error:', err);
      return '';
    }
  }

  async transcribeWavBase64(wavBase64: string): Promise<string> {
    const samples = wavBase64ToFloat32(wavBase64);
    if (samples.length < 1600) return ''; // < 100ms audio

    const ok = await this.ensureLoaded();
    if (!ok || !this.transcriber) return '';

    try {
      const output = await this.transcriber(samples, {
        sampling_rate: 16000,
        return_timestamps: false,
      });
      const text = String(output?.text || '')
        .replace(/\[BLANK_AUDIO\]|\(silence\)|\[MUSIC\]|\(music\)|\[INAUDIBLE\]|\(applause\)/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
      return text;
    } catch (err) {
      console.warn('[LocalWhisperEngine] Transcribe error:', err);
      return '';
    }
  }
}
