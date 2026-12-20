import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  AUDIO_SAMPLE_RATE,
  AUDIO_WINDOW_SAMPLES,
  AUDIO_STEP_SAMPLES,
  RollingAudioBuffer,
  DecisionsConductor,
  buildDecisionsRequestPayload,
} from '../src/core/decisions-client';
import type { CompiledAction, GazeCandidate, ScriptCue, StudioSettings } from '../src/types/schema';

const baseSettings: StudioSettings = {
  geminiApiKey: '',
  computerUseModel: 'gemini-2.5-computer-use-preview',
  decisionsModel: 'gemini-decision-2',
  cdpPort: 9222,
  confidenceThreshold: 0.9,
  simulationMode: true,
  autoResetAfterPrep: true,
  showGazeHud: true,
};

const sampleCues: ScriptCue[] = [
  {
    id: 'cue-1',
    anchorText: 'Let us inspect our overall performance inside Analytics.',
    rawInstruction: 'click Analytics tab, zoom 1.6x',
    actionType: 'click',
    zoomLevel: 1.6,
  },
  {
    id: 'cue-2',
    anchorText: 'Here is our monthly recurring revenue trend.',
    rawInstruction: 'hover MRR growth card, zoom 1.5x',
    actionType: 'hover',
    zoomLevel: 1.5,
  },
  {
    id: 'cue-3',
    anchorText: 'Now let us head over to Billing settings.',
    rawInstruction: 'click Billing tab, zoom 1.6x',
    actionType: 'click',
    zoomLevel: 1.6,
  },
];

const sampleCompiled: CompiledAction[] = sampleCues.map((c) => ({
  cueId: c.id,
  actionType: c.actionType,
  selector: `[data-testid="${c.id}"]`,
  fallbackCoords: { x: 200, y: 200 },
  boundingBox: { x: 150, y: 180, width: 100, height: 40 },
  zoomLevel: c.zoomLevel ?? 1.5,
  verified: true,
  targetLabel: c.rawInstruction,
}));

const sampleGazeCandidates: GazeCandidate[] = [
  {
    id: 'cand-upgrade',
    tag: 'button',
    label: 'Upgrade Plan',
    selector: '[data-testid="btn-upgrade"]',
    boundingBox: { x: 900, y: 400, width: 160, height: 44 },
    distancePx: 38,
  },
  {
    id: 'cand-billing',
    tag: 'button',
    label: 'Billing & Invoices',
    selector: '[data-testid="tab-billing"]',
    boundingBox: { x: 780, y: 420, width: 140, height: 40 },
    distancePx: 112,
  },
  {
    id: 'cand-promo',
    tag: 'input',
    label: 'Promo Code',
    selector: '[data-testid="input-promo"]',
    boundingBox: { x: 980, y: 510, width: 200, height: 38 },
    distancePx: 155,
  },
];

describe('RollingAudioBuffer', () => {
  it('maintains 2.5s window at 16kHz and emits 400ms step signals', () => {
    const buf = new RollingAudioBuffer();
    expect(buf.sampleRate).toBe(AUDIO_SAMPLE_RATE);
    expect(buf.windowSize).toBe(AUDIO_WINDOW_SAMPLES);
    expect(buf.stepSize).toBe(AUDIO_STEP_SAMPLES);

    const stepChunk = new Float32Array(AUDIO_STEP_SAMPLES).fill(0.25);
    buf.pushSamples(stepChunk);
    expect(buf.shouldEmit()).toBe(true);
    expect(buf.consumeStep()).toBe(true);
    expect(buf.shouldEmit()).toBe(false);

    // Push past 40,000 samples to verify ring wrap-around
    for (let i = 0; i < 8; i++) {
      buf.pushSamples(new Float32Array(AUDIO_STEP_SAMPLES).fill(0.1));
    }
    expect(buf.getSampleCount()).toBe(AUDIO_WINDOW_SAMPLES);
    expect(buf.getWindowPcm16().length).toBe(AUDIO_WINDOW_SAMPLES);
  });

  it('produces a valid 44-byte RIFF/WAVE header with PCM16 payload', () => {
    const buf = new RollingAudioBuffer();
    const samples = new Float32Array(1600);
    for (let i = 0; i < samples.length; i++) {
      samples[i] = Math.sin((2 * Math.PI * 440 * i) / AUDIO_SAMPLE_RATE) * 0.5;
    }
    buf.pushSamples(samples);

    const wavBase64 = buf.toWavBase64();
    const bytes = Buffer.from(wavBase64, 'base64');

    expect(bytes.length).toBe(44 + samples.length * 2);
    expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
    expect(bytes.toString('ascii', 8, 12)).toBe('WAVE');
    expect(bytes.toString('ascii', 12, 16)).toBe('fmt ');
    expect(bytes.readUInt16LE(20)).toBe(1); // PCM format
    expect(bytes.readUInt16LE(22)).toBe(1); // Mono
    expect(bytes.readUInt32LE(24)).toBe(AUDIO_SAMPLE_RATE);
    expect(bytes.readUInt16LE(34)).toBe(16); // Bits per sample
    expect(bytes.toString('ascii', 36, 40)).toBe('data');
    expect(bytes.readUInt32LE(40)).toBe(samples.length * 2);
  });

  it('computes accurate RMS values in [0, 1]', () => {
    const buf = new RollingAudioBuffer();
    expect(buf.getRms()).toBe(0);

    buf.pushSamples(new Float32Array(1000).fill(0.5));
    expect(buf.getRms()).toBeCloseTo(0.5, 3);

    buf.clear();
    expect(buf.getRms()).toBe(0);
    buf.pushSamples(new Float32Array(1000).fill(2.5)); // clamped to 1.0
    expect(buf.getRms()).toBeCloseTo(1.0, 3);
  });
});

