import type { ScriptSegment } from '../types/schema';

export interface ScriptWordToken {
  index: number;
  segmentId: string;
  raw: string;
  normalized: string;
}

export function normalizeWord(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9']+/g, '')
    .replace(/^'+|'+$/g, '');
}

/**
 * Extracts all spoken (non-cue) words in order from parsed ScriptSegments.
 */
export function tokenizeScriptSegments(segments: ScriptSegment[]): ScriptWordToken[] {
  const tokens: ScriptWordToken[] = [];
  let idx = 0;
  for (const seg of segments) {
    if (seg.cueId) continue;
    const parts = seg.text.split(/\s+/).filter(Boolean);
    for (const raw of parts) {
      const normalized = normalizeWord(raw);
      if (!normalized) continue;
      tokens.push({
        index: idx,
        segmentId: seg.id,
        raw,
        normalized,
      });
      idx += 1;
    }
  }
  return tokens;
}

function wordsMatch(spoken: string, target: string): boolean {
  if (!spoken || !target) return false;
  if (spoken === target) return true;
  // Prefix tolerance for longer words (e.g., "analytic" vs "analytics")
  if (spoken.length >= 4 && target.length >= 4) {
    if (target.startsWith(spoken) || spoken.startsWith(target)) return true;
  }
  // 1-edit tolerance for words >= 5 chars
  if (spoken.length >= 5 && target.length >= 5 && Math.abs(spoken.length - target.length) <= 1) {
    let diffs = 0;
    const minLen = Math.min(spoken.length, target.length);
    for (let i = 0; i < minLen; i++) {
      if (spoken[i] !== target[i]) diffs += 1;
      if (diffs > 1) return false;
    }
    return diffs + Math.abs(spoken.length - target.length) <= 1;
  }
  return false;
}

/**
 * Advances a monotonic teleprompter word cursor based on a live interim/final transcript.
 * Returns the new highest matched word index (or currentCursor if no confident forward match).
 */
export function advanceSpokenWordIndex(
  tokens: ScriptWordToken[],
  currentCursor: number,
  transcript: string,
  lookahead = 14,
): number {
  if (tokens.length === 0 || !transcript.trim()) return currentCursor;

  const spokenWords = transcript
    .split(/\s+/)
    .map(normalizeWord)
    .filter(Boolean);
  if (spokenWords.length === 0) return currentCursor;

  const searchStart = Math.max(0, currentCursor + 1);
  if (searchStart >= tokens.length) return currentCursor;
  const searchEnd = Math.min(tokens.length - 1, searchStart + lookahead);

  // Inspect the tail of the spoken transcript (most recent 8 words)
  const tail = spokenWords.slice(-8);

  // 1. Prefer a 2-word phrase match in the lookahead window (very high precision)
  if (tail.length >= 2) {
    for (let t = tail.length - 1; t >= 1; t--) {
      const wPrev = tail[t - 1];
      const wCurr = tail[t];
      for (let i = searchEnd; i >= searchStart + 1; i--) {
        if (wordsMatch(wPrev, tokens[i - 1].normalized) && wordsMatch(wCurr, tokens[i].normalized)) {
          return i;
        }
      }
    }
  }

  // 2. Fallback: single-word match on the very next 1–4 words (keeps responsiveness crisp)
  const nearEnd = Math.min(searchEnd, searchStart + 3);
  const lastWord = tail[tail.length - 1];
  for (let i = nearEnd; i >= searchStart; i--) {
    if (wordsMatch(lastWord, tokens[i].normalized)) {
      return i;
    }
  }

  return currentCursor;
}
