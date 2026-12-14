import { componentIdSchema } from '@sheavly/protocol/view/view.validator';
import { describe, expect, it, vi } from 'vitest';
import type { ViewRef } from '../../runtime/runtime.types.js';
import { IDLE_ACTION_STATE } from '../action.constants.js';
import type { ActionState } from '../action.types.js';
import { ActionStateStore } from '../action-state.service.js';

const view: ViewRef = { owner: { by: 'extension', extension: 'build' }, key: 'main' };
const slot = { view, id: componentIdSchema.parse('go') };
const pending: ActionState = { status: 'pending', fieldErrors: {} };

/** A store with one listener on the component `go`, which counts what it is told. */
function listened() {
  const listener = vi.fn();
  const store = new ActionStateStore(() => undefined);

  store.subscribe({ ...slot, listener });

  return { store, listener };
}

describe('ActionStateStore', () => {
  it('holds no state and tells nobody after it was closed', () => {
    const { store, listener } = listened();

    store.write({ ...slot, state: pending, kind: 'button' });
    expect(store.read(slot)).toBe(pending);

    listener.mockClear();
    store.close();
    store.write({ ...slot, state: pending, kind: 'button' });

    expect(store.read(slot)).toBe(IDLE_ACTION_STATE);
    expect(store.isPending(slot)).toBe(false);
    expect(listener).not.toHaveBeenCalled();
  });

  it('does not tell on a quiet write, and tells when announced', () => {
    const { store, listener } = listened();

    store.write({ ...slot, state: pending, kind: 'button', quiet: true });

    expect(listener).not.toHaveBeenCalled();

    store.announce(slot);

    expect(listener).toHaveBeenCalledTimes(1);
  });
});
