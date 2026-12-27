import type {
  CompiledAction,
  DecisionEvalResult,
  GazeCandidate,
  OperatingMode,
  ScriptCue,
  StudioSettings,
} from '../types/schema';

export const AUDIO_SAMPLE_RATE = 16000;
export const AUDIO_WINDOW_SECONDS = 2.5;
export const AUDIO_WINDOW_SAMPLES = Math.round(AUDIO_SAMPLE_RATE * AUDIO_WINDOW_SECONDS); // 40,000
export const AUDIO_STEP_MS = 400;
export const AUDIO_STEP_SAMPLES = Math.round((AUDIO_SAMPLE_RATE * AUDIO_STEP_MS) / 1000); // 6,400

export const DEFAULT_COOLDOWN_MS = 1500;
export const DEFAULT_SCRIPTED_CONFIDENCE = 0.9;
export const DEFAULT_FREESTYLE_CONFIDENCE = 0.88;
export const DEFAULT_FREESTYLE_INTENT_THRESHOLD = 0.65;

const NEGATION_REGEX =
  /\b(don'?t|do not|never|not yet|hold off|skip|avoid|won'?t|hypothetically|later|ignore)\b/i;

const TRIGGER_INTENT_REGEX =
  /\b(open|click|go to|show|check|look at|highlight|type|enter|press|tap|select|switch|toggle|hit|visit|pull up|let'?s see|let'?s check|let'?s look|jump to|head to|hover|scroll|apply|fill|put|use|activate|enable|disable|inspect|review|explore)\b/i;

const SYNONYM_GROUPS: string[][] = [
  ['analytics', 'numbers', 'metrics', 'traffic', 'charts', 'chart', 'stats', 'statistics', 'insights', 'reports', 'data', 'graphs', 'graph'],
  ['mrr', 'revenue', 'growth', 'money', 'arr', 'income', 'sales', 'earnings', 'recurring', 'kpi'],
  ['billing', 'pay', 'payment', 'payments', 'plan', 'plans', 'subscription', 'subscriptions', 'pricing', 'invoice', 'invoices', 'receipt', 'receipts', 'charge'],
  ['upgrade', 'pro', 'tier', 'modal', 'premium', 'scale', 'enterprise', 'upsell'],
  ['promo', 'coupon', 'discount', 'code', 'voucher', 'offer', 'pilot50', 'deal', 'credit'],
  ['settings', 'preferences', 'config', 'configuration', 'account', 'profile', 'options', 'admin'],
  ['overview', 'home', 'dashboard', 'summary', 'main'],
  ['toggle', 'switch', 'enable', 'disable', 'turn on', 'turn off', 'notification', 'notifications', 'dark', 'mode'],
  ['activity', 'table', 'log', 'logs', 'events', 'history', 'feed', 'scroll'],
];

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'to', 'of', 'in', 'on', 'for', 'and', 'or', 'at', 'by', 'with',
  'is', 'are', 'be', 'this', 'that', 'it', 'our', 'your', 'my', 'we', 'let', 'lets',
  'can', 'will', 'would', 'should', 'now', 'here', 'there', 'into', 'from', 'just',
  'button', 'tab', 'card', 'input', 'field', 'link', 'page', 'section',
]);

function encodeBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

/**
 * 16kHz mono PCM ring buffer with a 2.5s window (40,000 samples)
 * and a 400ms sliding step (6,400 samples).
 */
export class RollingAudioBuffer {
  readonly sampleRate: number;
  readonly windowSize: number;
  readonly stepSize: number;

  private ring: Float32Array;
  private writeIndex = 0;
  private totalWritten = 0;
  private samplesSinceEmit = 0;

  constructor(
    sampleRate = AUDIO_SAMPLE_RATE,
    windowSize = AUDIO_WINDOW_SAMPLES,
    stepSize = AUDIO_STEP_SAMPLES
  ) {
    this.sampleRate = sampleRate;
    this.windowSize = windowSize;
    this.stepSize = stepSize;
    this.ring = new Float32Array(windowSize);
  }

