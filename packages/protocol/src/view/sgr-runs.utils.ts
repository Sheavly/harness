import { isHighSurrogate, isLowSurrogate } from './sgr-surrogate.utils.js';
import { isSameSgrStyle } from './sgr-style.utils.js';
import { ELLIPSIS, MAX_SGR_LINE_CHARS } from './sgr.constants.js';
import type { SgrSegment, SgrStyle } from './sgr.types.js';
import { MAX_RUN_TEXT_CHARS } from './view.constants.js';
import type { ViewRun } from './view.types.js';

/** Joins adjacent segments of equal style, collecting pieces so the cost stays linear. */
function mergeSegments(segments: SgrSegment[]): SgrSegment[] {
  const merged: SgrSegment[] = [];
  let current: SgrStyle | null = null;
  let parts: string[] = [];

  for (const segment of segments) {
    if (current !== null && isSameSgrStyle({ a: current, b: segment.style })) {
      parts.push(segment.text);
    } else {
      if (current !== null) merged.push({ text: parts.join(''), style: current });
      current = segment.style;
      parts = [segment.text];
    }
  }

  if (current !== null) merged.push({ text: parts.join(''), style: current });

  return merged;
}

/** Keeps the first `MAX_SGR_LINE_CHARS - 1` units and ends the last kept run with an ellipsis. */
function cutSegments(segments: SgrSegment[]): SgrSegment[] {
  let total = 0;

  for (const segment of segments) total += segment.text.length;

  if (total <= MAX_SGR_LINE_CHARS) return segments;

  let budget = MAX_SGR_LINE_CHARS - ELLIPSIS.length;
  const kept: SgrSegment[] = [];

  for (const segment of segments) {
    if (budget <= 0) break;

    if (segment.text.length <= budget) {
      kept.push(segment);
      budget -= segment.text.length;
    } else {
      kept.push({ text: segment.text.slice(0, budget), style: segment.style });
      budget = 0;
    }
  }

  const last = kept.pop();

  if (last === undefined) return kept;

  // A cut inside a surrogate pair would leave a dangling high surrogate: drop it.
  const isDangling = isHighSurrogate(last.text.charCodeAt(last.text.length - 1));
  const text = isDangling ? last.text.slice(0, -1) : last.text;

  kept.push({ text: text + ELLIPSIS, style: last.style });

  return kept;
}

function runOf(params: { text: string; style: SgrStyle }): ViewRun {
  const { text, style } = params;

  // exactOptionalPropertyTypes: an absent style key is omitted, never undefined.
  return {
    text,
    ...(style.tone === null ? {} : { tone: style.tone }),
    ...(style.strong ? { strong: true } : {}),
    ...(style.em ? { em: true } : {}),
  };
}

/** Chunks of at most `MAX_RUN_TEXT_CHARS` units that never split a surrogate pair. */
function chunkText(text: string): string[] {
  const chunks: string[] = [];
  let start = 0;

  while (start < text.length) {
    let end = Math.min(start + MAX_RUN_TEXT_CHARS, text.length);

    if (
      end < text.length &&
      isHighSurrogate(text.charCodeAt(end - 1)) &&
      isLowSurrogate(text.charCodeAt(end))
    ) {
      end -= 1;
    }

    chunks.push(text.slice(start, end));
    start = end;
  }

  return chunks;
}

/**
 * Keeps the first runs and folds every one after them into a tail in the last run's style, so
 * the text is never lost. The line is at most `MAX_SGR_LINE_CHARS`, so the tail is at most
 * two runs of `MAX_RUN_TEXT_CHARS`: `maxRuns` should be at least 2 for the result to fit.
 */
function foldTail(params: { runs: ViewRun[]; maxRuns: number }): ViewRun[] {
  const { runs, maxRuns } = params;
  const keep = Math.max(0, maxRuns - Math.ceil(MAX_SGR_LINE_CHARS / MAX_RUN_TEXT_CHARS));
  const tail = runs.slice(keep);
  const last = tail[tail.length - 1];

  if (last === undefined) return runs;

  const text = tail.map((run) => run.text).join('');

  return [...runs.slice(0, keep), ...chunkText(text).map((chunk) => ({ ...last, text: chunk }))];
}

/** The runs of segments: each segment split to the wire cap of one run. */
function chunkSegments(segments: SgrSegment[]): ViewRun[] {
  return segments.flatMap((segment) =>
    chunkText(segment.text).map((text) => runOf({ text, style: segment.style })),
  );
}

/**
 * Merges equal styles, applies the line cut, and splits to the wire cap of one run. When that
 * gives more than `maxRuns` runs, the runs past the cap are merged into the last ones, in the last
 * run's style: the text stays whole and the result fits the cap of the field it is written into.
 */
export function segmentsToRuns(params: { segments: SgrSegment[]; maxRuns: number }): ViewRun[] {
  const { segments, maxRuns } = params;
  const runs = chunkSegments(cutSegments(mergeSegments(segments)));

  return runs.length <= maxRuns ? runs : foldTail({ runs, maxRuns });
}
