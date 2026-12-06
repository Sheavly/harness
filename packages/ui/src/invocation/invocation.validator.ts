import { z } from 'zod';
import { jsonValueSchema } from '@sheavly/protocol/extension/extension.validator';
import {
  actionInvocationSchema,
  componentIdSchema,
  fieldNameSchema,
  viewKeySchema,
} from '@sheavly/protocol/view/view.validator';
import type { InvocationSchema } from './invocation.types.js';

const anyPayload = jsonValueSchema.exactOptional();
const anyValues = z.record(fieldNameSchema, jsonValueSchema).exactOptional();

/**
 * The `request` schema of an extension's action: it validates exactly the protocol's
 * `ActionInvocation` (strict, with its size caps, no `input` until media exists), then parses
 * `payload` with the author's `payload` schema and `values` with the author's `values` schema.
 * A schema left out accepts what the protocol does (any JSON, and absent). To accept an
 * invocation with no payload, give a payload schema that allows `undefined` (`.optional()`).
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