  pushSamples(float32: Float32Array): void {
    for (let i = 0; i < float32.length; i++) {
      const sample = float32[i];
      const clamped = sample > 1 ? 1 : sample < -1 ? -1 : sample;
      this.ring[this.writeIndex] = Number.isFinite(clamped) ? clamped : 0;
      this.writeIndex = (this.writeIndex + 1) % this.windowSize;
      this.totalWritten += 1;
      this.samplesSinceEmit += 1;
    }
  }

  shouldEmit(): boolean {
    return this.samplesSinceEmit >= this.stepSize;
  }

  consumeStep(): boolean {
    if (this.samplesSinceEmit >= this.stepSize) {
      this.samplesSinceEmit = this.samplesSinceEmit % this.stepSize;
      return true;
    }
    return false;
  }

  getSampleCount(): number {
    return Math.min(this.totalWritten, this.windowSize);
  }

  getWindowFloat32(): Float32Array {
    const count = this.getSampleCount();
    const out = new Float32Array(count);
    if (count === 0) return out;

    if (this.totalWritten < this.windowSize) {
      out.set(this.ring.subarray(0, count), 0);
      return out;
    }

    const tailLen = this.windowSize - this.writeIndex;
    out.set(this.ring.subarray(this.writeIndex, this.windowSize), 0);
    out.set(this.ring.subarray(0, this.writeIndex), tailLen);
    return out;
  }

  getWindowPcm16(): Int16Array {
    const samples = this.getWindowFloat32();
    const pcm = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      pcm[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
    }
    return pcm;
  }

  toWavBase64(): string {
    const pcm = this.getWindowPcm16();
    const numChannels = 1;
    const bitsPerSample = 16;
    const blockAlign = (numChannels * bitsPerSample) / 8;
    const byteRate = this.sampleRate * blockAlign;
    const dataByteLength = pcm.length * 2;
    const buffer = new ArrayBuffer(44 + dataByteLength);
    const view = new DataView(buffer);

    const writeAscii = (offset: number, str: string) => {
      for (let i = 0; i < str.length; i++) {
        view.setUint8(offset + i, str.charCodeAt(i));
      }
    };

    // Standard 44-byte RIFF/WAVE header
    writeAscii(0, 'RIFF');
    view.setUint32(4, 36 + dataByteLength, true);
    writeAscii(8, 'WAVE');
    writeAscii(12, 'fmt ');
    view.setUint32(16, 16, true); // PCM subchunk size
    view.setUint16(20, 1, true); // Linear PCM format
    view.setUint16(22, numChannels, true);
    view.setUint32(24, this.sampleRate, true);
    view.setUint32(28, byteRate, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, bitsPerSample, true);
    writeAscii(36, 'data');
    view.setUint32(40, dataByteLength, true);

    let offset = 44;
    for (let i = 0; i < pcm.length; i++) {
      view.setInt16(offset, pcm[i], true);
      offset += 2;
    }

    return encodeBase64(new Uint8Array(buffer));
  }

  getRms(): number {
    const samples = this.getWindowFloat32();
    if (samples.length === 0) return 0;
    let sumSq = 0;
    for (let i = 0; i < samples.length; i++) {
      sumSq += samples[i] * samples[i];
    }
    const rms = Math.sqrt(sumSq / samples.length);
    return Math.min(1, Math.max(0, rms));
  }

  clear(): void {
    this.ring.fill(0);
    this.writeIndex = 0;
    this.totalWritten = 0;
    this.samplesSinceEmit = 0;
  }
}

export interface DecisionsEvaluatePayload {
  mode: OperatingMode;
  wavBase64?: string;
  frameJpegBase64?: string;
  simulatedUtterance?: string;
  upcomingCues?: ScriptCue[];
  compiledActions?: CompiledAction[];
  gazeCandidates?: GazeCandidate[];
  nowMs?: number;
}

export interface DecisionQuestionChoice {
  id: string;
  type: 'choice';
  instructions: string;
  criteria: Array<{ id: string; description: string }>;
}

export interface DecisionQuestionNoul {
  id: string;
  type: 'noul';
  instructions: string;
}

export type DecisionQuestion = DecisionQuestionChoice | DecisionQuestionNoul;

export interface DecisionsRequestPayload {
  model: string;
  apiVersion: 'v1beta';
  input: Array<
    | { inlineData: { mimeType: 'audio/wav' | 'image/jpeg'; data: string } }
    | { text: string }
  >;
  questions: DecisionQuestion[];
}

