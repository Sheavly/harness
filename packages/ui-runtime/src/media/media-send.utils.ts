import type { MediaComponent, MediaInputBatch } from '@sheavly/protocol/view/media.types';
import { actionInvocationSchema } from '@sheavly/protocol/view/view.validator';
import type { ViewOwner } from '@sheavly/protocol/views/views.types';
import type { ActionPort } from '../action/action.types.js';
import type { BatchOutcome } from './media.types.js';

/**
 * Sends one batch to the action the media component names, as the one generic invocation: the
 * component's own id, the action's payload, and the batch as `input`. The extension is the view's
 * stamped owner and never anything the batch or the component says, and the invocation is checked
 * against the wire's own bounds before it leaves, so what goes is what an extension's
 * `mediaInvocationOf` accepts. A view of the harness has no media input, and a component with no
 * id or no `input` has nowhere to send. It never throws: a port that rejects is `failed`, with
 * what it threw for the caller to report.
 */
export async function sendBatch(params: {
  batch: MediaInputBatch;
  media: MediaComponent;
  owner: ViewOwner;
  view: string;
  port: ActionPort | undefined;
  signal: AbortSignal;
}): Promise<BatchOutcome> {
  const { batch, media, owner, view, port, signal } = params;
  const { id, input } = media;

  if (port === undefined || owner.by !== 'extension' || id === undefined || input === undefined) {
    return { outcome: 'refused' };
  }

  const { payload } = input.action;
  const body = actionInvocationSchema.safeParse({
    view,
    component: id,
    ...(payload !== undefined && { payload }),
    input: batch,
  });

  if (!body.success) return { outcome: 'refused' };

  try {
    await port.extension({
      extension: owner.extension,
      action: input.action.name,
      body: body.data,
      signal,
    });

    return { outcome: 'sent' };
  } catch (caughtError) {
    return { outcome: 'failed', thrown: caughtError };
  }
}
