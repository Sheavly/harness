import { ui } from '../builders/builders.utils.js';
import type { NormaliseResult } from '../normalise/normalise.types.js';
import { normaliseWithRules } from '../normalise/normalise.utils.js';
import { createMarkdownMemo } from '../normalise/normalise-markdown-memo.utils.js';
import { markdownRule } from '../normalise/normalise-markdown.utils.js';

/**
 * How many times a plain document's time a source may take. The markdown rule's worst accepted
 * source (a cap reached: 3,000 markers, a link opener repeated) measures about 12 times a plain
 * document of the same size, and the quadratic cases the caps exist for measure 250 to 500 times
 * (a lazy-continuation source of 10,000 lines). 60 sits five times over the first and four times
 * under the second. The comparison is made in the same run, a moment before and after, so a slow
 * or loaded machine slows both sides and the ratio holds.
 */
const TIME_FACTOR = 60;

/**
 * The least time any source is allowed, so a machine fast enough to parse a plain document in a
 * millisecond is not asked to parse the worst accepted source in sixty.
 */
const FLOOR_MS = 250;

/** The most time any source is ever allowed, whatever the machine: a backstop under the test timeout. */
const BACKSTOP_MS = 20_000;

/** A plain 20,000-character document: paragraphs of prose, nothing slow in it. */
function plainDocument(): string {
  const sentence =
    'The quick brown fox jumps over the lazy dog and keeps running until night falls. ';

  return Array.from({ length: 62 }, () => sentence.repeat(3))
    .join('\n\n')
    .slice(0, 20_000);
}

const PLAIN = plainDocument();

/** The milliseconds `run` takes, and what it answered. */
function timeOf<Value>(run: () => Value): { took: number; value: Value } {
  const started = performance.now();
  const value = run();

  return { took: performance.now() - started, value };
}

/** One normalisation of a markdown source, with a memo of its own so that no run is a hit. */
function normalised(source: string): NormaliseResult {
  return normaliseWithRules({
    authored: ui.stack(ui.markdown(source)),
    rules: [markdownRule({ memo: createMarkdownMemo() })],
  });
}

// The first runs of a test file are cold and many times slower, and a slow reference allows too
// much, so the parser is run before anything is measured.
for (let run = 0; run < 5; run += 1) {
  normalised(PLAIN);
}

/** What a measurement found: the time, the reference it is judged against and what that allows. */
type Timing<Value> = {
  value: Value;
  took: number;
  reference: number;
  allowed: number;
};

/**
 * Times `run` against a plain 20,000-character document normalised just before and just after it
 * (the slower of the two is the reference: load that arrives during `run` is in one of them), and
 * says how long it may take: `TIME_FACTOR` times the reference, at least `FLOOR_MS`, at most
 * `BACKSTOP_MS`.
 */
export function measureAgainstReference<Value>(run: () => Value): Timing<Value> {
  const before = timeOf(() => normalised(PLAIN)).took;
  const { took, value } = timeOf(run);
  const after = timeOf(() => normalised(PLAIN)).took;
  const reference = Math.max(before, after);

  return {
    value,
    took,
    reference,
    allowed: Math.min(BACKSTOP_MS, Math.max(FLOOR_MS, TIME_FACTOR * reference)),
  };
}

/** `normaliseView` of one markdown source, measured against the reference. */
export function measureSource(source: string): Timing<NormaliseResult> {
  return measureAgainstReference(() => normalised(source));
}

/** Whether a measurement is over what it was allowed. */
export function isTooSlow(timing: Pick<Timing<unknown>, 'took' | 'allowed'>): boolean {
  return timing.took > timing.allowed;
}

/** A measurement in words, for a failure message: how long, against what, and how many times over. */
export function describeTiming(timing: Timing<unknown>): string {
  const factor = timing.took / Math.max(timing.reference, 0.1);

  return `${String(Math.round(timing.took))} ms, ${factor.toFixed(1)}x a plain document (${timing.reference.toFixed(1)} ms; allowed ${String(Math.round(timing.allowed))} ms)`;
}