export function buildDecisionsRequestPayload(params: {
  mode: OperatingMode;
  model?: string;
  wavBase64?: string;
  frameJpegBase64?: string;
  simulatedUtterance?: string;
  upcomingCues?: ScriptCue[];
  gazeCandidates?: GazeCandidate[];
}): DecisionsRequestPayload {
  const model = params.model || 'gemini-decision-2';
  const input: DecisionsRequestPayload['input'] = [];

  if (params.wavBase64) {
    input.push({
      inlineData: {
        mimeType: 'audio/wav',
        data: params.wavBase64,
      },
    });
  }

  if (params.frameJpegBase64) {
    input.push({
      inlineData: {
        mimeType: 'image/jpeg',
        data: params.frameJpegBase64,
      },
    });
  }

  if (params.simulatedUtterance) {
    input.push({
      text: `Speaker utterance transcript: "${params.simulatedUtterance}"`,
    });
  }

  if (input.length === 0) {
    input.push({
      text: 'Evaluate the current presentation state.',
    });
  }

  const questions: DecisionQuestion[] =
    params.mode === 'scripted'
      ? [
          {
            id: 'next_action',
            type: 'choice',
            instructions:
              'Which upcoming scripted action matches what the speaker is currently cueing, or stay_idle if none match yet?',
            criteria: [
              {
                id: 'stay_idle',
                description:
                  'Do not act yet; speaker has not cued any upcoming action or is speaking generally.',
              },
              ...(params.upcomingCues ?? []).slice(0, 3).map((cue) => ({
                id: cue.id,
                description: `${cue.actionType}: ${cue.rawInstruction} (anchor: "${cue.anchorText}")`,
              })),
            ],
          },
          {
            id: 'is_negated',
            type: 'noul',
            instructions:
              'Is the speaker saying NOT to click this, or merely referencing it hypothetically?',
          },
          {
            id: 'ui_ready',
            type: 'noul',
            instructions:
              'Is the target UI element visible and unobstructed in the current frame?',
          },
        ]
      : [
          {
            id: 'target_element',
            type: 'choice',
            instructions:
              'Which element near the speaker gaze spotlight is the speaker referring to, or stay_idle if none?',
            criteria: [
              {
                id: 'stay_idle',
                description: 'No nearby element is being referenced for interaction.',
              },
              ...(params.gazeCandidates ?? []).slice(0, 5).map((cand) => ({
                id: cand.id,
                description: `<${cand.tag}> "${cand.label}" (selector: ${cand.selector}, ${Math.round(cand.distancePx)}px from gaze)`,
              })),
            ],
          },
          {
            id: 'trigger_intent',
            type: 'noul',
            instructions:
              'Is the speaker explicitly indicating they want to click, open, toggle, or highlight the element they are looking at?',
          },
        ];

  return {
    model,
    apiVersion: 'v1beta',
    input,
    questions,
  };
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !STOP_WORDS.has(tok));
}

function getSynonymMatches(
  uttTokens: string[],
  targetTokens: string[]
): { groupCount: number; matchedUttTerms: number } {
  const uttJoined = uttTokens.join(' ');
  const targetJoined = targetTokens.join(' ');
  let groupCount = 0;
  let matchedUttTerms = 0;

  for (const group of SYNONYM_GROUPS) {
    let targetHit = false;
    for (const term of group) {
      if (term.includes(' ')) {
        if (targetJoined.includes(term)) {
          targetHit = true;
          break;
        }
      } else if (targetTokens.includes(term)) {
        targetHit = true;
        break;
      }
    }
    if (!targetHit) continue;

    let uttHitsInGroup = 0;
    for (const term of group) {
      if (term.includes(' ')) {
        if (uttJoined.includes(term)) uttHitsInGroup += 1;
      } else if (uttTokens.includes(term)) {
        uttHitsInGroup += 1;
      }
    }
    if (uttHitsInGroup > 0) {
      groupCount += 1;
      matchedUttTerms += uttHitsInGroup;
    }
  }

  return { groupCount, matchedUttTerms };
}

