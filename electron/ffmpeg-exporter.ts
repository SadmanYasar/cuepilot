import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { app } from 'electron';
import ffmpeg from 'fluent-ffmpeg';
import ffmpegStatic from 'ffmpeg-static';

function resolveFfmpegPath(): string {
  const staticPath =
    typeof ffmpegStatic === 'string'
      ? ffmpegStatic.replace('app.asar', 'app.asar.unpacked')
      : '';
  if (staticPath && fs.existsSync(staticPath)) {
    return staticPath;
  }
  return 'ffmpeg';
}

const FFMPEG_BIN = resolveFfmpegPath();
ffmpeg.setFfmpegPath(FFMPEG_BIN);

function getDefaultOutputDir(): string {
  const candidates: string[] = [];
  try {
    candidates.push(app.getPath('videos'));
  } catch {
    // ignore
  }
  try {
    candidates.push(app.getPath('downloads'));
  } catch {
    // ignore
  }
  candidates.push(os.tmpdir());

  for (const dir of candidates) {
    if (dir && fs.existsSync(dir)) return dir;
  }
  return os.tmpdir();
}

export interface ExportSessionOptions {
  fps: number;
  width: number;
  height: number;
  audioWebmBase64?: string;
  outputPath?: string;
}

interface ActiveSession {
  id: string;
  proc: ChildProcessWithoutNullStreams;
  outputPath: string;
  audioTempPath?: string;
  fps: number;
  frameCount: number;
  stderrBuf: string;
  exited: boolean;
  exitCode: number | null;
  exitPromise: Promise<number>;
}

export class FFmpegExporter {
  private sessions = new Map<string, ActiveSession>();

