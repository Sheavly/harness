import { describe, expect, it, vi } from 'vitest';
import type { Contributions, ExtensionContext } from '../../extension/extension.types.js';
import { ExtensionHost } from '../../host/extension-host.service.js';
import type { FakeExtensionFields } from '../../testing/extension-fake.types.js';
import { fakeExtension, fakeTool } from '../../testing/extension.fake.js';
import { fakePresenceSource, presenceOf } from '../../testing/presence-source.fake.js';
import { refusalOf, uiWorld } from '../../testing/ui-world.fake.js';
import type { ExtensionUi, Presence } from '../ui.types.js';

const declared: NonNullable<FakeExtensionFields['ui']> = {
  views: ['tests.run'],
  surfaces: ['transcript'],
};
const tests = { name: 'tests', ui: declared };
const capableSnapshot = () =>
  presenceOf({
    subscribers: 1,
    surfaces: ['prompt', 'panel'],
    components: ['media'],
    sources: ['frames'],
  });
const capable = capableSnapshot();

/** The world of one declaring extension over a source a test drives, and a listener that hears it. */
async function listening() {
  const fake = fakePresenceSource();
  const world = await uiWorld({ extensions: [tests], presence: fake.option });
  const heard: Presence[] = [];
  const stop = world.ui('tests').onPresence((presence) => heard.push(presence));

  return { fake, world, heard, stop };
}

/** Activates the declaring extension `tests` with `activate`, over a source that holds nobody. */
function activating(activate: (context: ExtensionContext) => Contributions) {
  const host = new ExtensionHost({
    extensions: [fakeExtension({ name: 'tests', ui: declared, tools: [], activate })],
    presence: fakePresenceSource().option,
  });

  return host.activate({ signal: new AbortController().signal });
}

describe('presence an extension reads', () => {
  it('is the aggregate the host holds now, as a copy the extension cannot use to change it', async () => {
    const fake = fakePresenceSource(capable);
    const world = await uiWorld({ extensions: [tests], presence: fake.option });
    const read = world.ui('tests').presence();

    expect(read).toEqual(capable);

    (read.surfaces as Set<string>).add('status');

    // Compared with a fresh one: `capable` is the very set the source holds.
    expect(world.ui('tests').presence()).toEqual(capableSnapshot());
    expect(fake.source.snapshot()).toEqual(capableSnapshot());
  });

  it('is empty, with nobody attached, when the host gives no source: no UI means nothing can be shown', async () => {
    const world = await uiWorld({ extensions: [tests] });

    expect(world.ui('tests').presence()).toEqual(presenceOf());
  });

  it('never calls a listener when the host gives no source, and gives back a stop that works', async () => {
    const world = await uiWorld({ extensions: [tests] });
    const listener = vi.fn();
    const stop = world.ui('tests').onPresence(listener);

    stop();
    stop();

    expect(listener).not.toHaveBeenCalled();
  });
});

describe('a listener of onPresence', () => {
  it('hears the new presence each time it changes, and not the current one when it registers', async () => {
    const { fake, heard } = await listening();

    expect(heard).toEqual([]);

    fake.set(capable);
    fake.set(presenceOf({ subscribers: 2, surfaces: ['prompt'] }));
    fake.set(presenceOf());

    expect(heard).toEqual([
      capable,
      presenceOf({ subscribers: 2, surfaces: ['prompt'] }),
      presenceOf(),
    ]);
  });

  it('is handed a copy of its own, so another listener never sees what it does to it', async () => {
    const { fake, world, heard } = await listening();
    const seen: Presence[] = [];

    world.ui('tests').onPresence((presence) => seen.push(presence));
    fake.set(capable);

    expect(heard[0]).not.toBe(seen[0]);
    expect(heard[0]?.surfaces).not.toBe(seen[0]?.surfaces);
  });

  it('hears nothing after its stop, and the stop is safe to call twice', async () => {
    const { fake, heard, stop } = await listening();

    fake.set(capable);
    stop();
    stop();
    fake.set(presenceOf());

    expect(heard).toHaveLength(1);
    expect(fake.listeners()).toBe(0);
  });

  it('that throws breaks neither the change, nor another listener, nor the host: its error is reported', async () => {
    const { fake, world, heard } = await listening();
    const boom = new Error('broken listener');

    world.ui('tests').onPresence(() => {
      throw boom;
    });

    const later: Presence[] = [];

    world.ui('tests').onPresence((presence) => later.push(presence));

    expect(() => fake.set(capable)).not.toThrow();
    expect(fake.reported).toEqual([boom]);
    expect(heard).toEqual([capable]);
    expect(later).toEqual([capable]);
  });

  it('refuses what is not a function', async () => {
    const world = await uiWorld({ extensions: [tests] });

    expect(() => world.ui('tests').onPresence('x' as never)).toThrow(TypeError);
  });
});

describe('after the extension stops', () => {
  it('has its listeners removed from the source, and hears nothing more', async () => {
    const { fake, world, heard } = await listening();

    world.ui('tests').onPresence(() => undefined);

    expect(fake.listeners()).toBe(2);

    await world.host.deactivate();
    fake.set(capable);

    expect(fake.listeners()).toBe(0);
    expect(heard).toEqual([]);
  });

  it('throws deactivated from presence and onPresence, as put does', async () => {
    const { world } = await listening();
    const context: ExtensionUi = world.ui('tests');

    await world.host.deactivate();

    expect(refusalOf(() => context.presence()).failure).toBe('deactivated');
    expect(refusalOf(() => context.onPresence(() => undefined)).failure).toBe('deactivated');
  });

  it('keeps a stop it was given safe to call', async () => {
    const { world, stop } = await listening();

    await world.host.deactivate();

    expect(() => stop()).not.toThrow();
  });

  it('is also so for an extension that failed to activate: a context it kept is deactivated', async () => {
    const kept: { ui?: ExtensionUi } = {};
    // An undeclared tool fails the activation after `activate` returned.
    const { failed } = await activating((context) => {
      kept.ui = context.ui;

      return { tools: [fakeTool('undeclared')] };
    });

    expect(failed).toHaveLength(1);
    expect(refusalOf(() => kept.ui?.presence()).failure).toBe('deactivated');
  });
});

describe('before the extension is activated', () => {
  it('refuses a read made while activate still runs: not-activated', async () => {
    const seen: string[] = [];

    await activating((context) => {
      seen.push(refusalOf(() => context.ui.presence()).failure);

      return {};
    });

    expect(seen).toEqual(['not-activated']);
  });
});

describe('the manifest gate', () => {
  it('refuses an extension that declared nothing under ui, as put refuses what it did not declare', async () => {
    const world = await uiWorld({
      extensions: [{ name: 'plain' }],
      presence: fakePresenceSource(capable).option,
    });
    const context = world.ui('plain');

    expect(refusalOf(() => context.presence()).failure).toBe('undeclared');
    expect(refusalOf(() => context.onPresence(() => undefined)).failure).toBe('undeclared');
  });

  it.each([
    ['a view kind', declared],
    ['a surface', { surfaces: ['panel'] }],
    ['a stream', { streams: ['tests.page'] }],
    ['a proposed component', { proposed: ['media'] }],
  ] as const)('lets an extension that declared %s read presence', async (_name, ui) => {
    const world = await uiWorld({
      extensions: [{ name: 'tests', ui }],
      presence: fakePresenceSource(capable).option,
    });

    expect(world.ui('tests').presence()).toEqual(capable);
  });
});