function scoreSemanticMatch(utterance: string, targetText: string): number {
  const uttNorm = utterance.toLowerCase().trim();
  const targetNorm = targetText.toLowerCase().trim();
  if (!uttNorm || !targetNorm) return 0;

  const uttTokens = tokenize(uttNorm);
  const targetTokens = tokenize(targetNorm);
  if (uttTokens.length === 0 || targetTokens.length === 0) return 0;

  const targetTokenSet = new Set(targetTokens);
  let directHits = 0;
  for (const tok of uttTokens) {
    if (targetTokenSet.has(tok)) {
      directHits += 1;
    } else if (
      tok.length >= 4 &&
      targetTokens.some((t) => t.startsWith(tok.slice(0, 4)) || tok.startsWith(t.slice(0, 4)))
    ) {
      directHits += 0.65;
    }
  }

  const { groupCount, matchedUttTerms } = getSynonymMatches(uttTokens, targetTokens);
  const directScore = Math.min(1, directHits / Math.max(1, Math.min(targetTokens.length, 3)));
  const synonymScore =
    groupCount > 0 ? Math.min(1, 0.45 + matchedUttTerms * 0.26 + (groupCount - 1) * 0.08) : 0;

  let phraseBonus = 0;
  for (const t of targetTokens) {
    if (t.length >= 4 && uttNorm.includes(t)) {
      phraseBonus = 0.14;
      break;
    }
  }

  return Math.min(1, Math.max(directScore * 0.85 + phraseBonus, synonymScore));
}

function softmax(scores: Record<string, number>, temperature = 0.09): Record<string, number> {
  const entries = Object.entries(scores);
  const maxVal = Math.max(...entries.map(([, v]) => v));
  const exps: Array<[string, number]> = entries.map(([k, v]) => [
    k,
    Math.exp((v - maxVal) / temperature),
  ]);
  const sum = exps.reduce((acc, [, v]) => acc + v, 0);
  const probs: Record<string, number> = {};
  for (const [k, v] of exps) {
    probs[k] = Number((v / (sum || 1)).toFixed(4));
  }
  return probs;
}

function clamp01(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.min(1, Math.max(0, val));
}

function parseNoulValue(raw: any, fallback: number): number {
  if (typeof raw === 'number') return clamp01(raw);
  if (raw && typeof raw === 'object') {
    if (typeof raw.probability === 'number') return clamp01(raw.probability);
    if (typeof raw.score === 'number') return clamp01(raw.score);
    if (typeof raw.yes === 'number') return clamp01(raw.yes);
    if (typeof raw.value === 'number') return clamp01(raw.value);
    if (typeof raw.value === 'boolean') return raw.value ? 0.95 : 0.05;
  }
  if (typeof raw === 'boolean') return raw ? 0.95 : 0.05;
  return fallback;
}

function parseChoiceAnswer(
  raw: any,
  validIds: string[]
): { selectedOption: string; confidence: number; probabilities: Record<string, number> } {
  const probabilities: Record<string, number> = {};
  for (const id of validIds) probabilities[id] = 0;

  if (raw && typeof raw === 'object') {
    const rawProbs = raw.probabilities || raw.distribution || raw.scores;
    if (rawProbs && typeof rawProbs === 'object') {
      for (const [k, v] of Object.entries(rawProbs)) {
        if (typeof v === 'number') probabilities[k] = clamp01(v);
      }
    }
    const chosen =
      raw.selectedOption ||
      raw.choice ||
      raw.selected ||
      raw.winner ||
      raw.value ||
      Object.entries(probabilities).sort((a, b) => b[1] - a[1])[0]?.[0] ||
      'stay_idle';
    const conf =
      typeof raw.confidence === 'number'
        ? clamp01(raw.confidence)
        : clamp01(probabilities[chosen] ?? 0);
    if (probabilities[chosen] === undefined) {
      probabilities[chosen] = conf;
    }
    return { selectedOption: chosen, confidence: conf, probabilities };
  }

  return { selectedOption: 'stay_idle', confidence: 0, probabilities };
}

export class DecisionsConductor {
  private lastFiredAt = new Map<string, number>();
  readonly cooldownMs: number;

  constructor(cooldownMs = DEFAULT_COOLDOWN_MS) {
    this.cooldownMs = cooldownMs;
  }

  resetCooldowns(): void {
    this.lastFiredAt.clear();
  }

  getLastFiredAt(id: string): number | undefined {
    return this.lastFiredAt.get(id);
  }

