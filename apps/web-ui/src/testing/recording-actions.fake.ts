import type { DispatchResult, ViewActions } from '@sheavly/ui-runtime/action/action.types';
import type { UiRuntime } from '@sheavly/ui-runtime/runtime/runtime.types';
import type { ActionRecorder } from './dom-mount.types.js';

/**
 * The same runtime, with the answer of every `dispatch` and `confirm` written down. A DOM event
 * returns nothing, so a mount that drives the page with events learns why a step sent nothing
 * (`confirm_required`, `invalid`) only from here. Every call goes to `runtime`.
 */
export function recordActions(runtime: UiRuntime): ActionRecorder {
  const answers: DispatchResult[] = [];
  const started = new Set<Promise<unknown>>();

  const recorded = (answer: Promise<DispatchResult>): Promise<DispatchResult> => {
    const done = answer.then((result) => {
      answers.push(result);

      return result;
    });

    started.add(done);
    void done.finally(() => started.delete(done));

    return done;
  };

  const recordingActions: ViewActions = {
    dispatch: (request) => recorded(runtime.actions().dispatch(request)),
    confirm: (request) => recorded(runtime.actions().confirm(request)),
    state: (params) => runtime.actions().state(params),
    subscribe: (params) => runtime.actions().subscribe(params),
  };

  // The runtime is a class, so its methods are not copied: each is called on the real one.
  const recording = new Proxy(runtime, {
    get: (target, property) => {
      if (property === 'actions') return () => recordingActions;

      const member: unknown = Reflect.get(target, property, target);

      if (typeof member !== 'function') return member;

      const bound: unknown = member.bind(target);

      return bound;
    },
  });

  return {
    runtime: recording,
    latest: () => answers.at(-1),
    forget: () => {
      answers.length = 0;
    },
    idle: async () => {
      while (started.size > 0) await Promise.all([...started]);
    },
  };
}
