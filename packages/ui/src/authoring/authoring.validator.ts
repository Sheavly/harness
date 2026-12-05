import { z } from 'zod';
import { timestampSchema } from '@sheavly/protocol/time/time.validator';
import { MAX_INLINE_TEXT_CHARS } from '@sheavly/protocol/view/view.constants';
import { toneSchema } from '@sheavly/protocol/view/view.validator';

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
