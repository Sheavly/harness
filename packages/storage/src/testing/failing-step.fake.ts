import type { FormatPoint } from '../conversation-format/format-upgrade.types.js';

type Reached = { point: FormatPoint; step: string };

/** Test-only: whether `reached` is the point `wanted` names, for the step it names or any step. */
function isAt(params: {
  reached: Reached;
  wanted: { point: FormatPoint; step?: string };
}): boolean {
  const { reached, wanted } = params;

  return reached.point === wanted.point && (wanted.step ?? reached.step) === reached.step;
}

/** Test-only: a runner hook that fails at `wanted` as a disk would (it throws), and nowhere else. */
export function failingAt(wanted: { point: FormatPoint; step?: string }) {
  return (reached: Reached): void => {
    if (isAt({ reached, wanted })) throw new Error('disk failed');
  };
}

/** Test-only: a runner hook that fails just before the second test step runs, after the first is done. */
export const failingBeforeSecondStep = () =>
  failingAt({ point: 'before_run', step: 'channel-added' });

/**
 * Test-only: a write a test can hold half way: `hold` is what the first test step calls (as its
 * `midWrite`) after its first line, and it waits until `release()`; `reached` settles when it has
 * been called. A test that never releases it leaves a process that has died there.
 */
export function heldWrite(): {
  hold: () => Promise<void>;
  release: () => void;
  reached: Promise<void>;
} {
  const arrived = Promise.withResolvers<undefined>();
  const held = Promise.withResolvers<undefined>();

  return {
    reached: arrived.promise,
    release: () => held.resolve(undefined),
    hold: async () => {
      arrived.resolve(undefined);
      await held.promise;
    },
  };
}

/**
 * Test-only: a runner hook for a process that dies at `wanted`: it never settles, so nothing after
 * the point happens and nothing is cleaned up. `reached` settles when the process gets there.
 */
export function dyingAt(wanted: { point: FormatPoint; step?: string }): {
  hook: (reached: Reached) => Promise<void>;
  reached: Promise<void>;
} {
  let arrive = (): void => undefined;
  const reached = new Promise<void>((resolve) => {
    arrive = resolve;
  });

  return {
    reached,
    hook: async (at) => {
      if (!isAt({ reached: at, wanted })) return;

      arrive();
      await new Promise<never>(() => undefined);
    },
  };
}
