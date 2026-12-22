import type {
  AlignedCueTimestamp,
  ScriptCue,
  TTSSynthesisResult,
  WordTimestamp,
} from '../types/schema';

export interface TTSProvider {
  readonly id: 'elevenlabs' | 'mock';
  synthesizeWithTimestamps(
    scriptMarkdown: string,
    cues: ScriptCue[],
    opts?: { voiceId?: string; apiKey?: string },
  ): Promise<TTSSynthesisResult>;
}

/**
 * Strips inline `[cue]` tags from script markdown while preserving exact
 * character offsets for each cue inside the resulting spoken text.
 */
export function stripCuesWithSpokenOffsets(
  scriptMarkdown: string,
  cues: ScriptCue[],
): { spokenText: string; cueCharOffsets: Array<{ cueId: string; charOffset: number }> } {
  const regex = /\[[^\]\r\n]+\]/g;
  let spokenText = '';
  let lastIndex = 0;
  let cueIdx = 0;
  const cueCharOffsets: Array<{ cueId: string; charOffset: number }> = [];

  for (const match of scriptMarkdown.matchAll(regex)) {
    const start = match.index ?? 0;
    const beforeChunk = scriptMarkdown.slice(lastIndex, start);
    spokenText += beforeChunk;
    const normalizedPos = spokenText.replace(/\s+/g, ' ').trimStart().length;

    const cue = cues[cueIdx];
    if (cue) {
      cueCharOffsets.push({ cueId: cue.id, charOffset: normalizedPos });
    }
    cueIdx++;
    lastIndex = start + match[0].length;
  }

  spokenText += scriptMarkdown.slice(lastIndex);
  spokenText = spokenText.replace(/\s+/g, ' ').trim();

  return { spokenText, cueCharOffsets };
}

/**
 * Converts ElevenLabs character-level alignment arrays into WordTimestamp[].
 */
export function buildWordsFromCharAlignment(alignment: {
  characters: string[];
  character_start_times_seconds: number[];
  character_end_times_seconds: number[];
}): WordTimestamp[] {
  const words: WordTimestamp[] = [];
  const { characters, character_start_times_seconds: starts, character_end_times_seconds: ends } =
    alignment;

  let currentWord = '';
  let wordStartMs = 0;
  let wordEndMs = 0;

  for (let i = 0; i < characters.length; i++) {
    const ch = characters[i];
    const sMs = Math.round((starts[i] ?? 0) * 1000);
    const eMs = Math.round((ends[i] ?? starts[i] ?? 0) * 1000);

    if (/\s/.test(ch)) {
      if (currentWord.length > 0) {
        words.push({ word: currentWord, startMs: wordStartMs, endMs: wordEndMs });
        currentWord = '';
      }
      continue;
    }

    if (currentWord.length === 0) {
      wordStartMs = sMs;
    }
    currentWord += ch;
    wordEndMs = eMs;
  }

  if (currentWord.length > 0) {
    words.push({ word: currentWord, startMs: wordStartMs, endMs: wordEndMs });
  }

  return words;
}

/**
 * Maps each inline ScriptCue to the closest word timestamp using its spoken-text character offset.
 */
export function mapCuesToSpokenOffsets(
  spokenText: string,
  cueCharOffsets: Array<{ cueId: string; charOffset: number }>,
  words: WordTimestamp[],
  source: AlignedCueTimestamp['source'],
  totalDurationMs: number,
): AlignedCueTimestamp[] {
  if (words.length === 0) {
    const span = Math.max(1000, totalDurationMs);
    return cueCharOffsets.map((c, idx) => ({
      cueId: c.cueId,
      timestampMs: Math.round(((idx + 1) / (cueCharOffsets.length + 1)) * span),
      confidence: 0.7,
      source,
    }));
  }

  // Track character start offset of each word in spokenText
  const wordOffsets: Array<{ word: WordTimestamp; charStart: number; charEnd: number }> = [];
  let cursor = 0;
  for (const w of words) {
    const idx = spokenText.indexOf(w.word, cursor);
    if (idx >= 0) {
      wordOffsets.push({ word: w, charStart: idx, charEnd: idx + w.word.length });
      cursor = idx + w.word.length;
    } else {
      wordOffsets.push({ word: w, charStart: cursor, charEnd: cursor + w.word.length });
      cursor += w.word.length + 1;
    }
  }

  return cueCharOffsets.map((entry) => {
    let best = wordOffsets[wordOffsets.length - 1];
    for (const wo of wordOffsets) {
      if (wo.charStart >= entry.charOffset) {
        best = wo;
        break;
      }
      best = wo;
    }
    return {
      cueId: entry.cueId,
      timestampMs: best.word.startMs,
      confidence: source === 'tts' ? 0.99 : 0.85,
      source,
      matchedText: best.word.word,
    };
  });
}

