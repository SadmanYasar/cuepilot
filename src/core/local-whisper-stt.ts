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

export class LocalWhisperEngine {
  private readonly modelId: string;
  private readonly onStatus?: (status: LocalWhisperStatus, detail?: string) => void;
  private readonly onProgress?: (percent: number) => void;
  private readonly pipelineLoader?: LocalWhisperOptions['pipelineLoader'];
  private transcriber: any = null;
  private loadingPromise: Promise<any> | null = null;
  private status: LocalWhisperStatus = 'idle';

  constructor(opts?: LocalWhisperOptions) {
    this.modelId = opts?.modelId || 'onnx-community/whisper-tiny.en';
    this.onStatus = opts?.onStatus;
    this.onProgress = opts?.onProgress;
    this.pipelineLoader = opts?.pipelineLoader;
  }

  getStatus(): LocalWhisperStatus {
    return this.status;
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
            }
            return mod.pipeline(task, model, opts);
          });

        this.transcriber = await loader('automatic-speech-recognition', this.modelId, {
          dtype: 'q8',
          device: 'wasm',
          progress_callback: (ev: any) => {
            if (typeof ev?.progress === 'number') {
              this.onProgress?.(Math.min(100, Math.max(0, Math.round(ev.progress))));
            }
          },
        });
        this.onProgress?.(100);
        this.setStatus('ready', 'Local Whisper ready');
        return this.transcriber;
      } catch (err: any) {
        this.transcriber = null;
        this.setStatus('error', err?.message || String(err));
        return null;
      } finally {
        this.loadingPromise = null;
      }
    })();

    await this.loadingPromise;
    return Boolean(this.transcriber);
  }

  async transcribeWavBase64(wavBase64: string): Promise<string> {
    const samples = wavBase64ToFloat32(wavBase64);
    if (samples.length < 1600) return ''; // < 100ms audio

    const ok = await this.ensureLoaded();
    if (!ok || !this.transcriber) return '';

    try {
      const output = await this.transcriber(samples, {
        sampling_rate: 16000,
        chunk_length_s: 5,
        return_timestamps: false,
      });
      const text = String(output?.text || '')
        .replace(/\[BLANK_AUDIO\]|\(silence\)|\[MUSIC\]/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
      return text;
    } catch {
      return '';
    }
  }
}