  async evaluate(
    payload: DecisionsEvaluatePayload,
    settings: StudioSettings
  ): Promise<DecisionEvalResult> {
    const startPerf =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();
    const nowMs = payload.nowMs ?? Date.now();

    const hasLiveKey = Boolean(settings.geminiApiKey && settings.geminiApiKey.trim().length > 0);
    const useSimulation = settings.simulationMode || !hasLiveKey;

    let result: DecisionEvalResult;

    if (useSimulation) {
      result = this.evaluateSimulated(payload, settings, nowMs);
    } else {
      result = await this.evaluateLive(payload, settings, nowMs);
    }

    const endPerf =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();
    result.latencyMs = Math.max(0.1, Number((endPerf - startPerf).toFixed(2)));
    return result;
  }

  private applyExecutionGate(params: {
    mode: OperatingMode;
    selectedOption: string;
    confidence: number;
    probabilities: Record<string, number>;
    noulNegated?: number;
    noulUiReady?: number;
    noulTriggerIntent?: number;
    settings: StudioSettings;
    nowMs: number;
  }): DecisionEvalResult {
    const {
      mode,
      selectedOption,
      confidence,
      probabilities,
      noulNegated,
      noulUiReady,
      noulTriggerIntent,
      settings,
      nowMs,
    } = params;

    const isNegated = noulNegated !== undefined ? noulNegated >= 0.5 : undefined;
    const uiReady = noulUiReady !== undefined ? noulUiReady >= 0.5 : undefined;
    const triggerIntent = noulTriggerIntent !== undefined ? noulTriggerIntent >= 0.65 : undefined;

    if (selectedOption === 'stay_idle') {
      return {
        timestampMs: nowMs,
        mode,
        selectedOption,
        confidence,
        probabilities,
        isNegated,
        noulNegated,
        uiReady,
        noulUiReady,
        triggerIntent,
        noulTriggerIntent,
        fired: false,
        reason: 'IDLE: No matching cue or candidate exceeded stay_idle.',
        latencyMs: 0,
      };
    }

    const lastFired = this.lastFiredAt.get(selectedOption);
    if (lastFired !== undefined && nowMs - lastFired < this.cooldownMs) {
      const remaining = Math.round(this.cooldownMs - (nowMs - lastFired));
      return {
        timestampMs: nowMs,
        mode,
        selectedOption,
        confidence,
        probabilities,
        isNegated,
        noulNegated,
        uiReady,
        noulUiReady,
        triggerIntent,
        noulTriggerIntent,
        fired: false,
        reason: `BLOCKED: 1500ms cooldown active for "${selectedOption}" (${remaining}ms remaining).`,
        latencyMs: 0,
      };
    }

    if (mode === 'scripted') {
      const threshold = settings.confidenceThreshold ?? DEFAULT_SCRIPTED_CONFIDENCE;
      if (isNegated === true) {
        return {
          timestampMs: nowMs,
          mode,
          selectedOption,
          confidence,
          probabilities,
          isNegated,
          noulNegated,
          uiReady,
          noulUiReady,
          fired: false,
          reason: `BLOCKED: Negation or hypothetical phrasing detected (noulNegated=${(noulNegated ?? 0).toFixed(2)}).`,
          latencyMs: 0,
        };
      }
      if (uiReady === false) {
        return {
          timestampMs: nowMs,
          mode,
          selectedOption,
          confidence,
          probabilities,
          isNegated,
          noulNegated,
          uiReady,
          noulUiReady,
          fired: false,
          reason: `BLOCKED: Target UI element not ready or obstructed (noulUiReady=${(noulUiReady ?? 0).toFixed(2)}).`,
          latencyMs: 0,
        };
      }
      if (confidence < threshold) {
        return {
          timestampMs: nowMs,
          mode,
          selectedOption,
          confidence,
          probabilities,
          isNegated,
          noulNegated,
          uiReady,
          noulUiReady,
          fired: false,
          reason: `BLOCKED: Confidence ${(confidence * 100).toFixed(1)}% below threshold ${(threshold * 100).toFixed(1)}%.`,
          latencyMs: 0,
        };
      }
    } else {
      if (triggerIntent === false) {
        return {
          timestampMs: nowMs,
          mode,
          selectedOption,
          confidence,
          probabilities,
          triggerIntent,
          noulTriggerIntent,
          fired: false,
          reason: `BLOCKED: Insufficient trigger intent (noulTriggerIntent=${(noulTriggerIntent ?? 0).toFixed(2)} < 0.65).`,
          latencyMs: 0,
        };
      }
      if (confidence < DEFAULT_FREESTYLE_CONFIDENCE) {
        return {
          timestampMs: nowMs,
          mode,
          selectedOption,
          confidence,
          probabilities,
          triggerIntent,
          noulTriggerIntent,
          fired: false,
          reason: `BLOCKED: Freestyle confidence ${(confidence * 100).toFixed(1)}% below 88.0%.`,
          latencyMs: 0,
        };
      }
    }

    this.lastFiredAt.set(selectedOption, nowMs);
    return {
      timestampMs: nowMs,
      mode,
      selectedOption,
      confidence,
      probabilities,
      isNegated,
      noulNegated,
      uiReady,
      noulUiReady,
      triggerIntent,
      noulTriggerIntent,
      fired: true,
      reason: `FIRED: "${selectedOption}" passed all ${mode} gates at ${(confidence * 100).toFixed(1)}% confidence.`,
      latencyMs: 0,
    };
  }

