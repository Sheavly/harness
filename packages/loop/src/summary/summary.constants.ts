import type { SummaryPolicy } from '@sheavly/core/summary/summary.types';

/**
 * Starting points, not measured values: trigger when 85% of the window is used (15% free, with no
 * extra floor), a fixed tail of about 15k tokens only where the window is unknown (a known window
 * sizes the tail from `TARGET_*`), three failures in a row. A UI overrides any of them through the
 * `summary` option. A model-backed summarizer is bounded by its model's output limit; a custom
 * one is held only to being smaller than what it replaces.
 */
export const DEFAULT_SUMMARY_POLICY: SummaryPolicy = {
  freeShare: 0.15,
  minFreeTokens: 0,
  keepTokens: 15_000,
  maxFailures: 3,
};

/** Share of the window the context should use right after a summary: never below this... */
export const TARGET_MIN_SHARE = 0.15;

/** ...and never above this, however full the context was. */
export const TARGET_MAX_SHARE = 0.5;

/** Within those bounds, the context aims for this share of what it was using when it summarized. */
export const TARGET_RATIO = 0.35;

/** Share of the window left for the checkpoint and the entries pinned in front of the tail. */
export const CHECKPOINT_RESERVE_SHARE = 0.1;

/**
 * Old tool results are hidden from what a model is sent once the unmasked view is estimated to fill
 * this share of the window (hiding old output is cheaper than a summary and loses no decision)...
 */
export const MASK_START_SHARE = 0.4;

/** ...the newest tool results that fit in this share of the window always stay whole... */
export const MASK_KEEP_SHARE = 0.25;

/**
 * ...and older ones are hidden this many at a time, so what a model is sent changes only every few
 * results and its cached prompt prefix survives the turns in between.
 */
export const MASK_STEP_RESULTS = 8;

/** A result shorter than this is not worth hiding: the note about it would be as long. */
export const MASK_MIN_CHARS = 400;

/** The token estimate for text with no tokenizer: one token per this many characters. */
export const CHARS_PER_TOKEN = 4;

/**
 * What an image attachment is estimated to cost, flat, in tokens. Providers bill an image by its
 * size, not its bytes: about one token per 750 pixels, with the image first scaled down to roughly
 * a megapixel or a little more, so one costs at most about 1,600 tokens whatever it measures
 * (OpenAI's tiles and Anthropic's pixel formula both land at or under that for a large image).
 * This is an estimate, deliberately at the high end so the context is never under-counted: it
 * counts the image even when the provider is sent text for it, which is smaller.
 */
export const IMAGE_ATTACHMENT_TOKENS = 1_600;

/**
 * The most file text one attachment adds to a message (the core's per-attachment cap), as an
 * estimate for any file that is not an image: the type might give a text form up to it, and a
 * file never gives more text than its own size in bytes. The loop does not run a text form to
 * count it, so this is the cost it assumes.
 */
export const ATTACHMENT_TEXT_ESTIMATE_CHARS = 12_000;
