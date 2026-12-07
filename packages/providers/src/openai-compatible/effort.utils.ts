import type { ModelEffort } from '@sheavly/protocol/model/model.types';
import type { EFFORT_HANDLINGS } from './openai-compatible.constants.js';

/**
 * The effort to send for the one the user picked, under the adapter's `effort` setting. `undefined`
 * means the request carries none. The Responses provider writes `extreme` as `xhigh`.
 */
export function effortFor(params: {
  effort: ModelEffort | undefined;
  handling: (typeof EFFORT_HANDLINGS)[number];
}): ModelEffort | undefined {
  const { effort, handling } = params;

  if (handling === 'off') return undefined;

  if (handling === 'no-high' && effort === 'high') return 'extreme';

  return effort;
}
