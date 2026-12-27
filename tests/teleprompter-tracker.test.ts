import { describe, expect, it } from 'vitest';
import { parseScript } from '../src/core/script-parser';
import {
  advanceSpokenWordIndex,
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
});
