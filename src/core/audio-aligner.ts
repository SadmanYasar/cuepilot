import type {
  AlignedCueTimestamp,
  CompiledAction,
  ScriptCue,
  SegmentedReplayStep,
  StudioSettings,
} from '../types/schema';
import { stripCuesWithSpokenOffsets } from './tts-provider';

/**
 * Computes proportional cue timestamps across a known imported audio duration.
 * Used as a deterministic offline fallback (or initial pin placement on the waveform).
 */
export function alignAudioProportionally(
  scriptMarkdown: string,
  cues: ScriptCue[],
  audioDurationMs: number,
): AlignedCueTimestamp[] {
  const { spokenText, cueCharOffsets } = stripCuesWithSpokenOffsets(scriptMarkdown, cues);
  const totalChars = Math.max(1, spokenText.length);
  const safeDuration = Math.max(1000, audioDurationMs);

  return cueCharOffsets.map((entry, idx) => {
    const ratio = Math.max(0, Math.min(0.96, entry.charOffset / totalChars));
    const fallbackRatio = (idx + 0.5) / Math.max(1, cues.length);
    const chosenRatio = spokenText.length > 0 ? ratio : fallbackRatio;
    return {
      cueId: entry.cueId,
      timestampMs: Math.round(chosenRatio * safeDuration),
      confidence: 0.72,
      source: 'proportional',
    };
  });
}

/**
 * Aligns an existing audio recording (base64 WAV/MP3/M4A) to inline ScriptCues.
 * Uses Gemini multimodal audio when a live API key is available, falling back
 * deterministically to proportional offset alignment offline.
 */
export async function alignAudioToScriptCues(params: {
  scriptMarkdown: string;
  cues: ScriptCue[];
  audioDurationMs: number;
  audioBase64?: string;
  audioMimeType?: string;
  settings?: Partial<StudioSettings>;
}): Promise<AlignedCueTimestamp[]> {
  const {
    scriptMarkdown,
    cues,
    audioDurationMs,
    audioBase64,
    audioMimeType = 'audio/mp3',
    settings,
  } = params;

  if (cues.length === 0) return [];

  if (audioBase64 && settings?.geminiApiKey && !settings?.simulationMode) {
    try {
      const genaiModule: any = await import('@google/genai');
      const GoogleGenAI = genaiModule.GoogleGenAI ?? genaiModule.default?.GoogleGenAI;
      if (GoogleGenAI) {
        const ai = new GoogleGenAI({ apiKey: settings.geminiApiKey, apiVersion: 'v1beta' });
        const cueSummary = cues
          .map(
            (c, i) =>
              `${i + 1}. id="${c.id}" instruction="${c.rawInstruction}" anchor="${c.anchorText}"`,
          )
          .join('\n');

        const prompt = `Listen to this voiceover recording (${Math.round(audioDurationMs)}ms total).
Return ONLY a strict JSON array listing the exact millisecond timestamp where each cue should trigger:
[{"cueId":"...","timestampMs":1234,"confidence":0.95}]
Keep timestamps strictly non-decreasing within [0, ${Math.round(audioDurationMs)}].
Cues:
${cueSummary}`;

        const res = await ai.models.generateContent({
          model: settings.computerUseModel || 'gemini-helium',
          contents: [
            {
              role: 'user',
              parts: [
                { text: prompt },
                { inlineData: { mimeType: audioMimeType, data: audioBase64 } },
              ],
            },
          ],
          config: { responseMimeType: 'application/json' },
        });

        const rawText = res?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
        const parsed = JSON.parse(rawText);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const byId = new Map<string, { timestampMs: number; confidence?: number }>();
          for (const item of parsed) {
            if (item && typeof item.cueId === 'string' && Number.isFinite(Number(item.timestampMs))) {
              byId.set(item.cueId, {
                timestampMs: Math.max(0, Math.min(audioDurationMs, Math.round(Number(item.timestampMs)))),
                confidence: Number.isFinite(Number(item.confidence)) ? Number(item.confidence) : 0.9,
              });
            }
          }
          if (byId.size > 0) {
            const fallback = alignAudioProportionally(scriptMarkdown, cues, audioDurationMs);
            return fallback.map((fb) => {
              const hit = byId.get(fb.cueId);
              return hit
                ? {
                    cueId: fb.cueId,
                    timestampMs: hit.timestampMs,
                    confidence: hit.confidence ?? 0.9,
                    source: 'gemini_audio',
                  }
                : fb;
            });
          }
        }
      }
    } catch {
      // Fall back to deterministic proportional alignment below
    }
  }

  return alignAudioProportionally(scriptMarkdown, cues, audioDurationMs);
}

/**
 * Builds a zero-drift segmented replay schedule from aligned cue timestamps.
 * Each segment maps directly to a [targetStartMs, targetEndMs] window on the master audio track,
 * allowing slow app loads/animations to be time-warped cleanly during Export / Remotion rendering.
 */
export function buildSegmentedReplayPlan(
  cueTimestamps: AlignedCueTimestamp[],
  compiledActions: CompiledAction[],
  totalAudioDurationMs: number,
): SegmentedReplayStep[] {
  const actionMap = new Map(compiledActions.map((a) => [a.cueId, a]));
  const sorted = [...cueTimestamps].sort((a, b) => a.timestampMs - b.timestampMs);
  const safeTotal = Math.max(1000, totalAudioDurationMs);

  const steps: SegmentedReplayStep[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const curr = sorted[i];
    const action = actionMap.get(curr.cueId);
    if (!action) continue;

    const nextStart = i + 1 < sorted.length ? sorted[i + 1].timestampMs : safeTotal;
    const targetStartMs = Math.max(0, Math.min(safeTotal, curr.timestampMs));
    const targetEndMs = Math.max(targetStartMs + 250, Math.min(safeTotal, nextStart));

    steps.push({
      index: steps.length,
      cueId: curr.cueId,
      targetStartMs,
      targetEndMs,
      targetDurationMs: targetEndMs - targetStartMs,
      action,
    });
  }

  return steps;
}