  private evaluateSimulated(
    payload: DecisionsEvaluatePayload,
    settings: StudioSettings,
    nowMs: number
  ): DecisionEvalResult {
    const utterance = (payload.simulatedUtterance ?? '').trim();
    const hasNegation = NEGATION_REGEX.test(utterance);
    const hasTriggerIntent = TRIGGER_INTENT_REGEX.test(utterance);

    if (payload.mode === 'scripted') {
      const cues = (payload.upcomingCues ?? []).slice(0, 3);
      const compiledById = new Map(
        (payload.compiledActions ?? []).map((a) => [a.cueId, a])
      );

      if (!utterance || cues.length === 0) {
        return this.applyExecutionGate({
          mode: 'scripted',
          selectedOption: 'stay_idle',
          confidence: 0.96,
          probabilities: { stay_idle: 0.96 },
          noulNegated: hasNegation ? 0.94 : 0.04,
          noulUiReady: 0.95,
          settings,
          nowMs,
        });
      }

      const rawScores: Record<string, number> = { stay_idle: 0.42 };
      cues.forEach((cue, idx) => {
        const compiled = compiledById.get(cue.id);
        const cleanSelectorLabel = (compiled?.selector ?? '')
          .replace(/data-testid|data-[a-z0-9-]+|aria-label|placeholder|class|name|id/gi, ' ')
          .replace(/[^a-z0-9\s]/gi, ' ');
        const searchSurface = [
          cue.rawInstruction,
          cue.anchorText,
          cue.textToType ?? '',
          compiled?.targetLabel ?? '',
          cleanSelectorLabel,
        ].join(' ');
        let score = scoreSemanticMatch(utterance, searchSurface);
        // Gentle prior favoring the immediate next upcoming cue on ties
        if (score > 0.25) {
          score = Math.min(1, score + (0.04 - idx * 0.015));
          if (hasTriggerIntent) score = Math.min(1.05, score + 0.06);
        }
        rawScores[cue.id] = score;
      });

      const probabilities = softmax(rawScores, 0.09);
      const ranked = Object.entries(probabilities).sort((a, b) => b[1] - a[1]);
      let [selectedOption, confidence] = ranked[0];

      // Ensure realistic sharp confidence when negation clearly targets a cue
      // so the caller sees which cue was blocked by isNegated.
      const noulNegated = hasNegation ? 0.94 : 0.04;
      const matchedAction = compiledById.get(selectedOption);
      const noulUiReady =
        matchedAction && matchedAction.verified === false ? 0.25 : 0.96;

      if (selectedOption !== 'stay_idle' && rawScores[selectedOption] < 0.35) {
        selectedOption = 'stay_idle';
        confidence = probabilities.stay_idle;
      }

      return this.applyExecutionGate({
        mode: 'scripted',
        selectedOption,
        confidence,
        probabilities,
        noulNegated,
        noulUiReady,
        settings,
        nowMs,
      });
    }

    // Freestyle gaze mode
    const candidates = (payload.gazeCandidates ?? []).slice(0, 5);
    if (!utterance || candidates.length === 0) {
      return this.applyExecutionGate({
        mode: 'freestyle',
        selectedOption: 'stay_idle',
        confidence: 0.95,
        probabilities: { stay_idle: 0.95 },
        noulTriggerIntent: 0.05,
        settings,
        nowMs,
      });
    }

    const rawScores: Record<string, number> = { stay_idle: 0.42 };
    for (const cand of candidates) {
      const cleanSelector = (cand.selector ?? '')
        .replace(/data-testid|data-[a-z0-9-]+|aria-label|placeholder|class|name|id/gi, ' ')
        .replace(/[^a-z0-9\s]/gi, ' ');
      const surface = `${cand.label} ${cand.tag} ${cleanSelector}`;
      let score = scoreSemanticMatch(utterance, surface);
      // Slight proximity boost for elements closest to the gaze spotlight center
      const proximityBonus = Math.max(0, 1 - cand.distancePx / 250) * 0.08;
      if (score > 0.2) {
        score = Math.min(1.04, score + proximityBonus + (hasTriggerIntent ? 0.06 : 0));
      } else if (hasTriggerIntent && cand.distancePx <= 80 && /\b(this|that|it|here)\b/i.test(utterance)) {
        // Explicit deictic reference to the element right under the gaze spotlight
        score = 0.88 + proximityBonus;
      }
      rawScores[cand.id] = score;
    }

    const probabilities = softmax(rawScores, 0.09);
    const ranked = Object.entries(probabilities).sort((a, b) => b[1] - a[1]);
    let [selectedOption, confidence] = ranked[0];

    if (selectedOption !== 'stay_idle' && rawScores[selectedOption] < 0.35) {
      selectedOption = 'stay_idle';
      confidence = probabilities.stay_idle;
    }

    const noulTriggerIntent = hasNegation
      ? 0.06
      : hasTriggerIntent
      ? 0.91
      : selectedOption !== 'stay_idle'
      ? 0.42
      : 0.08;

    return this.applyExecutionGate({
      mode: 'freestyle',
      selectedOption,
      confidence,
      probabilities,
      noulTriggerIntent,
      settings,
      nowMs,
    });
  }

