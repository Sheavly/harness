import { format } from 'node:util';
import type { ReactElement } from 'react';
import { vi } from 'vitest';
import {
  act,
  create,
  type ReactTestRenderer,
  type ReactTestRendererNode,
} from 'react-test-renderer';

/** React logs a warning for an update that is not inside `act`, unless told this is a test. */
function declareActEnvironment(): void {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
}

/** The one notice `react-test-renderer` 19 prints for every `create`, whole and alone (one argument). */
const DEPRECATION_NOTICE =
  'react-test-renderer is deprecated. See https://react.dev/warnings/react-test-renderer';

/** The longest a logged message is quoted in a failure. */
const MAX_LOGGED_LENGTH = 500;

function isDeprecationNotice(args: readonly unknown[]): boolean {
  return args.length === 1 && args[0] === DEPRECATION_NOTICE;
}

/**
 * React reports an error it caught for a boundary as a format string (`%o\n\n%s…`) whose first
 * argument is the error; only that call, with an error the test listed, is expected. A component's
 * own `console.warn(new Error(…))` of the same message is not.
 */
function isThrownByTest(params: { args: readonly unknown[]; thrown: readonly string[] }): boolean {
  const [format, error] = params.args;

  return (
    typeof format === 'string' &&
    format.includes('%') &&
    error instanceof Error &&
    params.thrown.includes(error.message)
  );
}

/** What one log call said, all its arguments formatted as `console` does, bounded. */
function loggedText(args: readonly unknown[]): string {
  return format(...args).slice(0, MAX_LOGGED_LENGTH);
}

/**
 * Runs `run` inside `act` with `console.error` and `console.warn` collected for the WHOLE act: React
 * renders and runs effects when `act` exits, so a spy that is gone by then sees nothing. Anything
 * logged other than the one deprecation notice (a missing key, an update outside `act`, a
 * component's own warning) is a mistake in the component under test, so it fails the test after
 * the console is back. Only `error` and `warn` are guarded (not `log`), and only while `act` runs:
 * a message logged after it returns (a timer, a late effect) is missed. `thrown` names the messages of errors the test makes components throw on
 * purpose, which React logs when an error boundary catches them.
 */
function runInActRefusingLogs(params: { run: () => void; thrown: readonly string[] }): void {
  const logs = collectLogs(params.thrown);

  try {
    act(params.run);
  } finally {
    logs.restore();
  }

  logs.refuse();
}

/** What `runInActRefusingLogs` does, for a change that waits (a source read to its end) before `act` exits. */
async function runInActAsyncRefusingLogs(run: () => Promise<void>): Promise<void> {
  const logs = collectLogs([]);

  try {
    await act(run);
  } finally {
    logs.restore();
  }

  logs.refuse();
}

/** Collects what `console.error` and `console.warn` are told until `restore`, and fails on it at `refuse`. */
function collectLogs(thrown: readonly string[]): { restore(): void; refuse(): void } {
  const logged: string[] = [];
  const collect = (...args: unknown[]): void => {
    if (isDeprecationNotice(args) || isThrownByTest({ args, thrown })) return;

    logged.push(loggedText(args));
  };
  const spies = [
    vi.spyOn(console, 'error').mockImplementation(collect),
    vi.spyOn(console, 'warn').mockImplementation(collect),
  ];

  return {
    restore: () => {
      for (const spy of spies) spy.mockRestore();
    },
    refuse: () => {
      if (logged.length > 0) throw new Error(`React logged while rendering: ${logged.join('; ')}`);
    },
  };
}

function mountWith(params: {
  element: ReactElement;
  thrown: readonly string[];
}): ReactTestRenderer {
  declareActEnvironment();

  let mounted: ReactTestRenderer | undefined;

  runInActRefusingLogs({
    run: () => {
      mounted = create(params.element);
    },
    thrown: params.thrown,
  });

  if (mounted === undefined) throw new Error('react-test-renderer did not render');

  return mounted;
}

/**
 * Renders `element` with the test renderer, no DOM, and returns once React has settled. Fails if
 * React or a component logs anything but the renderer's deprecation notice.
 */
export function mountElement(element: ReactElement): ReactTestRenderer {
  return mountWith({ element, thrown: [] });
}

/** `mountElement` for a tree whose components throw `thrown` (error messages) for an error boundary to catch. */
export function mountExpectingErrors(params: {
  element: ReactElement;
  thrown: readonly string[];
}): ReactTestRenderer {
  return mountWith(params);
}

/**
 * Runs `change` (a feed event, an unmount) inside `act`: React applies every update it caused.
 * Fails on anything React logs while it does, as `mountElement` does.
 */
export function inAct(change: () => void): void {
  inActExpectingErrors({ change, thrown: [] });
}

/**
 * `inAct` for a change that takes turns of the event loop (a live source read to its end): React
 * applies every update it caused when `change` settles. Fails on anything React logs meanwhile.
 */
export async function inActAsync(change: () => Promise<void>): Promise<void> {
  declareActEnvironment();
  await runInActAsyncRefusingLogs(change);
}

/** `inAct` for an update that makes components throw `thrown` (error messages) for a boundary to catch. */
export function inActExpectingErrors(params: {
  change: () => void;
  thrown: readonly string[];
}): void {
  declareActEnvironment();
  runInActRefusingLogs({ run: params.change, thrown: params.thrown });
}

function stringsOf(node: ReactTestRendererNode): string[] {
  if (typeof node === 'string') return [node];

  return (node.children ?? []).flatMap(stringsOf);
}

/**
 * Every string the renderer holds, one per line, in tree order: what a user would read. A host
 * element is its children's text, so a UI whose components draw `<div>`s reads the same.
 */
export function rendererTextOf(renderer: ReactTestRenderer): string {
  const json = renderer.toJSON();
  const nodes = json === null ? [] : [json].flat();

  return nodes.flatMap(stringsOf).join('\n');
}
