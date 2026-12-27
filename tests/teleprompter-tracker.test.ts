import { describe, expect, it } from 'vitest';
import { parseScript } from '../src/core/script-parser';
import {
  advanceSpokenWordIndex,
  findTriggeredCueId,
  tokenizeScriptSegments,
} from '../src/core/teleprompter-tracker';

describe('teleprompter-tracker', () => {
  const { segments } = parseScript(
    "Welcome to PulseMetrics. Let's start by opening our real-time performance metrics [click Analytics tab, zoom 1.6x] so you can track revenue trends at a glance."
  );
  const tokens = tokenizeScriptSegments(segments);

  it('tokenizes only spoken text segments and excludes cue brackets', () => {
    expect(tokens.length).toBeGreaterThan(10);
    expect(tokens[0].normalized).toBe('welcome');
    expect(tokens[1].normalized).toBe('to');
    expect(tokens[2].normalized).toBe('pulsemetrics');
    expect(tokens.some((t) => t.normalized === 'analytics')).toBe(false);
  });

  it('advances smoothly word-by-word as the speaker reads aloud', () => {
    let cursor = -1;
    cursor = advanceSpokenWordIndex(tokens, cursor, 'Welcome to');
    expect(cursor).toBe(1);

    cursor = advanceSpokenWordIndex(tokens, cursor, "Welcome to PulseMetrics let's start");
    expect(tokens[cursor].normalized).toBe('start');

    cursor = advanceSpokenWordIndex(tokens, cursor, 'by opening our real time performance metrics');
    expect(tokens[cursor].normalized).toBe('metrics');
  });

  it('jumps cleanly across cue brackets into the next sentence', () => {
    const metricsIdx = tokens.findIndex((t) => t.normalized === 'metrics');
    const nextCursor = advanceSpokenWordIndex(tokens, metricsIdx, 'so you can track revenue trends');
    expect(tokens[nextCursor].normalized).toBe('trends');
  });

  it('never jumps backwards when old words are repeated', () => {
    const metricsIdx = tokens.findIndex((t) => t.normalized === 'metrics');
    const cursor = advanceSpokenWordIndex(tokens, metricsIdx, 'Welcome to PulseMetrics');
    expect(cursor).toBe(metricsIdx);
  });

  it('triggers the inline cue locally as soon as the speaker reaches the word before it', () => {
    const metricsIdx = tokens.findIndex((t) => t.normalized === 'metrics');
    const firstCueId = segments.find((s) => s.cueId)?.cueId ?? '';
    expect(firstCueId).toBeTruthy();

    // Before reaching "metrics", do not fire
    expect(findTriggeredCueId(segments, metricsIdx - 1, [])).toBeNull();

    // Upon speaking "metrics", fire the cue locally
    expect(findTriggeredCueId(segments, metricsIdx, [])).toBe(firstCueId);

    // Do not fire if negated
    expect(findTriggeredCueId(segments, metricsIdx, [], "don't click this yet")).toBeNull();

    // Do not re-fire once completed
    expect(findTriggeredCueId(segments, metricsIdx, [firstCueId])).toBeNull();
  });
});
