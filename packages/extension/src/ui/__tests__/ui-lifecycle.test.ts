import { viewsWorld } from '@sheavly/runtime/testing/views-world.fake';
import { ui } from '@sheavly/ui/builders/builders.utils';
import { describe, expect, it } from 'vitest';
import type { Contributions } from '../../extension/extension.types.js';
import { ExtensionHost } from '../../host/extension-host.service.js';
import type { FakeExtensionFields } from '../../testing/extension-fake.types.js';
import { fakeExtension, fakeTool } from '../../testing/extension.fake.js';
import { refusalOf, uiWorld } from '../../testing/ui-world.fake.js';
import type { ExtensionUi } from '../ui.types.js';

const declared: NonNullable<FakeExtensionFields['ui']> = {
  views: ['tests.run'],
  surfaces: ['transcript', 'notification'],
};
const tests = { name: 'tests', ui: declared } as const;
const body = ui.text({ content: 'hello' });
const signal = new AbortController().signal;

describe('before the extension is activated', () => {
  it('refuses a call made while activate still runs, as emit does: not-activated', async () => {
    const world = viewsWorld();
    let seen: ReturnType<typeof refusalOf> | undefined;
    const host = new ExtensionHost({
      extensions: [
        fakeExtension({
          name: 'tests',
          ui: declared,
          activate: (context) => {
            seen = refusalOf(() =>
              context.ui.put({ key: 'run', surface: 'transcript', view: body }),
            );

            return {};
          },
        }),
      ],
      views: { registry: world.registry, ownsNode: () => false },
    });

    await host.activate({ signal });

    expect(seen?.failure).toBe('not-activated');
    expect((await world.registry.snapshot()).views).toEqual([]);
  });
});

describe('after the extension stops', () => {
  it('throws deactivated from the context and from every handle method', async () => {
    const world = await uiWorld({ extensions: [tests] });
    const context = world.ui('tests');
    const handle = context.put({ key: 'run', surface: 'transcript', view: body });

    await world.host.deactivate();

    const calls = [
      () => context.put({ key: 'again', surface: 'transcript', view: body }),
      () => context.notify({ title: 'Late' }),
      () => handle.replace('x', body),
      () => handle.append('x', [body]),
      () => handle.remove('x'),
      () => handle.put(body),
      () => handle.close(),
    ];

    for (const call of calls) expect(refusalOf(call).failure).toBe('deactivated');
  });

  it('removes the extension’s views as owner-stopped, written before the channel stops', async () => {
    const world = await uiWorld({
      extensions: [tests, { name: 'other', ui: { ...declared, views: ['other.run'] } }],
    });

    world.ui('tests').put({ key: 'run', surface: 'transcript', view: body });
    world.ui('tests').notify({ title: 'Done', ttl: 30_000 });
    world.ui('other').put({ key: 'run', surface: 'transcript', view: body });

    await world.host.deactivate();

    const removed = (await world.entries()).filter(({ type }) => type === 'view_removed');

    expect(removed).toHaveLength(3);
    expect(removed.every((entry) => 'reason' in entry && entry.reason === 'owner-stopped')).toBe(
      true,
    );
    expect(removed.map((entry) => 'owner' in entry && entry.owner)).toEqual(
      expect.arrayContaining([
        { by: 'extension', extension: 'tests' },
        { by: 'extension', extension: 'other' },
      ]),
    );
    expect((await world.registry.snapshot()).views).toEqual([]);
  });

  it('removes nothing for an extension that put nothing, and nothing twice', async () => {
    const world = await uiWorld({ extensions: [tests] });

    await world.host.deactivate();
    await world.host.deactivate();

    expect((await world.entries()).map(({ type }) => type)).toEqual(['opened']);
  });
});

/**
 * A host over a real registry and the one extension `tests`, which keeps the `context.ui` it was
 * given and returns `contributes` from `activate`.
 */
function hostKeepingUi(contributes: Contributions) {
  const world = viewsWorld();
  const kept: { ui?: ExtensionUi } = {};
  const host = new ExtensionHost({
    extensions: [
      fakeExtension({
        name: 'tests',
        ui: declared,
        tools: [],
        activate: (context) => {
          kept.ui = context.ui;

          return contributes;
        },
      }),
    ],
    views: { registry: world.registry, ownsNode: () => false },
  });

  return { world, host, kept };
}

describe('an extension that failed', () => {
  it('has its ui disarmed: a context it kept throws deactivated', async () => {
    // An undeclared tool fails the activation after `activate` returned.
    const { world, host, kept } = hostKeepingUi({ tools: [fakeTool('undeclared')] });
    const { failed } = await host.activate({ signal });

    expect(failed).toHaveLength(1);
    expect(
      refusalOf(() => kept.ui?.put({ key: 'run', surface: 'transcript', view: body })).failure,
    ).toBe('deactivated');
    expect((await world.registry.snapshot()).views).toEqual([]);
  });

  it('has its views removed when the host stops it after it was armed', async () => {
    const { world, host, kept } = hostKeepingUi({});

    await host.activate({ signal });
    kept.ui?.put({ key: 'run', surface: 'transcript', view: body });
    await host.deactivate();

    expect(refusalOf(() => kept.ui?.notify({ title: 'x' })).failure).toBe('deactivated');
    expect((await world.registry.snapshot()).views).toEqual([]);
  });
});

describe('a harness that keeps no views', () => {
  it('refuses a put with no-sink, as an emit without a sink does', async () => {
    const world = await uiWorld({ extensions: [tests], sink: false });

    expect(
      refusalOf(() => world.ui('tests').put({ key: 'run', surface: 'transcript', view: body }))
        .failure,
    ).toBe('no-sink');
    expect(refusalOf(() => world.ui('tests').notify({ title: 'x' })).failure).toBe('no-sink');
  });

  it('refuses with no-sink when the registry has stopped', async () => {
    const world = await uiWorld({ extensions: [tests] });

    await world.registry.stop();

    const error = refusalOf(() =>
      world.ui('tests').put({ key: 'run', surface: 'transcript', view: body }),
    );

    expect(error.failure).toBe('no-sink');
    expect(error.issues.map(({ code }) => code)).toEqual(['channel_closed']);
  });
});

describe('the registry’s limits, as ExtensionUiError codes', () => {
  it('refuses a view past the owner’s live views with budget-exceeded, and writes nothing', async () => {
    const world = await uiWorld({ extensions: [tests], limits: { ownerViews: 1 } });

    world.ui('tests').put({ key: 'one', surface: 'transcript', view: body });

    const error = refusalOf(() =>
      world.ui('tests').put({ key: 'two', surface: 'transcript', view: body }),
    );

    expect(error.failure).toBe('budget-exceeded');
    expect(error.issues).toEqual([{ path: 'key', code: 'too_many_owner_views' }]);
    expect((await world.registry.snapshot()).views.map(({ key }) => key)).toEqual(['one']);
  });

  it('refuses a change past the owner’s byte budget with budget-exceeded', async () => {
    const world = await uiWorld({ extensions: [tests], limits: { ownerBytes: 10 } });
    const error = refusalOf(() =>
      world.ui('tests').put({ key: 'run', surface: 'transcript', view: body }),
    );

    expect(error.failure).toBe('budget-exceeded');
    expect(error.issues).toEqual([{ path: '', code: 'budget_exceeded' }]);
    expect((await world.entries()).map(({ type }) => type)).toEqual(['opened']);
  });
});
