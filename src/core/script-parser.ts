import type { ActionType, ScriptCue, ScriptSegment } from '../types/schema';

export const DEFAULT_SAMPLE_SCRIPT = `Welcome to PulseMetrics. Let's start by opening our real-time performance metrics [click Analytics tab, zoom 1.6x] so you can track revenue trends at a glance.

Here on the quarterly breakdown, notice our Enterprise and Scale momentum [hover Segment Bars chart, zoom 1.5x] leading overall growth.

Next, let's head over to subscription management [click Billing tab, zoom 1.6x] to review your current workspace tier.

Finally, open the upgrade modal [click Upgrade Plan button, zoom 1.8x] and apply our launch discount [type "CUEPILOT50" into promo code, zoom 1.7x] to unlock Pro features instantly.`;

const CUE_PATTERN = /\[([^\]\r\n]+)\]/g;

function extractZoomLevel(raw: string, actionType: ActionType): number {
  if (/\bno\s+zoom\b/i.test(raw)) {
    return 1.0;
  }

  const explicitZoom = raw.match(/\bzoom\s+(?:to\s+|at\s+)?(\d+(?:\.\d+)?)x?\b/i);
  if (explicitZoom) {
    return clampZoom(parseFloat(explicitZoom[1]));
  }

  const multiplierMatch = raw.match(/\b(\d+(?:\.\d+)?)x\b/i);
  if (multiplierMatch) {
    return clampZoom(parseFloat(multiplierMatch[1]));
  }

  if (actionType === 'click' || actionType === 'type' || actionType === 'zoom_only') {
    return 1.5;
  }

  return 1.0;
}

function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return 1.0;
  return Math.max(1.0, Math.min(4.0, Math.round(value * 100) / 100));
}

function extractScrollDelta(raw: string): number {
  const numMatch = raw.match(/(-?\d+)\s*(?:px|pixels?)?/i);
  const rawDelta = numMatch ? parseInt(numMatch[1], 10) : 400;
  const magnitude = Number.isFinite(rawDelta) && rawDelta !== 0 ? rawDelta : 400;

  if (/\bup\b/i.test(raw)) {
    return -Math.abs(magnitude);
  }
  if (/\bdown\b/i.test(raw)) {
    return Math.abs(magnitude);
  }
  return magnitude;
}

function extractTypeText(raw: string): string | undefined {
  const quoted = raw.match(/\b(?:type|enter|input|fill)\s+["'“”]([^"'“”]*)["'“”]/i);
  if (quoted) {
    return quoted[1];
  }

  const unquoted = raw.match(/\b(?:type|enter|input|fill)\s+(\S+)\s+into\b/i);
  if (unquoted) {
    return unquoted[1];
  }

  return undefined;
}

function detectActionType(raw: string): ActionType {
  if (/\b(?:type|enter|input|fill)\b/i.test(raw) && (extractTypeText(raw) !== undefined || /\binto\b/i.test(raw))) {
    return 'type';
  }
  if (/\bscroll\b/i.test(raw)) {
    return 'scroll';
  }
  if (/\b(?:hover|point\s+at|move\s+to)\b/i.test(raw)) {
    return 'hover';
  }
  if (/\b(?:click|press|tap|open|select|toggle|hit)\b/i.test(raw)) {
    return 'click';
  }
  if (/\bzoom\b/i.test(raw) || /\b\d+(?:\.\d+)?x\b/i.test(raw)) {
    return 'zoom_only';
  }
  return 'click';
}

function extractAnchorSentence(source: string, start: number, end: number): string {
  let sentenceStart = 0;
  for (let i = start - 1; i >= 0; i--) {
    const ch = source[i];
    if (ch === '\n' || ch === '\r') {
      sentenceStart = i + 1;
      break;
    }
    if ((ch === '.' || ch === '!' || ch === '?') && (i + 1 >= source.length || /\s/.test(source[i + 1]))) {
      sentenceStart = i + 1;
      break;
    }
  }

  let sentenceEnd = source.length;
  for (let i = end; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\n' || ch === '\r') {
      sentenceEnd = i;
      break;
    }
    if (ch === '.' || ch === '!' || ch === '?') {
      // Skip decimal numbers inside a cue/sentence like 1.6x
      const prev = source[i - 1] ?? '';
      const next = source[i + 1] ?? '';
      if (/\d/.test(prev) && /\d/.test(next)) {
        continue;
      }
      sentenceEnd = i + 1;
      break;
    }
  }

  const rawSentence = source.slice(sentenceStart, sentenceEnd);
  return rawSentence
    .replace(/\[([^\]\r\n]+)\](?!\()/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseScript(markdown: string): { cues: ScriptCue[]; segments: ScriptSegment[] } {
  const cues: ScriptCue[] = [];
  const segments: ScriptSegment[] = [];

  if (!markdown || !markdown.trim()) {
    return { cues, segments };
  }

  const regex = new RegExp(CUE_PATTERN.source, 'g');
  let lastIndex = 0;
  let cueCounter = 0;
  let segmentCounter = 0;

  let match: RegExpExecArray | null;
  while ((match = regex.exec(markdown)) !== null) {
    const matchStart = match.index;
    const matchEnd = matchStart + match[0].length;
    const nextChar = markdown[matchEnd] ?? '';

    // Ignore standard markdown links like [docs](https://example.com)
    if (nextChar === '(') {
      continue;
    }

    const rawInstruction = match[1].trim();
    if (!rawInstruction) {
      continue;
    }

    if (matchStart > lastIndex) {
      const textChunk = markdown.slice(lastIndex, matchStart);
      if (textChunk.length > 0) {
        segments.push({
          id: `seg-${++segmentCounter}`,
          text: textChunk,
        });
      }
    }

    cueCounter += 1;
    const cueId = `cue-${cueCounter}`;
    const actionType = detectActionType(rawInstruction);
    const zoomLevel = extractZoomLevel(rawInstruction, actionType);
    const textToType = actionType === 'type' ? extractTypeText(rawInstruction) : undefined;
    const scrollDeltaY = actionType === 'scroll' ? extractScrollDelta(rawInstruction) : undefined;
    const anchorText = extractAnchorSentence(markdown, matchStart, matchEnd);

    const cue: ScriptCue = {
      id: cueId,
      anchorText,
      rawInstruction,
      actionType,
      zoomLevel,
      ...(textToType !== undefined ? { textToType } : {}),
      ...(scrollDeltaY !== undefined ? { scrollDeltaY } : {}),
      charOffsetStart: matchStart,
      charOffsetEnd: matchEnd,
    };

    cues.push(cue);
    segments.push({
      id: `seg-${++segmentCounter}`,
      text: match[0],
      cueId,
    });

    lastIndex = matchEnd;
  }

  if (lastIndex < markdown.length) {
    const tail = markdown.slice(lastIndex);
    if (tail.length > 0) {
      segments.push({
        id: `seg-${++segmentCounter}`,
        text: tail,
      });
    }
  }

  return { cues, segments };
}
