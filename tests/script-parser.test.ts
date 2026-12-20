import { describe, expect, it } from 'vitest';
import { DEFAULT_SAMPLE_SCRIPT, parseScript } from '../src/core/script-parser';

describe('script-parser', () => {
  it('parses DEFAULT_SAMPLE_SCRIPT with all demo cues and ordered segments', () => {
    const { cues, segments } = parseScript(DEFAULT_SAMPLE_SCRIPT);

    expect(cues.length).toBe(5);
    expect(cues[0].actionType).toBe('click');
    expect(cues[0].rawInstruction).toMatch(/Analytics tab/i);
    expect(cues[0].zoomLevel).toBe(1.6);

    expect(cues[1].actionType).toBe('hover');
    expect(cues[1].rawInstruction).toMatch(/Segment Bars chart/i);
    expect(cues[1].zoomLevel).toBe(1.5);

    expect(cues[2].actionType).toBe('click');
    expect(cues[2].rawInstruction).toMatch(/Billing tab/i);
    expect(cues[2].zoomLevel).toBe(1.6);

    expect(cues[3].actionType).toBe('click');
    expect(cues[3].rawInstruction).toMatch(/Upgrade Plan/i);
    expect(cues[3].zoomLevel).toBe(1.8);

    expect(cues[4].actionType).toBe('type');
    expect(cues[4].textToType).toBe('CUEPILOT50');
    expect(cues[4].zoomLevel).toBe(1.7);

    // Every cue has a matching segment and stripped anchor text
    const cueSegments = segments.filter((s) => s.cueId);
    expect(cueSegments.map((s) => s.cueId)).toEqual(cues.map((c) => c.id));
    for (const cue of cues) {
      expect(cue.anchorText.length).toBeGreaterThan(0);
      expect(cue.anchorText).not.toContain('[');
      expect(cue.anchorText).not.toContain(']');
      expect(cue.charOffsetStart).toBeDefined();
      expect(cue.charOffsetEnd).toBeDefined();
      expect(cue.charOffsetEnd!).toBeGreaterThan(cue.charOffsetStart!);
      expect(DEFAULT_SAMPLE_SCRIPT.slice(cue.charOffsetStart!, cue.charOffsetEnd!)).toBe(
        `[${cue.rawInstruction}]`,
      );
    }

    // Reconstructing script from ordered segments matches verbatim
    expect(segments.map((s) => s.text).join('')).toBe(DEFAULT_SAMPLE_SCRIPT);
  });

  it('handles click, hover, scroll up/down, type, and zoom_only cues', () => {
    const md = [
      'Open metrics [click Analytics].',
      'Pause on revenue [hover MRR card, 1.4x].',
      'Scroll further [scroll down 600px, no zoom].',
      'Go back up [scroll up 350px].',
      'Fill email [type "ceo@acme.io" into email field].',
      'Zoom into chart [zoom 2.2x on ARR sparkline].',
    ].join('\n');

    const { cues } = parseScript(md);
    expect(cues).toHaveLength(6);

    expect(cues[0]).toMatchObject({ actionType: 'click', zoomLevel: 1.5 });
    expect(cues[1]).toMatchObject({ actionType: 'hover', zoomLevel: 1.4 });
    expect(cues[2]).toMatchObject({ actionType: 'scroll', scrollDeltaY: 600, zoomLevel: 1.0 });
    expect(cues[3]).toMatchObject({ actionType: 'scroll', scrollDeltaY: -350, zoomLevel: 1.0 });
    expect(cues[4]).toMatchObject({ actionType: 'type', textToType: 'ceo@acme.io', zoomLevel: 1.5 });
    expect(cues[5]).toMatchObject({ actionType: 'zoom_only', zoomLevel: 2.2 });
  });

  it('respects explicit zoom 1.0x and no zoom directives', () => {
    const { cues } = parseScript(
      'Click gently [click Save, zoom 1.0x]. Type quietly [type "hi" into box, no zoom].',
    );
    expect(cues[0].zoomLevel).toBe(1.0);
    expect(cues[1].zoomLevel).toBe(1.0);
  });

  it('ignores markdown links and empty brackets', () => {
    const { cues, segments } = parseScript(
      'Read our [docs](https://example.com) and skip [] before clicking [click Start].',
    );
    expect(cues).toHaveLength(1);
    expect(cues[0].rawInstruction).toBe('click Start');
    expect(segments.map((s) => s.text).join('')).toContain('[docs](https://example.com)');
  });

  it('returns empty arrays for empty input', () => {
    expect(parseScript('')).toEqual({ cues: [], segments: [] });
    expect(parseScript('   \n  ')).toEqual({ cues: [], segments: [] });
  });

  it('extracts anchorText cleanly across decimal zoom numbers in cues', () => {
    const { cues } = parseScript(
      'First sentence here. Look at growth [click Growth tab, zoom 1.6x] in Q4! Next sentence.',
    );
    expect(cues[0].anchorText).toBe('Look at growth in Q4!');
  });
});
