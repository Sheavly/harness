import { z } from 'zod';
import { jsonValueSchema } from '@sheavly/protocol/extension/extension.validator';
import { mediaInputBatchSchema } from '@sheavly/protocol/view/media-input.validator';
import {
  actionInvocationSchema,
  componentIdSchema,
  fieldNameSchema,
  viewKeySchema,
} from '@sheavly/protocol/view/view.validator';
import type { InvocationSchema, MediaInvocationSchema } from './invocation.types.js';

const anyPayload = jsonValueSchema.exactOptional();
const anyValues = z.record(fieldNameSchema, jsonValueSchema).exactOptional();

/**
 * The `request` schema of an extension's action: it validates exactly the protocol's
 * `ActionInvocation` (strict, with its size caps), then parses `payload` with the author's
 * `payload` schema and `values` with the author's `values` schema. It takes no `input`: that is a
 * media component's batch, read by `mediaInvocationOf`, so an action that is not one never sees
 * input events. A schema left out accepts what the protocol does (any JSON, and absent). To accept
 * an invocation with no payload, give a payload schema that allows `undefined` (`.optional()`).
 */
export function invocationOf<
  P extends z.ZodType = typeof anyPayload,
  V extends z.ZodType = typeof anyValues,
>(params: { payload?: P; values?: V } = {}): InvocationSchema<P, V> {
  const typed = z.strictObject({
    view: viewKeySchema,
    component: componentIdSchema,
    payload: params.payload ?? anyPayload,
    values: params.values ?? anyValues,
  });

  // The wire schema is read as any schema so the pipe accepts the author's, whose ids are not
  // branded; the defaults are the types `P` and `V` default to, so the result is the one the
  // signature says.
  const wire: z.ZodType = actionInvocationSchema;

  return wire.pipe(typed) as unknown as InvocationSchema<P, V>;
}

/**
 * The `request` schema of the action a media component forwards its input to: the protocol's
 * `ActionInvocation`, then the author's `payload` schema (the `payload` of the component's
 * `input.action`) and the batch of events as `input`, which is required, at most 64 events and
 * never holds Escape. It takes no `values`. What the events may do is the extension's policy to
 * apply: an event is hostile input like any other.
 */
export function mediaInvocationOf<P extends z.ZodType = typeof anyPayload>(
  params: { payload?: P } = {},
): MediaInvocationSchema<P> {
  const typed = z.strictObject({
    view: viewKeySchema,
    component: componentIdSchema,
    payload: params.payload ?? anyPayload,
    input: mediaInputBatchSchema,
  });
  const wire: z.ZodType = actionInvocationSchema;

  return wire.pipe(typed) as unknown as MediaInvocationSchema<P>;
}