describe('buildDecisionsRequestPayload', () => {
  it('constructs v1beta scripted schema with multimodal audio/image and parallel choice + noul questions', () => {
    const payload = buildDecisionsRequestPayload({
      mode: 'scripted',
      wavBase64: 'AAA=',
      frameJpegBase64: 'BBB=',
      upcomingCues: sampleCues,
    });

    expect(payload.apiVersion).toBe('v1beta');
    expect(payload.model).toBe('gemini-decision-2');
    expect(payload.input).toEqual([
      { inlineData: { mimeType: 'audio/wav', data: 'AAA=' } },
      { inlineData: { mimeType: 'image/jpeg', data: 'BBB=' } },
    ]);

    const ids = payload.questions.map((q) => q.id);
    expect(ids).toEqual(['next_action', 'is_negated', 'ui_ready']);

    const choice = payload.questions[0];
    expect(choice.type).toBe('choice');
    if (choice.type === 'choice') {
      expect(choice.criteria.map((c) => c.id)).toEqual(['stay_idle', 'cue-1', 'cue-2', 'cue-3']);
    }

    expect(payload.questions[1].type).toBe('noul');
    expect(payload.questions[2].type).toBe('noul');
  });

  it('constructs v1beta freestyle schema with gaze candidates and trigger_intent noul', () => {
    const payload = buildDecisionsRequestPayload({
      mode: 'freestyle',
      wavBase64: 'AAA=',
      gazeCandidates: sampleGazeCandidates,
    });

    const ids = payload.questions.map((q) => q.id);
    expect(ids).toEqual(['target_element', 'trigger_intent']);
    const choice = payload.questions[0];
    if (choice.type === 'choice') {
      expect(choice.criteria.map((c) => c.id)).toEqual([
        'stay_idle',
        'cand-upgrade',
        'cand-billing',
        'cand-promo',
      ]);
    }
    expect(payload.questions[1].type).toBe('noul');
  });
});