/**
 * Deterministic offline TTS timing provider for Simulation Mode & tests.
 * Estimates natural pacing (~2.6 words/sec) with zero API calls.
 */
export class MockTimingTTSProvider implements TTSProvider {
  readonly id = 'mock' as const;
  private readonly wordsPerSecond: number;

  constructor(wordsPerSecond = 2.6) {
    this.wordsPerSecond = wordsPerSecond;
  }

  async synthesizeWithTimestamps(
    scriptMarkdown: string,
    cues: ScriptCue[],
  ): Promise<TTSSynthesisResult> {
    const { spokenText, cueCharOffsets } = stripCuesWithSpokenOffsets(scriptMarkdown, cues);
    const tokens = spokenText.split(/\s+/).filter(Boolean);
    const msPerWord = Math.round(1000 / this.wordsPerSecond);

    const words: WordTimestamp[] = [];
    let t = 0;
    for (const token of tokens) {
      const lengthFactor = Math.max(0.7, Math.min(1.5, token.length / 5));
      const dur = Math.round(msPerWord * lengthFactor);
      words.push({ word: token, startMs: t, endMs: t + dur });
      t += dur;
    }

    const durationMs = Math.max(1000, t);
    const cueTimestamps = mapCuesToSpokenOffsets(
      spokenText,
      cueCharOffsets,
      words,
      'proportional',
      durationMs,
    );

    return {
      provider: 'mock',
      mimeType: 'audio/wav',
      spokenText,
      durationMs,
      words,
      cueTimestamps,
    };
  }
}

/**
 * ElevenLabs TTS provider using `/v1/text-to-speech/{voiceId}/with-timestamps`
 * for exact character- and word-level timing synchronization.
 */
export class ElevenLabsTTSProvider implements TTSProvider {
  readonly id = 'elevenlabs' as const;
  private readonly defaultApiKey: string;
  private readonly defaultVoiceId: string;

  constructor(opts: { apiKey: string; voiceId?: string }) {
    this.defaultApiKey = opts.apiKey;
    // Default ElevenLabs pre-made voice ("Rachel")
    this.defaultVoiceId = opts.voiceId || '21m00Tcm4TlvDq8ikWAM';
  }

  async synthesizeWithTimestamps(
    scriptMarkdown: string,
    cues: ScriptCue[],
    opts?: { voiceId?: string; apiKey?: string },
  ): Promise<TTSSynthesisResult> {
    const apiKey = opts?.apiKey || this.defaultApiKey;
    const voiceId = opts?.voiceId || this.defaultVoiceId;
    if (!apiKey) {
      throw new Error('ElevenLabs API key is required for live TTS synthesis.');
    }

    const { spokenText, cueCharOffsets } = stripCuesWithSpokenOffsets(scriptMarkdown, cues);
    const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps`;

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'xi-api-key': apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        text: spokenText,
        model_id: 'eleven_multilingual_v2',
        voice_settings: {
          stability: 0.5,
          similarity_boost: 0.75,
        },
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`ElevenLabs TTS failed (HTTP ${res.status}): ${body.slice(0, 200)}`);
    }

    const data = (await res.json()) as {
      audio_base64: string;
      alignment?: {
        characters: string[];
        character_start_times_seconds: number[];
        character_end_times_seconds: number[];
      };
    };

    const words = data.alignment ? buildWordsFromCharAlignment(data.alignment) : [];
    const durationMs =
      words.length > 0 ? words[words.length - 1].endMs : Math.max(1000, spokenText.length * 60);
    const cueTimestamps = mapCuesToSpokenOffsets(
      spokenText,
      cueCharOffsets,
      words,
      'tts',
      durationMs,
    );

    return {
      provider: 'elevenlabs',
      audioBase64: data.audio_base64,
      mimeType: 'audio/mpeg',
      spokenText,
      durationMs,
      words,
      cueTimestamps,
    };
  }
}

export function createTTSProvider(opts: {
  elevenLabsApiKey?: string;
  elevenLabsVoiceId?: string;
  simulationMode?: boolean;
}): TTSProvider {
  if (opts.elevenLabsApiKey && !opts.simulationMode) {
    return new ElevenLabsTTSProvider({
      apiKey: opts.elevenLabsApiKey,
      voiceId: opts.elevenLabsVoiceId,
    });
  }
  return new MockTimingTTSProvider();
}
