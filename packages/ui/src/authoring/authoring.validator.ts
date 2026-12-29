import { z } from 'zod';
import { timestampSchema } from '@sheavly/protocol/time/time.validator';
import { MAX_INLINE_TEXT_CHARS } from '@sheavly/protocol/view/view.constants';
import { baseShape, toneSchema } from '@sheavly/protocol/view/view.validator';
import { MARKDOWN_TYPE, MAX_MARKDOWN_CHARS } from './authoring.constants.js';

/**
 * A `markdown` component as an author writes it. It is authoring-only: `normaliseView` expands it
 * into core components when the view is written, and the wire schema rejects the type.
 */
export const authoredMarkdownSchema = z.strictObject({
  ...baseShape,
  type: z.literal(MARKDOWN_TYPE),
  source: z.string().max(MAX_MARKDOWN_CHARS),
});

/**
 * One raw line of an inline log, as an author writes it: text that may hold terminal escape
 * sequences. The wire has no such line (it takes runs the host already made safe), so this schema
 * is authoring-only; `normaliseView` turns every line into runs.
 */
export const authoredLogLineSchema = z.strictObject({
  text: z.string().max(MAX_INLINE_TEXT_CHARS),
  tone: toneSchema.exactOptional(),
  at: timestampSchema.exactOptional(),
});