  private async evaluateLive(
    payload: DecisionsEvaluatePayload,
    settings: StudioSettings,
    nowMs: number
  ): Promise<DecisionEvalResult> {
    const model = settings.decisionsModel || 'gemini-decision-2';
    const requestPayload = buildDecisionsRequestPayload({
      mode: payload.mode,
      model,
      wavBase64: payload.wavBase64,
      frameJpegBase64: payload.frameJpegBase64,
      simulatedUtterance: payload.simulatedUtterance,
      upcomingCues: payload.upcomingCues,
      gazeCandidates: payload.gazeCandidates,
    });

    const validIds =
      payload.mode === 'scripted'
        ? ['stay_idle', ...(payload.upcomingCues ?? []).slice(0, 3).map((c) => c.id)]
        : ['stay_idle', ...(payload.gazeCandidates ?? []).slice(0, 5).map((c) => c.id)];

    try {
      let rawResponse: any = null;

      try {
        const genaiModule: any = await import('@google/genai');
        const GoogleGenAI = genaiModule?.GoogleGenAI;
        if (typeof GoogleGenAI === 'function') {
          const client = new GoogleGenAI({
            apiKey: settings.geminiApiKey,
            apiVersion: 'v1beta',
          });
          if (client?.decisions && typeof client.decisions.create === 'function') {
            rawResponse = await client.decisions.create({
              model,
              input: requestPayload.input,
              questions: requestPayload.questions,
            });
          }
        }
      } catch {
        // Fall through to REST endpoint below
      }

      if (!rawResponse) {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:createDecision`;
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': settings.geminiApiKey,
          },
          body: JSON.stringify({
            input: requestPayload.input,
            questions: requestPayload.questions,
          }),
        });
        if (!res.ok) {
          if (res.status === 404) {
            // gemini-decision-2 :createDecision is not enabled on this API key; fall back to Gemini Flash generateContent.
            const fallbackModel = 'gemini-2.5-flash';
            const fallbackUrl = `https://generativelanguage.googleapis.com/v1beta/models/${fallbackModel}:generateContent`;
            const promptParts: Array<{ inline_data?: { mime_type: string; data: string }; text?: string }> = [];
            for (const item of requestPayload.input) {
              if ('inlineData' in item) {
                promptParts.push({
                  inline_data: { mime_type: item.inlineData.mimeType, data: item.inlineData.data },
                });
              } else if ('text' in item) {
                promptParts.push({ text: item.text });
              }
            }
            promptParts.push({
              text:
                `Evaluate the audio/frame and respond with ONLY a JSON object.\n` +
                `Valid options: ${JSON.stringify(validIds)}.\n` +
                `Questions: ${JSON.stringify(requestPayload.questions)}\n` +
                `Return JSON with keys: {"choice": "<one of validIds>", "confidence": 0.0-1.0, "is_negated": 0.0-1.0, "ui_ready": 0.0-1.0, "trigger_intent": 0.0-1.0}.`,
            });
            const fbRes = await fetch(fallbackUrl, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': settings.geminiApiKey,
              },
              body: JSON.stringify({
                contents: [{ role: 'user', parts: promptParts }],
                generationConfig: { responseMimeType: 'application/json', temperature: 0 },
              }),
            });
            if (!fbRes.ok) {
              const fbText = await fbRes.text().catch(() => '');
              throw new Error(`HTTP ${fbRes.status} ${fbRes.statusText} ${fbText}`.trim());
            }
            const fbJson: any = await fbRes.json();
            const rawText = fbJson?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
            const parsed = JSON.parse(rawText);
            const selected = validIds.includes(parsed?.choice) ? parsed.choice : 'stay_idle';
            const conf = Number(parsed?.confidence ?? 0);
            rawResponse = {
              answers: {
                next_action: { choice: selected, confidence: conf, probabilities: { [selected]: conf } },
                target_element: { choice: selected, confidence: conf, probabilities: { [selected]: conf } },
                is_negated: { value: Number(parsed?.is_negated ?? 0) },
                ui_ready: { value: Number(parsed?.ui_ready ?? 1) },
                trigger_intent: { value: Number(parsed?.trigger_intent ?? 0) },
              },
            };
          } else {
            const errText = await res.text().catch(() => '');
            throw new Error(`HTTP ${res.status} ${res.statusText} ${errText}`.trim());
          }
        } else {
          rawResponse = await res.json();
        }
      }

      // Normalize response dictionary from either object map or array of answers
      const answersMap: Record<string, any> = {};
      if (rawResponse?.answers && !Array.isArray(rawResponse.answers)) {
        Object.assign(answersMap, rawResponse.answers);
      } else if (rawResponse?.results && !Array.isArray(rawResponse.results)) {
        Object.assign(answersMap, rawResponse.results);
      } else if (Array.isArray(rawResponse?.answers || rawResponse?.results || rawResponse?.decisions)) {
        const list = rawResponse.answers || rawResponse.results || rawResponse.decisions;
        for (const item of list) {
          if (item?.id) answersMap[item.id] = item;
        }
      }

      if (payload.mode === 'scripted') {
        const choice = parseChoiceAnswer(answersMap.next_action, validIds);
        const noulNegated = parseNoulValue(answersMap.is_negated, 0);
        const noulUiReady = parseNoulValue(answersMap.ui_ready, 1);
        return this.applyExecutionGate({
          mode: 'scripted',
          selectedOption: choice.selectedOption,
          confidence: choice.confidence,
          probabilities: choice.probabilities,
          noulNegated,
          noulUiReady,
          settings,
          nowMs,
        });
      } else {
        const choice = parseChoiceAnswer(answersMap.target_element, validIds);
        const noulTriggerIntent = parseNoulValue(answersMap.trigger_intent, 0);
        return this.applyExecutionGate({
          mode: 'freestyle',
          selectedOption: choice.selectedOption,
          confidence: choice.confidence,
          probabilities: choice.probabilities,
          noulTriggerIntent,
          settings,
          nowMs,
        });
      }
    } catch (err: any) {
      return {
        timestampMs: nowMs,
        mode: payload.mode,
        selectedOption: 'stay_idle',
        confidence: 0,
        probabilities: { stay_idle: 1 },
        fired: false,
        reason: `ERROR: Live Decisions API call failed (${err?.message || String(err)}).`,
        latencyMs: 0,
      };
    }
  }
}
