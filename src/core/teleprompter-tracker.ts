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

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'to', 'of', 'in', 'on', 'at', 'by', 'for', 'with',
  'and', 'or', 'but', 'is', 'are', 'be', 'it', 'its', 'as', 'so', 'we',
  'our', 'your', 'my', 'you', 'i', 'this', 'that', 'from', 'into', 'let',
]);

/**
 * Advances a monotonic teleprompter word cursor based on a live interim/final transcript.
 * Uses Textream-style FORWARD matching (never backwards!) and caps jump distance so
 * repeated words or cumulative streaming transcripts can never overshoot to the next line.
 */
export function advanceSpokenWordIndex(
  tokens: ScriptWordToken[],
  currentCursor: number,
  transcript: string,
  lookahead = 8,
): number {
  if (tokens.length === 0 || !transcript.trim()) return currentCursor;

  const spokenWords = transcript
    .split(/\s+/)
    .map(normalizeWord)
    .filter(Boolean);
  if (spokenWords.length === 0) return currentCursor;

  const searchStart = Math.max(0, currentCursor + 1);
  if (searchStart >= tokens.length) return currentCursor;

  // Tight forward cap: at most `lookahead` words ahead (default 8).
  const searchEnd = Math.min(tokens.length - 1, searchStart + Math.min(lookahead, 8));
  const tail = spokenWords.slice(-8);
  const lastWord = tail[tail.length - 1];

  // 1. Forward 2-word phrase match using the latest 2 spoken words (highest precision!).
  // Always scans FORWARD so we pick the EARLIEST (closest) match — NEVER the farthest!
  // Handles multi-word phrases cleanly across cue brackets without ever overshooting.
  if (tail.length >= 2) {
    const wPrev = tail[tail.length - 2];
    const wCurr = tail[tail.length - 1];
    for (let i = searchStart + 1; i <= searchEnd; i++) {
      if (
        wordsMatch(wPrev, tokens[i - 1].normalized) &&
        wordsMatch(wCurr, tokens[i].normalized)
      ) {
        return i;
      }
    }
    // 2. Compound word match on the immediate 4 words (e.g. "pulse metrics" -> "PulseMetrics").
    const joined = `${wPrev}${wCurr}`;
    if (joined.length >= 6) {
      const compEnd = Math.min(searchEnd, searchStart + 3);
      for (let i = searchStart; i <= compEnd; i++) {
        if (wordsMatch(joined, tokens[i].normalized)) {
          return i;
        }
      }
    }
  }

  // 3. Immediate next-word progression (for crisp ~80ms single-word streaming partials).
  const immediateEnd = Math.min(tokens.length - 1, searchStart + 1);
  for (let i = searchStart; i <= immediateEnd; i++) {
    if (wordsMatch(lastWord, tokens[i].normalized)) {
      return i;
    }
  }

  // 4. Non-stop-word single-word recovery within the next 3 words (handles one skipped/misheard word).
  // Stop words ("to", "the", "and", "our", ...) are strictly forbidden from jumping ahead!
  const recoveryEnd = Math.min(searchEnd, searchStart + 2);
  if (lastWord.length >= 3 && !STOP_WORDS.has(lastWord)) {
    for (let i = searchStart; i <= recoveryEnd; i++) {
      if (wordsMatch(lastWord, tokens[i].normalized)) {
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
