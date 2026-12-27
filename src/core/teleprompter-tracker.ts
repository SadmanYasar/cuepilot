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

  // Inspect the tail of the spoken transcript (most recent 12 words)
  const tail = spokenWords.slice(-12);

  // 1. Prefer a 2-word phrase match in the lookahead window (very high precision)
  if (tail.length >= 2) {
    for (let t = tail.length - 1; t >= 1; t--) {
      const wPrev = tail[t - 1];
      const wCurr = tail[t];
      const joined = `${wPrev}${wCurr}`;
      for (let i = searchEnd; i >= searchStart; i--) {
        // Compound word match (e.g. spoken "pulse metrics" -> script "PulseMetrics")
        if (joined.length >= 6 && wordsMatch(joined, tokens[i].normalized)) {
          return i;
        }
        if (
          i >= searchStart + 1 &&
          wordsMatch(wPrev, tokens[i - 1].normalized) &&
          wordsMatch(wCurr, tokens[i].normalized)
        ) {
          return i;
        }
      }
    }
  }

  // 2. Fallback: single-word match on the very next 1–4 words (check last 3 spoken words so
  // a trailing filler word or punctuation artifact doesn't mask a freshly spoken script word)
  const nearEnd = Math.min(searchEnd, searchStart + 3);
  const recentTail = tail.slice(-3);
  for (let t = recentTail.length - 1; t >= 0; t--) {
    const word = recentTail[t];
    if (word.length < 3 && t < recentTail.length - 1) continue;
    for (let i = nearEnd; i >= searchStart; i--) {
      if (wordsMatch(word, tokens[i].normalized)) {
        return i;
      }
    }
  }

  return currentCursor;
}

export interface CueTriggerPosition {
  cueId: string;
  /** Word index immediately preceding this cue (-1 if cue is at the very start of the script). */
  triggerAfterWordIndex: number;
}

/**
 * Computes the spoken word index immediately before each inline [cue] in the script.
 */
export function getCueTriggerPositions(segments: ScriptSegment[]): CueTriggerPosition[] {
  const positions: CueTriggerPosition[] = [];
  let wordCount = 0;

  for (const seg of segments) {
    if (seg.cueId) {
      positions.push({
        cueId: seg.cueId,
        triggerAfterWordIndex: wordCount - 1,
      });
    } else {
      const words = seg.text.split(/\s+/).filter(Boolean);
      for (const raw of words) {
        if (normalizeWord(raw)) wordCount += 1;
      }
    }
  }
  return positions;
}

const SPEECH_NEGATION_RE = /\b(don't|do not|dont|not yet|hold off|skip this|never click|wait before)\b/i;

/**
 * Returns the next uncompleted cueId whose preceding words have been spoken by the presenter.
 * Returns null if no cue has been reached yet or if the speaker explicitly negated the action.
 */
export function findTriggeredCueId(
  segments: ScriptSegment[],
  spokenWordIndex: number,
  completedCueIds: string[],
  recentTranscript = '',
): string | null {
  if (spokenWordIndex < 0) return null;
  if (recentTranscript && SPEECH_NEGATION_RE.test(recentTranscript)) return null;

  const completed = new Set(completedCueIds);
  const positions = getCueTriggerPositions(segments);

  for (const pos of positions) {
    if (completed.has(pos.cueId)) continue;
    // Only consider the next upcoming uncompleted cue in order
    if (pos.triggerAfterWordIndex >= 0 && spokenWordIndex >= pos.triggerAfterWordIndex) {
      return pos.cueId;
    }
    return null;
  }
  return null;
}
