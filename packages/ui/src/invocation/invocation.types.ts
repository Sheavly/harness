import type { z } from 'zod';
import type { mediaInputBatchSchema } from '@sheavly/protocol/view/media-input.validator';
import type {
  actionInvocationSchema,
  componentIdSchema,
  viewKeySchema,
} from '@sheavly/protocol/view/view.validator';

/** The schema `invocationOf` builds: the wire invocation, then the author's payload and values. */
export type InvocationSchema<P extends z.ZodType, V extends z.ZodType> = z.ZodPipe<
  typeof actionInvocationSchema,
  z.ZodObject<
    { view: typeof viewKeySchema; component: typeof componentIdSchema; payload: P; values: V },
    z.core.$strict
  >
>;

/**
 * The schema `mediaInvocationOf` builds: the wire invocation of a media component's input, with
 * the author's payload and the batch of events, which is never empty.
 */
export type MediaInvocationSchema<P extends z.ZodType> = z.ZodPipe<
  typeof actionInvocationSchema,
  z.ZodObject<
    {
      view: typeof viewKeySchema;
      component: typeof componentIdSchema;
      payload: P;
      input: typeof mediaInputBatchSchema;
    },
    z.core.$strict
  >
>;

/** The one body a UI sends for any action: `{ view, component, payload?, values? }`. */
export type ActionInvocation = z.infer<typeof actionInvocationSchema>;
