import type { ActionRef } from '@sheavly/ui/builders/builders.types';
import type { HarnessActionName } from '../action/action.types.js';

/**
 * The one way a presenter names an action: a name of the closed harness table (a name outside it
 * does not compile) and the author's static payload. The values a user types are never part of it.
 */
export function harnessAction(params: {
  name: HarnessActionName;
  payload?: ActionRef['payload'];
}): ActionRef {
  const { name, payload } = params;

  return payload === undefined ? { name } : { name, payload };
}
