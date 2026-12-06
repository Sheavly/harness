import { ui } from '@sheavly/ui/builders/builders.utils';
import { describe, expect, it } from 'vitest';
import { refusalOf, uiWorld } from '../../testing/ui-world.fake.js';

const tests = {
  name: 'tests',
  actions: ['rerun-failed'],
  ui: { surfaces: ['transcript', 'notification'], views: ['tests.run'] },
} as const;

/** An array nested `depth` levels deep, built without recursion. */
function deepArray(depth: number): unknown {
  let node: unknown = [];

  for (let level = 0; level < depth; level += 1) node = [node];

  return node;
}

/** A stack whose children are small for the first six reads and 100,000 levels deep on the seventh. */
function ambushStack() {
  const deep = deepArray(100_000);
  const counted = { reads: 0 };
  const stack = {
    type: 'stack',
    get children(): unknown[] {
      counted.reads += 1;

      return counted.reads >= 7 ? [deep] : [];
    },
  };

  return { stack, counted };
}

/** A button whose action is the declared one on the first read and an undeclared one after. */
function flippingButton() {
  const counted = { reads: 0 };
  const button = {
    type: 'button',
    id: 'go',
    label: 'Go',
    get action(): { name: string } {
      counted.reads += 1;

      return { name: counted.reads === 1 ? 'rerun-failed' : 'not-declared' };
    },
  };

  return { button, counted };
}

/** The refusal of `call`, or `undefined` when it was accepted: what it never does is throw anything else. */
function refusedOrAccepted(call: () => unknown) {
  try {
    call();
  } catch (caughtError) {
    return refusalOf(() => {
      throw caughtError;
    });
  }

  return undefined;
}

async function startedHandle() {
  const world = await uiWorld({ extensions: [tests] });
  const handle = world.ui('tests').put({
    key: 'run',
    surface: 'transcript',
    view: ui.stack({ id: 'root' }, ui.text({ id: 't', content: 'x' })),
  });

  return { world, handle };
}

describe('the author’s object is read once by every call', () => {
  it('a getter that is small and then 100,000 deep never throws out of put, and is read once', async () => {
    const world = await uiWorld({ extensions: [tests] });
    const { stack, counted } = ambushStack();

    expect(() =>
      refusedOrAccepted(() =>
        world.ui('tests').put({ key: 'run', surface: 'transcript', view: stack as never }),
      ),
    ).not.toThrow();
    expect(counted.reads).toBe(1);
  });

  it('the same getter in a replacement, appended items and a handle put', async () => {
    const { handle } = await startedHandle();

    for (const call of [
      (stack: never) => handle.replace('t', stack),
      (stack: never) => handle.append('root', [stack]),
      (stack: never) => handle.put(stack),
    ]) {
      const { stack, counted } = ambushStack();

      expect(() => refusedOrAccepted(() => call(stack as never))).not.toThrow();
      expect(counted.reads).toBe(1);
    }
  });

  it('a getter that flips the declared kind to an undeclared one: what is written is what was read first', async () => {
    const world = await uiWorld({ extensions: [tests] });
    let reads = 0;

    world.ui('tests').put({
      key: 'run',
      surface: 'transcript',
      get kind(): string {
        reads += 1;

        return reads === 1 ? 'tests.run' : 'other.view';
      },
      view: ui.text({ content: 'x' }),
    } as never);

    const [, put] = await world.entries();

    expect(put).toMatchObject({ type: 'view_put', kind: 'tests.run' });
    expect(reads).toBe(1);
  });

  it('a getter that flips a declared action to an undeclared one: what is written is what was checked', async () => {
    const world = await uiWorld({ extensions: [tests] });
    const { button, counted } = flippingButton();

    world.ui('tests').put({ key: 'run', surface: 'transcript', view: button as never });

    const [, put] = await world.entries();

    expect(JSON.stringify(put)).toContain('rerun-failed');
    expect(JSON.stringify(put)).not.toContain('not-declared');
    expect(counted.reads).toBe(1);
  });

  it('a getter that starts declared and ends undeclared in a patch is checked as it was first read', async () => {
    const { world, handle } = await startedHandle();
    const { button } = flippingButton();

    handle.replace('t', button as never);

    const entries = await world.entries();

    expect(JSON.stringify(entries)).toContain('rerun-failed');
    expect(JSON.stringify(entries)).not.toContain('not-declared');
  });

  it('a notification’s params are read once', async () => {
    const world = await uiWorld({ extensions: [tests] });
    let reads = 0;

    world.ui('tests').notify({
      get title(): string {
        reads += 1;

        return reads === 1 ? 'first' : 'later';
      },
    });

    const [, put] = await world.entries();

    expect(JSON.stringify(put)).toContain('first');
    expect(JSON.stringify(put)).not.toContain('later');
    expect(reads).toBe(1);
  });
});

describe('a handle is a key, not an instance', () => {
  it('close is idempotent', async () => {
    const { world, handle } = await startedHandle();

    handle.close();

    expect(() => handle.close()).not.toThrow();
    expect((await world.registry.snapshot()).views).toEqual([]);
  });

  it('put after close puts the view again, under the same key and header', async () => {
    const { world, handle } = await startedHandle();

    handle.close();
    handle.put(ui.text({ id: 't', content: 'again' }));

    const { views } = await world.registry.snapshot();

    expect(views.map(({ key }) => key)).toEqual(['run']);
  });

  it('a notification counts against the owner’s live views', async () => {
    const world = await uiWorld({ extensions: [tests], limits: { ownerViews: 2 } });
    const context = world.ui('tests');

    context.put({ key: 'a', surface: 'transcript', view: ui.text({ content: 'a' }) });
    context.notify({ title: 'one' });

    const error = refusalOf(() => context.notify({ title: 'two' }));

    expect(error.failure).toBe('budget-exceeded');
  });
});