  public async startSession(
    opts: ExportSessionOptions
  ): Promise<{ sessionId: string; outputPath: string }> {
    const sessionId = `exp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const outDir = getDefaultOutputDir();
    const outputPath =
      opts.outputPath && opts.outputPath.trim()
        ? opts.outputPath.trim()
        : path.join(outDir, `cuepilot-export-${Date.now()}.mp4`);

    fs.mkdirSync(path.dirname(outputPath), { recursive: true });

    let audioTempPath: string | undefined;
    if (opts.audioWebmBase64) {
      const mimeMatch = opts.audioWebmBase64.match(/^data:audio\/([^;]+);base64,/i);
      const ext =
        mimeMatch?.[1]?.includes('mpeg') || mimeMatch?.[1]?.includes('mp3')
          ? 'mp3'
          : mimeMatch?.[1]?.includes('wav')
            ? 'wav'
            : 'webm';
      const cleaned = opts.audioWebmBase64.replace(/^data:audio\/[^;]+;base64,/, '').trim();
      const audioBuf = cleaned ? Buffer.from(cleaned, 'base64') : Buffer.alloc(0);
      if (audioBuf.byteLength > 128) {
        audioTempPath = path.join(os.tmpdir(), `cuepilot-audio-${sessionId}.${ext}`);
        fs.writeFileSync(audioTempPath, audioBuf);
      }
    }

    const fps = opts.fps === 30 ? 30 : 60;
    const width = Math.max(2, Math.floor(opts.width / 2) * 2);
    const height = Math.max(2, Math.floor(opts.height / 2) * 2);

    const args: string[] = [
      '-y',
      '-f',
      'image2pipe',
      '-vcodec',
      'mjpeg',
      '-framerate',
      String(fps),
      '-i',
      'pipe:0',
    ];

    const hasAudio = Boolean(audioTempPath && fs.existsSync(audioTempPath));
    if (hasAudio && audioTempPath) {
      args.push('-i', audioTempPath);
    }

    args.push(
      '-map',
      '0:v:0',
      ...(hasAudio ? ['-map', '1:a:0?'] : []),
      '-vf',
      `scale=${width}:${height}:flags=lanczos`,
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-preset',
      'veryfast',
      '-crf',
      '18',
      '-r',
      String(fps)
    );

    if (hasAudio) {
      args.push('-c:a', 'aac', '-b:a', '192k', '-shortest');
    }

    args.push('-movflags', '+faststart', outputPath);

    const proc = spawn(FFMPEG_BIN, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const session: ActiveSession = {
      id: sessionId,
      proc,
      outputPath,
      audioTempPath,
      fps,
      frameCount: 0,
      stderrBuf: '',
      exited: false,
      exitCode: null,
      exitPromise: new Promise<number>((resolve, reject) => {
        proc.on('error', (err) => {
          session.exited = true;
          reject(err);
        });
        proc.on('close', (code) => {
          session.exited = true;
          session.exitCode = code ?? 0;
          resolve(code ?? 0);
        });
      }),
    };

    // Prevent unhandled 'error' events on broken stdin pipe from masking FFmpeg stderr.
    proc.stdin.on('error', () => {
      // Handled explicitly in writeFrame / finishSession using stderrBuf
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      session.stderrBuf += chunk.toString();
      if (session.stderrBuf.length > 8000) {
        session.stderrBuf = session.stderrBuf.slice(-8000);
      }
    });

    this.sessions.set(sessionId, session);
    return { sessionId, outputPath };
  }

  public async writeFrame(sessionId: string, jpegOrRawBuffer: Uint8Array): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new Error(`Export session not found: ${sessionId}`);
    }
    if (session.exited || session.proc.stdin.destroyed) {
      const detail = session.stderrBuf.trim().slice(-600);
      throw new Error(
        detail
          ? `FFmpeg exited early (code ${session.exitCode ?? 'unknown'}): ${detail}`
          : `FFmpeg exited early (code ${session.exitCode ?? 'unknown'}) before frame ${session.frameCount + 1}`
      );
    }

    const buf = Buffer.isBuffer(jpegOrRawBuffer)
      ? jpegOrRawBuffer
      : Buffer.from(
          jpegOrRawBuffer.buffer,
          jpegOrRawBuffer.byteOffset,
          jpegOrRawBuffer.byteLength
        );
    if (buf.byteLength === 0) {
      throw new Error(`Empty frame buffer received at frame ${session.frameCount + 1}`);
    }
    session.frameCount += 1;

    try {
      const ok = session.proc.stdin.write(buf);
      if (!ok) {
        await new Promise<void>((resolve, reject) => {
          const onDrain = () => {
            session.proc.stdin.off('error', onError);
            resolve();
          };
          const onError = (err: Error) => {
            session.proc.stdin.off('drain', onDrain);
            reject(err);
          };
          session.proc.stdin.once('drain', onDrain);
          session.proc.stdin.once('error', onError);
        });
      }
    } catch (err) {
      await new Promise((resolve) => setTimeout(resolve, 60));
      const detail = session.stderrBuf.trim().slice(-600);
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(detail ? `FFmpeg export failed: ${detail}` : `FFmpeg write failed: ${msg}`);
    }
  }

  public async finishSession(
    sessionId: string
  ): Promise<{ ok: boolean; outputPath: string; durationSec: number; sizeBytes: number }> {
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new Error(`Export session not found: ${sessionId}`);
    }

    try {
      session.proc.stdin.end();
      const code = await session.exitPromise;
      if (code !== 0) {
        throw new Error(`FFmpeg exited with code ${code}: ${session.stderrBuf.slice(-600)}`);
      }
      const stat = fs.statSync(session.outputPath);
      return {
        ok: true,
        outputPath: session.outputPath,
        durationSec: Number((session.frameCount / session.fps).toFixed(2)),
        sizeBytes: stat.size,
      };
    } finally {
      this.sessions.delete(sessionId);
      if (session.audioTempPath && fs.existsSync(session.audioTempPath)) {
        try {
          fs.unlinkSync(session.audioTempPath);
        } catch {
          // ignore
        }
      }
    }
  }

  public saveRecordingWebm(payload: {
    videoBase64: string;
    audioBase64?: string;
  }): { videoPath: string; audioPath?: string } {
    const outDir = getDefaultOutputDir();
    const ts = Date.now();
    const videoClean = payload.videoBase64.replace(/^data:video\/[^;]+;base64,/, '');
    const videoPath = path.join(outDir, `cuepilot-raw-${ts}.webm`);
    fs.writeFileSync(videoPath, Buffer.from(videoClean, 'base64'));

    let audioPath: string | undefined;
    if (payload.audioBase64) {
      const audioClean = payload.audioBase64.replace(/^data:audio\/[^;]+;base64,/, '');
      audioPath = path.join(outDir, `cuepilot-audio-${ts}.webm`);
      fs.writeFileSync(audioPath, Buffer.from(audioClean, 'base64'));
    }

    return { videoPath, audioPath };
  }

  public dispose(): void {
    for (const [, session] of this.sessions) {
      try {
        session.proc.kill('SIGTERM');
      } catch {
        // ignore
      }
      if (session.audioTempPath && fs.existsSync(session.audioTempPath)) {
        try {
          fs.unlinkSync(session.audioTempPath);
        } catch {
          // ignore
        }
      }
    }
    this.sessions.clear();
  }
}
