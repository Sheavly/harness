import { createElement, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { defineCatalogue } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import type { LiveSnapshot } from '@sheavly/ui-runtime/live/live.types';
import { yieldTurn as oneTurn } from '@sheavly/ui-runtime/live/yield-turn.helper';
import { fakeSourcePort } from '@sheavly/ui-runtime/testing/source-port.fake';
import { putEntry } from '@sheavly/ui-runtime/testing/view-entries.fake';
import { MissingUiRuntimeProviderError } from '../../provider/provider.errors.js';
import { Surface } from '../../surface/surface.helper.js';
import { inActAsync, mountElement } from '../../testing/react-render.fake.js';
import { startSession } from '../../testing/session.fake.js';
import { minimalReactCatalogue } from '../../testing/minimal-react-catalogue.fake.js';
import { useLive } from '../live.helper.js';
import { MissingViewOwnerError } from '../live.errors.js';

const bound = (node: string, extra: Record<string, unknown> = {}) => ({
  type: 'log',
  title: 'Output',
  source: { kind: 'node-output', node },
  ...extra,
});

function mountLogs(params: { strict?: boolean } = {}) {
  const fake = fakeSourcePort();
  const session = startSession({
    catalogue: minimalReactCatalogue(),
    children: createElement(Surface, { name: 'transcript' }),
    sources: fake.port,
    ...(params.strict && { strict: true }),
  });

  return { fake, ...session };
}

/** A chunk is read in one turn of the event loop and its listeners are told in the next. */
async function yieldTurn(): Promise<void> {
  await oneTurn();
  await oneTurn();
}

/** Delivers text on the source at `index` and lets React draw what the runtime read. */
async function deliver(params: {
  fake: ReturnType<typeof fakeSourcePort>;
  index?: number;
  text: string;
}) {
  await inActAsync(async () => {
    params.fake.outputs[params.index ?? 0]?.push(new TextEncoder().encode(params.text));
    await yieldTurn();
  });
}

describe('useLive', () => {
  it('draws the lines a bound log follows, and the new ones as they arrive', async () => {
    const { fake, emit, text } = mountLogs();

    emit(putEntry({ root: bound('c1') }));

    expect(text()).toContain('(live log: c1)');

    await deliver({ fake, text: 'one\n' });
    await deliver({ fake, text: 'two\n' });

    expect(text()).toContain('one');
    expect(text()).toContain('two');
    expect(text()).not.toContain('(live log: c1)');
  });

  it('follows the source of a view for its owner only while the view is on screen', async () => {
    const { fake, emit, runtime } = mountLogs();

    emit(putEntry({ root: bound('c1') }));

    expect(fake.outputs).toHaveLength(1);
    expect(runtime.live().hasLive()).toBe(true);

    emit(putEntry({ root: { type: 'text', content: 'gone' }, rev: 2 }));
    await deliver({ fake, text: '' });

    expect(fake.outputs[0]?.signal.aborted).toBe(true);
    expect(runtime.live().hasLive()).toBe(false);
  });

  it('lets the source go when the tree unmounts', () => {
    const { fake, emit, unmount, active } = mountLogs();

    emit(putEntry({ root: bound('c1') }));
    unmount();

    expect(fake.outputs[0]?.signal.aborted).toBe(true);
    expect(active()).toBe(0);
  });

  it('ends with one live source, and none after unmount, in StrictMode’s double mount', () => {
    const { fake, emit, unmount, active } = mountLogs({ strict: true });

    emit(putEntry({ root: bound('c1') }));

    const open = fake.outputs.filter((source) => !source.signal.aborted);

    expect(open).toHaveLength(1);

    unmount();

    expect(fake.outputs.every((source) => source.signal.aborted)).toBe(true);
    expect(active()).toBe(0);
  });

  it('follows one source for two views of the same owner that bind the same node', () => {
    const { fake, emit } = mountLogs();

    emit(putEntry({ key: 'a', position: 1, root: bound('c1') }));
    emit(putEntry({ key: 'b', order: 20, position: 2, root: bound('c1') }));

    expect(fake.outputs).toHaveLength(1);
  });

  it('keeps the lines it has when the source ends, and says nothing it did not read', async () => {
    const { fake, emit, text } = mountLogs();

    emit(putEntry({ root: bound('c1') }));
    await inActAsync(async () => {
      fake.outputs[0]?.push(new TextEncoder().encode('done\n'));
      fake.outputs[0]?.end();
      await yieldTurn();
    });

    expect(text()).toContain('done');
  });

  it('follows the entries of an extension view as that extension and no other’s', async () => {
    const { fake, emit, text } = mountLogs();

    emit(
      putEntry({
        owner: 'build',
        root: bound('x1', { source: { kind: 'node-entries', node: 'x1' } }),
      }),
    );
    await inActAsync(async () => {
      fake.entries[0]?.push({ type: 'build.line', text: 'mine' });
      fake.entries[0]?.push({ type: 'other.line', text: 'theirs' });
      await yieldTurn();
    });

    expect(text()).toContain('mine');
    expect(text()).not.toContain('theirs');
  });

  it('shows only the tail the log declares', async () => {
    const { fake, emit, text } = mountLogs();

    emit(putEntry({ root: bound('c1', { tail: 1 }) }));
    await deliver({ fake, text: 'a\nb\nc\n' });

    expect(text()).toContain('c');
    expect(text()).not.toContain('\na');
  });
});

describe('useLive outside its place', () => {
  const source = { kind: 'node-output', node: nodeIdSchema.parse('c1') } as const;

  function Probe(): null {
    useLive({ source });

    return null;
  }

  it('throws an error that names it outside a UiRuntimeProvider', () => {
    expect(() => mountElement(createElement(Probe))).toThrow(MissingUiRuntimeProviderError);
  });

  it('throws an error that names it outside a ViewFrame', () => {
    expect(() =>
      startSession({ catalogue: minimalReactCatalogue(), children: createElement(Probe) }),
    ).toThrow(MissingViewOwnerError);
    expect(() =>
      startSession({ catalogue: minimalReactCatalogue(), children: createElement(Probe) }),
    ).toThrow('useLive must be used inside a ViewFrame');
  });
});

describe('the snapshot useLive returns', () => {
  it('is the runtime’s own until the source changes, so React can compare it', async () => {
    const seen: LiveSnapshot[] = [];
    const fake = fakeSourcePort();
    const source = { kind: 'node-output', node: nodeIdSchema.parse('c1') } as const;

    function Sample(): null {
      seen.push(useLive({ source }));

      return null;
    }

    const catalogue = defineCatalogue<ReactNode>({
      ...minimalReactCatalogue(),
      log: () => createElement(Sample),
    });
    const { emit } = startSession({
      catalogue,
      sources: fake.port,
      children: createElement(Surface, { name: 'transcript' }),
    });

    emit(putEntry({ root: bound('c1') }));
    await deliver({ fake, text: 'a\n' });

    const before = seen.length;

    // The view is put again with the same bound log: the component renders, the lines did not change.
    emit(putEntry({ root: bound('c1'), rev: 2, position: 2 }));

    expect(seen.length).toBeGreaterThan(before);
    expect(seen.at(-1)).toBe(seen.at(-2));
    expect(seen.at(-1)?.lines).toEqual(['a']);
  });
});