describe('DecisionsConductor', () => {
  let conductor: DecisionsConductor;

  beforeEach(() => {
    conductor = new DecisionsConductor(1500);
  });

  it('fires on paraphrased utterance matching Analytics cue', async () => {
    const res = await conductor.evaluate(
      {
        mode: 'scripted',
        simulatedUtterance: "let's look at our growth numbers and charts",
        upcomingCues: sampleCues,
        compiledActions: sampleCompiled,
        nowMs: 1000,
      },
      baseSettings
    );

    expect(res.selectedOption).toBe('cue-1');
    expect(res.confidence).toBeGreaterThanOrEqual(0.9);
    expect(res.isNegated).toBe(false);
    expect(res.uiReady).toBe(true);
    expect(res.fired).toBe(true);
    expect(res.latencyMs).toBeLessThan(200);
  });

  it('blocks negated or hypothetical utterances', async () => {
    const res = await conductor.evaluate(
      {
        mode: 'scripted',
        simulatedUtterance: 'do not click the analytics tab yet',
        upcomingCues: sampleCues,
        compiledActions: sampleCompiled,
        nowMs: 2000,
      },
      baseSettings
    );

    expect(res.isNegated).toBe(true);
    expect(res.noulNegated).toBeGreaterThan(0.5);
    expect(res.fired).toBe(false);
    expect(res.reason.toLowerCase()).toContain('negation');
  });

  it('enforces 1500ms cooldown on duplicate cue triggers and clears on resetCooldowns', async () => {
    const first = await conductor.evaluate(
      {
        mode: 'scripted',
        simulatedUtterance: 'open the billing invoices page now',
        upcomingCues: sampleCues,
        compiledActions: sampleCompiled,
        nowMs: 5000,
      },
      baseSettings
    );
    expect(first.fired).toBe(true);
    expect(first.selectedOption).toBe('cue-3');

    const second = await conductor.evaluate(
      {
        mode: 'scripted',
        simulatedUtterance: 'open the billing invoices page now',
        upcomingCues: sampleCues,
        compiledActions: sampleCompiled,
        nowMs: 5800,
      },
      baseSettings
    );
    expect(second.fired).toBe(false);
    expect(second.reason.toLowerCase()).toContain('cooldown');

    const third = await conductor.evaluate(
      {
        mode: 'scripted',
        simulatedUtterance: 'open the billing invoices page now',
        upcomingCues: sampleCues,
        compiledActions: sampleCompiled,
        nowMs: 6600,
      },
      baseSettings
    );
    expect(third.fired).toBe(true);

    conductor.resetCooldowns();
    const afterReset = await conductor.evaluate(
      {
        mode: 'scripted',
        simulatedUtterance: 'open the billing invoices page now',
        upcomingCues: sampleCues,
        compiledActions: sampleCompiled,
        nowMs: 6700,
      },
      baseSettings
    );
    expect(afterReset.fired).toBe(true);
  });

  it('disambiguates Freestyle gaze candidates and requires trigger intent', async () => {
    const firedRes = await conductor.evaluate(
      {
        mode: 'freestyle',
        simulatedUtterance: 'let us click the upgrade pro plan button',
        gazeCandidates: sampleGazeCandidates,
        nowMs: 10000,
      },
      baseSettings
    );
    expect(firedRes.selectedOption).toBe('cand-upgrade');
    expect(firedRes.triggerIntent).toBe(true);
    expect(firedRes.confidence).toBeGreaterThanOrEqual(0.88);
    expect(firedRes.fired).toBe(true);

    const passiveRes = await conductor.evaluate(
      {
        mode: 'freestyle',
        simulatedUtterance: 'the promo coupon code is nice',
        gazeCandidates: sampleGazeCandidates,
        nowMs: 10500,
      },
      baseSettings
    );
    expect(passiveRes.selectedOption).toBe('cand-promo');
    expect(passiveRes.triggerIntent).toBe(false);
    expect(passiveRes.fired).toBe(false);
  });

  it('stays idle for unrelated speech', async () => {
    const res = await conductor.evaluate(
      {
        mode: 'scripted',
        simulatedUtterance: 'good morning everyone thanks for joining today',
        upcomingCues: sampleCues,
        compiledActions: sampleCompiled,
        nowMs: 12000,
      },
      baseSettings
    );
    expect(res.selectedOption).toBe('stay_idle');
    expect(res.fired).toBe(false);
  });

  it('falls back to v1beta REST endpoint when live key is supplied and SDK .decisions is absent', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        answers: {
          next_action: {
            choice: 'cue-1',
            confidence: 0.96,
            probabilities: { stay_idle: 0.04, 'cue-1': 0.96 },
          },
          is_negated: { probability: 0.02 },
          ui_ready: { probability: 0.99 },
        },
      }),
    } as any);

    const res = await conductor.evaluate(
      {
        mode: 'scripted',
        wavBase64: 'AAAA',
        upcomingCues: sampleCues,
        nowMs: 20000,
      },
      { ...baseSettings, simulationMode: false, geminiApiKey: 'test-live-key' }
    );

    expect(fetchSpy).toHaveBeenCalledOnce();
    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toContain('/v1beta/models/gemini-decision-2:createDecision');
    expect((init?.headers as any)['x-goog-api-key']).toBe('test-live-key');
    expect(res.fired).toBe(true);
    expect(res.selectedOption).toBe('cue-1');
    fetchSpy.mockRestore();
  });
});
